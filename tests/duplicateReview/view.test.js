// The review view: what it shows of a set, keys and focus, refreshing, images and closing.
// Merge and Delete are in actions.test.js, opening it from the page in open.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./support/fakeStash.js");

const sets = () => [
  [makeScene("41"), makeScene("42")],
  [makeScene("43"), makeScene("44")],
  [makeScene("45"), makeScene("46")],
];

async function openChecker(t, options) {
  const stash = createFakeStash({ groups: sets(), ...options });
  t.after(stash.cleanup);
  await stash.render();
  return stash;
}

// Opens the review by a click on the thumbnail of scene `id`. `folder` is the page's filter.
// `prepare(stash)` runs just before the click, so that the page's list is older than that.
async function openView(t, { id = "41", folder = "", prepare = () => {}, ...options } = {}) {
  const stash = await openChecker(t, options);
  if (folder !== "") await stash.act(() => stash.search.setFilter({ folder }));
  await prepare(stash);
  await stash.click(stash.thumbnail(id));
  return stash;
}

const view = (stash) => stash.views()[0];
const cards = (stash) => [...stash.document.querySelectorAll(".dr-view .dr-copy")];
const titleLink = (card) => card.querySelector('a[href*="/scenes/"]');
// The IDs of the copies on screen; empty when the view is closed.
const shownScenes = (stash) =>
  cards(stash).map((card) => titleLink(card).getAttribute("href").match(/\d+$/)[0]);

function button(scope, name) {
  const label = (element) => element.getAttribute("aria-label") ?? element.textContent;
  return [...scope.querySelectorAll("button")].find((element) => label(element) === name);
}

const press = (stash, key, init) => stash.press(stash.document.activeElement, key, init);
const next = (stash) => stash.click(button(view(stash), "Next"));
const previous = (stash) => stash.click(button(view(stash), "Previous"));
const close = (stash) => stash.click(button(view(stash), "Close"));
const requests = (stash, name) => stash.log.filter((entry) => entry.name === name).length;
const assertShows = (stash, text) => assert.ok(view(stash).textContent.includes(text), `${text} in: ${view(stash).textContent}`);
const assertHides = (stash, text) => assert.ok(!view(stash).textContent.includes(text), text);

const ACTIONS = ["Merge", "Delete"];

// By the text on it. Its name also has the copy's letter and title.
const actionButton = (card, text) =>
  [...card.querySelectorAll(".dr-strip button")].find((element) => element.textContent === text);

// True or false when all action buttons of all copies agree, and fails when they do not.
function actionsEnabled(stash) {
  const states = cards(stash).flatMap((card) => ACTIONS.map((name) => !actionButton(card, name).disabled));
  assert.ok(states.length > 0);
  assert.equal(new Set(states).size, 1, `mixed: ${states}`);
  return states[0];
}

test("each copy has exactly the actions Merge and Delete", async (t) => {
  const stash = await openView(t);
  for (const card of cards(stash)) {
    const buttons = [...card.querySelectorAll(".dr-strip button")];
    assert.deepEqual(buttons.map((element) => element.textContent), ["Merge", "Delete"]);
    assert.equal(buttons[0].title, "Merge the other copies into this one");
  }
});

