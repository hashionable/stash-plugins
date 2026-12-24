// The fake Stash itself, where later tests lean on it: which rows are ticked, what "Delete
// checked" acts on, when a search goes to the server, and what stays on the page.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./support/fakeStash.js");

const scene = (id, size, codec = "h264") =>
  makeScene(id, { files: [{ ...makeScene(id).files[0], size, video_codec: codec }] });

// The page lists the largest set first: 1 and 2, then 3 and 4, then 5 and 6.
const groups = () => [
  [scene("5", 10), scene("6", 10, "hevc")],
  [scene("1", 3000), scene("2", 3000, "hevc")],
  [scene("3", 200), scene("4", 200)],
];

async function openChecker(t, { search = "", ...options } = {}) {
  const address = `/sceneDuplicateChecker${search}`;
  const stash = createFakeStash({ groups: groups(), address, ...options });
  t.after(stash.cleanup);
  await stash.render();
  return stash;
}

// Without the plugin, which clears ticks of its own accord.
async function openPlainChecker(t, options) {
  t.mock.method(console, "error", () => {}); // it says why it is off
  const beforeLoad = ({ PluginApi }) => delete PluginApi.patch.after;
  return openChecker(t, { beforeLoad, ...options });
}

const checker = (stash) => stash.document.querySelector(".duplicate-checker");
const searches = (stash) =>
  stash.log.filter((entry) => entry.name === "FindDuplicateScenes").map((entry) => entry.variables);
const button = (scope, text) =>
  [...scope.querySelectorAll("button")].find((element) => element.textContent === text);
const rowButton = (stash, id, action) => stash.row(id).querySelector(`[data-action="${action}"]`);
async function selectAllButPreferredCodec(stash) {
  await stash.openSelectOptions();
  await stash.selectOption("Select all but preferred codec");
}
const idsOf = (scenes) => Array.from(scenes, ({ id }) => id);

// --- Layout ---

test("the page has Stash's structure, with the largest set first", async (t) => {
  const stash = await openChecker(t, { search: "?size=2" });
  assert.deepEqual(stash.rows(), ["1", "2", "3", "4"]);

  const parts = [...checker(stash).children].map((element) => element.className);
  assert.deepEqual(parts.slice(-3), ["d-flex mt-2 mb-2", "table-responsive", "d-flex mt-2 mb-2"]);
  const lists = [...checker(stash).querySelectorAll(".d-flex")];
  assert.ok(lists.every((list) => /^3 sets of duplicates found\./.test(list.textContent)));
  assert.ok(lists.every((list) => list.querySelector(".pagination")));

  const rows = [...checker(stash).querySelectorAll("tbody tr")].map((row) => row.className);
  assert.deepEqual(rows, ["duplicate-group", "", "separator", "duplicate-group", ""]);
  const buttons = stash.row("3").lastElementChild.querySelectorAll(":scope > button"); // not the plugin's
  assert.deepEqual(
    [...buttons].map((element) => [element.dataset.action, element.matches("button.edit-button")]),
    [["delete", true], ["merge", true]]
  );
  assert.equal(stash.row("3").querySelector(".scene-path").textContent, "/data/test/3.mp4");
});

test("one page of sets has no pagination", async (t) => {
  const stash = await openChecker(t);
  assert.equal(stash.rows().length, 6);
  assert.equal(checker(stash).querySelectorAll(".pagination").length, 0);
});

// --- Ticks ---

test("bulk delete acts on every ticked scene in the current reply, on any page", async (t) => {
  const stash = await openChecker(t, { search: "?size=1" });
  await stash.tick("1");
  await stash.setSearch("?size=1&page=2"); // by the address, which leaves the ticks alone
  await stash.tick("4");
  assert.deepEqual(stash.ticked(), ["1", "4"]);

  // Someone else removes scene 4. Its tick stays, but it is not in the next reply.
  stash.server.scenes.delete("4");
  await stash.act(() => stash.client.refetchQueries({ include: ["FindDuplicateScenes"] }));
  assert.deepEqual(stash.rows(), ["5", "6"]);
  assert.deepEqual(stash.ticked(), ["1", "4"]);

  await stash.deleteChecked();
  assert.deepEqual(idsOf(stash.dialogs.delete.props.selected), ["1"]);
  await stash.owner.deleteScenes();
  assert.deepEqual(stash.server.deletedFiles, ["f1"]);
  assert.deepEqual(stash.ticked(), []);
  await assert.rejects(stash.deleteChecked(), /nothing is ticked/);
});

