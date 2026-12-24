// The folder filter in front of Stash's search: what the page gets, what is asked from the
// server, and what is remembered.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./support/fakeStash.js");

const SEARCH = "FindDuplicateScenes";

const sceneAt = (id, size, path) =>
  makeScene(id, { files: [{ ...makeScene(id).files[0], size, path }] });

// The page lists the largest set first, so in this order.
const groups = () => [
  [sceneAt("1", 900, "/data/a/1.mp4"), sceneAt("2", 900, "/data/a/2.mp4")],
  [sceneAt("3", 800, "/data/a/sub/3.mp4"), sceneAt("4", 800, "/data/a/sub/4.mp4")],
  [sceneAt("5", 700, "/data/b/5.mp4"), sceneAt("6", 700, "/data/b/6.mp4")],
  [sceneAt("7", 600, "/data/a/7.mp4"), sceneAt("8", 600, "/data/b/8.mp4")],
];
const ALL = ["1", "2", "3", "4", "5", "6", "7", "8"];
const IN_A = ["1", "2", "3", "4"];
const IN_B = ["5", "6"];

function open(t, options) {
  const stash = createFakeStash({ groups: groups(), ...options });
  t.after(stash.cleanup);
  return stash;
}

// `folder` is chosen before the page searches for the first time.
async function openChecker(t, { folder = "", ...options } = {}) {
  const stash = open(t, options);
  if (folder !== "") await stash.search.setFilter({ folder });
  await stash.render();
  return stash;
}

const choose = (stash, change) => stash.act(() => stash.search.setFilter(change));
// Without waiting for the reply, which may be held.
const chooseNow = (stash, change) => stash.act(() => void stash.search.setFilter(change));
const searches = (stash) => stash.log.filter(({ name }) => name === SEARCH).length;
const ids = (sets) => Array.from(sets ?? []).flatMap((scenes) => Array.from(scenes, ({ id }) => id));
const saved = (stash) => ({ ...stash.api.loadFilter() });
const folderNow = (stash) => stash.search.getState().filter.folder;
const refresh = (stash) => stash.act(() => stash.api.refreshChecker());
// Without waiting for the reply. A reset ends every search that is still running with an error, also
// that of a page that was just left, unless Apollo has ended it by then. So either may fail or not.
const startRefresh = (stash) => stash.act(() => void stash.api.refreshChecker().catch(() => {}));
const startReset = (stash) => stash.act(() => void stash.client.resetStore().catch(() => {}));
// So quickly that Apollo has not ended the old page's search yet.
function leaveAndReturn(stash) {
  const { search } = stash.window.location;
  stash.navigateNow("/scenes");
  stash.navigateNow(`/sceneDuplicateChecker${search}`);
}
const checker = (stash) => stash.document.querySelector(".duplicate-checker");
const countText = (stash) => checker(stash).querySelector("h6").textContent;

async function deleteScene(stash, id) {
  await stash.click(stash.row(id).querySelector('[data-action="delete"]'));
  await stash.owner.deleteScenes();
}

// Another search through the same client, which Apollo does not join to a running one.
function searchApart(stash, distance = 0) {
  return stash.client.query({
    query: stash.window.PluginApi.GQL.FindDuplicateScenesDocument,
    variables: { duration_diff: 1, distance }, // the page has them in the other order
    fetchPolicy: "no-cache",
    context: { queryDeduplication: false },
  });
}

// Starts a search apart that is answered now and arrives when the returned function is
// called. Searches started after it are not held up.
async function startLateSearch(stash) {
  const letGo = stash.server.hold(SEARCH);
  let reply;
  await stash.act(() => void (reply = searchApart(stash)));
  stash.server.hold(SEARCH);
  stash.server.release(SEARCH);
  return () => {
    letGo();
    return stash.act(() => reply);
  };
}

function assertFellBack(stash, folder) {
  assert.deepEqual(saved(stash), { folder: "", withSubfolders: true });
  const { filter, emptied, needsReset } = stash.search.getState();
  assert.deepEqual([filter.folder, emptied, needsReset], ["", folder, false]); // the row did it
}