test("shows position, both copies and their file information", async (t) => {
  const [file] = makeScene("41").files;
  const full = makeScene("41", {
    files: [
      { ...file, path: "/data/test/a.mp4", size: 1572864, duration: 3725, bit_rate: 2345678 },
      { ...file, id: "extra", path: "/data/test/other.mp4" },
      { ...file, id: "small", path: "/data/test/small.mp4", size: 2048, width: 640, height: 360 },
    ],
    tags: [{ id: "1", name: "Outdoor" }, { id: "2", name: "Example" }],
    performers: [{ id: "1", name: "Alex", disambiguation: "II" }, { id: "2", name: "Sam" }],
    groups: [{ group: { id: "1", name: "Series" }, scene_index: 1 }],
    scene_markers: [
      { id: "1", title: "Start", seconds: 65, primary_tag: { id: "1", name: "Outdoor" } },
      { id: "2", title: "", seconds: 5, primary_tag: { id: "1", name: "Outdoor" } },
    ],
    galleries: [
      { id: "1", title: "Stills", files: [], folder: null },
      { id: "2", title: "", files: [{ path: "/data/g/pack.zip" }], folder: null },
      { id: "3", title: "", files: [], folder: { path: "/data/g/loose" } },
    ],
    o_counter: 3,
    organized: true,
  });
  const groups = [[full, makeScene("42", { title: "" })], [makeScene("43"), makeScene("44")]];
  const stash = await openView(t, { groups });
  assertShows(stash, "Set 1 of 2");
  assertShows(stash, "0 resolved");

  const [first, second] = cards(stash);
  assert.equal(titleLink(first).textContent, "Scene 41");
  assert.equal(titleLink(first).target, "_blank");
  assert.equal(first.querySelector("img").getAttribute("src"), full.paths.sprite);
  assert.equal(titleLink(second).textContent, "42.mp4");

  // Of the first copy, then of the second one.
  const facts = Object.fromEntries(
    [...view(stash).querySelectorAll(".dr-table tbody tr")].map((row) => {
      const [left, name, right] = row.children;
      return [name.firstChild.textContent, [left.textContent, right.textContent]];
    })
  );
  assert.deepEqual(facts, {
    Resolution: ["1920x1080", "1920x1080"],
    "Bit rate": ["2.35 mbps", "5.00 mbps \u25b2highest 2.1x"],
    Size: ["\u25b2highest 1572.9x 1.5 MiB", "1000 B"],
    Duration: ["\u25b2highest +1:01:35 1:02:05", "0:30"],
    Codec: ["h264", "h264"],
    Tags: ["+\u00a0Outdoor, +\u00a0Example", "none"],
    Performers: ["+\u00a0Alex (II), +\u00a0Sam", "none"],
    Groups: ["+\u00a0Series", "none"],
    Galleries: ["+\u00a0Stills, +\u00a0pack.zip, +\u00a0loose", "none"],
    Other: ["+\u00a02 markers, +\u00a0O count 3, +\u00a03 files, +\u00a0organized", "none"],
  });
  assert.ok(view(stash).querySelector('td[title="Start - 1:05, Outdoor - 0:05"]'));
  const paths = [...view(stash).querySelectorAll(".dr-paths li")].map((line) => line.textContent);
  assert.deepEqual(paths, [
    "Copy A/data/test/a.mp4",
    "Copy A/data/test/other.mp4 (file 2: 1920x1080, 1000 B)",
    "Copy A/data/test/small.mp4 (file 3: 640x360, 2 KiB)",
    "Copy B/data/test/42.mp4",
  ]);
});

test("the title link includes Stash's base path", async (t) => {
  const stash = await openView(t, { basePath: "/stash" });
  assert.equal(titleLink(cards(stash)[0]).getAttribute("href"), "/stash/scenes/41");
});

test("a copy without files or a title is still shown", async (t) => {
  const stash = await openView(t, { groups: [[makeScene("41"), makeScene("42", { files: [], title: "" })]] });
  assert.equal(titleLink(cards(stash)[1]).textContent, "Scene 42");
  assert.match(view(stash).querySelector(".dr-paths li:last-child").textContent, /No file/);
});

test("the sets are in the page's order, the largest first", async (t) => {
  const big = makeScene("43", { files: [{ ...makeScene("43").files[0], size: 9e9 }] });
  const stash = await openView(t, { groups: [[makeScene("41"), makeScene("42")], [big, makeScene("44")]] });
  assert.deepEqual(stash.rows(), ["43", "44", "41", "42"]);
  assertShows(stash, "Set 2 of 2");
});

