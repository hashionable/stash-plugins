// What a choice in the Folder row does to the page's list, its pages and its ticks.
// `stash.ticked()` tells which scenes the page holds as ticked. The checkboxes on the screen do
// not: they can differ from it after "select all but preferred codec".
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SEARCH,
  groups,
  ALL,
  IN_A,
  IN_B,
  openChecker,
  savedAs,
  select,
  checkbox,
  chosenText,
  choose,
  toggle,
  refresh,
  searches,
  saved,
  assertNothingTicked,
  button,
  clickInRow,
} = require("./support/folderRow.js");

const pageNumber = (stash) => new URLSearchParams(stash.window.location.search).get("page") ?? "1";
const countText = (stash) => stash.document.querySelector(".duplicate-checker h6").textContent;
const pageButtons = (stash) =>
  [...stash.document.querySelector(".pagination")?.querySelectorAll("button") ?? []].map((each) => each.textContent);

test("choosing a folder filters rows, Stash's count and the pages, and is remembered", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1" });
  assert.deepEqual(pageButtons(stash), ["1", "2", "3", "4", "5"]);
  await choose(stash, "/data/a");
  assert.deepEqual(stash.rows(), ["1", "2"]);
  assert.equal(countText(stash), "2 sets of duplicates found.");
  assert.deepEqual(pageButtons(stash), ["1", "2"]);
  assert.equal(chosenText(stash), "/data/a (2 sets)");
  assert.equal(searches(stash), 1);

  await stash.navigate("/scenes");
  await stash.navigate("/sceneDuplicateChecker");
  assert.deepEqual(stash.rows(), IN_A);
  assert.equal(chosenText(stash), "/data/a (2 sets)");
  assert.deepEqual(saved(stash), { folder: "/data/a", withSubfolders: true });
  await choose(stash, "");
  assert.deepEqual(stash.rows(), ALL);
});

test("a folder change goes to page 1 and clears every tick", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1&page=3" });
  await stash.tick("5");
  assert.deepEqual(stash.ticked(), ["5"]);
  await choose(stash, "/data/a");
  assert.equal(pageNumber(stash), "1");
  assert.deepEqual(stash.rows(), ["1", "2"]);
  assertNothingTicked(stash);
  await choose(stash, "");
  assertNothingTicked(stash);
});

test("the checkbox goes to page 1 and clears every tick", async (t) => {
  const address = "/sceneDuplicateChecker?size=1&page=2";
  const stash = await openChecker(t, { address, beforeLoad: savedAs("/data/a") });
  await stash.tick("3");
  await toggle(stash);
  assert.equal(pageNumber(stash), "1");
  assert.deepEqual(stash.rows(), ["1", "2"]);
  assertNothingTicked(stash);
  await toggle(stash);
  assertNothingTicked(stash);
});

test("the fallback goes to page 1 and clears every tick", async (t) => {
  const stash = await openChecker(t, { beforeLoad: savedAs("/data/b") });
  assert.deepEqual(stash.rows(), IN_B);
  await stash.tick("5");
  await stash.tick("6");
  stash.server.scenes.delete("5"); // as if someone else did
  await refresh(stash);
  assert.deepEqual(stash.rows(), ["1", "2", "3", "4", "7", "8", "9", "10"]);
  assertNothingTicked(stash);
  assert.equal(stash.search.getState().needsReset, false);
  await choose(stash, "/data/a");
  await choose(stash, "");
  assertNothingTicked(stash);
});

test("the fallback on opening goes to page 1", async (t) => {
  const address = "/sceneDuplicateChecker?size=1&page=3";
  const stash = await openChecker(t, { address, beforeLoad: savedAs("/data/gone") });
  assert.equal(pageNumber(stash), "1");
  assert.deepEqual(stash.rows(), ["1", "2"]);
});

// The list then comes from the server, which can take seconds. The old one stays until then,
// and nothing new can be ticked in it: see listState.test.js. A tick that is there goes in any case.
test("a tick that is there when a waiting folder change is answered does not stay", async (t) => {
  const stash = await openChecker(t);
  await stash.tick("5");
  await stash.mutate("ScenesDestroy", { ids: ["9"] }); // so that the kept reply is out of date
  stash.server.hold(SEARCH);
  await stash.act(() => void stash.search.setFilter({ folder: "/data/a" })); // not through the row
  assert.deepEqual(stash.rows(), ALL);
  assert.deepEqual(stash.ticked(), ["5"]);
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), IN_A);
  assertNothingTicked(stash);
});