// The filter is back at the one that the list on the page was made with.
function assertChangeFailed(stash, folder, rows) {
  assert.deepEqual(stash.rows(), rows);
  assert.deepEqual(saved(stash), { folder, withSubfolders: true });
  assert.deepEqual({ ...stash.search.getState().filter }, { folder, withSubfolders: true });
  assert.equal(stash.search.getState().changeFailed, true);
}

// Collects every list that the page draws from now on, also those in between.
function watchRows(stash) {
  const seen = [];
  const observer = new stash.window.MutationObserver(() => seen.push(stash.rows().join()));
  observer.observe(stash.document.querySelector(".duplicate-checker-table"), { childList: true, subtree: true });
  return seen;
}

function assertStayed(stash, folder) {
  assert.equal(saved(stash).folder, folder);
  const { filter, emptied, needsReset } = stash.search.getState();
  assert.deepEqual([filter.folder, emptied, needsReset], [folder, null, false]);
}

// --- What the page gets ---

test("the page only gets the sets inside the folder, on the first search too", async (t) => {
  const stash = await openChecker(t, { folder: "/data/a" });
  assert.deepEqual(stash.rows(), IN_A);
  assert.equal(countText(stash), "2 sets of duplicates found.");
  assert.equal(searches(stash), 1);
  assert.deepEqual(ids(stash.search.getState().sets), ALL);
  assert.deepEqual(ids(stash.search.shownSets()), IN_A);
  assertStayed(stash, "/data/a");

  await choose(stash, { withSubfolders: false });
  assert.deepEqual(stash.rows(), ["1", "2"]);
  assert.deepEqual(saved(stash), { folder: "/data/a", withSubfolders: false });
});

test("the kept sets are in the page's order", async (t) => {
  const stash = await openChecker(t, { groups: groups().reverse() });
  assert.deepEqual(stash.rows(), ALL);
  assert.deepEqual(ids(stash.search.getState().sets), ALL);
});

test("a saved folder is applied from the first search", async (t) => {
  const beforeLoad = ({ localStorage }) => localStorage.setItem("duplicateReview.folder", "/data/a");
  const stash = await openChecker(t, { beforeLoad });
  assert.deepEqual(stash.rows(), IN_A);
  assertStayed(stash, "/data/a");
});

test("a saved folder with a slash at the end works", async (t) => {
  const stash = await openChecker(t, { folder: "/data/a/" });
  assert.deepEqual(stash.rows(), IN_A);
  assertStayed(stash, "/data/a/");
});

// --- Changing the folder ---

test("changing the folder sends no request", async (t) => {
  const stash = await openChecker(t);
  for (const [folder, rows] of [["/data/a", IN_A], ["/data/b", IN_B], ["", ALL]]) {
    await choose(stash, { folder });
    assert.deepEqual(stash.rows(), rows);
    assert.equal(saved(stash).folder, folder);
  }
  assert.equal(searches(stash), 1);
});

test("two changes at once end with the last one", async (t) => {
  const stash = await openChecker(t);
  await stash.act(() => {
    stash.search.setFilter({ folder: "/data/b" });
    return stash.search.setFilter({ folder: "/data/a", withSubfolders: false });
  });
  assert.deepEqual(stash.rows(), ["1", "2"]);
  assert.equal(searches(stash), 1);
});

test("a folder without sets shows an empty list and stays", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data", withSubfolders: false });
  assert.deepEqual(stash.rows(), []);
  assertStayed(stash, "/data");
});

test("tells its listeners about changes, until they leave", async (t) => {
  const stash = await openChecker(t);
  const before = stash.search.getState();
  assert.equal(stash.search.getState(), before); // the same object, as React needs
  const seen = [];
  const unsubscribe = stash.search.subscribe(() => seen.push(folderNow(stash)));
  await choose(stash, { folder: "/data/a" });
  assert.deepEqual(seen, ["/data/a"]);
  unsubscribe();
  await choose(stash, { folder: "/data/b" });
  assert.equal(seen.length, 1);
});

// --- Only a folder change is answered from memory ---

test("after a delete the list comes from the server", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  await deleteScene(stash, "1");
  assert.equal(searches(stash), 2);
  assert.deepEqual(stash.rows(), ["3", "4"]);
  await choose(stash, { folder: "" });
  assert.equal(searches(stash), 2);
  assert.deepEqual(stash.rows(), ["3", "4", "5", "6", "7", "8"]);
});

