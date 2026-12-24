// The layout of a set: its facts in one table, the paths, and each copy's picture and buttons.
// The comparison itself is in compare.test.js. jsdom knows no sizes; those need a real browser.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./support/fakeStash.js");

const tags = (...names) => names.map((name) => ({ id: name, name }));
const withFile = (id, file, overrides) =>
  makeScene(id, { files: [{ ...makeScene(id).files[0], ...file }], ...overrides });

const two = () => [
  withFile("41", { bit_rate: 8210000, path: "/data/a/one.mp4" }, { tags: tags("Loop", "Fractal") }),
  withFile("42", { bit_rate: 3460000, path: "/data/b/one.mp4" }, { tags: tags("Fractal") }),
];
const three = () => [
  withFile("41", { size: 3000 }),
  withFile("42", { size: 1000 }),
  withFile("43", { size: 2000 }),
];

async function openView(t, group, { id = group[0].id, more = [] } = {}) {
  const stash = createFakeStash({ groups: [group, ...more] });
  t.after(stash.cleanup);
  await stash.render();
  await stash.click(stash.thumbnail(id));
  return stash;
}

const view = (stash) => stash.views()[0];
const copies = (stash) => [...view(stash).querySelectorAll(".dr-stage > article.dr-copy")];
const facts = (stash) => view(stash).querySelector("section.dr-facts");
const table = (stash) => facts(stash).querySelector("table");
const texts = (elements) => [...elements].map((element) => element.textContent);
const cells = (row) => [...row.children];
const rowOf = (stash, label) =>
  [...table(stash).tBodies[0].rows].find((row) =>
    row.querySelector("th").textContent.startsWith(`${label},`)
  );
const pathLines = (stash) => [...facts(stash).querySelectorAll(".dr-paths > li")];
const nameOf = (element) => element.getAttribute("aria-label") ?? element.textContent;
const buttonNames = (scope) => [...scope.querySelectorAll("button")].map(nameOf);
const button = (scope, name) =>
  [...scope.querySelectorAll("button")].find((element) => nameOf(element) === name);

// --- The table ---

test("the facts are one table with A left and B right of the names", async (t) => {
  const stash = await openView(t, two());
  assert.equal(view(stash).querySelectorAll("table").length, 1);
  assert.ok(view(stash).querySelector(".dr-two"));
  assert.ok(!view(stash).querySelector(".dr-many"));
  assert.deepEqual(texts(table(stash).tHead.rows[0].cells), ["Copy A", "Fact", "Copy B"]);
  for (const row of table(stash).tBodies[0].rows) {
    assert.deepEqual(cells(row).map((cell) => cell.tagName), ["TD", "TH", "TD"]);
    assert.equal(cells(row)[1].scope, "row");
  }
  const labels = [...table(stash).tBodies[0].rows].map((row) => cells(row)[1].firstChild.textContent);
  assert.deepEqual(labels, ["Resolution", "Bit rate", "Size", "Duration", "Codec", "Tags"]);
  const [left, , right] = cells(rowOf(stash, "Bit rate"));
  assert.ok(left.textContent.includes("8.21 mbps"));
  assert.equal(right.textContent, "3.46 mbps");
});

test("three copies: names on the left, one column each", async (t) => {
  const stash = await openView(t, three());
  assert.ok(view(stash).querySelector(".dr-many"));
  assert.ok(!view(stash).querySelector(".dr-two"));
  const [corner, ...heads] = table(stash).tHead.rows[0].cells;
  assert.equal(corner.textContent, "");
  assert.deepEqual(texts(heads), ["Copy A", "Copy B", "Copy C"]);
  assert.ok(heads.every((head) => head.tagName === "TH" && head.scope === "col"));
  for (const row of table(stash).tBodies[0].rows) {
    assert.deepEqual(cells(row).map((cell) => cell.tagName), ["TH", "TD", "TD", "TD"]);
  }
});