test("ticks survive a refetch", async (t) => {
  const stash = await openChecker(t);
  const row = stash.row("2");
  await stash.tick("2");
  stash.server.hold("FindDuplicateScenes");
  await stash.act(() => void stash.client.refetchQueries({ include: ["FindDuplicateScenes"] }));
  assert.deepEqual(stash.ticked(), ["2"]); // the list stays while the request is on its way
  await stash.release("FindDuplicateScenes");
  assert.equal(searches(stash).length, 2);
  assert.deepEqual(stash.ticked(), ["2"]);
  assert.ok(stash.row("2") === row, "the row was drawn again");
  assert.equal(row.querySelector("input").checked, true);
});

test("cancelling the delete of ticked rows clears the ticks", async (t) => {
  const stash = await openChecker(t);
  await stash.tick("1");
  await stash.deleteChecked();
  await stash.owner.cancelDelete();
  assert.deepEqual(stash.ticked(), []);
  assert.deepEqual(stash.server.deletedFiles, []);
});

test("a row at another place after a refetch is a new row", async (t) => {
  const stash = await openChecker(t);
  const [first, last] = [stash.row("1"), stash.row("5")];
  stash.server.scenes.delete("4");
  await stash.act(() => stash.client.refetchQueries({ include: ["FindDuplicateScenes"] }));
  assert.deepEqual(stash.rows(), ["1", "2", "5", "6"]);
  assert.ok(stash.row("1") === first);
  assert.ok(stash.row("5") !== last);
});

test("onChangePage goes to the page and clears ticks", async (t) => {
  const stash = await openChecker(t, { search: "?size=1&distance=4" });
  await stash.tick("1");
  await stash.click(button(checker(stash), "2"));
  assert.deepEqual(stash.rows(), ["3", "4"]);
  assert.deepEqual(stash.ticked(), []);
  assert.equal(button(checker(stash), "Delete checked"), undefined);
  assert.equal(stash.window.location.search, "?size=1&distance=4&page=2");
  await stash.click(button(checker(stash), "1"));
  assert.equal(stash.window.location.search, "?size=1&distance=4");
  assert.equal(searches(stash).length, 1); // a page is not a search
});

test("select all but preferred codec ticks the rows of this page only", async (t) => {
  const stash = await openChecker(t, { search: "?size=2&selectedCodec=hevc" });
  await selectAllButPreferredCodec(stash);
  assert.deepEqual(stash.ticked(), ["1"]); // the set of 3 and 4 has no hevc to keep

  // A codec that is not in the reply is replaced by the first one that is.
  await stash.setSearch("?selectedCodec=av1");
  await selectAllButPreferredCodec(stash);
  assert.deepEqual(stash.ticked(), ["2", "6"]);
});

test("select all but preferred codec replaces earlier ticks, also those on another page", async (t) => {
  const stash = await openChecker(t, { search: "?size=1&selectedCodec=hevc" });
  await stash.tick("2");
  await stash.setSearch("?size=1&selectedCodec=hevc&page=3");
  await stash.tick("6");
  assert.deepEqual(stash.ticked(), ["2", "6"]);
  await selectAllButPreferredCodec(stash);
  assert.deepEqual(stash.ticked(), ["5"]);
});

// --- Searches ---

test("a second search with other variables unmounts the list until it answers", async (t) => {
  const stash = await openPlainChecker(t);
  assert.deepEqual(searches(stash), [{ distance: 0, duration_diff: 1 }]);
  await stash.tick("3");
  stash.server.hold("FindDuplicateScenes");
  await stash.setSearch("?distance=4&durationDiff=-1");
  assert.equal(searches(stash).length, 2);
  assert.deepEqual(searches(stash)[1], { distance: 4, duration_diff: -1 });
  assert.ok(checker(stash) === null);
  await stash.release("FindDuplicateScenes");
  assert.equal(stash.rows().length, 6);
  assert.deepEqual(stash.ticked(), ["3"]); // the page itself was never away, so it still knows
});

test("a failed search shows only Stash's error, and a failed refetch leaves the list", async (t) => {
  const stash = await openChecker(t);
  stash.server.fail("FindDuplicateScenes");
  await assert.rejects(stash.act(() => stash.api.refreshChecker()), /FindDuplicateScenes failed/);
  assert.equal(stash.rows().length, 6);
  await stash.click(rowButton(stash, "3", "delete"));
  await stash.owner.deleteScenes();
  assert.equal(stash.rows().length, 6); // out of date, as in Stash
  await stash.setSearch("?distance=4");
  assert.ok(checker(stash) === null);
  assert.match(stash.document.body.textContent, /Error searching for duplicates\./);
});