test("a refresh by Stash after a scan goes to the server", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  stash.server.scenes.delete("1");
  await stash.act(() => stash.client.resetStore());
  assert.equal(searches(stash), 2);
  assert.deepEqual(stash.rows(), ["3", "4"]);
});

test("a folder change during the search after a delete never brings back deleted scenes", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await chooseNow(stash, { folder: "/data/b" });
  await chooseNow(stash, { folder: "" });
  assert.deepEqual(stash.rows(), IN_A); // Stash's old list, until the reply
  assert.equal(searches(stash), 2); // Apollo joined the changes to the running search
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["3", "4", "5", "6", "7", "8"]);
  assert.equal(searches(stash), 2);
});

test("a folder change that joined a running search leaves the next search to the server", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await chooseNow(stash, { folder: "/data/a" });
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["3", "4"]);
  stash.server.scenes.delete("7");
  await refresh(stash);
  assert.equal(searches(stash), 3);
  assert.deepEqual(ids(stash.search.getState().sets), ["3", "4", "5", "6"]);
});

test("a folder change during a search that Apollo does not join asks the server", async (t) => {
  const stash = await openChecker(t);
  const letArrive = await startLateSearch(stash);
  stash.server.scenes.delete("1");
  await choose(stash, { folder: "/data/a" });
  assert.equal(searches(stash), 3);
  assert.deepEqual(stash.rows(), ["3", "4"]);
  await letArrive();
  assert.deepEqual(stash.rows(), ["3", "4"]);
});

test("a folder change before the first reply filters that reply", async (t) => {
  const stash = open(t);
  stash.server.hold(SEARCH);
  await stash.render();
  await chooseNow(stash, { folder: "/data/b" });
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), IN_B);
  assert.equal(searches(stash), 1);
});

test("a folder change during a search with other settings filters its reply", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold(SEARCH);
  await stash.setSearch("?distance=4");
  await chooseNow(stash, { folder: "/data/b" });
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), IN_B);
  assert.equal(searches(stash), 2);
});

test("a reply found with other settings never answers the page", async (t) => {
  const stash = await openChecker(t);
  await stash.act(() => searchApart(stash, 4));
  await choose(stash, { folder: "/data/a" });
  assert.equal(searches(stash), 3);
  assert.deepEqual(stash.rows(), IN_A);
});

test("a late reply to an older search does not replace the kept one", async (t) => {
  const stash = await openChecker(t);
  const letArrive = await startLateSearch(stash);
  stash.server.scenes.delete("1"); // not by a mutation here, so nobody knows
  await refresh(stash);
  const fresh = ["3", "4", "5", "6", "7", "8"];
  assert.deepEqual(ids(stash.search.getState().sets), fresh);

  const { data } = await letArrive();
  assert.deepEqual(ids(data.findDuplicateScenes), ALL); // so it was out of date
  assert.deepEqual(ids(stash.search.getState().sets), fresh);
  await choose(stash, { folder: "/data/a" });
  assert.deepEqual(stash.rows(), ["3", "4"]);
  assert.equal(searches(stash), 3); // the first, the late one, and the refresh
});

test("a late reply does not empty the folder", async (t) => {
  const stash = await openChecker(t);
  stash.server.scenes.delete("5");
  const letArrive = await startLateSearch(stash); // answered without a set in /data/b
  stash.server.scenes.set("5", groups()[2][0]);
  await refresh(stash);
  await choose(stash, { folder: "/data/b" });
  await letArrive();
  assert.deepEqual(stash.rows(), IN_B);
  assertStayed(stash, "/data/b");
});

// --- A reply from before the last delete or merge ---

test("a second delete during the search after the first never comes back", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await deleteScene(stash, "5");
  assert.equal(searches(stash), 2); // Apollo joined the second refresh to the first
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["3", "4", "7", "8"]);
  assert.deepEqual(ids(stash.search.getState().sets), ["3", "4", "7", "8"]);
  assert.equal(searches(stash), 3);
});

test("a merge during the search after a delete never comes back", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await stash.click(stash.row("5").querySelector('[data-action="merge"]'));
  await stash.owner.merge();
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["3", "4", "7", "8"]);
  assert.equal(searches(stash), 3);
});

