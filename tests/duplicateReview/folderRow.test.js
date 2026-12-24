// The Folder row above the page's list: where it is, what it offers and what it says.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SEARCH,
  sceneAt,
  groups,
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
  saved,
} = require("./support/folderRow.js");

const optionTexts = (stash) => [...select(stash).options].map((option) => option.textContent);
const alertTexts = (stash) =>
  [...folderRows(stash)[0].querySelectorAll('[role="alert"]')].map((note) => note.textContent);

// --- The row and what it offers ---

test("one row, above the list", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?size=2" });
  assert.equal(stash.document.querySelectorAll(".pagination").length, 2);
  assert.equal(folderRows(stash).length, 1);
  const [top] = stash.document.querySelectorAll(".duplicate-checker > .d-flex");
  assert.ok(top.previousElementSibling.contains(folderRows(stash)[0]));
  assert.ok(select(stash).labels[0].textContent === "Folder");
  assert.ok(checkbox(stash).labels[0].textContent.trim() === "Include subfolders");
  assert.equal(checkbox(stash).checked, true);
});

test("the row is there for a single page, and for an empty list", async (t) => {
  const stash = await openChecker(t);
  assert.equal(stash.document.querySelectorAll(".pagination").length, 0);
  assert.equal(folderRows(stash).length, 1);
  stash.server.scenes.clear();
  await refresh(stash);
  assert.equal(folderRows(stash).length, 1);
  assert.deepEqual(optionTexts(stash), ["All folders (0 sets)"]);
  assert.deepEqual(statusTexts(stash), []);
});

test("the row stays right above the list when Stash's warning comes later", async (t) => {
  const stash = openStash(t, { missingPhashes: 2 });
  stash.server.hold("FindScenes");
  await stash.render();
  select(stash).focus();
  await stash.release("FindScenes");
  const [bar] = stash.document.querySelectorAll(".duplicate-checker > .d-flex");
  const place = bar.previousElementSibling;
  assert.ok(place.contains(folderRows(stash)[0]));
  assert.equal(place.previousElementSibling.textContent, "Missing phashes for 2 scenes.");
  assert.ok(stash.document.activeElement === select(stash));
  await choose(stash, "/data/a");
  assert.ok(bar.previousElementSibling === place);
  await stash.navigate("/scenes"); // React takes away what was moved, too
  assert.equal(stash.document.querySelectorAll(".lead, .dr-folder-place").length, 0);
});

test("the row goes with the page's list, and comes back once", async (t) => {
  const stash = await openChecker(t);
  await stash.navigate("/scenes");
  assert.equal(folderRows(stash).length, 0);
  await stash.navigate("/sceneDuplicateChecker");
  assert.equal(folderRows(stash).length, 1);
  await stash.setSearch("?distance=4"); // Stash draws its whole page anew
  assert.equal(folderRows(stash).length, 1);
  assert.equal(stash.document.querySelectorAll(".dr-folder-place").length, 1);
});

test("offers every folder with sets, and the numbers follow the checkbox", async (t) => {
  const stash = await openChecker(t);
  assert.deepEqual(optionTexts(stash), [
    "All folders (5 sets)",
    "/data (5 sets)",
    "/data/a (2 sets)",
    "/data/a/sub (1 set)",
    "/data/b (1 set)",
    "/data/c (1 set)",
  ]);
  await toggle(stash);
  assert.equal(checkbox(stash).checked, false);
  assert.deepEqual(optionTexts(stash), [
    "All folders (5 sets)",
    "/data/a (1 set)",
    "/data/a/sub (1 set)",
    "/data/b (1 set)",
    "/data/c (1 set)",
  ]);
});

test("large numbers get a separator", async (t) => {
  const many = Array.from({ length: 1404 }, (_, i) => [
    sceneAt(String(2 * i + 1), 100, `/data/a/${i}.mp4`),
    sceneAt(String(2 * i + 2), 100, i < 1200 ? `/data/b/${i}.mp4` : `/data/a/${i}b.mp4`),
  ]);
  const stash = await openChecker(t, { groups: many, address: "/sceneDuplicateChecker?size=1" });
  assert.equal(optionTexts(stash)[0], "All folders (1,404 sets)");
  await choose(stash, "/data/a");
  assert.deepEqual(statusTexts(stash), [
    "1,200 more sets are hidden, because only some of their copies are in this folder.",
  ]);
});

test("the chosen folder stays an option when it has no sets", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, "/data");
  await toggle(stash); // no set is directly in /data
  assert.equal(chosenText(stash), "/data (0 sets)");
  assert.equal(optionTexts(stash).filter((text) => text.startsWith("/data (")).length, 1);
  await toggle(stash);
  assert.equal(chosenText(stash), "/data (5 sets)");
});