test("Next and Previous move, and are disabled at the ends", async (t) => {
  const stash = await openView(t);
  const disabled = () => ["Previous", "Next"].map((name) => button(view(stash), name).disabled);
  assert.deepEqual(disabled(), [true, false]);
  await next(stash);
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
  assertShows(stash, "Set 2 of 3");
  assert.deepEqual(disabled(), [false, false]);
  await next(stash);
  assertShows(stash, "Set 3 of 3");
  assert.deepEqual(disabled(), [false, true]);
  await previous(stash);
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
});

// --- Keys and focus ---

test("arrow keys move and Esc closes", async (t) => {
  const stash = await openView(t);
  const event = await press(stash, "ArrowRight");
  assert.equal(event.defaultPrevented, true);
  assertShows(stash, "Set 2 of 3");
  await press(stash, "ArrowLeft");
  assertShows(stash, "Set 1 of 3");
  await press(stash, "ArrowLeft");
  assertShows(stash, "Set 1 of 3");
  await press(stash, "ArrowDown");
  assertShows(stash, "Set 1 of 3");
  await press(stash, "Escape");
  assert.equal(stash.views().length, 0);
});

test("keys are ignored while a window is open, in a text field, or with Ctrl, Alt or Meta", async (t) => {
  const stash = await openView(t);
  const input = view(stash).appendChild(stash.document.createElement("input"));
  const area = view(stash).appendChild(stash.document.createElement("textarea"));
  const ignored = async (target, init) => {
    for (const key of ["ArrowRight", "Escape"]) {
      const event = await stash.press(target, key, init);
      assert.equal(event.defaultPrevented, false);
      assertShows(stash, "Set 1 of 3");
    }
  };
  for (const target of [input, area]) await ignored(target);
  for (const modifier of ["ctrlKey", "altKey", "metaKey"]) await ignored(view(stash), { [modifier]: true });
  stash.document.body.classList.add("modal-open"); // as every Stash window does
  await ignored(view(stash));
  stash.document.body.classList.remove("modal-open");
  await stash.press(view(stash), "ArrowRight");
  assertShows(stash, "Set 2 of 3");
});

test("an arrow key in the view does not reach Stash's navigation bar", async (t) => {
  const stash = await openView(t);
  // React passes the view's events up to the bar's Nav, which moves to the next item.
  const items = [...stash.document.querySelectorAll(".nav-utility")];
  items.forEach((item) => item.setAttribute("data-rb-event-key", "x"));
  items.forEach((item) => item.classList.add("active"));
  button(view(stash), "Next").focus();
  await press(stash, "ArrowRight");
  assertShows(stash, "Set 2 of 3");
  assert.ok(stash.document.activeElement === button(view(stash), "Next"));
});

test("keys do nothing once the view is closed", async (t) => {
  const stash = await openView(t);
  await close(stash);
  const event = await stash.press(stash.document.body, "ArrowRight");
  assert.equal(event.defaultPrevented, false);
});

test("focus moves into the view, and back to the thumbnail on closing", async (t) => {
  const stash = await openView(t);
  assert.ok(stash.document.activeElement === view(stash));
  assert.ok(stash.document.body.classList.contains("dr-open"));
  await close(stash);
  assert.ok(stash.document.activeElement === stash.thumbnail("41").closest(".dr-thumb"));
  assert.ok(!stash.document.body.classList.contains("dr-open"));
});

test("focus stays in the view when the button that has it is disabled", async (t) => {
  const stash = await openView(t, { groups: sets().slice(0, 2) });
  button(view(stash), "Next").focus();
  await next(stash);
  assert.equal(button(view(stash), "Next").disabled, true);
  assert.ok(stash.document.activeElement === view(stash));
});

test("the view and Close have names", async (t) => {
  const stash = await openView(t);
  assert.equal(button(view(stash), "Close").textContent, "X");
  assert.equal(view(stash).getAttribute("aria-label"), "Duplicate Review");
});

const root = (stash) => stash.document.getElementById("root");