for (const [outcome, prepare] of [
  ["finished", () => {}],
  ["lost its reply", ({ server }) => server.loseReply("ScenesDestroy")],
]) {
  test(`a search asked before a mutation ${outcome} is asked again, once`, async (t) => {
    const stash = await openChecker(t);
    prepare(stash);
    const letArrive = await startLateSearch(stash);
    await stash.mutate("ScenesDestroy", { ids: ["5"] }).catch(() => {});
    assert.equal(searches(stash), 2);
    const { data } = await letArrive();
    assert.deepEqual(ids(data.findDuplicateScenes), ["1", "2", "3", "4", "7", "8"]);
    assert.equal(searches(stash), 3);
  });
}

test("a search asked after a mutation's reply is not asked again when the mutation closes", async (t) => {
  const { Observable } = require("@apollo/client");
  let close;
  const beforeLoad = ({ PluginApi }) => {
    const client = PluginApi.utils.StashService.getClient();
    const closeLate = new PluginApi.libraries.Apollo.ApolloLink((operation, forward) =>
      operation.operationName !== "ScenesDestroy"
        ? forward(operation)
        : new Observable((observer) => {
            close = () => observer.complete();
            const running = forward(operation).subscribe({ next: (reply) => observer.next(reply) });
            return () => running.unsubscribe();
          })
    );
    client.setLink(closeLate.concat(client.link));
  };
  const stash = await openChecker(t, { beforeLoad });
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await stash.act(close);
  await stash.release(SEARCH);
  assert.equal(searches(stash), 2);
  assert.deepEqual(stash.rows(), ["3", "4", "5", "6", "7", "8"]);
});

test("a search is asked again as long as mutations finish meanwhile", async (t) => {
  const stash = await openChecker(t);
  const seen = [];
  stash.search.subscribe(() => seen.push(ids(stash.search.getState().sets).join()));
  const others = () => [...new Set(seen)].filter((each) => each !== ALL.join());
  let letGo = stash.server.hold(SEARCH);
  await stash.act(() => void stash.client.refetchQueries({ include: [SEARCH] }));
  for (const id of ["1", "3"]) {
    await stash.mutate("ScenesDestroy", { ids: [id] });
    const letNextGo = stash.server.hold(SEARCH);
    await stash.act(letGo);
    letGo = letNextGo;
  }
  assert.equal(searches(stash), 4);
  assert.deepEqual(stash.rows(), ALL);
  await stash.release(SEARCH);
  assert.equal(searches(stash), 4);
  assert.deepEqual(stash.rows(), ["5", "6", "7", "8"]);
  assert.deepEqual(others(), ["5,6,7,8"]); // the replies in between were not kept
});

test("a reply from before a delete does not leave the folder", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/b" });
  stash.server.scenes.delete("5");
  const letArrive = await startLateSearch(stash); // answered without a set in /data/b
  stash.server.scenes.set("5", groups()[2][0]);
  await stash.mutate("ScenesDestroy", { ids: ["1"] });
  await letArrive();
  assertStayed(stash, "/data/b");
});

test("when the repeated search fails, the page hears of it", async (t) => {
  const stash = await openChecker(t);
  const letArrive = await startLateSearch(stash);
  await stash.mutate("ScenesDestroy", { ids: ["1"] });
  stash.server.fail(SEARCH, "server is down");
  await assert.rejects(letArrive(), /server is down/);
  assert.equal(searches(stash), 3);
  assert.deepEqual(ids(stash.search.getState().sets), ALL);
});

test("a folder change after a mutation asks the server until a newer reply is there", async (t) => {
  const stash = await openChecker(t);
  await stash.mutate("ScenesDestroy", { ids: ["1"] });
  await choose(stash, { folder: "/data/a" });
  assert.equal(searches(stash), 2);
  assert.deepEqual(stash.rows(), ["3", "4"]);
  await choose(stash, { folder: "/data/b" });
  assert.equal(searches(stash), 2);
  assert.deepEqual(stash.rows(), IN_B);
});

test("leaving the page during such a search sends nothing more", async (t) => {
  const stash = await openChecker(t);
  const letArrive = await startLateSearch(stash); // not the page's own, which ends with the page
  await stash.mutate("ScenesDestroy", { ids: ["1"] });
  await stash.navigate("/scenes");
  assert.equal(await letArrive(), undefined);
  assert.equal(searches(stash), 2);
  assert.equal(stash.search.getState().sets, null);
});

