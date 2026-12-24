// When the page's list is out of date: what is ticked then, what is switched off and how the
// Folder row says so. What is inert gets no click here, as in a browser: see fakeStash.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SEARCH,
  sceneAt,
  ALL,
  IN_A,
  IN_B,
  openChecker,
  savedAs,
  folderRows,
  select,
  chosenText,
  statusTexts,
  choose,
  refresh,
  searches,
  assertNothingTicked,
  button,
  clickInRow,
} = require("./support/folderRow.js");

const PREFERRED_CODEC = "Select all but preferred codec";
const REFRESHING = "Refreshing the list...";
const OUT_OF_DATE =
  "The list could not be refreshed and is out of date. Nothing in it can be used until it is refreshed. Try again";
const NOT_CHANGED = "The list could not be refreshed, so the folder was not changed.";

const view = (stash) => stash.views()[0];
const review = (stash, id) => clickInRow(stash, id, "review");
const close = (stash) => stash.click(button(view(stash), "Close"));
const tryAgain = (stash) => stash.click(button(folderRows(stash)[0], "Try again"));
const alertTexts = (stash) =>
  [...folderRows(stash)[0].querySelectorAll('[role="alert"]')].map((note) => note.textContent);
const pageNumber = (stash) => new URLSearchParams(stash.window.location.search).get("page") ?? "1";
const inWindow = (stash) => Array.from(stash.dialogs.delete.props?.selected ?? [], ({ id }) => id);

async function clickInView(stash, id, text) {
  const copy = [...view(stash).querySelectorAll(".dr-copy")].find((each) => each.querySelector(`a[href$="/${id}"]`));
  await stash.click([...copy.querySelectorAll(".dr-strip button")].find((each) => each.textContent === text));
}
async function deleteInView(stash, id) {
  await clickInView(stash, id, "Delete");
  await stash.owner.deleteScenes();
}
// Stash's menu has no items before it was opened once.
async function selectAllButPreferredCodec(stash) {
  await stash.openSelectOptions();
  if (stash.hasSelectOption(PREFERRED_CODEC)) await stash.selectOption(PREFERRED_CODEC);
}

const withThree = (otherSize = 100) => [
  [sceneAt("1", 900, "/d/a/1.mp4"), sceneAt("2", 800, "/d/a/2.mp4"), sceneAt("3", 700, "/d/a/3.mp4")],
  [sceneAt("5", otherSize, "/d/a/5.mp4"), sceneAt("6", otherSize, "/d/a/6.mp4")],
];

const LEVELS = {
  fresh: { ticks: false, rows: false, menu: false, bulk: false },
  refreshing: { ticks: true, rows: false, menu: true, bulk: true },
  outdated: { ticks: true, rows: true, menu: true, bulk: true },
};

// What is switched off, and that nothing else is. `bulk` only counts when something is ticked.
function assertOff(stash, level) {
  const { document } = stash;
  const isOff = (element) => element.closest("[inert]") !== null;
  const all = (selector) => [...document.querySelectorAll(selector)].map(isOff);
  const state = {
    ticks: all('.duplicate-checker-table input[type="checkbox"]'),
    rows: all(".duplicate-checker-table [data-action]"),
    menu: all(".duplicate-checker .dropdown-toggle, .duplicate-checker .dropdown-item"),
    bulk: all(".duplicate-checker .d-flex .btn-danger"),
  };
  for (const [name, found] of Object.entries(state)) {
    if (name !== "bulk") assert.ok(found.length > 0, name);
    assert.ok(found.every((each) => each === LEVELS[level][name]), `${name} when ${level}: ${found}`);
  }
  assert.deepEqual(all(".pagination, .dr-folder, .duplicate-checker form").filter(Boolean), []);
}

// --- Ticks ---

test("a Delete in the view clears every tick at once", async (t) => {
  const address = "/sceneDuplicateChecker?size=1&page=2&selectedCodec=h264";
  const stash = await openChecker(t, { groups: withThree(9000), address });
  assert.deepEqual(stash.rows(), ["1", "2", "3"]);
  await stash.tick("2");
  await stash.tick("3"); // all but the largest
  await review(stash, "1");
  const opened = view(stash);
  const { length } = stash.window.history;
  await clickInView(stash, "1", "Delete");
  assert.deepEqual(stash.ticked(), ["2", "3"]); // nothing has changed yet
  await stash.owner.deleteScenes();
  assert.deepEqual(stash.ticked(), []);
  assert.ok(view(stash) === opened, "the view was drawn anew");
  assert.ok(opened.contains(stash.document.activeElement), "the view lost the focus");
  assert.equal(stash.window.location.search, "?size=1&page=2&selectedCodec=h264");
  assert.equal(stash.window.history.length, length);
  await close(stash);
  assert.deepEqual(stash.rows(), ["2", "3"]);
  assertNothingTicked(stash);
});