test("the page behind the view is out of reach until it closes", async (t) => {
  const stash = await openChecker(t);
  assert.equal(root(stash).hasAttribute("inert"), false);
  await stash.click(stash.thumbnail("41"));
  assert.equal(root(stash).hasAttribute("inert"), true);
  assert.ok(!root(stash).contains(view(stash)));

  let inertOnFocus; // the browser refuses to focus anything inside an inert element
  const thumbnail = stash.thumbnail("41").closest(".dr-thumb");
  thumbnail.addEventListener("focus", () => (inertOnFocus = root(stash).hasAttribute("inert")));
  await close(stash);
  assert.equal(inertOnFocus, false);
  assert.equal(root(stash).hasAttribute("inert"), false);

  await stash.click(stash.thumbnail("41"));
  await stash.navigate("/scenes");
  assert.equal(root(stash).hasAttribute("inert"), false);
});

test("the view works when Stash's root element has another name", async (t) => {
  const stash = await openChecker(t);
  root(stash).id = "other";
  await stash.click(stash.thumbnail("41"));
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  await close(stash);
  assert.equal(stash.views().length, 0);
});

test("opening another thumbnail does nothing while a review is open", async (t) => {
  const stash = await openView(t);
  await next(stash);
  const before = stash.log.length;
  await stash.press(stash.thumbnail("45").closest(".dr-thumb"), "Enter");
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
  assert.equal(stash.log.length, before);
  await close(stash);
  await stash.click(stash.thumbnail("45"));
  assert.deepEqual(shownScenes(stash), ["45", "46"]);
});

// --- Refreshing a set ---

test("a set is refreshed on arrival and actions are disabled until it finishes", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold("FindScene");
  await stash.click(stash.thumbnail("41"));
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  assert.equal(actionsEnabled(stash), false);
  await stash.release("FindScene");
  assert.equal(actionsEnabled(stash), true);

  stash.server.scenes.get("43").title = "Renamed";
  await next(stash);
  assert.equal(titleLink(cards(stash)[0]).textContent, "Renamed");
  assert.equal(actionsEnabled(stash), true);

  stash.server.hold("FindScene"); // also when coming back to a set
  await previous(stash);
  assert.equal(actionsEnabled(stash), false);
  await stash.release("FindScene");
  assert.equal(actionsEnabled(stash), true);
});

test("moving works while a set is being refreshed", async (t) => {
  const stash = await openView(t, { prepare: ({ server }) => server.hold("FindScene") });
  await next(stash);
  assertShows(stash, "Set 2 of 3");
});

test("a set that is down to one copy on arrival is resolved and skipped", async (t) => {
  const stash = await openView(t);
  stash.server.mergeScenes("43", ["44"]);
  await next(stash);
  assert.deepEqual(shownScenes(stash), ["45", "46"]);
  assertShows(stash, "Set 3 of 3");
  assertShows(stash, "1 resolved");
  assert.equal(actionsEnabled(stash), true);
  await previous(stash);
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
});

test("a set that lost a copy but still has two stays, without that copy", async (t) => {
  const groups = [[makeScene("41"), makeScene("42"), makeScene("47")], ...sets().slice(1)];
  const stash = await openView(t, { groups, prepare: ({ server }) => server.scenes.delete("42") });
  assert.deepEqual(shownScenes(stash), ["41", "47"]);
  assertShows(stash, "0 resolved");
  assert.equal(actionsEnabled(stash), true);
});

test("a late reply goes to the set it was asked for", async (t) => {
  const stash = await openView(t, {
    prepare({ server }) {
      server.scenes.delete("42");
      server.hold("FindScene");
    },
  });
  await next(stash);
  assert.equal(actionsEnabled(stash), false);
  await stash.release("FindScene");
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
  assert.equal(actionsEnabled(stash), true);
  assertShows(stash, "1 resolved");
  assert.equal(button(view(stash), "Previous").disabled, true);
});