test("ending a search also ends the one that was sent in its place", async (t) => {
  const stash = await openChecker(t);
  const nextTimers = () => stash.act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  const letGo = stash.server.hold(SEARCH);
  const query = stash.window.PluginApi.GQL.FindDuplicateScenesDocument;
  const variables = { distance: 9, duration_diff: 1 };
  const watched = stash.client.watchQuery({ query, variables, fetchPolicy: "no-cache" }).subscribe(() => {});
  await stash.mutate("ScenesDestroy", { ids: ["1"] });
  stash.server.hold(SEARCH);
  await stash.act(letGo);
  assert.equal(searches(stash), 3);

  watched.unsubscribe();
  await nextTimers(); // Apollo ends its own request in one timer, and the link's in the next
  await nextTimers();
  await stash.mutate("ScenesDestroy", { ids: ["3"] }); // would have it asked once more
  await stash.release(SEARCH);
  assert.equal(searches(stash), 3);
  assert.deepEqual(ids(stash.search.getState().sets), ALL);
});

// --- The folder is empty ---

test("an emptied folder falls back to all folders: on opening", async (t) => {
  const stash = await openChecker(t, { folder: "/data/gone" });
  assert.deepEqual(stash.rows(), ALL);
  assertFellBack(stash, "/data/gone");
  await choose(stash, { folder: "/data/a" });
  assertStayed(stash, "/data/a");
});

test("an emptied folder falls back to all folders: after a delete", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/b" });
  await deleteScene(stash, "5");
  assert.deepEqual(stash.rows(), ["1", "2", "3", "4", "7", "8"]);
  assertFellBack(stash, "/data/b");
});

test("an emptied folder falls back to all folders: chosen while the search was running", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold(SEARCH);
  await deleteScene(stash, "5");
  await chooseNow(stash, { folder: "/data/b" });
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["1", "2", "3", "4", "7", "8"]);
  assertFellBack(stash, "/data/b");
});

test("a list that the owner emptied with the checkbox does not jump when a search ends", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data" });
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await chooseNow(stash, { withSubfolders: false }); // no set is directly in /data
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), []);
  assertStayed(stash, "/data");
  await choose(stash, { withSubfolders: true });
  assert.deepEqual(stash.rows(), ["3", "4", "5", "6", "7", "8"]);
});

test("other search settings keep an empty folder", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/b" });
  stash.server.scenes.delete("5"); // as if the other settings do not find this set
  await stash.setSearch("?distance=4");
  assert.deepEqual(stash.rows(), []);
  assertStayed(stash, "/data/b");
  await refresh(stash); // the list was empty before this search too
  assertStayed(stash, "/data/b");
});

// --- A search that fails ---

test("a failed search keeps the folder and shows Stash's error", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  stash.server.fail(SEARCH);
  await stash.setSearch("?distance=4");
  assert.ok(checker(stash) === null);
  assert.match(stash.document.body.textContent, /Error searching for duplicates\./);
  assertStayed(stash, "/data/a");
  assert.deepEqual(ids(stash.search.getState().sets), ALL);

  // Never the kept reply for these settings, which are not the ones it was found with.
  const logged = t.mock.method(console, "error", () => {});
  await choose(stash, { folder: "/data/b" });
  assert.equal(logged.mock.callCount(), 1);
  assert.equal(folderNow(stash), "/data/a");
  assert.equal(searches(stash), 3);
  assert.ok(checker(stash) === null);
  stash.server.recover(SEARCH);
  await choose(stash, { folder: "/data/a" });
  assert.deepEqual(stash.rows(), IN_A);
});

test("a reply with GraphQL errors is a failed search", async (t) => {
  const { Observable } = require("@apollo/client");
  const errors = [{ message: "no phashes" }];
  let isBroken = false;
  const beforeLoad = ({ PluginApi }) => {
    const client = PluginApi.utils.StashService.getClient();
    const { ApolloLink } = PluginApi.libraries.Apollo;
    const breakReply = new ApolloLink((operation, forward) =>
      isBroken ? Observable.of({ data: { findDuplicateScenes: [] }, errors }) : forward(operation)
    );
    client.setLink(breakReply.concat(client.link));
  };
  const stash = await openChecker(t, { beforeLoad });
  await choose(stash, { folder: "/data/a" });
  isBroken = true;
  await assert.rejects(refresh(stash), /no phashes/);
  assertStayed(stash, "/data/a");
  assert.deepEqual(stash.rows(), IN_A);
  assert.deepEqual(ids(stash.search.getState().sets), ALL);
  t.mock.method(console, "error", () => {});
  await choose(stash, { folder: "/data/b" });
  assertChangeFailed(stash, "/data/a", IN_A);
});