test("a Merge in the view clears every tick at once", async (t) => {
  const stash = await openChecker(t, { groups: withThree() });
  await stash.tick("1");
  await stash.tick("5");
  await review(stash, "6");
  await clickInView(stash, "6", "Merge");
  await stash.owner.merge();
  assert.deepEqual(stash.ticked(), []);
});

test("a set that turns out to have fewer copies clears every tick at once", async (t) => {
  const stash = await openChecker(t, { groups: withThree() });
  await stash.tick("2");
  await stash.tick("3");
  await review(stash, "5");
  assert.deepEqual(stash.ticked(), ["2", "3"]);
  stash.server.scenes.delete("1"); // as if someone else did
  await stash.click(button(view(stash), "Previous"));
  assert.deepEqual(stash.ticked(), []);
});

test("looking at sets in the view keeps the ticks", async (t) => {
  const stash = await openChecker(t);
  await stash.tick("3");
  await review(stash, "1");
  await stash.click(button(view(stash), "Next"));
  await close(stash);
  assert.deepEqual(stash.ticked(), ["3"]);
  assertOff(stash, "fresh");
});

test("no tick moves to another page, out of sight", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1&page=2" });
  await stash.tick("3");
  await review(stash, "3");
  await stash.click(button(view(stash), "Previous"));
  await deleteInView(stash, "1");
  await close(stash);
  assert.equal(pageNumber(stash), "2");
  assert.deepEqual(stash.rows(), IN_B);
  assertNothingTicked(stash);
});

test("a list made with other search settings has no ticks, and the page stays", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=1&page=3" });
  await stash.tick("5");
  const { length } = stash.window.history;
  await stash.setSearch("?size=1&distance=4&page=2");
  assert.equal(pageNumber(stash), "2");
  assertNothingTicked(stash);
  assert.equal(stash.window.history.length, length + 1);
});

test("ticks go when a set lost a copy elsewhere, and stay when a set is gone", async (t) => {
  const stash = await openChecker(t, { groups: withThree() });
  await stash.tick("2");
  await stash.tick("3");
  stash.server.scenes.delete("5");
  await refresh(stash);
  assert.deepEqual(stash.ticked(), ["2", "3"]);
  stash.server.scenes.delete("1");
  await refresh(stash);
  assert.deepEqual(stash.rows(), ["2", "3"]);
  assertNothingTicked(stash);
});

test("without the Folder row, closing after a change loads the whole page again", async (t) => {
  const beforeLoad = ({ PluginApi: { patch } }) => {
    const { after } = patch;
    patch.after = (name, change) => name !== "Pagination" && after(name, change);
  };
  const stash = await openChecker(t, { groups: withThree(), beforeLoad });
  const reload = t.mock.method(stash.api, "reloadPage", () => {});
  await stash.tick("2");
  await stash.tick("3");
  await review(stash, "1");
  await close(stash);
  assert.equal(reload.mock.callCount(), 0);
  await review(stash, "1");
  await deleteInView(stash, "1");
  assert.equal(reload.mock.callCount(), 0);
  const before = searches(stash);
  await close(stash);
  assert.equal(reload.mock.callCount(), 1);
  assert.equal(searches(stash), before);
});

// --- Switched off ---

test("during a refresh by Stash, ticks and bulk actions are off, and the rows' buttons work", async (t) => {
  const stash = await openChecker(t);
  await stash.tick("9");
  assertOff(stash, "fresh");
  stash.server.hold(SEARCH);
  await clickInRow(stash, "1", "merge");
  await stash.owner.merge(); // Stash itself keeps the tick
  assertOff(stash, "refreshing");
  assert.deepEqual(statusTexts(stash), [REFRESHING]);
  await stash.tick("3");
  await stash.deleteChecked();
  await selectAllButPreferredCodec(stash);
  assert.deepEqual([stash.ticked(), inWindow(stash)], [["9"], []]);

  await clickInRow(stash, "5", "delete");
  await stash.owner.deleteScenes();
  await review(stash, "3");
  assert.equal(stash.views().length, 1);
  await close(stash);
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["3", "4", "7", "8", "9", "10"]);
  assertOff(stash, "fresh");
  assert.deepEqual(statusTexts(stash), []);
  await stash.tick("3");
  assert.deepEqual(stash.ticked(), ["3"]);
});

