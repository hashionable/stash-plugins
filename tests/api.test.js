require("./support/browser.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { ApolloClient, ApolloLink, InMemoryCache, Observable, gql } = require("@apollo/client/core");
const { fakeStash } = require("./support/fakeStash.js");

const scriptPath = require.resolve("../plugins/sceneFolderFilter/api.js");
const api = require(scriptPath);

window.PluginApi = { libraries: { Apollo: { gql } } };

const library = [
  { id: "1", path: "/data" },
  { id: "2", path: "/data/Workshop", parent: "1" },
  { id: "3", path: "/data/Cooking", parent: "1" },
  { id: "4", path: "/data/photos.zip", parent: "1", zip: true },
  { id: "5", path: "/data/Cooking/recipes.zip", parent: "3", zip: true },
  { id: "6", path: "/data/Workshop/Tools", parent: "2" },
  { id: "7", path: "/archive.zip", zip: true },
  { id: "8", path: "/backup" },
];

const named = (...names) => names.map((name, index) => ({ id: String(index + 1), path: `/data/${name}` }));
const names = ({ folders }) => folders.map(({ name }) => name);

const flush = () => new Promise(setImmediate);
const useFakeTime = (t) => t.mock.timers.enable({ apis: ["setTimeout"] });
const NO_ANSWER = { message: "Stash did not answer in time." };

/** Lets a change go as far as its save, which gets no answer until the returned function is called. */
async function holdSave(stash, change) {
  const releaseSettings = stash.hold();
  const result = change();
  await flush();
  const releaseSave = stash.hold();
  releaseSettings();
  await flush();
  assert.equal(stash.requests.at(-1).name, "SceneFolderFilterSaveSettings");
  return { result, releaseSave };
}

test("top folders and subfolders come without zip files", async () => {
  fakeStash({ folders: library });
  assert.deepEqual(await api.topFolders(), [
    { id: "8", path: "/backup", name: "backup", isTop: true, hasChildren: false },
    { id: "1", path: "/data", name: "data", isTop: true, hasChildren: true },
  ]);
  assert.deepEqual((await api.subfolders("1")).map(({ path }) => path), ["/data/Cooking", "/data/Workshop"]);
});

test("hasChildren is false when all subfolders are zip files", async () => {
  fakeStash({ folders: library });
  const [cooking, workshop] = await api.subfolders("1");
  assert.equal(cooking.hasChildren, false);
  assert.equal(workshop.hasChildren, true);
});

test("isTop tells which folders have no parent in Stash, whatever their path looks like", async () => {
  fakeStash({ folders: [...library, { id: "9", path: "/srv/media/data 2" }] });
  const isTop = (folders) => folders.map((folder) => [folder.path, folder.isTop]);
  assert.deepEqual(isTop(await api.topFolders()), [["/backup", true], ["/data", true], ["/srv/media/data 2", true]]);
  assert.deepEqual(isTop(await api.subfolders("1")), [["/data/Cooking", false], ["/data/Workshop", false]]);
  assert.deepEqual(isTop((await api.searchFolders("a")).folders),
    [["/backup", true], ["/data", true], ["/srv/media/data 2", true]]);
  assert.deepEqual(isTop((await api.searchFolders("o")).folders),
    [["/data/Cooking", false], ["/data/Workshop", false], ["/data/Workshop/Tools", false]]);
});

test("parentIds gives the folders at all levels above, each once", async () => {
  fakeStash({ folders: library });
  assert.deepEqual(await api.parentIds(["6"]), ["2", "1"]);
  assert.deepEqual(await api.parentIds(["6", "3"]), ["2", "1"]);
  assert.deepEqual(await api.parentIds(["1"]), []);
  await assert.rejects(api.parentIds(["99"]), /not found/);
});

test("a long list of subfolders comes whole", async () => {
  const children = Array.from({ length: 500 }, (_, index) => ({ id: `c${index}`, path: `/data/${index}`, parent: "1" }));
  fakeStash({ folders: [{ id: "1", path: "/data" }, ...children] });
  assert.equal((await api.subfolders("1")).length, 500);
});

test("a drive or the root is named by its path", async () => {
  fakeStash({ folders: [{ id: "1", path: "/" }, { id: "2", path: "C:\\" }, { id: "3", path: "D:\\Clips" }] });
  assert.deepEqual((await api.topFolders()).map(({ name }) => name), ["/", "C:\\", "Clips"]);
});

test("a search keeps the words together and drops wildcard matches", async () => {
  fakeStash({ folders: named("my clips", "My Clips 2", "my", "clips", "my_clips", "50% done", "50 done") });
  assert.deepEqual(names(await api.searchFolders(" my clips ")), ["My Clips 2", "my clips"]);
  assert.deepEqual(names(await api.searchFolders("my_clips")), ["my_clips"]);
  assert.deepEqual(names(await api.searchFolders("50% d")), ["50% done"]);
});

test("folders with only one of the words do not crowd out the real ones", async () => {
  const stash = fakeStash({ folders: named(...Array.from({ length: 150 }, (_, index) => `my ${index}`), "my clips") });
  assert.deepEqual(names(await api.searchFolders("my clips")), ["my clips"]);
  assert.equal(stash.requests.length, 1);
});

test("a search leaves out zip files", async () => {
  fakeStash({ folders: library });
  assert.deepEqual(names(await api.searchFolders("zip")), []);
});

test("a search with 101 results gives 100 and more: true", async () => {
  const folders = named(...Array.from({ length: 101 }, (_, index) => `Trip ${index}`));
  fakeStash({ folders });
  const { folders: found, more } = await api.searchFolders("trip");
  assert.equal(found.length, 100);
  assert.equal(more, true);
  fakeStash({ folders: folders.slice(1) });
  const all = await api.searchFolders("trip");
  assert.equal(all.folders.length, 100);
  assert.equal(all.more, false);
});

test("wildcard matches do not crowd out the real ones", async () => {
  fakeStash({ folders: named(...Array.from({ length: 150 }, (_, index) => `a ${index}`), "z_1") });
  const found = await api.searchFolders("_");
  assert.deepEqual(names(found), ["z_1"]);
  assert.equal(found.more, false);
});

test("quotes around a search are ignored, and those inside a name are matched", async () => {
  fakeStash({ folders: named("my clips", "my", 'The "old" shed') });
  assert.deepEqual(names(await api.searchFolders('"my clips"')), ["my clips"]);
  assert.deepEqual(names(await api.searchFolders('the "old"')), ['The "old" shed']);
  assert.deepEqual(names(await api.searchFolders('"old" shed')), ['The "old" shed']);
});

test("a blank search gives no folders and asks nothing", async () => {
  const stash = fakeStash({ folders: library });
  for (const text of ["", "  ", '"', ' " " ']) {
    assert.deepEqual(await api.searchFolders(text), { folders: [], more: false });
  }
  assert.equal(stash.requests.length, 0);
});

test("findByPaths leaves out unknown paths", async () => {
  const stash = fakeStash({ folders: library });
  const found = await api.findByPaths(["/data/Workshop", "/data/Gone", "/data/cooking"]);
  assert.deepEqual([...found],
    [["/data/Workshop", { id: "2", path: "/data/Workshop", name: "Workshop", isTop: false, hasChildren: true }]]);
  assert.equal(stash.requests.length, 1);
});

test("findByPaths finds a name with wildcards among many that match it", async () => {
  fakeStash({ folders: named(...Array.from({ length: 60 }, (_, index) => `50 ${index}`), "50%") });
  assert.deepEqual([...(await api.findByPaths(["/data/50%"])).keys()], ["/data/50%"]);
});

test("findByPaths asks nothing for an empty list", async () => {
  const stash = fakeStash();
  assert.equal((await api.findByPaths([])).size, 0);
  assert.equal(stash.requests.length, 0);
});

test("missing or unreadable favorites count as none", async () => {
  for (const settings of [undefined, {}, { other: 1 }, { favorites: null }, { favorites: "/data/A" }]) {
    const stash = fakeStash({ settings });
    assert.deepEqual(await api.loadFavorites(), []);
    assert.deepEqual(await api.setFavorite("/data/B", true), ["/data/B"]);
    assert.deepEqual(stash.settings, { ...settings, favorites: ["/data/B"] });
  }
});

test("saved favorites that are not text are ignored", async () => {
  const stash = fakeStash({ settings: { favorites: ["/data/A", 5, null, { path: "/data/C" }, "/data/B"], other: 1 } });
  assert.deepEqual(await api.loadFavorites(), ["/data/A", "/data/B"]);
  assert.deepEqual(await api.setFavorite("/data/A", false), ["/data/B"]);
  assert.deepEqual(stash.settings, { favorites: ["/data/B"], other: 1 });
});

test("quick changes and changes from another browser are all kept", async () => {
  const stash = fakeStash({ settings: { favorites: ["/data/A"], other: 1 } });
  const both = [api.setFavorite("/data/B", true), api.setFavorite("/data/C", true)];
  await Promise.all(both);
  stash.settings.favorites.push("/data/D"); // another browser
  assert.deepEqual(await api.setFavorite("/data/A", false), ["/data/B", "/data/C", "/data/D"]);
  assert.equal(stash.settings.other, 1);
});

test("a change that is already saved changes nothing", async () => {
  const stash = fakeStash({ settings: { favorites: ["/data/A", "/data/B"] } });
  assert.deepEqual(await api.setFavorite("/data/A", true), ["/data/A", "/data/B"]);
  assert.deepEqual(await api.setFavorite("/data/C", false), ["/data/A", "/data/B"]);
  assert.deepEqual(stash.settings, { favorites: ["/data/A", "/data/B"] });
});

test("loading the favorites waits for changes already made", async () => {
  fakeStash({ settings: { favorites: ["/data/A"] } });
  const change = api.setFavorite("/data/B", true);
  assert.deepEqual(await api.loadFavorites(), ["/data/A", "/data/B"]);
  await change;
});

test("a failed save rejects, and the next one still works", async () => {
  const stash = fakeStash({ settings: {} });
  stash.failNext("disk full");
  await assert.rejects(api.setFavorite("/data/A", true), /disk full/);
  assert.deepEqual(await api.setFavorite("/data/B", true), ["/data/B"]);
});

test("when the saved list cannot be read, nothing is saved over it", async () => {
  const stash = fakeStash({ settings: { favorites: ["/data/A"] } });
  stash.failNext("no answer", "load");
  await assert.rejects(api.setFavorite("/data/B", true), /no answer/);
  assert.deepEqual(stash.settings.favorites, ["/data/A"]);
});

test("a request without an answer fails after 15 seconds", async (t) => {
  useFakeTime(t);
  const requests = {
    topFolders: () => api.topFolders(),
    subfolders: () => api.subfolders("1"),
    searchFolders: () => api.searchFolders("tools"),
    findByPaths: () => api.findByPaths(["/data"]),
    loadFavorites: () => api.loadFavorites(),
    setFavorite: () => api.setFavorite("/data", true),
  };
  for (const [name, request] of Object.entries(requests)) {
    fakeStash({ folders: library }).hold();
    let outcome = "waiting";
    request().then(() => { outcome = "answered"; }, ({ message }) => { outcome = message; });
    await flush();
    t.mock.timers.tick(14999);
    await flush();
    assert.equal(outcome, "waiting", name);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(outcome, NO_ANSWER.message, name);
  }
});

test("a save without an answer fails after 15 seconds, and later changes go on", async (t) => {
  useFakeTime(t);
  const stash = fakeStash({ settings: { favorites: ["/data/A"] } });
  const { result, releaseSave } = await holdSave(stash, () => api.setFavorite("/data/B", true));
  const failure = assert.rejects(result, NO_ANSWER);
  const later = api.setFavorite("/data/A", false);
  t.mock.timers.tick(15000);
  await flush();
  releaseSave(); // only so that the next requests are answered
  await failure;
  // The first save did arrive, so the later change keeps it.
  assert.deepEqual(await later, ["/data/B"]);
  assert.deepEqual(await api.setFavorite("/data/B", true), ["/data/B"]);
  assert.deepEqual(stash.settings.favorites, ["/data/B"]);
});

test("trying again sends a new request, and does not wait for the one without an answer", async (t) => {
  useFakeTime(t);
  fakeStash();
  let sent = 0;
  const link = new ApolloLink(() => new Observable((observer) => {
    sent++;
    if (sent === 1) return;
    observer.next({ data: { findFolders: { folders: [{ id: "1", path: "/data", basename: "data", sub_folders: [] }] } } });
    observer.complete();
  }));
  const client = new ApolloClient({ link, cache: new InMemoryCache() });
  window.PluginApi.utils.StashService.getClient = () => client;

  const failure = assert.rejects(api.topFolders(), NO_ANSWER);
  await flush();
  t.mock.timers.tick(15000);
  await failure;
  let folders;
  api.topFolders().then((found) => { folders = found; });
  await flush();
  assert.equal(sent, 2);
  assert.deepEqual(folders?.map(({ path }) => path), ["/data"]);
});

test("no timer is left behind after an answer or a failure", async (t) => {
  const set = t.mock.method(globalThis, "setTimeout");
  const clear = t.mock.method(globalThis, "clearTimeout");
  const stash = fakeStash({ folders: library });
  await api.topFolders();
  await api.setFavorite("/data", true);
  stash.failNext("disk full");
  await assert.rejects(api.setFavorite("/data", false), /disk full/);
  const timers = set.mock.calls.filter((call) => call.arguments[1] === 15000).map(({ result }) => result);
  const cleared = clear.mock.calls.map((call) => call.arguments[0]);
  assert.equal(timers.length, 5);
  assert.ok(timers.every((timer) => cleared.includes(timer)));
});

test("replies can be held back and released in any order", async () => {
  const stash = fakeStash({ folders: library });
  const order = [];
  const releaseFirst = stash.hold();
  const first = api.searchFolders("cooking").then(() => order.push("first"));
  const releaseSecond = stash.hold();
  const second = api.searchFolders("tools").then(() => order.push("second"));
  releaseSecond();
  await second;
  releaseFirst();
  await first;
  assert.deepEqual(order, ["second", "first"]);
  assert.equal(stash.requests.length, 2);
});

test("as a browser script it loads without Stash and joins the plugin's other files", () => {
  const browserWindow = { SceneFolderFilter: { filterUrl: "kept" } };
  Object.defineProperty(browserWindow, "PluginApi", {
    get() {
      throw new Error("PluginApi was used while loading");
    },
  });
  vm.runInNewContext(fs.readFileSync(scriptPath, "utf8"), { window: browserWindow });
  assert.equal(browserWindow.SceneFolderFilter.filterUrl, "kept");
  assert.deepEqual(Object.keys(browserWindow.SceneFolderFilter.api), Object.keys(api));
});