test("the same search twice at once is one request, unless the caller says otherwise", async (t) => {
  const stash = await openChecker(t);
  const query = stash.window.PluginApi.GQL.FindDuplicateScenesDocument;
  const variables = { distance: 9, duration_diff: 1 };
  const search = (context) => stash.client.query({ query, variables, context, fetchPolicy: "no-cache" });
  await Promise.all([search(), search()]);
  assert.equal(searches(stash).length, 2);
  await Promise.all([search(), search({ queryDeduplication: false })]);
  assert.equal(searches(stash).length, 4);
});

test("leaving the page forgets the ticks and ends its search", async (t) => {
  const stash = await openChecker(t);
  await stash.tick("1");
  await stash.navigate("/scenes");
  assert.deepEqual(stash.ticked(), []);
  const warned = t.mock.method(console, "warn", () => {});
  await stash.act(() => stash.api.refreshChecker());
  assert.equal(warned.mock.callCount(), 1); // Apollo knows no such query now
  assert.equal(searches(stash).length, 1);
});

test("a reply that is still held at cleanup does not reach the next fake Stash", async (t) => {
  const old = createFakeStash({ groups: groups() });
  await old.render();
  old.server.hold("FindDuplicateScenes");
  await old.setSearch("?distance=4");
  await old.cleanup();

  const stash = await openChecker(t, { groups: groups().slice(1, 2) });
  await stash.act(() => old.server.release("FindDuplicateScenes"));
  assert.deepEqual(stash.rows(), ["1", "2"]);
  assert.deepEqual(old.ticked(), []);
});

// --- Stash's own windows, opened from the page ---

test("Delete in a row acts on that scene, then searches again", async (t) => {
  const stash = await openChecker(t);
  await stash.click(rowButton(stash, "3", "delete"));
  await stash.owner.cancelDelete();
  assert.equal(searches(stash).length, 1);

  await stash.tick("1");
  await stash.click(rowButton(stash, "3", "delete"));
  assert.deepEqual(idsOf(stash.dialogs.delete.props.selected), ["3"]);
  await stash.owner.deleteScenes();
  assert.ok(stash.dialogs.delete.props === null);
  assert.equal(searches(stash).length, 2);
  assert.deepEqual(stash.rows(), ["1", "2", "5", "6"]);
  assert.deepEqual(stash.ticked(), []);
});

test("Merge in a row takes the ticked copies of its set, or else all others", async (t) => {
  const three = () => [[scene("1", 3), scene("2", 2), scene("3", 1)], [scene("4", 1), scene("5", 1)]];
  const stash = await openPlainChecker(t, { groups: three() });
  await stash.tick("4"); // of another set, so it does not count
  await stash.click(rowButton(stash, "2", "merge"));
  assert.deepEqual(idsOf(stash.dialogs.merge.props.scenes), ["2", "1", "3"]);
  await stash.owner.cancelMerge();
  assert.equal(searches(stash).length, 1);

  await stash.tick("3");
  await stash.click(rowButton(stash, "2", "merge"));
  assert.deepEqual(stash.dialogs.merge.props.scenes.map(({ title }) => title), ["Scene 2", "Scene 3"]);
  await stash.owner.merge();
  assert.equal(searches(stash).length, 2);
  assert.deepEqual(stash.rows(), ["1", "2", "4", "5"]);
  assert.deepEqual(stash.ticked(), ["3", "4"]); // Stash clears no ticks after a merge
});

// --- Patches ---

test("patch.after gets the arguments and the result", async (t) => {
  const calls = [];
  const stash = await openChecker(t, {
    search: "?size=2",
    beforeLoad({ PluginApi: { patch, React } }) {
      patch.before("Pagination", (props, ...rest) => [{ ...props, isPatched: true }, ...rest]);
      patch.after("Pagination", (...args) => {
        calls.push(args);
        return React.createElement("i", { className: "first" }, args.at(-1));
      });
      patch.after("Pagination", (...args) => React.createElement("b", null, args.at(-1)));
    },
  });
  assert.equal(checker(stash).querySelectorAll(".d-flex > b > .first > .pagination").length, 2);
  const [props] = calls[0];
  assert.deepEqual(Object.keys(props).sort(), [
    "currentPage", "isPatched", "itemsPerPage", "metadataByline", "onChangePage", "totalItems",
  ]);
  assert.deepEqual([props.itemsPerPage, props.currentPage, props.totalItems], [2, 1, 3]);

  calls.length = 0;
  await stash.setSearch("?size=20"); // one page: the patch still runs, with null
  assert.ok(calls.length > 0 && calls.every((args) => args.at(-1) === null));
});