test("Stash's menu does not work when it was open at that moment", async (t) => {
  const stash = await openChecker(t);
  await stash.openSelectOptions();
  assert.ok(stash.document.querySelector(".dropdown-menu.show"));
  stash.server.hold(SEARCH);
  await stash.act(() => void stash.api.refreshChecker());
  assertOff(stash, "refreshing");
  await stash.selectOption(PREFERRED_CODEC);
  assert.deepEqual(stash.ticked(), []);
  await stash.release(SEARCH);
  await stash.selectOption(PREFERRED_CODEC);
  assert.deepEqual(stash.ticked(), ["9"]); // the preferred codec is av1, the first one
});

test("rows that are drawn during a refresh have no ticks to use either", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=2" });
  stash.server.hold(SEARCH);
  await stash.act(() => void stash.api.refreshChecker());
  await stash.click([...stash.document.querySelectorAll(".pagination button")][1]); // page 2
  assert.deepEqual(stash.rows(), ["5", "6", "7", "8"]);
  assertOff(stash, "refreshing");
  await stash.tick("5");
  assert.deepEqual(stash.ticked(), []);
  await stash.release(SEARCH);
  assertOff(stash, "fresh");
});

const twoCodecs = () => [
  [sceneAt("1", 900, "/d/a/1.mp4", "h264"), sceneAt("2", 800, "/d/a/2.mp4", "hevc")],
  [sceneAt("5", 100, "/d/a/5.mp4"), sceneAt("6", 100, "/d/a/6.mp4")],
];

// Each way to delete the last copy of the first set with the list as it was.
async function assertLastCopySafe(stash) {
  assertOff(stash, "outdated");
  await selectAllButPreferredCodec(stash);
  await stash.tick("2");
  assertNothingTicked(stash);
  for (const action of ["delete", "merge", "review"]) await clickInRow(stash, "2", action);
  await stash.click(stash.thumbnail("2"));
  assert.ok(stash.dialogs.delete.props === null && stash.dialogs.merge.props === null);
  assert.equal(stash.views().length, 0);
}

test("after a change in the view the list is off until it is refreshed", async (t) => {
  const stash = await openChecker(t, { groups: twoCodecs() });
  await review(stash, "1");
  await deleteInView(stash, "1");
  assert.ok(stash.document.querySelector(".duplicate-checker-table").hasAttribute("inert")); // already
  stash.server.hold(SEARCH);
  await close(stash);
  assert.deepEqual(stash.rows(), ["1", "2", "5", "6"]);
  assert.deepEqual(statusTexts(stash), [REFRESHING]);
  await assertLastCopySafe(stash);
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["5", "6"]);
  assertOff(stash, "fresh");
  assert.deepEqual(statusTexts(stash), []);
});

test("when that refresh fails the list stays off, and Try again asks the server", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t, { groups: twoCodecs() });
  await review(stash, "1");
  await deleteInView(stash, "1");
  stash.server.fail(SEARCH);
  await close(stash);
  assert.deepEqual([alertTexts(stash), statusTexts(stash)], [[OUT_OF_DATE], []]);
  await assertLastCopySafe(stash);

  const before = searches(stash);
  stash.server.hold(SEARCH);
  await tryAgain(stash);
  assert.equal(searches(stash), before + 1);
  assert.deepEqual([alertTexts(stash), statusTexts(stash)], [[], [REFRESHING]]);
  assertOff(stash, "outdated");
  await stash.release(SEARCH);
  assert.deepEqual(alertTexts(stash), [OUT_OF_DATE]);

  stash.server.recover(SEARCH);
  await tryAgain(stash);
  assert.deepEqual([alertTexts(stash), statusTexts(stash)], [[], []]);
  assert.deepEqual(stash.rows(), ["5", "6"]);
  assertOff(stash, "fresh");
});

test("a failed refresh after Stash's own Delete switches everything off", async (t) => {
  const stash = await openChecker(t);
  stash.server.fail(SEARCH);
  await clickInRow(stash, "1", "delete");
  await stash.owner.deleteScenes();
  assert.deepEqual(alertTexts(stash), [OUT_OF_DATE]);
  assertOff(stash, "outdated");
});

test("a failed refresh leaves the list on when nothing was changed", async (t) => {
  const stash = await openChecker(t);
  stash.server.fail(SEARCH);
  await assert.rejects(refresh(stash));
  assert.deepEqual([alertTexts(stash), statusTexts(stash)], [[], []]);
  assertOff(stash, "fresh");
});