test("a late reply for another set leaves the current set's actions on", async (t) => {
  let releaseFirst;
  const stash = await openView(t, {
    prepare: ({ server }) => void (releaseFirst = server.hold("FindScene")),
  });
  stash.server.hold("FindScene");
  await next(stash);
  await stash.release("FindScene");
  assert.equal(actionsEnabled(stash), true);
  await stash.act(releaseFirst);
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
  assert.equal(actionsEnabled(stash), true);
});

test("a reply from an earlier visit neither enables the actions nor undoes a newer one", async (t) => {
  let releaseFirst;
  const stash = await openView(t, {
    prepare: ({ server }) => void (releaseFirst = server.hold("FindScene")),
  });
  await next(stash);
  stash.server.hold("FindScene");
  await previous(stash);
  await stash.act(releaseFirst);
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  assert.equal(actionsEnabled(stash), false);
  await stash.release("FindScene");
  assert.equal(actionsEnabled(stash), true);

  releaseFirst = stash.server.hold("FindScene");
  await next(stash);
  stash.server.scenes.delete("44");
  await previous(stash);
  stash.server.hold("FindScene");
  await next(stash);
  await stash.release("FindScene");
  assert.deepEqual(shownScenes(stash), ["45", "46"]);
  await stash.act(releaseFirst);
  assertShows(stash, "1 resolved");
});

test("a failed refresh is reported, keeps the actions off, and is tried again on return", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const stash = await openView(t, { prepare: ({ server }) => server.fail("FindScene", "server is down") });
  assert.equal(logged.mock.callCount(), 1);
  assert.match(logged.mock.calls[0].arguments[0], /^Duplicate Review could not refresh a set/);
  logged.mock.restore();
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  assertShows(stash, "server is down");
  assert.equal(actionsEnabled(stash), false);
  stash.server.recover("FindScene");
  await next(stash);
  assertHides(stash, "server is down");
  assert.equal(actionsEnabled(stash), true);
  await previous(stash);
  assertHides(stash, "server is down");
  assert.equal(actionsEnabled(stash), true);
});

test("an error in the review itself closes the view and leaves the checker working", async (t) => {
  const stash = await openView(t);
  const logged = t.mock.method(console, "error", () => {});
  stash.server.scenes.get("43").files = null;
  await next(stash);
  logged.mock.restore();
  assert.equal(stash.views().length, 0);
  assert.ok(stash.row("41"));
  assert.ok(!stash.document.body.classList.contains("dr-open"));
  assert.equal(root(stash).hasAttribute("inert"), false);
});

// --- Images ---

const NO_SCREENCAPS = "No screencaps generated. Showing the cover.";
const imageUrl = (card) => card.querySelector("img")?.getAttribute("src");

test('a missing screencap shows the cover, labelled "No screencaps generated. Showing the cover."', async (t) => {
  const stash = await openView(t);
  const [first, second] = cards(stash);
  assertHides(stash, NO_SCREENCAPS);
  await stash.failImage(first.querySelector("img"));
  assert.equal(imageUrl(first), makeScene("41").paths.screenshot);
  assert.ok(first.textContent.includes(NO_SCREENCAPS));
  assert.equal(imageUrl(second), makeScene("42").paths.sprite);
  assert.ok(!second.textContent.includes(NO_SCREENCAPS));

  await stash.failImage(first.querySelector("img"));
  assert.ok(!first.querySelector("img"));
  assert.ok(first.textContent.includes("No image available"));
  assert.ok(!first.textContent.includes(NO_SCREENCAPS));
});

test("a copy without image addresses goes straight to what it has", async (t) => {
  const { screenshot } = makeScene("41").paths;
  const groups = [[
    makeScene("41", { paths: { sprite: null, screenshot } }),
    makeScene("42", { paths: { sprite: null, screenshot: null } }),
  ]];
  const [first, second] = cards(await openView(t, { groups }));
  assert.equal(imageUrl(first), screenshot);
  assert.ok(first.textContent.includes(NO_SCREENCAPS));
  assert.ok(second.textContent.includes("No image available"));
});

