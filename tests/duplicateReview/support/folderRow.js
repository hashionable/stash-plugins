// For the tests of the Folder row: the sets, and the row's parts and the page around it.
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./fakeStash.js");

const SEARCH = "FindDuplicateScenes";

const sceneAt = (id, size, path, codec = "h264") =>
  makeScene(id, { files: [{ ...makeScene(id).files[0], size, path, video_codec: codec }] });

// The page lists the largest set first, so in this order.
const groups = () => [
  [sceneAt("1", 900, "/data/a/1.mp4"), sceneAt("2", 900, "/data/a/2.mp4", "hevc")],
  [sceneAt("3", 800, "/data/a/sub/3.mp4"), sceneAt("4", 800, "/data/a/sub/4.mp4")],
  [sceneAt("5", 700, "/data/b/5.mp4"), sceneAt("6", 700, "/data/b/6.mp4", "hevc")],
  [sceneAt("7", 600, "/data/a/7.mp4"), sceneAt("8", 600, "/data/b/8.mp4")],
  [sceneAt("9", 500, "/data/c/9.mp4", "vp9"), sceneAt("10", 500, "/data/c/10.mp4", "av1")],
];
const ALL = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
const IN_A = ["1", "2", "3", "4"];
const IN_B = ["5", "6"];

function openStash(t, options) {
  const stash = createFakeStash({ groups: groups(), ...options });
  t.after(stash.cleanup);
  return stash;
}

async function openChecker(t, options) {
  const stash = openStash(t, options);
  await stash.render();
  return stash;
}

// As the owner left it in an earlier visit.
const savedAs = (folder, subfolders = "yes") => ({ localStorage }) => {
  localStorage.setItem("duplicateReview.folder", folder);
  localStorage.setItem("duplicateReview.subfolders", subfolders);
};

const folderRows = (stash) => [...stash.document.querySelectorAll('[role="group"][aria-label="Filter by folder"]')];
const select = (stash) => folderRows(stash)[0].querySelector("select");
const checkbox = (stash) => folderRows(stash)[0].querySelector('input[type="checkbox"]');
const chosenText = (stash) => select(stash).selectedOptions[0].textContent;
const statusTexts = (stash) =>
  [...folderRows(stash)[0].querySelectorAll('[role="status"] > *')].map((note) => note.textContent);

const choose = (stash, folder) => stash.select(select(stash), folder);
const toggle = (stash) => stash.click(checkbox(stash));
const refresh = (stash) => stash.act(() => stash.api.refreshChecker());
const searches = (stash) => stash.log.filter(({ name }) => name === SEARCH).length;
const saved = (stash) => ({ ...stash.api.loadFilter() });
const bulkDelete = (stash) => stash.document.querySelector(".duplicate-checker .d-flex .btn-danger");

function assertNothingTicked(stash) {
  assert.deepEqual(stash.ticked(), []);
  assert.equal(bulkDelete(stash), null);
}

function button(scope, name) {
  const label = (element) => element.getAttribute("aria-label") ?? element.textContent;
  return [...scope.querySelectorAll("button")].find((element) => label(element) === name);
}

const clickInRow = (stash, id, action) => stash.click(stash.row(id).querySelector(`[data-action="${action}"]`));

module.exports = {
  SEARCH,
  sceneAt,
  groups,
  ALL,
  IN_A,
  IN_B,
  openStash,
  openChecker,
  savedAs,
  folderRows,
  select,
  checkbox,
  chosenText,
  statusTexts,
  choose,
  toggle,
  refresh,
  searches,
  saved,
  assertNothingTicked,
  button,
  clickInRow,
};