test("after a failed search, a folder change asks the server again", async (t) => {
  const stash = await openChecker(t);
  stash.server.fail(SEARCH);
  await deleteScene(stash, "1");
  assert.deepEqual(stash.rows(), ALL); // out of date, as in Stash
  stash.server.recover(SEARCH);
  await choose(stash, { folder: "/data/a" });
  assert.equal(searches(stash), 3);
  assert.deepEqual(stash.rows(), ["3", "4"]);
});

test("a folder change after a failed refresh never brings back the deleted scene", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  const seen = watchRows(stash);
  stash.server.fail(SEARCH);
  await deleteScene(stash, "1");
  seen.length = 0; // Stash itself leaves the list as it was, with scene 1 in it
  await choose(stash, { folder: "/data/a" });
  assert.equal(searches(stash), 3);
  assert.deepEqual(seen, []); // no other list was drawn
  assertChangeFailed(stash, "", ALL);

  stash.server.recover(SEARCH);
  await choose(stash, { folder: "/data/a" });
  assert.deepEqual(stash.rows(), ["3", "4"]);
  assertStayed(stash, "/data/a");
  assert.equal(stash.search.getState().changeFailed, false);
});

test("a deleted scene of another folder does not appear after a failed refresh", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  await stash.mutate("ScenesDestroy", { ids: ["5"] });
  stash.server.fail(SEARCH, "server is down");
  await assert.rejects(refresh(stash), /server is down/);
  await choose(stash, { folder: "/data/b" });
  assertChangeFailed(stash, "/data/a", IN_A);
  assert.equal(logged.mock.callCount(), 1);
  assert.match(logged.mock.calls[0].arguments[1].message, /server is down/);
});

test("a folder change goes back when the running search fails", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  stash.server.fail(SEARCH);
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await chooseNow(stash, { folder: "/data/b" });
  assert.equal(folderNow(stash), "/data/b");
  await stash.release(SEARCH);
  assert.equal(searches(stash), 2);
  assertChangeFailed(stash, "/data/a", IN_A);

  stash.server.recover(SEARCH);
  await refresh(stash);
  assert.deepEqual(stash.rows(), ["3", "4"]);
  assert.equal(stash.search.getState().changeFailed, false);
});

test("two quick changes that both fail end at the folder of the list", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  await stash.mutate("ScenesDestroy", { ids: ["1"] });
  stash.server.fail(SEARCH);
  stash.server.hold(SEARCH);
  await chooseNow(stash, { folder: "/data/b" });
  await chooseNow(stash, { folder: "/data", withSubfolders: false });
  await stash.release(SEARCH);
  assertChangeFailed(stash, "/data/a", IN_A);

  stash.server.hold(SEARCH);
  await chooseNow(stash, { folder: "/data/b" });
  assert.equal(stash.search.getState().changeFailed, false); // a new try
  await stash.release(SEARCH);
  assertChangeFailed(stash, "/data/a", IN_A);
});

// Apollo then ends the wait of the folder change early, and without an error.
test("a folder change goes back also when a refresh by Stash took over its search", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  await stash.mutate("ScenesDestroy", { ids: ["5"] });
  stash.server.fail(SEARCH);
  stash.server.hold(SEARCH);
  await stash.click(stash.row("1").querySelector('[data-action="delete"]')); // the list is off later
  await chooseNow(stash, { folder: "/data/b" });
  await stash.owner.deleteScenes();
  await stash.release(SEARCH);
  assertChangeFailed(stash, "/data/a", IN_A);
});

test("a folder change survives Stash's refresh after a scan", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await chooseNow(stash, { folder: "/data/a" });
  await stash.act(() => void stash.client.resetStore());
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["3", "4"]);
  assertStayed(stash, "/data/a");
  assert.equal(stash.search.getState().changeFailed, false);
});

