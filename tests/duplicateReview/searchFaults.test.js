// A mistake of the plugin while the page searches, for example after a Stash update: the page
// gets Stash's whole list all the same, and the folder is never shown as chosen when it is not.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SEARCH,
  ALL,
  IN_A,
  IN_B,
  openStash,
  savedAs,
  choose,
  refresh,
  saved,
  assertNothingTicked,
} = require("./support/folderRow.js");

const boom = () => {
  throw new Error("boom");
};

// Each breaks what one part of search.js needs, and gives what repairs it.
const breakCore = (name) => (stash) => {
  const { DuplicateReviewCore: core } = stash.window;
  const original = core[name];
  core[name] = boom;
  return () => void (core[name] = original);
};
const faults = {
  keep: breakCore("sortGroups"),
  filterSets: breakCore("filterSets"),
  pageSettings({ client }) {
    client.getObservableQueries = boom;
    return () => delete client.getObservableQueries;
  },
};

const folderNow = (stash) => stash.search.getState().filter.folder;
const listState = (stash) => stash.search.getState().listState;

// Hides the expected errors, and returns those of the plugin about the search.
function catchErrors(t) {
  const logged = t.mock.method(console, "error", () => {});
  return () =>
    logged.mock.calls
      .map(({ arguments: args }) => args)
      .filter(([text]) => text === "Duplicate Review could not handle the search for duplicates:");
}

for (const [name, inject] of Object.entries(faults)) {
  test(`${name}: the first search gives the whole list, and is logged once`, async (t) => {
    const errors = catchErrors(t);
    const stash = openStash(t, { beforeLoad: savedAs("/data/a") });
    const repair = inject(stash);
    await stash.render();
    assert.deepEqual(stash.rows(), ALL);
    assert.equal(folderNow(stash), "");
    assert.deepEqual(saved(stash), { folder: "/data/a", withSubfolders: true });
    assert.equal(errors().length, 1);
    assert.equal(errors()[0][1].message, "boom");
    repair();
  });

  test(`${name}: a refresh gives the whole list without ticks, and later everything works again`, async (t) => {
    const errors = catchErrors(t);
    const stash = openStash(t, { beforeLoad: savedAs("/data/a") });
    await stash.render();
    await stash.tick("1");
    const repair = inject(stash);
    stash.server.scenes.delete("9");
    await refresh(stash);
    repair();
    assert.deepEqual(stash.rows(), ALL.slice(0, 8));
    assert.deepEqual([folderNow(stash), listState(stash)], ["", "fresh"]);
    assert.equal(errors().length, 1);
    // Without the row, which drawing with a fault can take away, the page itself keeps them.
    if (stash.document.querySelector(".dr-folder")) assertNothingTicked(stash);

    await stash.act(() => stash.search.setFilter({ folder: "/data/b" }));
    assert.deepEqual(stash.rows(), IN_B);
    assert.deepEqual([folderNow(stash), listState(stash)], ["/data/b", "fresh"]);
  });

  test(`${name}: an error of the server stays an error`, async (t) => {
    const errors = catchErrors(t);
    const stash = openStash(t, { beforeLoad: savedAs("/data/a") });
    const repair = inject(stash);
    stash.server.fail(SEARCH, "server is down");
    await stash.render();
    assert.match(stash.document.body.textContent, /Error searching for duplicates\./);
    repair();
    stash.server.recover(SEARCH);
    await stash.setSearch("?distance=4");
    await choose(stash, "/data/a");
    assert.deepEqual(stash.rows(), IN_A);

    inject(stash);
    stash.server.fail(SEARCH, "server is down");
    await assert.rejects(refresh(stash), /server is down/);
    assert.deepEqual(stash.rows(), IN_A);
    assert.equal(folderNow(stash), "/data/a"); // the folder of the list that stays
    assert.ok(errors().length <= 2); // one for each search
  });
}

test("a folder change with a fault gives the whole list", async (t) => {
  catchErrors(t);
  const stash = openStash(t);
  await stash.render();
  const repair = faults.pageSettings(stash);
  await choose(stash, "/data/a"); // from memory, which needs no settings
  assert.deepEqual(stash.rows(), IN_A);
  await stash.mutate("ScenesDestroy", { ids: ["9"] });
  await choose(stash, "/data/b"); // from the server
  assert.deepEqual([stash.rows(), folderNow(stash)], [ALL.slice(0, 8), ""]);
  repair();
});

test("faults in the search leave everything else alone", async (t) => {
  const errors = catchErrors(t);
  const stash = openStash(t);
  await stash.render();
  Object.values(faults).forEach((inject) => inject(stash));
  const { FindSceneDocument } = stash.window.PluginApi.GQL;
  const { data } = await stash.client.query({ query: FindSceneDocument, variables: { id: "1" }, fetchPolicy: "no-cache" });
  assert.equal(data.findScene.id, "1");
  await stash.mutate("ScenesDestroy", { ids: ["1"] });
  assert.ok(!stash.server.scenes.has("1"));
  assert.deepEqual(errors(), []);
});