test("different and equal rows are marked, for screen readers too", async (t) => {
  const stash = await openView(t, two());
  const different = rowOf(stash, "Bit rate");
  const same = rowOf(stash, "Resolution");
  assert.ok(different.classList.contains("dr-different"));
  assert.ok(!same.classList.contains("dr-different"));
  for (const [row, text] of [[different, "Bit rate, different"], [same, "Resolution, same"]]) {
    const header = row.querySelector("th");
    assert.equal(header.textContent, text);
    assert.equal(header.querySelector(".dr-unseen").textContent, text.slice(text.indexOf(",")));
  }
  assert.deepEqual(cells(different).map((cell) => cell.className), ["dr-value-different", "", "dr-value-different"]);
  assert.deepEqual(cells(same).map((cell) => cell.className), ["dr-value-same", "", "dr-value-same"]);
});

test("arrows show the amount", async (t) => {
  const stash = await openView(t, two());
  const [left, , right] = cells(rowOf(stash, "Bit rate"));
  const arrow = left.querySelector(".dr-arrow");
  assert.equal(arrow.textContent, "\u25b2highest 2.4x");
  assert.equal(arrow.querySelector("[aria-hidden]").textContent, "\u25b2");
  assert.ok(left.firstElementChild === arrow, "on the outer side of A's value");
  assert.ok(!right.querySelector(".dr-arrow"));
});

test("with three copies the arrows say highest and lowest", async (t) => {
  const stash = await openView(t, three());
  assert.deepEqual(texts(rowOf(stash, "Size").querySelectorAll("td")), [
    "2.93 KiB \u25b2highest",
    "1000 B \u25bclowest",
    "1.95 KiB",
  ]);
});

test("lists begin with what is not shared, and a copy without any says none", async (t) => {
  const markers = [{ id: "1", title: "Start", seconds: 65, primary_tag: { id: "1", name: "Loop" } }];
  const [first, second] = two();
  const stash = await openView(t, [{ ...first, scene_markers: markers }, second]);
  const [left, , right] = cells(rowOf(stash, "Tags"));
  assert.equal(left.textContent, "+\u00a0Loop, Fractal");
  assert.deepEqual(texts(left.querySelectorAll("b")), ["+\u00a0Loop"]);
  assert.equal(right.textContent, "Fractal");
  const [withMarkers, , without] = cells(rowOf(stash, "Other"));
  assert.equal(withMarkers.title, "Start - 1:05");
  assert.equal(without.textContent, "none");
  assert.equal(without.hasAttribute("title"), false);
});

// --- The paths ---

test("paths are whole, with every file", async (t) => {
  const long = `/data/${"a long folder name/".repeat(20)}one  copy.mp4 `;
  const [first, second] = two();
  first.files[0].path = long;
  second.files.push({ ...second.files[0], id: "extra", path: "/data/<b>x</b>.mkv", width: 640, height: 360, size: 2048 });
  const stash = await openView(t, [first, second]);
  assert.deepEqual(pathLines(stash).map((line) => line.querySelector(".dr-badge").textContent), [
    "Copy A", "Copy B", "Copy B",
  ]);
  assert.deepEqual(pathLines(stash).map((line) => line.querySelector(".dr-path").textContent), [
    long, "/data/b/one.mp4", "/data/<b>x</b>.mkv",
  ]);
  assert.deepEqual(texts(pathLines(stash)[2].querySelectorAll(".dr-file")), [" (file 2: 640x360, 2 KiB)"]);
  assert.equal(facts(stash).querySelectorAll(".dr-file").length, 1);
});

test("the words of a path that differ are marked", async (t) => {
  const stash = await openView(t, two());
  assert.deepEqual(pathLines(stash).map((line) => texts(line.querySelectorAll(".dr-path b"))), [["a"], ["b"]]);
});

// --- The facts area ---

test("the facts area is named and takes the focus, and the arrow keys still change sets", async (t) => {
  const stash = await openView(t, two(), { more: [[makeScene("1"), makeScene("2")], [makeScene("3"), makeScene("4")]] });
  assert.equal(facts(stash).getAttribute("aria-label"), "Compare");
  assert.equal(facts(stash).tabIndex, 0);
  facts(stash).focus();
  for (const key of ["ArrowDown", "ArrowUp"]) {
    const event = await stash.press(facts(stash), key);
    assert.equal(event.defaultPrevented, false); // the browser scrolls
  }
  assert.ok(view(stash).textContent.includes("Set 1 of 3"));
  facts(stash).scrollTop = 40;
  await stash.press(facts(stash), "ArrowRight");
  assert.ok(view(stash).textContent.includes("Set 2 of 3"));
  assert.ok(stash.document.activeElement === facts(stash));
  assert.equal(facts(stash).scrollTop, 0);
  await stash.press(facts(stash), "ArrowRight");
  assert.ok(view(stash).textContent.includes("Set 3 of 3"));
});