test("leaving the page forgets that a change failed", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  await stash.mutate("ScenesDestroy", { ids: ["1"] });
  stash.server.fail(SEARCH);
  await choose(stash, { folder: "/data/a" });
  assertChangeFailed(stash, "", ALL);
  await stash.navigate("/scenes");
  assert.equal(stash.search.getState().changeFailed, false);
  await choose(stash, { folder: "/data/b" });
  await stash.navigate("/sceneDuplicateChecker"); // fails too, but there is no list to go back to
  assertStayed(stash, "/data/b");
});

test("a failed search on the way back to earlier settings is not covered up", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  stash.server.fail(SEARCH);
  await stash.setSearch("?distance=4");
  stash.server.hold(SEARCH);
  await stash.setSearch("");
  await chooseNow(stash, { folder: "/data/a" });
  await stash.release(SEARCH);
  assert.ok(checker(stash) === null);
  assert.match(stash.document.body.textContent, /Error searching for duplicates\./);
});

test("a folder chosen when even the first search fails is kept", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = open(t);
  stash.server.fail(SEARCH);
  await stash.render();
  await choose(stash, { folder: "/data/a" }); // there is no list to agree with
  assertStayed(stash, "/data/a");
  assert.equal(stash.search.getState().changeFailed, false);
});

// --- Leaving, and what the link leaves alone ---

test("leaving the page forgets the reply, not the folder", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/a" });
  const letArrive = await startLateSearch(stash);
  await stash.navigate("/scenes");
  assert.equal(stash.search.getState().sets, null);
  assert.deepEqual(ids(stash.search.shownSets()), []);
  await letArrive();
  assert.equal(stash.search.getState().sets, null);

  const warned = t.mock.method(console, "warn", () => {});
  await choose(stash, { folder: "/data/b" }); // nothing to ask again, which Apollo would warn about
  assert.equal(warned.mock.callCount(), 0);
  assert.equal(searches(stash), 2);
  await stash.navigate("/sceneDuplicateChecker");
  assert.equal(searches(stash), 3);
  assert.deepEqual(stash.rows(), IN_B);
});

for (const [name, start] of [
  ["a refresh", (stash) => stash.act(() => void stash.api.refreshChecker())],
  ["a delete", (stash) => deleteScene(stash, "1")],
]) {
  test(`coming back during the search after ${name} keeps the reply that the page gets`, async (t) => {
    const stash = await openChecker(t);
    stash.server.hold(SEARCH);
    await start(stash);
    await stash.act(() => leaveAndReturn(stash));
    assert.equal(searches(stash), 2); // the new page joined the running search
    await stash.release(SEARCH);
    const all = name === "a delete" ? ALL.slice(2) : ALL;
    assert.deepEqual(stash.rows(), all);
    assert.deepEqual(ids(stash.search.getState().sets), all);

    await choose(stash, { folder: "/data/a" });
    assert.deepEqual(stash.rows(), all.filter((id) => IN_A.includes(id)));
    assertStayed(stash, "/data/a");
    assert.equal(searches(stash), 2);
  });
}

test("a page that joined an out-of-date search gets a fresh list", async (t) => {
  const stash = await openChecker(t);
  stash.server.hold(SEARCH);
  await deleteScene(stash, "1");
  await deleteScene(stash, "5");
  await stash.act(() => leaveAndReturn(stash));
  await chooseNow(stash, { folder: "/data/a" });
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), ["3", "4"]);
  assert.deepEqual(ids(stash.search.getState().sets), ["3", "4", "7", "8"]);
});

test("a search that the page left for other settings does not change the filter", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/b" });
  await stash.mutate("ScenesDestroy", { ids: ["5"] });
  const letGoOld = stash.server.hold(SEARCH);
  await startRefresh(stash);
  await stash.act(() => leaveAndReturn(stash));
  await startReset(stash);
  stash.server.hold(SEARCH);
  await stash.setSearch("?distance=4");
  await stash.act(letGoOld);
  assertStayed(stash, "/data/b"); // that reply had no set in the folder, but nobody saw it
  assert.equal(stash.search.getState().sets, null);
  await stash.release(SEARCH);
  assertFellBack(stash, "/data/b");
  assert.deepEqual(stash.rows(), ["1", "2", "3", "4", "7", "8"]);
  assert.deepEqual(ids(stash.search.shownSets()), stash.rows());
});