test("a refresh without a change of the filter keeps the page and the ticks", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1" });
  await choose(stash, "/data/a");
  await stash.setSearch("?size=1&page=2");
  await stash.tick("3");
  await refresh(stash);
  assert.equal(pageNumber(stash), "2");
  assert.deepEqual(stash.ticked(), ["3"]);
});

test("Delete checked after a folder change can only delete rows in the list", async (t) => {
  const stash = await openChecker(t);
  await stash.tick("5");
  await stash.tick("7");
  await choose(stash, "/data/a");
  await stash.tick("1");
  await stash.deleteChecked();
  assert.deepEqual(stash.dialogs.delete.props.selected.map(({ id }) => id), ["1"]);
  await stash.owner.deleteScenes();
  assert.deepEqual([...stash.server.scenes.keys()], ALL.filter((id) => id !== "1"));
  assert.deepEqual(stash.server.deletedFiles, ["f1"]);
});

test("select all but preferred codec ticks only rows of the folder", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?selectedCodec=h264" });
  async function selectOthers() {
    await stash.openSelectOptions();
    await stash.selectOption("Select all but preferred codec");
  }
  await selectOthers();
  assert.deepEqual(stash.ticked(), ["2", "6"]);
  await choose(stash, "/data/a");
  assertNothingTicked(stash);
  await selectOthers();
  assert.deepEqual(stash.ticked(), ["2"]);
});

test("past the last page goes to the last page", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=2&page=3" });
  assert.deepEqual(stash.rows(), ["9", "10"]);
  await clickInRow(stash, "9", "delete");
  await stash.owner.deleteScenes();
  assert.equal(pageNumber(stash), "2");
  assert.deepEqual(stash.rows(), ["5", "6", "7", "8"]);
});

// --- The browser's Back button, to a page that is not there any more ---

test("Back after a folder change goes to a page that exists, and then leaves", async (t) => {
  const stash = await openChecker(t, { address: "/scenes" });
  await stash.navigate("/sceneDuplicateChecker?size=1&selectedCodec=h264&page=3");
  await choose(stash, "/data/b"); // one page
  const { length } = stash.window.history;
  await stash.goBack();
  assert.deepEqual(stash.rows(), IN_B);
  assert.equal(stash.window.location.search, "?size=1&selectedCodec=h264");
  assert.equal(stash.window.history.length, length);
  await stash.goBack();
  assert.equal(stash.window.location.pathname, "/scenes");
});

test("Back goes to the last page when there are more", async (t) => {
  const stash = await openChecker(t, { address: "/scenes" });
  await stash.navigate("/sceneDuplicateChecker?size=1&page=5");
  await choose(stash, "/data/a");
  await stash.goBack();
  assert.equal(stash.window.location.search, "?size=1&page=2");
  assert.deepEqual(stash.rows(), ["3", "4"]);
  await stash.goBack();
  assert.equal(stash.window.location.pathname, "/scenes");
});

test("an address with a page that is too high is corrected in its place", async (t) => {
  const { length } = document.defaultView.history;
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=2&page=9" });
  assert.equal(stash.window.location.search, "?size=2&page=3");
  assert.deepEqual(stash.rows(), ["9", "10"]);
  assert.equal(stash.window.history.length, length);
});

test("Back to a page that is not there clears every tick", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1&page=3" });
  await choose(stash, "/data/b");
  await stash.tick("5");
  await stash.goBack();
  assert.deepEqual(stash.rows(), IN_B);
  assertNothingTicked(stash);
});

// Stash itself keeps the ticks when the search settings change.
test("Back to other search settings leaves no tick for a row that they do not find", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1&page=5" });
  await stash.setSearch("?size=1&distance=4");
  await stash.tick("1");
  stash.server.scenes.delete("2"); // as if the earlier settings do not find this set
  await stash.goBack();
  assert.equal(pageNumber(stash), "4");
  assert.deepEqual(stash.rows(), ["9", "10"]);
  assertNothingTicked(stash);
});

test("a page reached by Back that empties later leads to the last page, without ticks", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1&page=5" });
  await stash.setSearch("?size=1");
  await stash.goBack();
  await stash.tick("9");
  stash.server.scenes.delete("10");
  await refresh(stash);
  assert.equal(pageNumber(stash), "4");
  assertNothingTicked(stash);
});

test("the page stays when the list is empty", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?page=3", groups: [] });
  assert.equal(pageNumber(stash), "3");
});

test("the select keeps the focus after a choice", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1&page=2" });
  const chosen = select(stash);
  chosen.focus();
  await choose(stash, "/data/a");
  assert.ok(select(stash) === chosen);
  assert.ok(stash.document.activeElement === chosen);
  checkbox(stash).focus();
  await toggle(stash);
  assert.ok(stash.document.activeElement === checkbox(stash));
});