test("with three copies, a letter goes to its picture", async (t) => {
  const stash = await openView(t, three());
  const { prototype } = stash.window.Element;
  const shown = [];
  prototype.scrollIntoView = function () {
    shown.push(copies(stash).indexOf(this));
  };
  t.after(() => delete prototype.scrollIntoView);
  for (const letter of ["C", "A"]) await stash.click(button(table(stash), `Copy ${letter}`));
  assert.deepEqual(shown, [2, 0]);
});

test("with two copies the table has no buttons", async (t) => {
  const stash = await openView(t, two());
  assert.deepEqual(buttonNames(facts(stash)), []);
});

// --- Each copy ---

test("buttons are named after their copy, and show only Merge and Delete", async (t) => {
  const stash = await openView(t, two());
  for (const [i, name] of ["copy A, Scene 41", "copy B, Scene 42"].entries()) {
    const copy = copies(stash)[i];
    assert.deepEqual(buttonNames(copy), [
      `Play ${name}`, `Merge the other copies into ${name}`, `Delete ${name}`,
    ]);
    assert.deepEqual(texts(copy.querySelectorAll(".dr-strip button")), ["Merge", "Delete"]);
    assert.equal(copy.querySelector(".dr-strip .dr-badge").textContent, `Copy ${"AB"[i]}`);
    assert.equal(copy.getAttribute("aria-label"), `Copy ${"AB"[i]}, Scene ${41 + i}`);
  }
});

test("Tab goes from Play to Merge, Delete and the title", async (t) => {
  const stash = await openView(t, two());
  assert.equal(copies(stash).length, 2);
  for (const copy of copies(stash)) {
    const stops = [...copy.querySelectorAll("button, a, [tabindex]")];
    assert.ok(stops.every((element) => element.tabIndex === 0));
    assert.deepEqual(stops.map((element) => nameOf(element).split(" ")[0]), ["Play", "Merge", "Delete", "Scene"]);
  }
});

const frame = (copy) => copy.querySelector(".dr-pic > .dr-frame");
const ratio = (copy) => frame(copy).style.getPropertyValue("--dr-ratio");

async function loadImage(stash, copy, naturalWidth, naturalHeight) {
  const image = copy.querySelector("img");
  Object.defineProperties(image, { naturalWidth: { value: naturalWidth }, naturalHeight: { value: naturalHeight } });
  await stash.act(() => void image.dispatchEvent(new stash.window.Event("load")));
}

// jsdom's own media methods only report that they are missing. Playing is in player.test.js.
function silenceMedia(t) {
  const { prototype } = window.HTMLMediaElement;
  for (const name of ["load", "pause", "play"]) t.mock.method(prototype, name, async () => {});
}

test("a picture keeps its own shape", async (t) => {
  const stash = await openView(t, two());
  const [first, second] = copies(stash);
  assert.deepEqual([ratio(first), ratio(second)], ["16 / 9", "16 / 9"]);
  await loadImage(stash, first, 900, 1600);
  assert.deepEqual([ratio(first), ratio(second)], [String(900 / 1600), "16 / 9"]);
  await loadImage(stash, second, 0, 0); // a picture without a size of its own
  assert.equal(ratio(second), "16 / 9");
});

test("playing keeps Merge and Delete in place", async (t) => {
  silenceMedia(t);
  const stash = await openView(t, two());
  const [copy] = copies(stash);
  await loadImage(stash, copy, 900, 1600);
  const strip = copy.querySelector(".dr-strip");
  const before = [...strip.children];
  const shownFrame = frame(copy);

  await stash.click(button(copy, "Play copy A, Scene 41"));
  assert.ok(shownFrame === frame(copy));
  assert.ok(shownFrame.querySelector("video"));
  assert.equal(ratio(copy), String(900 / 1600)); // the video takes the picture's place
  const during = [...strip.children];
  assert.ok(before.every((element, i) => element === during[i]));
  assert.equal(during.length, before.length + 1); // at the outer end
  const back = during.at(-1);
  assert.equal(nameOf(back), "Back to screencaps of copy A, Scene 41");
  assert.equal(back.textContent, "Back to screencaps");

  await stash.click(back);
  assert.ok(!copy.querySelector("video"));
  assert.ok(before.every((element, i) => element === strip.children[i]));
  assert.equal(strip.children.length, before.length);
});

