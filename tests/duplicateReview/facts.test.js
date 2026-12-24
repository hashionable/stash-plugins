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
const pathLines = (stash) => [...facts(stash).querySelectorAll(".dr-paths > li")]; // one for each copy
const pathsIn = (line) => texts(line.querySelectorAll(".dr-path"));
const nameOf = (element) => element.getAttribute("aria-label") ?? element.textContent;
const buttonNames = (scope) => [...scope.querySelectorAll("button")].map(nameOf);
const button = (scope, name) =>
  [...scope.querySelectorAll("button")].find((element) => nameOf(element) === name);

// --- The table ---

for (const [group, layout, letters] of [
  [two(), "dr-two", "AB"],
  [three(), "dr-many", "ABC"],
]) {
  test(`${letters.length} copies: one table, the names on the left and one column each`, async (t) => {
    const stash = await openView(t, group);
    assert.equal(view(stash).querySelectorAll("table").length, 1);
    assert.deepEqual(["dr-two", "dr-many"].filter((name) => view(stash).querySelector(`.${name}`)), [layout]);
    const [corner, ...heads] = table(stash).tHead.rows[0].cells;
    assert.equal(corner.textContent, "");
    assert.deepEqual(texts(heads), [...letters].map((letter) => `Copy ${letter}`));
    assert.ok(heads.every((head) => head.tagName === "TH" && head.scope === "col"));
    for (const row of table(stash).tBodies[0].rows) {
      assert.deepEqual(cells(row).map((cell) => cell.tagName), ["TH", ...heads.map(() => "TD")]);
      assert.equal(cells(row)[0].scope, "row");
    }
  });
}

test("the values are plain text, with nothing emphasised", async (t) => {
  const [first, second] = two();
  first.files.push({ ...first.files[0], id: "extra", path: "/data/c/two.mp4" });
  const stash = await openView(t, [first, second]);
  assert.equal(facts(stash).querySelectorAll("b, strong, em, u").length, 0);
  assert.ok([...facts(stash).querySelectorAll("tbody td")].every((cell) => cell.className === ""));
  assert.deepEqual(texts(rowOf(stash, "Files").querySelectorAll("td")), ["2\u00a0\u25b2highest", "1"]);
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
});

test("an arrow marks the higher value of two, and nothing the lower one", async (t) => {
  const stash = await openView(t, two());
  const [, first, second] = cells(rowOf(stash, "Bit rate"));
  assert.deepEqual([first, second].map((cell) => cell.textContent), ["8.21 mbps\u00a0\u25b2highest", "3.46 mbps"]);
  assert.equal(first.querySelector(".dr-arrow [aria-hidden]").textContent, "\u25b2");
});

test("with three copies only the highest value has an arrow", async (t) => {
  const stash = await openView(t, three());
  assert.deepEqual(texts(rowOf(stash, "Size").querySelectorAll("td")), [
    "2.93 KiB\u00a0\u25b2highest",
    "1000 B",
    "1.95 KiB",
  ]);
});

test("lists begin with what is not shared, and a copy without any says none", async (t) => {
  const markers = [{ id: "1", title: "Start", seconds: 65, primary_tag: { id: "1", name: "Loop" } }];
  const [first, second] = two();
  const stash = await openView(t, [{ ...first, scene_markers: markers }, second]);
  const [, left, right] = cells(rowOf(stash, "Tags"));
  assert.equal(left.textContent, "+\u00a0Loop, Fractal");
  assert.equal(right.textContent, "Fractal");
  const [, withMarkers, without] = cells(rowOf(stash, "Other"));
  assert.equal(withMarkers.textContent, "1 marker"); // a plus would read as one more
  assert.equal(withMarkers.title, "Start - 1:05");
  assert.equal(without.textContent, "none");
  assert.equal(without.hasAttribute("title"), false);
});

// --- The paths ---

test("paths are whole and plain, with every file below its copy's one letter", async (t) => {
  const long = `/data/${"a long folder name/".repeat(20)}one  copy.mp4 `;
  const [first, second] = two();
  first.files[0].path = long;
  second.files.push({ ...second.files[0], id: "extra", path: "/data/<b>x</b>.mkv", width: 640, height: 360, size: 2048 });
  const stash = await openView(t, [first, second]);
  assert.deepEqual(pathLines(stash).map((line) => texts(line.querySelectorAll(".dr-badge"))), [["Copy A"], ["Copy B"]]);
  assert.deepEqual(pathLines(stash).map(pathsIn), [[long], ["/data/b/one.mp4", "/data/<b>x</b>.mkv"]]);
  assert.equal(pathLines(stash)[1].textContent, "Copy B/data/b/one.mp4/data/<b>x</b>.mkv"); // and no more
  assert.equal(facts(stash).querySelectorAll(".dr-path *").length, 0);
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

test("a letter in the table goes to its picture", async (t) => {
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
    const title = copy.querySelector(".dr-pic > .dr-frame + .dr-title"); // right below its picture
    assert.equal(title.textContent, `Scene ${41 + i}`);
  }
});

test("Tab goes from Play to the title, Merge and Delete", async (t) => {
  const stash = await openView(t, two());
  assert.equal(copies(stash).length, 2);
  for (const copy of copies(stash)) {
    const stops = [...copy.querySelectorAll("button, a, [tabindex]")];
    assert.ok(stops.every((element) => element.tabIndex === 0));
    assert.deepEqual(stops.map((element) => nameOf(element).split(" ")[0]), ["Play", "Scene", "Merge", "Delete"]);
  }
});

const frame = (copy) => copy.querySelector(".dr-pic > .dr-frame");
const ratio = (copy) => copy.querySelector(".dr-pic").style.getPropertyValue("--dr-ratio");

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

test("that only a cover is shown is said after the buttons, and not while the video plays", async (t) => {
  silenceMedia(t);
  const stash = await openView(t, two());
  const [copy] = copies(stash);
  const last = () => copy.querySelector(".dr-strip").lastElementChild.textContent;
  assert.equal(last(), "Delete");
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
    paths: pathLines(stash).map((line) => `${letterOf(line)} ${pathsIn(line)}`),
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

  await actOn("Delete", "A"); // two copies are left, so the pictures have another form
  await stash.owner.deleteScenes();
  assert.deepEqual(mapping(stash), expected("32", "33"));
  await assertActions("32", "33");
});