test("a reply that arrives just after leaving is not kept", async (t) => {
  const stash = await openChecker(t);
  const letGo = stash.server.hold(SEARCH);
  await stash.act(() => void stash.api.refreshChecker());
  await stash.act(() => {
    stash.navigateNow("/scenes");
    letGo();
  });
  assert.equal(stash.search.getState().sets, null);
});

test("a failed search that the page left for other settings does not undo a change", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  stash.server.fail(SEARCH);
  const letGoOld = stash.server.hold(SEARCH);
  await startRefresh(stash);
  await startReset(stash);
  stash.server.recover(SEARCH);
  stash.server.hold(SEARCH);
  await stash.setSearch("?distance=4");
  await chooseNow(stash, { folder: "/data/a" });
  await stash.act(letGoOld);
  assertStayed(stash, "/data/a");
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), IN_A);
});

test("going back to a search that is still running keeps its reply, though it is older", async (t) => {
  const stash = await openChecker(t);
  const letGoOld = stash.server.hold(SEARCH);
  await startRefresh(stash);
  await stash.act(() => leaveAndReturn(stash));
  await startReset(stash);
  stash.server.hold(SEARCH);
  stash.server.release(SEARCH);
  stash.server.scenes.delete("5"); // so that the two replies differ
  await stash.setSearch("?distance=4");
  assert.deepEqual(ids(stash.search.getState().sets), ["1", "2", "3", "4", "7", "8"]);
  await stash.setSearch("");
  assert.equal(searches(stash), 3); // joined
  await stash.act(letGoOld);
  assert.deepEqual(stash.rows(), ALL);
  assert.deepEqual(ids(stash.search.getState().sets), ALL);
});

test("a folder that is empty when the page is opened again falls back", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/b" });
  await stash.navigate("/scenes");
  stash.server.scenes.delete("5");
  await stash.navigate("/sceneDuplicateChecker");
  assertFellBack(stash, "/data/b");
});

test("other queries and other pages are untouched", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, { folder: "/data/b" });
  const { FindSceneDocument, FindDuplicateScenesDocument } = stash.window.PluginApi.GQL;
  const find = (query, variables) => stash.client.query({ query, variables, fetchPolicy: "no-cache" });

  const before = stash.search.getState();
  const { data } = await find(FindSceneDocument, { id: "1" });
  assert.equal(data.findScene.id, "1");
  assert.equal(stash.search.getState(), before);

  await stash.navigate("/scenes");
  const reply = await find(FindDuplicateScenesDocument, { distance: 0, duration_diff: 1 });
  assert.deepEqual(ids(reply.data.findDuplicateScenes), ALL);
  assert.equal(stash.search.getState().sets, null);
  assert.equal(folderNow(stash), "/data/b");
});

test("installing twice filters once", async (t) => {
  const stash = await openChecker(t);
  const { link } = stash.client;
  stash.search.install();
  assert.equal(stash.client.link, link);
});

// --- The saved choice ---

test("the choice is saved under version 1's key", (t) => {
  const stash = open(t);
  const { localStorage } = stash.window;
  assert.deepEqual(saved(stash), { folder: "", withSubfolders: true });
  localStorage.setItem("duplicateReview.folder", "/data/a");
  assert.deepEqual(saved(stash), { folder: "/data/a", withSubfolders: true });
  stash.api.saveFilter({ folder: "/data/b", withSubfolders: false });
  assert.equal(localStorage.getItem("duplicateReview.folder"), "/data/b");
  assert.equal(localStorage.getItem("duplicateReview.subfolders"), "no");
  assert.deepEqual(saved(stash), { folder: "/data/b", withSubfolders: false });
  stash.api.saveFilter({ folder: "", withSubfolders: true });
  assert.deepEqual(saved(stash), { folder: "", withSubfolders: true });
});

test("the filter works when the browser blocks storage", async (t) => {
  const stash = await openChecker(t);
  stash.breakStorage();
  assert.deepEqual(saved(stash), { folder: "", withSubfolders: true });
  await choose(stash, { folder: "/data/b" });
  assert.deepEqual(stash.rows(), IN_B);
});