test("a folder that waits for the server: nothing outside it can be ticked or deleted", async (t) => {
  const stash = await openChecker(t);
  await stash.mutate("ScenesDestroy", { ids: ["9"] });
  assertOff(stash, "fresh"); // Stash does not ask again after such a change
  stash.server.hold(SEARCH);
  await choose(stash, "/data/b");
  assert.equal(chosenText(stash), "/data/b (1 set)");
  assert.deepEqual(stash.rows(), ALL);
  assertOff(stash, "outdated");
  await stash.tick("1");
  assertNothingTicked(stash);
  await clickInRow(stash, "1", "delete");
  assert.deepEqual(inWindow(stash), []);
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), IN_B);
  assertOff(stash, "fresh");
});

test("a folder chosen during a refresh switches the rest off too", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold(SEARCH);
  await stash.act(() => void stash.api.refreshChecker());
  assertOff(stash, "refreshing");
  await choose(stash, "/data/b");
  assertOff(stash, "outdated");
  await choose(stash, ""); // back to the folder of the list
  assertOff(stash, "refreshing");
  await stash.release(SEARCH);
  assertOff(stash, "fresh");
});

test("a failed folder change switches the list on again, unless something was changed", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  stash.server.fail(SEARCH);
  stash.server.hold(SEARCH);
  await stash.act(() => void stash.api.refreshChecker().catch(() => {}));
  await choose(stash, "/data/b");
  assertOff(stash, "outdated");
  await stash.release(SEARCH);
  assert.deepEqual(alertTexts(stash), [NOT_CHANGED]);
  assertOff(stash, "fresh");

  await stash.mutate("ScenesDestroy", { ids: ["9"] });
  await choose(stash, "/data/b");
  assert.deepEqual(alertTexts(stash), [NOT_CHANGED, OUT_OF_DATE]);
  assertOff(stash, "outdated");
});

test("a folder change that is answered from memory switches nothing off and says nothing", async (t) => {
  const stash = await openChecker(t);
  const seen = [];
  const note = (records) =>
    records.forEach(({ type, addedNodes }) =>
      seen.push(type === "attributes" ? "off" : [...addedNodes].map((node) => node.textContent).join())
    );
  const observer = new stash.window.MutationObserver(note);
  observer.observe(stash.document.body, { attributeFilter: ["inert"], childList: true, subtree: true });
  await choose(stash, "/data/a");
  observer.disconnect();
  assert.deepEqual(stash.rows(), IN_A);
  assert.ok(seen.length > 0);
  assert.ok(seen.every((text) => text !== "off" && !text.includes(REFRESHING)), seen.join("|"));
});

// The page draws the new list a moment after the plugin has passed it on. Within React.act that
// moment does not exist, so this waits without it.
test("the old list is not switched on again before the new one is there", async (t) => {
  const stash = await openChecker(t);
  await stash.mutate("ScenesDestroy", { ids: ["9"] });
  stash.server.hold(SEARCH);
  await choose(stash, "/data/b");
  const table = stash.document.querySelector(".duplicate-checker-table");
  const rowsWhenOn = [];
  table.removeAttribute = function (name) {
    rowsWhenOn.push(stash.rows());
    return stash.window.Element.prototype.removeAttribute.call(this, name);
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  t.after(() => (globalThis.IS_REACT_ACT_ENVIRONMENT = true));
  stash.server.release(SEARCH);
  // On a busy computer that moment can be long.
  for (let waited = 0; rowsWhenOn.length === 0 && waited < 500; waited++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  assert.deepEqual(rowsWhenOn, [IN_B]);
  assertOff(stash, "fresh");
});

test("a reply that was on its way during a change in the view is asked again", async (t) => {
  const stash = await openChecker(t, { groups: withThree() });
  stash.server.hold(SEARCH);
  await stash.act(() => void stash.api.refreshChecker());
  const before = searches(stash);
  await review(stash, "5");
  stash.server.scenes.delete("1"); // elsewhere, so the plugin sees no mutation
  await stash.click(button(view(stash), "Previous"));
  assert.ok(stash.document.querySelector(".duplicate-checker-table").hasAttribute("inert"));
  await stash.release(SEARCH);
  assert.equal(searches(stash), before + 1);
  assert.deepEqual(stash.rows(), ["2", "3", "5", "6"]);
});

test("a search that ends without an answer has failed", async (t) => {
  t.mock.method(console, "error", () => {});
  let isSilent = false;
  const beforeLoad = ({ PluginApi: { libraries, utils } }) => {
    const { ApolloLink, Observable } = libraries.Apollo;
    const client = utils.StashService.getClient();
    const mute = new ApolloLink((operation, forward) =>
      isSilent && operation.operationName === SEARCH ? Observable.of() : forward(operation)
    );
    client.setLink(mute.concat(client.link));
  };
  const stash = await openChecker(t, { beforeLoad });
  await stash.mutate("ScenesDestroy", { ids: ["9"] });
  isSilent = true;
  await stash.act(() => void stash.api.refreshChecker().catch(() => {}));
  assert.deepEqual(alertTexts(stash), [OUT_OF_DATE]);
  assertOff(stash, "outdated");
});

test("a window of Stash that is already open is left alone", async (t) => {
  const stash = await openChecker(t);
  await clickInRow(stash, "1", "delete");
  await stash.mutate("ScenesDestroy", { ids: ["9"] });
  stash.server.hold(SEARCH);
  await stash.act(() => void stash.search.setFilter({ folder: "/data/a" }));
  assertOff(stash, "outdated");
  assert.ok(stash.document.querySelector(".ModalComponent").closest("[inert]") === null);
  await stash.owner.deleteScenes();
  assert.ok(!stash.server.scenes.has("1"));
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["3", "4"]);
});

test("everything is on again when the row goes, also because of an error in it", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  const { folderOptions } = stash.window.DuplicateReviewCore;
  await stash.mutate("ScenesDestroy", { ids: ["9"] });
  stash.server.hold(SEARCH);
  await choose(stash, "/data/b");
  assertOff(stash, "outdated");
  stash.window.DuplicateReviewCore.folderOptions = () => {
    throw new Error("row is broken");
  };
  await stash.act(() => void stash.search.setFilter({ folder: "/data/a" }));
  stash.window.DuplicateReviewCore.folderOptions = folderOptions;
  assert.equal(folderRows(stash).length, 0);
  assert.equal(stash.document.querySelectorAll("[inert]").length, 0);
});