test("that only a cover is shown is said after the title, and not while the video plays", async (t) => {
  silenceMedia(t);
  const stash = await openView(t, two());
  const [copy] = copies(stash);
  const last = () => copy.querySelector(".dr-strip").lastElementChild.textContent;
  assert.equal(last(), "Scene 41");
  await stash.failImage(copy.querySelector("img"));
  assert.equal(last(), "No screencaps generated. Showing the cover.");
  await stash.click(button(copy, "Play copy A, Scene 41"));
  assert.equal(last(), "Back to screencaps");
});

// --- After a copy is gone ---

// What the view says of each copy at every place that names or orders them.
function mapping(stash) {
  const ids = copies(stash).map((copy) => copy.querySelector(".dr-title a").getAttribute("href").match(/\d+$/)[0]);
  const letterOf = (element) => element.querySelector(".dr-badge").textContent;
  return {
    ids,
    strips: copies(stash).map((copy) => letterOf(copy.querySelector(".dr-strip"))),
    names: copies(stash).map((copy) => buttonNames(copy)),
    heads: texts(table(stash).tHead.rows[0].cells).filter((text) => text.startsWith("Copy ")),
    sizes: texts(rowOf(stash, "Size").querySelectorAll("td")).map((text) => text.match(/\d+ B/)[0]),
    paths: pathLines(stash).map((line) => `${letterOf(line)} ${line.querySelector(".dr-path").textContent}`),
  };
}

// The same, as it must be for these scenes. Each has its ID as its size and in its path.
const expected = (...ids) => {
  const letters = ids.map((id, i) => `Copy ${"ABCD"[i]}`);
  return {
    ids,
    strips: letters,
    names: ids.map((id, i) => {
      const name = `copy ${"ABCD"[i]}, Scene ${id}`;
      return [`Play ${name}`, `Merge the other copies into ${name}`, `Delete ${name}`];
    }),
    heads: letters,
    sizes: ids.map((id) => `${id} B`),
    paths: ids.map((id, i) => `${letters[i]} /data/${id}.mp4`),
  };
};

test("when one of four copies is deleted, every letter, column, path and button moves along", async (t) => {
  const own = (id) => withFile(id, { size: Number(id), path: `/data/${id}.mp4` });
  const stash = await openView(t, ["91", "92", "93", "94"].map(own), { more: [["31", "32", "33"].map(own)] });
  const actOn = (text, letter) =>
    stash.click(copies(stash)["ABCD".indexOf(letter)].querySelector(`.dr-strip .btn-${text === "Merge" ? "primary" : "danger"}`));
  // Which scene each button acts on, asked of Stash's own windows.
  async function assertActions(...ids) {
    for (const [i, id] of ids.entries()) {
      await actOn("Merge", "ABCD"[i]);
      assert.deepEqual(Array.from(stash.dialogs.merge.props.scenes, (scene) => scene.id), [id, ...ids.filter((other) => other !== id)]);
      await stash.owner.cancelMerge();
      await actOn("Delete", "ABCD"[i]);
      assert.deepEqual(Array.from(stash.dialogs.delete.props.selected, (scene) => scene.id), [id]);
      await stash.owner.cancelDelete();
    }
  }
  assert.deepEqual(mapping(stash), expected("91", "92", "93", "94"));

  await actOn("Delete", "B");
  await stash.owner.deleteScenes();
  assert.deepEqual(stash.server.deletedFiles, ["f92"]);
  assert.deepEqual(mapping(stash), expected("91", "93", "94"));
  await assertActions("91", "93", "94");

  await stash.click(button(view(stash), "Next"));
  assert.deepEqual(mapping(stash), expected("31", "32", "33"));
  await assertActions("31", "32", "33");

  await actOn("Delete", "A"); // two copies are left, so the table has another form
  await stash.owner.deleteScenes();
  assert.deepEqual(mapping(stash), expected("32", "33"));
  await assertActions("32", "33");
});