for (const [name, folder, paths, chosen] of [
  ["a slash at the end", "/data/a/", ["/data/a/1.mp4", "/data/a/2.mp4"], "/data/a (1 set)"],
  ["other separators", "C:/clips/a", ["C:\\clips\\a\\1.mp4", "C:\\clips\\a\\2.mp4"], "C:\\clips\\a (1 set)"],
]) {
  test(`a saved folder with ${name} is shown as the chosen option, once`, async (t) => {
    const set = paths.map((path, i) => sceneAt(String(i + 1), 100, path));
    const stash = await openChecker(t, { groups: [set, groups()[2]], beforeLoad: savedAs(folder) });
    assert.deepEqual(stash.rows(), ["1", "2"]);
    assert.equal(chosenText(stash), chosen);
    assert.equal(optionTexts(stash).filter((text) => text === chosen).length, 1);
    assert.ok(optionTexts(stash).every((text) => !text.includes("(0 sets)")));
  });
}

test("a folder chosen here is saved, with the checkbox", async (t) => {
  const stash = await openChecker(t, { beforeLoad: savedAs("/data/a", "no") });
  assert.deepEqual(stash.rows(), ["1", "2"]);
  assert.equal(chosenText(stash), "/data/a (1 set)");
  assert.equal(checkbox(stash).checked, false);
  await toggle(stash);
  assert.deepEqual(saved(stash), { folder: "/data/a", withSubfolders: true });
});

// --- The notes ---

test("says how many sets are hidden", async (t) => {
  const stash = await openChecker(t);
  assert.deepEqual(statusTexts(stash), []);
  await choose(stash, "/data/a");
  assert.deepEqual(statusTexts(stash), [
    "1 more set is hidden, because only some of its copies are in this folder.",
  ]);
  await choose(stash, "/data/c");
  assert.deepEqual(statusTexts(stash), []);
});

test("says when a folder was left because it has no sets any more", async (t) => {
  const stash = await openChecker(t, { beforeLoad: savedAs("/data/gone") });
  assert.deepEqual(statusTexts(stash), ["No duplicates left in /data/gone. Showing all folders."]);
  assert.equal(chosenText(stash), "All folders (5 sets)");
  assert.deepEqual(saved(stash), { folder: "", withSubfolders: true });
  await choose(stash, "/data/c");
  assert.deepEqual(statusTexts(stash), []);
});

test("says when sets are only in subfolders", async (t) => {
  const stash = await openChecker(t);
  await choose(stash, "/data");
  await toggle(stash);
  assert.deepEqual(stash.rows(), []);
  assert.deepEqual(statusTexts(stash), ["No sets are directly in this folder."]);
});

for (const [name, subfolders] of [["ticked", "yes"], ["unticked", "no"]]) {
  test(`says when other search settings find nothing in the folder, ${name}`, async (t) => {
    const stash = await openChecker(t, { beforeLoad: savedAs("/data/c", subfolders) });
    stash.server.scenes.delete("9"); // as if the other settings do not find this set
    await stash.setSearch("?distance=4");
    assert.deepEqual(stash.rows(), []);
    assert.equal(chosenText(stash), "/data/c (0 sets)");
    assert.deepEqual(statusTexts(stash), ["No sets in this folder with these search settings."]);
  });
}

test("says when the list could not be refreshed, so the folder was not changed", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openChecker(t, { beforeLoad: savedAs("/data/a") });
  await stash.mutate("ScenesDestroy", { ids: ["9"] });
  stash.server.fail(SEARCH);
  await choose(stash, "/data/b");
  assert.equal(alertTexts(stash)[0], "The list could not be refreshed, so the folder was not changed.");
  assert.equal(chosenText(stash), "/data/a (2 sets)");
  assert.deepEqual(stash.rows(), IN_A);
  stash.server.recover(SEARCH);
  await choose(stash, "/data/b");
  assert.deepEqual(alertTexts(stash), []);
  assert.deepEqual(stash.rows(), IN_B);
});

test("says when Stash uses another preferred codec", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?selectedCodec=hevc" });
  assert.deepEqual(statusTexts(stash), []); // hevc is in the list
  await choose(stash, "/data/a/sub");
  assert.deepEqual(statusTexts(stash), [
    "No copy here is hevc, so Stash now uses h264 as the preferred codec.",
  ]);
  await choose(stash, "/data/c"); // the first in alphabetical order, not in the list's
  assert.deepEqual(statusTexts(stash), [
    "No copy here is hevc, so Stash now uses av1 as the preferred codec.",
  ]);
  await choose(stash, "/data/b"); // hevc is here
  assert.ok(statusTexts(stash).every((text) => !text.includes("codec")));
  await choose(stash, "/data");
  await toggle(stash); // nothing is shown, so there is no codec to choose
  assert.deepEqual(statusTexts(stash), ["No sets are directly in this folder."]);
});

test("says nothing about a codec that no copy has, or when none was chosen", async (t) => {
  const stash = await openChecker(t, { address: "/sceneDuplicateChecker?selectedCodec=mpeg2" });
  await choose(stash, "/data/a/sub");
  assert.deepEqual(statusTexts(stash), []);
  await stash.setSearch("");
  assert.deepEqual(statusTexts(stash), []);
  await stash.setSearch("?selectedCodec=hevc");
  assert.equal(statusTexts(stash).length, 1);
});
