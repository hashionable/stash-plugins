// Opening the review from a row of Stash's page, by its thumbnail or its Review button, and
// which sets the view then goes through.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./support/fakeStash.js");

const sets = () => [
  [makeScene("41"), makeScene("42")],
  [makeScene("43"), makeScene("44")],
];

async function openChecker(t, options) {
  const stash = createFakeStash({ groups: sets(), ...options });
  t.after(stash.cleanup);
  await stash.render();
  return stash;
}

const view = (stash) => stash.views()[0];
// The IDs of the copies on screen; empty when the view is closed.
const shownScenes = (stash) =>
  [...stash.document.querySelectorAll('.dr-copy .dr-title a')].map((link) => link.getAttribute("href").match(/\d+$/)[0]);

function button(scope, name) {
  const label = (element) => element.getAttribute("aria-label") ?? element.textContent;
  return [...scope.querySelectorAll("button")].find((element) => label(element) === name);
}

const reviewButtons = (stash, id) => [...stash.row(id).querySelectorAll('[data-action="review"]')];
const reviewButton = (stash, id) => reviewButtons(stash, id)[0];
const thumbnail = (stash, id) => stash.thumbnail(id).closest(".dr-thumb");
const next = (stash) => stash.click(button(view(stash), "Next"));
const close = (stash) => stash.click(button(view(stash), "Close"));
const searches = (stash) => stash.log.filter(({ name }) => name === "FindDuplicateScenes").length;
const isFocused = (stash, element) => stash.document.activeElement === element;

// --- The thumbnail ---

test("thumbnail click opens the review at the set of the scene in that row", async (t) => {
  const stash = await openChecker(t);
  assert.deepEqual(shownScenes(stash), []);
  await stash.click(stash.thumbnail("42"));
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  assert.ok(stash.views()[0].parentNode === stash.document.body);
});

test("works when the row link has a base path", async (t) => {
  const stash = await openChecker(t, { basePath: "/stash" });
  assert.ok(stash.row("42").querySelector('a[href="/stash/scenes/42"]'));
  await stash.click(stash.thumbnail("42"));
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
});

for (const [name, key] of [["Enter", "Enter"], ["Space", " "]]) {
  test(`${name} on the thumbnail opens it`, async (t) => {
    const stash = await openChecker(t);
    const trigger = stash.thumbnail("42").closest('[role="button"]');
    assert.equal(trigger.tabIndex, 0);
    const event = await stash.press(trigger, key);
    assert.deepEqual(shownScenes(stash), ["41", "42"]);
    assert.equal(event.defaultPrevented, true); // Space would scroll the page
  });
}

test("other keys on the thumbnail do nothing", async (t) => {
  const stash = await openChecker(t);
  const event = await stash.press(stash.thumbnail("42").closest(".dr-thumb"), "Tab");
  assert.deepEqual(shownScenes(stash), []);
  assert.equal(event.defaultPrevented, false);
});

test("a row without a numeric scene link does nothing", async (t) => {
  const stash = await openChecker(t);
  const link = stash.row("42").querySelector("a");
  const thumbnail = stash.thumbnail("42");
  for (const href of ["/scenes/markers", "/scenes/42abc", "/studios/42"]) {
    link.setAttribute("href", href);
    await stash.click(thumbnail);
    assert.deepEqual(shownScenes(stash), [], href);
  }
  const cell = link.parentNode;
  link.remove();
  await stash.click(thumbnail);
  assert.deepEqual(shownScenes(stash), []);
  cell.append(link);
  link.setAttribute("href", "/scenes/42");
  await stash.click(thumbnail);
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
});

test("a link to another site's scene is not taken for this one", async (t) => {
  const stash = await openChecker(t);
  const other = stash.document.createElement("a");
  other.setAttribute("href", "https://other.test/scenes/0e4c-11");
  stash.row("42").prepend(other);
  await stash.click(stash.thumbnail("42"));
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
});

// --- The Review button ---

test("every row has Review, left of Delete", async (t) => {
  const groups = [[makeScene("41"), makeScene("42"), makeScene("45")], sets()[1]];
  const stash = await openChecker(t, { groups });
  assert.equal(stash.rows().length, 5);
  for (const id of stash.rows()) {
    const buttons = [...stash.row(id).lastElementChild.querySelectorAll("button")];
    assert.deepEqual(buttons.map((element) => element.textContent), ["Review", "Delete", "Merge"]);
    const [review] = buttons;
    assert.equal(review.type, "button");
    assert.equal(review.className, "btn btn-success edit-button");
    assert.equal(review.getAttribute("aria-label"), `Review Scene ${id}`);
  }
});

test("Review leaves the page's delete window closed, and Delete beside it opens it for its row", async (t) => {
  const stash = await openChecker(t);
  const isWindowOpen = () => stash.dialogs.delete.props !== null;
  await stash.click(reviewButton(stash, "42"));
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  assert.equal(isWindowOpen(), false);
  await close(stash);
  assert.equal(isWindowOpen(), false);

  await stash.click(stash.row("42").querySelector('[data-action="delete"]'));
  assert.deepEqual(Array.from(stash.dialogs.delete.props.selected, (scene) => scene.id), ["42"]);
  assert.equal(stash.views().length, 0);
  await stash.owner.cancelDelete();
});