test("a list that is opened again is on", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  stash.server.fail(SEARCH);
  await clickInRow(stash, "1", "delete");
  await stash.owner.deleteScenes();
  assertOff(stash, "outdated");
  stash.server.recover(SEARCH);
  await stash.navigate("/scenes");
  await stash.navigate("/sceneDuplicateChecker");
  assertOff(stash, "fresh");
  assert.deepEqual(alertTexts(stash), []);
});

test("the button that opened the view gets the focus when the list is on again", async (t) => {
  const stash = await openChecker(t);
  const opener = stash.row("1").querySelector('[data-action="review"]');
  await stash.click(opener);
  await stash.press(stash.document.activeElement, "ArrowRight");
  await deleteInView(stash, "3");
  stash.server.hold(SEARCH);
  await close(stash);
  assert.ok(stash.document.activeElement !== opener); // a browser would not allow it
  await stash.release(SEARCH);
  assert.ok(stash.document.activeElement === opener);
});

test("the focus stays where the owner put it meanwhile", async (t) => {
  const stash = await openChecker(t);
  await review(stash, "3");
  await stash.click(button(view(stash), "Next"));
  await deleteInView(stash, "5");
  stash.server.hold(SEARCH);
  await close(stash);
  select(stash).focus();
  await stash.release(SEARCH);
  assert.ok(stash.document.activeElement === select(stash));
});

// --- A change that the view does not see to its end ---

test("a merge that ends after its view went away still counts", async (t) => {
  const stash = await openChecker(t, { groups: withThree() });
  await stash.tick("5");
  await review(stash, "1");
  await clickInView(stash, "1", "Merge");
  stash.server.hold("SceneMerge");
  await stash.owner.merge();
  stash.server.hold("FindScene"); // so that the new view does not find out by itself
  await stash.render({ showFirst: false }); // it opens in the second place
  assert.deepEqual(stash.ticked(), ["5"]);
  const before = searches(stash);
  await stash.release("SceneMerge");
  assert.deepEqual(stash.ticked(), []);
  assert.equal(searches(stash), before + 1);
  assert.deepEqual(stash.rows(), ["5", "6"]);
});

test("a set that cannot be checked after an action counts as changed", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t, { groups: withThree() });
  await stash.tick("2");
  await review(stash, "1");
  await clickInView(stash, "1", "Delete");
  stash.server.loseReply("ScenesDestroy");
  stash.server.fail("FindScene");
  await stash.owner.deleteScenes(); // Stash says that it failed
  assert.deepEqual(stash.ticked(), []);
  await close(stash);
  assert.deepEqual(stash.rows(), ["2", "3", "5", "6"]);
});