test("a failed image is not carried over to another set, even for the same scene", async (t) => {
  const shared = makeScene("41");
  const stash = await openView(t, { groups: [[shared, makeScene("42")], [shared, makeScene("44")]] });
  await stash.failImage(cards(stash)[0].querySelector("img"));
  await next(stash);
  assert.deepEqual(shownScenes(stash), ["41", "44"]);
  assert.deepEqual(cards(stash).map(imageUrl), [shared.paths.sprite, makeScene("44").paths.sprite]);
});

test("the next unresolved set's screencaps are loaded ahead", async (t) => {
  const loaded = [];
  const RealImage = window.Image;
  t.after(() => void (window.Image = RealImage));
  window.Image = class {
    set src(url) {
      loaded.push(url);
    }
  };
  const stash = await openView(t);
  const sprites = (...ids) => ids.map((id) => makeScene(id).paths.sprite);
  assert.deepEqual(loaded, sprites("43", "44"));
  await next(stash);
  assert.deepEqual(loaded, sprites("43", "44", "45", "46"));
  await next(stash);
  assert.equal(loaded.length, 4);
});

// --- Without the set, or without Stash's windows ---

test("closing during a refresh changes nothing when the reply arrives", async (t) => {
  const stash = await openView(t, {
    prepare({ server }) {
      server.scenes.delete("42");
      server.hold("FindScene");
    },
  });
  await close(stash);
  const before = stash.log.length;
  await stash.release("FindScene");
  assert.equal(stash.views().length, 0);
  assert.equal(stash.log.length, before);
});

// So that the view cannot find the set of the row.
const forgetSets = (stash) => stash.act(() => stash.search.forget());
const NOT_FOUND = "This set is no longer among the duplicates. Close this view to refresh the list.";

test("a set that is not among the kept ones is reported, and closing refreshes the checker", async (t) => {
  const stash = await openChecker(t);
  stash.server.mergeScenes("41", ["42"]);
  await forgetSets(stash);
  await stash.click(stash.thumbnail("41"));
  assert.equal(view(stash).querySelector('[role="alert"]').textContent, NOT_FOUND);
  assert.deepEqual(shownScenes(stash), []);
  assert.equal(button(view(stash), "Next"), undefined);
  await close(stash);
  assert.deepEqual(stash.rows(), ["43", "44", "45", "46"]);
});

test("Esc closes the view also when the set was not found", async (t) => {
  const stash = await openView(t, { prepare: forgetSets });
  await press(stash, "ArrowRight");
  assertShows(stash, NOT_FOUND);
  await press(stash, "Escape");
  assert.equal(stash.views().length, 0);
});

test("without Stash's windows the sets can be viewed but not changed", async (t) => {
  const stash = await openView(t, {
    beforeLoad: ({ PluginApi }) => delete PluginApi.loadableComponents.SceneMergeDialog,
  });
  assertShows(stash, "merge and delete windows could not be loaded");
  assert.equal(actionsEnabled(stash), false);
  await next(stash);
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
  assert.equal(actionsEnabled(stash), false);
});

// --- Closing ---

test("closing refreshes the checker only if something changed", async (t) => {
  const stash = await openView(t);
  const searches = requests(stash, "FindDuplicateScenes");
  await close(stash);
  assert.equal(requests(stash, "FindDuplicateScenes"), searches);

  await stash.click(stash.thumbnail("41"));
  stash.server.scenes.delete("44");
  await next(stash);
  await close(stash);
  assert.equal(requests(stash, "FindDuplicateScenes"), searches + 1);
  assert.deepEqual(stash.rows(), ["41", "42", "45", "46"]);
});

test("a failed refresh of the checker is logged", async (t) => {
  const stash = await openView(t, { prepare: ({ server }) => server.scenes.delete("42") });
  stash.server.fail("FindDuplicateScenes");
  const logged = t.mock.method(console, "error", () => {});
  await close(stash);
  assert.match(logged.mock.calls[0].arguments[0], /^Duplicate Review could not refresh/);
  assert.equal(stash.views().length, 0);
});