test("Review is named after the file, or after the ID when there is none", async (t) => {
  const groups = [[makeScene("41", { title: "" }), makeScene("42", { title: "", files: [] })]];
  const stash = await openChecker(t, { groups });
  assert.equal(reviewButton(stash, "41").getAttribute("aria-label"), "Review 41.mp4");
  assert.equal(reviewButton(stash, "42").getAttribute("aria-label"), "Review Scene 42");
});

test("pointing at Review does not show the thumbnail's popup", async (t) => {
  const stash = await openChecker(t);
  await stash.hover(reviewButton(stash, "41"));
  assert.ok(!stash.document.querySelector(".hover-popover-content"));
});

// A second table, with the set 43 and 44, as another version of Stash could draw it. Gives its
// element and a function that draws it.
function addTable(t, stash) {
  const { React, ReactDOMClient, components } = stash.window.PluginApi;
  const h = React.createElement;
  const table = stash.document.body.appendChild(stash.document.createElement("table"));
  const root = ReactDOMClient.createRoot(table);
  t.after(() => stash.act(() => root.unmount()));
  const row = (id, className, { hasThumbnail = true, hasDelete = true }) =>
    h(
      "tr",
      { key: id, className },
      h("td", null, hasThumbnail && h(components.HoverPopover, { content: h("img") }, h("img"))),
      h("td", null, h("a", { href: `/scenes/${id}` }, `Scene ${id}`)),
      h("td", null, hasDelete && h("button", { "data-action": "delete" }, "Delete"))
    );
  const draw = (options) =>
    stash.act(() => root.render(h("tbody", null, row("43", "duplicate-group", options), row("44", "", options))));
  return { table, draw };
}

test("without a Delete button in the row, only the thumbnail works", async (t) => {
  const stash = await openChecker(t);
  const { table, draw } = addTable(t, stash);
  await draw({ hasDelete: false });
  assert.equal(table.querySelectorAll("button").length, 0);
  await stash.click(table.querySelectorAll("img")[1]);
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
});

test("Review goes when its thumbnail goes, also when the row stays", async (t) => {
  const stash = await openChecker(t);
  const { table, draw } = addTable(t, stash);
  const lastCells = () => [...table.querySelectorAll("td:last-child")].map((cell) => cell.innerHTML);
  await draw({ hasThumbnail: false });
  const without = lastCells();
  await draw({});
  assert.equal(table.querySelectorAll('[data-action="review"]').length, 2);
  await draw({ hasThumbnail: false });
  assert.deepEqual(lastCells(), without);
  await draw({});
  assert.equal(table.querySelectorAll('[data-action="review"]').length, 2);
});

// --- Which set opens ---

const OPENERS = [["Review", reviewButton], ["the thumbnail", thumbnail]];

test("Review and the thumbnail open the row's set", async (t) => {
  const groups = [[makeScene("41"), makeScene("42"), makeScene("45")], sets()[1]];
  const stash = await openChecker(t, { groups });
  for (const [name, opener] of OPENERS) {
    for (const [id, set] of [["41", ["41", "42", "45"]], ["42", ["41", "42", "45"]], ["45", ["41", "42", "45"]], ["43", ["43", "44"]], ["44", ["43", "44"]]]) {
      await stash.click(opener(stash, id));
      assert.deepEqual(shownScenes(stash), set, `${name} of ${id}`);
      await close(stash);
    }
  }
});

test("for a scene in two sets, the row decides", async (t) => {
  const shared = makeScene("1");
  const stash = await openChecker(t, { groups: [[shared, makeScene("2")], [shared, makeScene("3")]] });
  const rows = [...stash.document.querySelectorAll(".duplicate-checker-table tr:not(.separator)")];
  const expected = [["1", "2"], ["1", "2"], ["1", "3"], ["1", "3"]];
  for (const [i, set] of expected.entries()) {
    for (const selector of ['[data-action="review"]', ".dr-thumb"]) {
      await stash.click(rows[i].querySelector(selector));
      assert.deepEqual(shownScenes(stash), set, `row ${i}, ${selector}`);
      assert.ok(view(stash).textContent.includes(`Set ${i < 2 ? 1 : 2} of 2`));
      await close(stash);
    }
  }
});

// --- The button comes and goes with its row ---

const sized = (id, size, path) =>
  makeScene(id, { files: [{ ...makeScene(id).files[0], size, path }] });
// The page lists the largest set first, so in this order.
const inFolders = () => [
  [sized("1", 900, "/data/a/1.mp4"), sized("2", 900, "/data/a/2.mp4"), sized("9", 900, "/data/a/9.mp4")],
  [sized("3", 800, "/data/b/3.mp4"), sized("4", 800, "/data/b/4.mp4")],
  [sized("5", 700, "/data/a/5.mp4"), sized("6", 700, "/data/a/6.mp4")],
  [sized("7", 600, "/data/a/7.mp4"), sized("8", 600, "/data/a/8.mp4")],
];
const chooseFolder = (stash, folder) => stash.act(() => stash.search.setFilter({ folder }));