test("leaving the checker page closes the view", async (t) => {
  const stash = await openView(t, { prepare: ({ server }) => server.scenes.delete("42") });
  const searches = requests(stash, "FindDuplicateScenes");
  await stash.navigate("/scenes");
  assert.equal(stash.views().length, 0);
  assert.ok(!stash.document.body.classList.contains("dr-open"));
  assert.equal(requests(stash, "FindDuplicateScenes"), searches); // no checker left to refresh
});

test("when every set is resolved it says so and offers Close", async (t) => {
  const stash = await openView(t, { groups: sets().slice(0, 1), prepare: ({ server }) => server.scenes.delete("42") });
  assert.deepEqual(shownScenes(stash), []);
  assertShows(stash, "Every set is resolved.");
  assertShows(stash, "1 resolved");
  const closeButton = [...view(stash).querySelectorAll("button")].find((b) => b.textContent === "Close");
  await stash.click(closeButton);
  assert.equal(stash.views().length, 0);
});

// --- The page's folder ---

const inFolder = (id, ...paths) => {
  const [file] = makeScene(id).files;
  return makeScene(id, { files: paths.map((path, i) => ({ ...file, id: `f${id}-${i}`, path })) });
};
const LEFT_FOLDER = "Some files of this set are no longer in the chosen folder.";

test("a set whose files left the page's folder says so, stays, and can be changed", async (t) => {
  const groups = [
    [inFolder("1", "/data/a/1.mp4"), inFolder("2", "/data/a/2.mp4", "/data/a/2.mkv")],
    [inFolder("3", "/data/a/3.mp4"), inFolder("4", "/data/a/4.mp4")],
  ];
  const stash = await openView(t, { groups, id: "3", folder: "/data/a" });
  assertHides(stash, LEFT_FOLDER);
  stash.server.scenes.get("2").files[1].path = "/data/b/2.mkv"; // not even its main file
  await previous(stash);
  assert.deepEqual(shownScenes(stash), ["1", "2"]);
  assertShows(stash, LEFT_FOLDER);
  assertShows(stash, "Set 1 of 2");
  assertShows(stash, "0 resolved");
  assert.equal(actionsEnabled(stash), true);
  await stash.click(actionButton(cards(stash)[0], "Delete"));
  await stash.owner.deleteScenes();
  assert.deepEqual(stash.server.deletedFiles, ["f1-0"]);
  assert.deepEqual(shownScenes(stash), ["3", "4"]);
  assertHides(stash, LEFT_FOLDER);
});

test("without subfolders, a file that went one folder down has left the folder", async (t) => {
  const groups = [[inFolder("1", "/data/a/1.mp4"), inFolder("2", "/data/a/2.mp4")]];
  const stash = await openView(t, {
    groups,
    id: "1",
    prepare: async ({ search, server, act }) => {
      await act(() => search.setFilter({ folder: "/data/a", withSubfolders: false }));
      server.scenes.get("2").files[0].path = "/data/a/sub/2.mp4";
    },
  });
  assertShows(stash, LEFT_FOLDER);
});

test("with all folders, a file may move anywhere", async (t) => {
  const stash = await openView(t, {
    prepare: ({ server }) => (server.scenes.get("41").files[0].path = "/data/other/41.mp4"),
  });
  assertShows(stash, "/data/other/41.mp4");
  assertHides(stash, LEFT_FOLDER);
});

test("when every set of a folder is resolved, it says that it was the folder's", async (t) => {
  const stash = await openView(t, {
    folder: "/data/test",
    prepare: ({ server }) => ["42", "44", "46"].forEach((id) => server.scenes.delete(id)),
  });
  assertShows(stash, "Every set in this folder is resolved.");
  assertShows(stash, "3 resolved");
  assertHides(stash, LEFT_FOLDER);
  assert.equal(button(view(stash), "Previous").disabled, true);
  assert.equal(button(view(stash), "Next").disabled, true);
});