test("Review survives a refetch, a page change and a folder change", async (t) => {
  const stash = await openChecker(t, { groups: inFolders(), address: "/sceneDuplicateChecker?size=2" });
  const assertRows = (...ids) => {
    assert.deepEqual(stash.rows(), ids);
    for (const id of ids) {
      assert.equal(reviewButtons(stash, id).length, 1, id);
      assert.equal(reviewButton(stash, id).getAttribute("aria-label"), `Review Scene ${id}`);
    }
    const all = stash.document.querySelectorAll('[data-action="review"]');
    assert.equal(all.length, ids.length); // none is left behind
    const cells = [...stash.document.querySelectorAll('[data-action="delete"]')];
    for (const { parentNode } of cells) assert.equal(parentNode.children.length, 3); // no empty places
  };
  const refresh = () => stash.act(() => stash.api.refreshChecker());

  assertRows("1", "2", "9", "3", "4");
  const kept = reviewButton(stash, "1");
  await refresh(); // the same list
  assertRows("1", "2", "9", "3", "4");
  assert.ok(reviewButton(stash, "1") === kept); // so that it can keep the focus
  stash.server.scenes.delete("2"); // of this set, the first row stays and another moves up
  await refresh();
  assertRows("1", "9", "3", "4");
  assert.ok(reviewButton(stash, "1") === kept);
  await stash.setSearch("?size=2&page=2");
  assertRows("5", "6", "7", "8");
  await stash.setSearch("?size=2");
  assertRows("1", "9", "3", "4");
  await chooseFolder(stash, "/data/b");
  assertRows("3", "4");
  await chooseFolder(stash, "/data/a");
  assertRows("1", "9", "5", "6");
  await stash.click(reviewButton(stash, "5"));
  assert.deepEqual(shownScenes(stash), ["5", "6"]);
});

test("the name of Review follows the scene's title", async (t) => {
  const stash = await openChecker(t);
  stash.server.scenes.get("41").title = "Renamed";
  await stash.act(() => stash.api.refreshChecker());
  assert.equal(reviewButton(stash, "41").getAttribute("aria-label"), "Review Renamed");
});

// --- The view follows the page ---

test("the view opens without a search", async (t) => {
  const stash = await openChecker(t);
  const before = searches(stash);
  stash.server.hold("FindDuplicateScenes");
  await stash.click(reviewButton(stash, "43"));
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
  assert.equal(searches(stash), before);
  await close(stash); // nothing changed
  assert.equal(searches(stash), before);
});

test("Next goes through all shown sets, over every page, and no others", async (t) => {
  const stash = await openChecker(t, { groups: inFolders(), address: "/sceneDuplicateChecker?size=1" });
  await chooseFolder(stash, "/data/a");
  assert.deepEqual(stash.rows(), ["1", "2", "9"]);
  await stash.click(reviewButton(stash, "2"));
  const seen = [];
  for (let number = 1; number <= 3; number += 1) {
    assert.ok(view(stash).textContent.includes(`Set ${number} of 3`));
    seen.push(shownScenes(stash));
    assert.equal(button(view(stash), "Next").disabled, number === 3);
    await next(stash);
  }
  assert.deepEqual(seen, [["1", "2", "9"], ["5", "6"], ["7", "8"]]); // not 3 and 4, in /data/b
  await close(stash);

  await stash.setSearch("?size=1&page=3");
  await stash.click(reviewButton(stash, "8"));
  assert.ok(view(stash).textContent.includes("Set 3 of 3"));
});

test("the view keeps its sets when the page's list changes behind it", async (t) => {
  const stash = await openChecker(t, { groups: inFolders() });
  await stash.click(reviewButton(stash, "1"));
  stash.server.scenes.delete("4");
  await stash.act(() => stash.api.refreshChecker()); // as Stash does after a scan
  assert.deepEqual(stash.rows(), ["1", "2", "9", "5", "6", "7", "8"]);
  assert.deepEqual(shownScenes(stash), ["1", "2", "9"]);
  assert.ok(view(stash).textContent.includes("Set 1 of 4"));
  await next(stash); // its set is resolved on arrival
  assert.deepEqual(shownScenes(stash), ["5", "6"]);
  assert.ok(view(stash).textContent.includes("1 resolved"));
});

test("focus returns to the button that opened the view", async (t) => {
  const stash = await openChecker(t);
  for (const [name, opener] of OPENERS) {
    await stash.click(opener(stash, "42"));
    assert.ok(isFocused(stash, view(stash)), name);
    await close(stash);
    assert.ok(isFocused(stash, opener(stash, "42")), name);
  }
});

test("closing works when the row of the button that opened the view is gone", async (t) => {
  const stash = await openChecker(t);
  await stash.click(reviewButton(stash, "42"));
  stash.server.scenes.delete("41");
  await stash.act(() => stash.api.refreshChecker());
  await close(stash);
  assert.equal(stash.views().length, 0);
  assert.deepEqual(stash.rows(), ["43", "44"]);
  await stash.click(reviewButton(stash, "44"));
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
});
