require("./support/browser.js");
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { gql } = require("@apollo/client/core");
const { fakeStash } = require("./support/fakeStash.js");

window.PluginApi = { React, libraries: { Apollo: { gql } } };
require("../plugins/sceneFolderFilter/api.js");
const scriptPath = require.resolve("../plugins/sceneFolderFilter/picker.js");
const Picker = require(scriptPath);

const { act } = React;

const library = [
  { id: "1", path: "/data" },
  { id: "2", path: "/data/Workshop", parent: "1" },
  { id: "3", path: "/data/Cooking", parent: "1" },
  { id: "4", path: "/data/Workshop/Tools", parent: "2" },
  { id: "5", path: "/data/Workshop/Garden", parent: "2" },
];

let root;
let chosen;

beforeEach((t) => {
  t.mock.method(console, "error");
  chosen = [];
});

afterEach((t) => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  assert.deepEqual(console.error.mock.calls.map((call) => call.arguments), [], "React had something to complain about");
});

const settle = () => act(() => new Promise(setImmediate));

/** Shows the pop-up without waiting for any reply. Only the top folders have been asked for then. */
function show(currentIds = []) {
  const box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  const onChoose = (folder) => chosen.push(folder);
  act(() => root.render(React.createElement(Picker, { currentIds, onChoose, onSearching() {} })));
}

async function open(setup, currentIds) {
  const stash = fakeStash(setup);
  show(currentIds);
  await settle();
  return stash;
}

const labelOf = (element) => element.getAttribute("aria-label") ?? element.textContent;
const buttons = (label, area = document.body) =>
  [...area.querySelectorAll("button")].filter((button) => labelOf(button) === label);

function button(label, area) {
  const [found] = buttons(label, area);
  assert.ok(found, `There is no button "${label}"`);
  return found;
}

function section(heading) {
  const title = [...document.querySelectorAll("h6")].find(({ textContent }) => textContent === heading);
  return title?.closest("section");
}

const rows = (area = document.body) => [...area.querySelectorAll(".sff-name")].map(({ textContent }) => textContent);
const parents = (area = document.body) => [...area.querySelectorAll(".sff-parent")].map(({ textContent }) => textContent);
const starLabels = (area = document.body) => [...area.querySelectorAll(".sff-star")].map(labelOf);
const favorites = () => rows(section("Favorites"));
const tree = () => rows(section("All folders"));
const says = (text, area = document.body) => area.textContent.includes(text);
const searchBox = () => document.querySelector("input");
const subfolderRequests = ({ requests }) =>
  requests.filter(({ variables }) => variables.folder_filter?.parent_folder?.value);
const searches = ({ requests }) => requests
  .filter(({ variables }) => variables.folder_filter?.basename)
  .map(({ variables }) => variables.folder_filter.basename.value);

async function click(element) {
  act(() => element.click());
  await settle();
}

function type(text) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(searchBox(), text);
    searchBox().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Clicks Try again, and checks that the failure makes way for "Loading..." until the reply is there. */
async function tryAgain(stash, area) {
  const release = stash.hold();
  await click(button("Try again", area));
  assert.ok(says("Loading...", area));
  assert.ok(section("All folders"));
  release();
  await settle();
  assert.ok(!says("Loading..."));
  assert.ok(!says("Could not load the folders."));
}

const useFakeTime = (t) => t.mock.timers.enable({ apis: ["setTimeout"] });

async function pass(t, milliseconds) {
  act(() => t.mock.timers.tick(milliseconds));
  await settle();
}

async function search(t, text) {
  type(text);
  await pass(t, 250);
}

test("one top folder is already open; with two, both are closed", async () => {
  await open({ folders: library });
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop"]);
  assert.equal(button("Show subfolders of data").getAttribute("aria-expanded"), "true");
  assert.equal(button("Show subfolders of Workshop").getAttribute("aria-expanded"), "false");
  assert.equal(buttons("Show subfolders of Cooking").length, 0);
  act(() => root.unmount());

  const backup = [{ id: "8", path: "/backup" }, { id: "9", path: "/backup/Old", parent: "8" }];
  const stash = await open({ folders: [...library, ...backup] });
  assert.deepEqual(tree(), ["backup", "data"]);
  for (const name of tree()) {
    assert.equal(button(`Show subfolders of ${name}`).getAttribute("aria-expanded"), "false");
  }
  assert.equal(subfolderRequests(stash).length, 0);
});

test("one top folder without subfolders is just listed", async () => {
  const stash = await open({ folders: [{ id: "1", path: "/data" }] });
  assert.deepEqual(tree(), ["data"]);
  assert.equal(subfolderRequests(stash).length, 0);
});

test("subfolders are requested once, when the arrow is first clicked", async () => {
  const stash = await open({ folders: library });
  assert.equal(subfolderRequests(stash).length, 1); // the top folder
  const release = stash.hold();
  await click(button("Show subfolders of Workshop"));
  assert.ok(says("Loading...", section("All folders")));
  release();
  await settle();
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop", "Garden", "Tools"]);
  assert.ok(!says("Loading..."));

  await click(button("Show subfolders of Workshop"));
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop"]);
  await click(button("Show subfolders of Workshop"));
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop", "Garden", "Tools"]);
  assert.equal(subfolderRequests(stash).length, 2);
});

test("the tree is sorted by name like Favorites; search results keep Stash's order", async (t) => {
  useFakeTime(t);
  const names = ["Zoo 1", "zoo 10", "zoo 2", "Banana"];
  const sorted = ["Banana", "Zoo 1", "zoo 2", "zoo 10"];
  const folders = names.map((name, index) => ({ id: `t${index}`, path: `/${name}` }));
  const subfolders = names.map((name, index) => ({ id: `s${index}`, path: `/Zoo 1/${name}`, parent: "t0" }));
  await open({ folders: [...folders, ...subfolders], settings: { favorites: folders.map(({ path }) => path) } });
  assert.deepEqual(favorites(), sorted);
  assert.deepEqual(tree(), sorted);
  await click(button("Show subfolders of Zoo 1"));
  assert.deepEqual(tree(), ["Banana", "Zoo 1", ...sorted, "zoo 2", "zoo 10"]);
  await search(t, "zoo");
  assert.deepEqual(rows(), ["Zoo 1", "Zoo 1", "zoo 10", "zoo 2", "zoo 10", "zoo 2"]);
});

test("clicking a name chooses that folder; clicking the arrow or star does not", async () => {
  await open({ folders: library });
  await click(button("Show subfolders of Workshop"));
  await click(button("Add Workshop to favorites"));
  assert.deepEqual(chosen, []);
  await click(button("Workshop", section("All folders")));
  assert.deepEqual(chosen, [{ id: "2", path: "/data/Workshop" }]);
});

test("starring moves a folder into Favorites, sorted by name", async () => {
  const stash = await open({ folders: library });
  assert.ok(says("Star a folder to keep it here.", section("Favorites")));
  await click(button("Show subfolders of Workshop"));
  for (const name of ["Workshop", "Tools", "Cooking"]) await click(button(`Add ${name} to favorites`));

  assert.deepEqual(favorites(), ["Cooking", "Tools", "Workshop"]);
  for (const name of favorites()) button(name, section("Favorites")); // each can be chosen at once
  assert.ok(!says("Star a folder to keep it here."));
  assert.deepEqual(parents(), []);
  assert.deepEqual(stash.settings.favorites, ["/data/Workshop", "/data/Workshop/Tools", "/data/Cooking"]);
  const stars = buttons("Remove Tools from favorites");
  assert.deepEqual(stars.map((star) => star.getAttribute("aria-pressed")), ["true", "true"]);

  await click(button("Remove Tools from favorites", section("All folders")));
  assert.deepEqual(favorites(), ["Cooking", "Workshop"]);
  assert.equal(button("Add Tools to favorites").getAttribute("aria-pressed"), "false");
  assert.deepEqual(stash.settings.favorites, ["/data/Workshop", "/data/Cooking"]);
});

test("a top-level folder has no star, in the tree or in search results", async (t) => {
  useFakeTime(t);
  const deepTop = { id: "8", path: "/srv/media/Workshop videos" };
  await open({ folders: [...library, deepTop] });
  await click(button("Show subfolders of data"));
  assert.deepEqual(starLabels(section("All folders")), ["Add Cooking to favorites", "Add Workshop to favorites"]);
  await click(button("data"));
  assert.deepEqual(chosen, [{ id: "1", path: "/data" }]);

  await search(t, "workshop");
  assert.deepEqual(rows(), ["Workshop", "Workshop videos"]);
  assert.deepEqual(starLabels(), ["Add Workshop to favorites"]);
});

test("a top-level folder starred earlier stays in Favorites, where its star removes it", async () => {
  const stash = await open({ folders: library, settings: { favorites: ["/data", "/data/Cooking"] } });
  assert.deepEqual(favorites(), ["Cooking", "data"]);
  assert.deepEqual(starLabels(section("All folders")), ["Remove Cooking from favorites", "Add Workshop to favorites"]);
  await click(button("Remove data from favorites", section("Favorites")));
  assert.deepEqual(favorites(), ["Cooking"]);
  assert.deepEqual(stash.settings.favorites, ["/data/Cooking"]);
});

test("the star changes at once, and quick clicks on two stars both count", async () => {
  const stash = await open({ folders: library, settings: { favorites: ["/data"] } });
  const release = stash.hold();
  await click(button("Add Workshop to favorites"));
  const releaseLater = stash.hold();
  await click(button("Add Cooking to favorites"));
  await click(button("Remove data from favorites"));
  assert.deepEqual(favorites(), ["Cooking", "Workshop"]);
  releaseLater();
  await settle();
  assert.deepEqual(favorites(), ["Cooking", "Workshop"]);
  release();
  await settle();
  assert.deepEqual(favorites(), ["Cooking", "Workshop"]);
  assert.deepEqual(stash.settings.favorites, ["/data/Workshop", "/data/Cooking"]);
});

test("a failed save puts the star back and shows the reason", async () => {
  const stash = await open({ folders: library });
  stash.failNext("disk full");
  const release = stash.hold();
  await click(button("Add Workshop to favorites"));
  await click(button("Add Cooking to favorites"));
  release();
  await settle();
  assert.ok(says("Could not save the favorite: disk full"));
  button("Add Workshop to favorites");
  assert.deepEqual(favorites(), ["Cooking"]);
  assert.deepEqual(stash.settings.favorites, ["/data/Cooking"]);

  await click(button("Add Workshop to favorites"));
  assert.ok(!says("Could not save the favorite"));
  assert.deepEqual(favorites(), ["Cooking", "Workshop"]);
});

test("favorites with the same name also show their parent folder", async () => {
  await open({
    folders: [
      { id: "1", path: "/data/A/New" },
      { id: "2", path: "C:\\Media\\B\\New" },
      { id: "3", path: "/New" },
      { id: "4", path: "D:\\New" },
      { id: "5", path: "/data/A/Other" },
    ],
    settings: { favorites: ["C:\\Media\\B\\New", "/New", "/data/A/Other", "D:\\New", "/data/A/New"] },
  });
  assert.deepEqual(parents(section("Favorites")), ["/data/A", "/", "C:\\Media\\B", "D:\\"]);
  assert.deepEqual(favorites(), ["New", "New", "New", "New", "Other"]);
});

test("a favorite passes on the id Stash has for its path now", async () => {
  await open({ folders: [{ id: "42", path: "/data/Clips" }], settings: { favorites: ["/data/Clips"] } });
  await click(button("Clips", section("Favorites")));
  assert.deepEqual(chosen, [{ id: "42", path: "/data/Clips" }]);
});

test("a favorite Stash no longer knows cannot be chosen but can be removed", async () => {
  const stash = await open({ folders: library, settings: { favorites: ["/data/Gone", "/data/Cooking"] } });
  assert.deepEqual(favorites(), ["Cooking", "Gone"]);
  assert.equal(buttons("Gone").length, 0);
  assert.equal(document.querySelectorAll(".sff-missing").length, 1);
  await click(document.querySelector(".sff-missing"));
  assert.deepEqual(chosen, []);
  await click(button("Remove Gone from favorites"));
  assert.deepEqual(favorites(), ["Cooking"]);
  assert.deepEqual(stash.settings.favorites, ["/data/Cooking"]);
});

test("the tree waits for the saved favorites, and their rows stay the same after the look-up", async () => {
  const share = "\\\\nas\\Share";
  const stash = fakeStash({
    folders: [...library, { id: "8", path: share }],
    settings: { favorites: ["/data/Workshop", "/data/Gone", share, "/data", "/data/Cooking"] },
  });
  show();
  const releaseSettings = stash.hold();
  await settle();
  assert.equal(document.querySelector(".sff-list").textContent, "Loading...");

  const releasePaths = stash.hold();
  releaseSettings();
  await settle();
  assert.equal(stash.requests.at(-1).name, "SceneFolderFilterPaths");
  assert.deepEqual(tree(), [share, "data"]);
  const names = [share, "Cooking", "data", "Gone", "Workshop"];
  assert.deepEqual(favorites(), names);
  assert.ok(!says("Loading..."));

  releasePaths();
  await settle();
  assert.deepEqual(favorites(), names);
  button("Cooking", section("Favorites"));
  assert.equal(document.querySelectorAll(".sff-missing").length, 1);
});

test("a favorite not looked up yet cannot be chosen and is not marked as missing, but its star works", async () => {
  const stash = fakeStash({ folders: library, settings: { favorites: ["/data/Cooking", "/data/Workshop"] } });
  show();
  const releaseSettings = stash.hold();
  await settle();
  const releasePaths = stash.hold();
  releaseSettings();
  await settle();
  assert.equal(document.querySelectorAll(".sff-missing").length, 0);
  assert.equal(buttons("Cooking", section("Favorites")).length, 0);
  await click(section("Favorites").querySelector(".sff-name"));
  assert.deepEqual(chosen, []);

  await click(button("Remove Cooking from favorites", section("Favorites")));
  assert.deepEqual(favorites(), ["Workshop"]);
  releasePaths();
  await settle();
  assert.deepEqual(favorites(), ["Workshop"]);
  assert.deepEqual(stash.settings.favorites, ["/data/Workshop"]);
});

const ROW_HEIGHT = 28;
const ERROR_HEIGHT = 40;
const LIST_HEIGHT = 5 * ROW_HEIGHT;

/**
 * jsdom has no layout, so this measures the list by its rows and scrolls it as a browser does: never past the end,
 * and back to the end when the content gets shorter. Call it before showing the pop-up.
 */
function layOut(t) {
  const height = (area) => ROW_HEIGHT * area.querySelectorAll(".sff-row, .sff-message").length;
  const bottom = () => height(document.querySelector(".sff-list")) - LIST_HEIGHT;
  let scrolled = 0;
  const scrollTo = (position) => {
    scrolled = Math.max(0, Math.min(position, bottom()));
  };
  const scrollTop = () => {
    scrollTo(scrolled);
    return scrolled;
  };
  // This hides the one that jsdom has on Element.prototype.
  Object.defineProperty(HTMLElement.prototype, "scrollTop", { get: scrollTop, set: scrollTo, configurable: true });
  t.after(() => delete HTMLElement.prototype.scrollTop);
  t.mock.getter(HTMLElement.prototype, "offsetHeight", () => ROW_HEIGHT);
  t.mock.getter(HTMLElement.prototype, "clientHeight", () => LIST_HEIGHT);
  t.mock.getter(HTMLElement.prototype, "offsetTop", function offsetTop() {
    scrollTop();
    if (this.matches(".sff-row")) {
      return ROW_HEIGHT * [...document.querySelectorAll(".sff-row, .sff-message")].indexOf(this);
    }
    if (!this.matches(".sff-tree")) return 0;
    const errorAbove = document.querySelector("[role=alert] ~ .sff-list");
    return height(section("Favorites")) + (errorAbove ? ERROR_HEIGHT : 0);
  });
  return { scrollTo, scrollTop, bottom, treePosition: () => section("All folders").offsetTop - scrollTop() };
}

const longLibrary = [
  { id: "1", path: "/data" },
  ...Array.from({ length: 10 }, (_, index) => ({ id: `t${index}`, path: `/data/Trip ${index}`, parent: "1" })),
];
const starInTree = (label) => click(button(label, section("All folders")));

test("the tree stays in place when a star changes the favorites above it", async (t) => {
  useFakeTime(t);
  const { scrollTo, treePosition } = layOut(t);
  const stash = await open({ folders: longLibrary, settings: { favorites: ["/data"] } });
  scrollTo(100);
  const place = treePosition();

  await starInTree("Add Trip 5 to favorites");
  assert.deepEqual([favorites().length, treePosition()], [2, place]);
  await starInTree("Remove Trip 5 from favorites");
  assert.deepEqual([favorites().length, treePosition()], [1, place]);

  stash.failNext("disk full");
  const release = stash.hold();
  await starInTree("Add Trip 5 to favorites");
  assert.deepEqual([favorites().length, treePosition()], [2, place]);
  release();
  await settle();
  assert.ok(says("Could not save the favorite: disk full"));
  assert.deepEqual([favorites().length, treePosition()], [1, place]);

  await search(t, "trip 6");
  await click(button("Add Trip 6 to favorites"));
  type("");
  assert.deepEqual([favorites().length, treePosition()], [2, place]);
});

test("the tree stays in place at the bottom of the list", async (t) => {
  const { scrollTo, bottom, treePosition } = layOut(t);
  await open({ folders: longLibrary, settings: { favorites: ["/data", "/data/Trip 8"] } });
  scrollTo(bottom());
  const place = treePosition();
  await starInTree("Remove Trip 8 from favorites");
  assert.deepEqual([favorites().length, treePosition()], [1, place]);
  await starInTree("Add Trip 8 to favorites");
  assert.deepEqual([favorites().length, treePosition()], [2, place]);
});

test("the tree stays in place at the bottom when a failed save takes a star away", async (t) => {
  const { scrollTo, bottom, treePosition } = layOut(t);
  const stash = await open({ folders: longLibrary, settings: { favorites: ["/data"] } });
  stash.failNext("disk full");
  const release = stash.hold();
  await starInTree("Add Trip 8 to favorites");
  scrollTo(bottom());
  const place = treePosition();
  release();
  await settle();
  assert.ok(says("Could not save the favorite: disk full"));
  assert.deepEqual([favorites().length, treePosition()], [1, place]);
});

test("a late failure of the look-up does not scroll the list, also not during a search", async (t) => {
  const { scrollTop } = layOut(t);
  const folders = longLibrary.slice(1).map(({ id, path }) => ({ id, path }));
  const setup = { folders, settings: { favorites: ["/data/Trip 1"] } };
  for (const searching of [false, true]) {
    const stash = fakeStash(setup);
    show();
    const releaseSettings = stash.hold();
    await settle();
    const releasePaths = stash.hold();
    stash.failNext("no answer", "load");
    releaseSettings();
    await settle();
    if (searching) type("trip");
    releasePaths();
    await settle();
    if (searching) type("");
    assert.ok(says("Could not load the folders.", section("Favorites")));
    assert.equal(scrollTop(), 0);
    act(() => root.unmount());
    document.body.replaceChildren();
  }
});

test("typing searches after 250 ms and lists results with their parent folder", async (t) => {
  useFakeTime(t);
  const stash = await open({
    folders: [...library, { id: "8", path: "C:\\Tools" }, { id: "9", path: "/Tools" }],
    settings: { favorites: ["/data/Cooking"] },
  });
  assert.equal(searchBox().placeholder, "Find a folder...");
  type("to");
  await pass(t, 200);
  type("tool");
  await pass(t, 249);
  assert.deepEqual(searches(stash), []);
  assert.ok(says("Loading..."));
  assert.equal(section("Favorites"), undefined);
  assert.equal(section("All folders"), undefined);
  await pass(t, 1);
  assert.deepEqual(searches(stash), ['"tool"']);
  assert.deepEqual(parents(), ["/", "/data/Workshop", "C:\\"]);
  assert.equal(document.querySelectorAll("[aria-expanded]").length, 0);

  await click(button("Tools/data/Workshop"));
  assert.deepEqual(chosen, [{ id: "4", path: "/data/Workshop/Tools" }]);
});

test("clearing the search brings back the tree with the same folders open", async (t) => {
  useFakeTime(t);
  const stash = await open({ folders: library });
  await click(button("Show subfolders of Workshop"));
  const list = document.querySelector(".sff-list");
  list.scrollTop = 40;
  await search(t, "cook");
  assert.equal(list.scrollTop, 0);
  assert.deepEqual(parents(), ["/data"]);
  await click(button("Add Cooking to favorites"));
  button("Remove Cooking from favorites");
  const before = stash.requests.length;
  type(" ");
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop", "Garden", "Tools"]);
  assert.deepEqual(favorites(), ["Cooking"]);
  assert.equal(list.scrollTop, 40);
  button("Remove Cooking from favorites", section("All folders"));
  await pass(t, 250);
  assert.equal(stash.requests.length, before);
});

test("a late reply to an earlier search is ignored", async (t) => {
  useFakeTime(t);
  const stash = await open({ folders: library });
  const releaseFirst = stash.hold();
  await search(t, "garden");
  const releaseSecond = stash.hold();
  await search(t, "tools");
  releaseSecond();
  await settle();
  assert.deepEqual(parents(), ["/data/Workshop"]);
  button("Add Tools to favorites");
  releaseFirst();
  await settle();
  button("Add Tools to favorites");
  assert.equal(buttons("Add Garden to favorites").length, 0);
});

test("earlier results stay until the new ones arrive, which start at the top", async (t) => {
  useFakeTime(t);
  const stash = await open({ folders: library });
  await search(t, "garden");
  const release = stash.hold();
  await search(t, "tools");
  button("Add Garden to favorites");
  assert.ok(document.querySelector("[aria-busy=true]"));
  const list = document.querySelector(".sff-list");
  list.scrollTop = 40;
  release();
  await settle();
  assert.equal(list.scrollTop, 0);
  button("Add Tools to favorites");
  assert.equal(document.querySelector("[aria-busy=true]"), null);
});

test("an empty library and no matches each show their text", async (t) => {
  useFakeTime(t);
  await open({ folders: [] });
  assert.ok(says("Stash has no folders yet. Scan your library first.", section("All folders")));
  await search(t, "nothing");
  assert.ok(says("No folders found."));
  assert.ok(!says("Stash has no folders yet."));
});

test("more than 100 results are cut off with a hint", async (t) => {
  useFakeTime(t);
  const trips = Array.from({ length: 101 }, (_, index) => ({ id: String(index), path: `/data/Trip ${index}` }));
  await open({ folders: trips });
  await search(t, "trip 1");
  assert.ok(!says("Showing the first 100."));
  await search(t, "trip");
  assert.equal(rows().length, 100);
  assert.ok(says("Showing the first 100. Type more to narrow it down."));
});

test("when the folders fail to load, favorites still work, and Try again loads again", async () => {
  const stash = fakeStash({ folders: library, settings: { favorites: ["/data/Cooking"] } });
  stash.failNext("no answer", "load");
  show();
  await settle();
  assert.ok(says("Could not load the folders.", section("All folders")));
  await click(button("Cooking", section("Favorites")));
  assert.deepEqual(chosen, [{ id: "3", path: "/data/Cooking" }]);
  await tryAgain(stash, section("All folders"));
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop"]);
});

test("when the favorites fail to load, folders still work, and Try again loads again", async () => {
  const stash = fakeStash({ folders: library, settings: { favorites: ["/data/Cooking"] } });
  show();
  stash.failNext("no answer", "load");
  await settle();
  assert.ok(says("Could not load the folders.", section("Favorites")));
  assert.equal(button("Add Workshop to favorites").disabled, true);
  await click(button("Workshop"));
  assert.deepEqual(chosen, [{ id: "2", path: "/data/Workshop" }]);
  await tryAgain(stash, section("Favorites"));
  assert.deepEqual(favorites(), ["Cooking"]);
  assert.equal(button("Add Workshop to favorites").disabled, false);
});

test("when looking up the favorites fails, their rows stay, with Try again below", async () => {
  const stash = fakeStash({ folders: library, settings: { favorites: ["/data/Cooking"] } });
  show();
  const release = stash.hold();
  await settle();
  stash.failNext("no answer", "load");
  release();
  await settle();
  assert.deepEqual(favorites(), ["Cooking"]);
  assert.equal(document.querySelectorAll(".sff-missing").length, 0);
  assert.ok(section("Favorites").textContent.endsWith("Could not load the folders.Try again"));
  await tryAgain(stash, section("Favorites"));
  button("Cooking", section("Favorites"));
});

test("subfolders that fail to load say so under their folder, with Try again", async () => {
  const stash = await open({ folders: library });
  stash.failNext("no answer", "load");
  await click(button("Show subfolders of Workshop"));
  const workshop = button("Workshop").closest("li");
  assert.ok(says("Could not load the folders.", workshop));
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop"]);
  await tryAgain(stash, workshop);
  assert.deepEqual(rows(workshop), ["Workshop", "Garden", "Tools"]);
});

test("opening a folder again after a failure also loads again", async () => {
  const stash = await open({ folders: library });
  stash.failNext("no answer", "load");
  await click(button("Show subfolders of Workshop"));
  await click(button("Show subfolders of Workshop"));
  await click(button("Show subfolders of Workshop"));
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop", "Garden", "Tools"]);
});

test("a failed search says so, and Try again searches again", async (t) => {
  useFakeTime(t);
  const stash = await open({ folders: library });
  stash.failNext("no answer", "load");
  await search(t, "tools");
  assert.ok(says("Could not load the folders."));
  await click(button("Try again"));
  await pass(t, 250);
  button("Add Tools to favorites");
});

test("a save without an answer puts the star back, and the next click works", async (t) => {
  useFakeTime(t);
  const stash = await open({ folders: library });
  const release = stash.hold();
  await click(button("Add Workshop to favorites"));
  await pass(t, 15000);
  assert.ok(says("Could not save the favorite: Stash did not answer in time."));
  assert.deepEqual(favorites(), []);
  release();
  await settle();
  await click(button("Add Workshop to favorites"));
  assert.ok(!says("Could not save the favorite"));
  assert.deepEqual(favorites(), ["Workshop"]);
  assert.deepEqual(stash.settings.favorites, ["/data/Workshop"]);
});

test("a pop-up opened while a save gets no answer loads after all, also with Try again", async (t) => {
  useFakeTime(t);
  const stash = await open({ folders: library, settings: { favorites: ["/data/Cooking"] } });
  const release = stash.hold();
  await click(button("Add Workshop to favorites"));
  act(() => root.unmount());
  document.body.replaceChildren();

  show();
  await settle();
  assert.equal(document.querySelector(".sff-list").textContent, "Loading...");
  await pass(t, 15000); // the save gives up, and the favorites are asked for
  await pass(t, 15000);
  assert.ok(says("Could not load the folders.", section("Favorites")));
  assert.ok(says("Could not load the folders.", section("All folders")));
  release();
  await settle();
  await click(button("Try again", section("All folders")));
  await click(button("Try again", section("Favorites")));
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop"]);
  assert.deepEqual(favorites(), ["Cooking"]);
});

test("folders in currentIds are marked with aria-current", async () => {
  await open({ folders: library, settings: { favorites: ["/data/Cooking"] } }, ["3"]);
  const marked = [...document.querySelectorAll("[aria-current]")];
  assert.deepEqual(marked, [button("Cooking", section("Favorites")), button("Cooking", section("All folders"))]);
  assert.deepEqual(marked.map((element) => element.getAttribute("aria-current")), ["true", "true"]);
});

const trips = Array.from({ length: 10 }, (_, index) => ({ id: `t${index}`, path: `/data/Trip ${index}`, parent: "1" }));
const deepLibrary = [
  { id: "1", path: "/data" },
  ...trips,
  { id: "a", path: "/data/Trip 7/Lake", parent: "t7" },
  { id: "b", path: "/data/Trip 7/Lake/Boats", parent: "a" },
  { id: "c", path: "/data/Trip 7/Lake/Boats/Red", parent: "b" },
  { id: "8", path: "/backup" },
  { id: "9", path: "/backup/Old", parent: "8" },
];
/** Where the row of a folder in the tree is in the visible part of the list. */
const visiblePlace = (name, scrollTop) =>
  button(name, section("All folders")).closest(".sff-row").offsetTop - scrollTop();
const MIDDLE = (LIST_HEIGHT - ROW_HEIGHT) / 2;

test("the pop-up opens at the current folder, with the folders it is in open", async (t) => {
  const { scrollTop } = layOut(t);
  await open({ folders: deepLibrary }, ["b"]);
  assert.deepEqual(tree(), ["backup", "data", ...trips.slice(0, 8).map(({ path }) => path.slice(6)),
    "Lake", "Boats", "Trip 8", "Trip 9"]);
  assert.equal(button("Show subfolders of Boats").getAttribute("aria-expanded"), "false");
  assert.equal(button("Show subfolders of backup").getAttribute("aria-expanded"), "false");
  assert.equal(visiblePlace("Boats", scrollTop), MIDDLE);
});

test("the pop-up goes to the folder in the tree, also if it is a favorite", async (t) => {
  const { scrollTop } = layOut(t);
  await open({ folders: deepLibrary, settings: { favorites: ["/data/Trip 7/Lake/Boats"] } }, ["b"]);
  assert.deepEqual(favorites(), ["Boats"]);
  assert.equal(visiblePlace("Boats", scrollTop), MIDDLE);
});

test("without a filter, or if the current folder can be seen anyway, the list stays at the top", async (t) => {
  const { scrollTop } = layOut(t);
  const cases = [[[], ["backup", "data"]], [["8"], ["backup", "data"]], [["t1"], ["backup", "data", "Trip 0", "Trip 1"]]];
  for (const [current, expected] of cases) {
    await open({ folders: deepLibrary }, current);
    assert.deepEqual([tree().slice(0, 4), scrollTop()], [expected, 0]);
    act(() => root.unmount());
    document.body.replaceChildren();
  }
});

test("the pop-up waits for the slowest folder on the way", async (t) => {
  const { scrollTop } = layOut(t);
  fakeStash({ folders: deepLibrary });
  const client = window.PluginApi.utils.StashService.getClient();
  const { query } = client;
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  client.query = async (options) => {
    const reply = await query(options);
    if (options.variables?.folder_filter?.parent_folder?.value?.includes("1")) await held;
    return reply;
  };
  show(["b"]);
  await settle();
  assert.deepEqual([tree(), scrollTop()], [["backup", "data"], 0]);
  release();
  await settle();
  assert.equal(visiblePlace("Boats", scrollTop), MIDDLE);
});

test("with several current folders, all are shown, and the pop-up goes to the first", async (t) => {
  const { scrollTop } = layOut(t);
  await open({ folders: deepLibrary }, ["b", "a", "9"]);
  assert.ok(["Old", "Lake", "Boats"].every((name) => tree().includes(name)));
  assert.equal(scrollTop(), 0);
});

test("a current folder that Stash no longer knows opens the pop-up as without a filter", async () => {
  await open({ folders: library }, ["99"]);
  assert.deepEqual(tree(), ["data", "Cooking", "Workshop"]);
  assert.ok(!says("Could not load the folders."));
});

test("the way to the current folder may fail halfway, and Try again goes on", async () => {
  const stash = fakeStash({ folders: deepLibrary });
  const release = stash.hold();
  show(["b"]);
  await settle();
  stash.failNext("no answer", "load");
  release();
  await settle();
  assert.equal(buttons("Try again").length, 1);
  await click(button("Try again"));
  assert.ok(tree().includes("Boats"));
});

test("who is quicker than Stash is not taken to the current folder", async (t) => {
  useFakeTime(t);
  const { scrollTo, scrollTop } = layOut(t);
  const inList = (event) => document.querySelector(".sff-list").dispatchEvent(event);
  const actions = {
    wheel: () => inList(new window.WheelEvent("wheel", { bubbles: true })),
    press: () => inList(new window.MouseEvent("pointerdown", { bubbles: true })),
    key: () => inList(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })),
    search: () => type("trip"),
  };
  for (const [name, action] of Object.entries(actions)) {
    const stash = fakeStash({ folders: deepLibrary });
    show(["b"]);
    const release = stash.hold(); // The first requests are answered, those for the way to the folder are not.
    await settle();
    act(action);
    release();
    await settle();
    if (name === "search") type("");
    assert.equal(scrollTop(), 0, name);
    scrollTo(0);
    act(() => root.unmount());
    document.body.replaceChildren();
  }
});

test("names have the full path as title, and a gray favorite also says why", async () => {
  await open({ folders: library, settings: { favorites: ["/data/Gone"] } });
  assert.equal(button("Workshop").title, "/data/Workshop");
  assert.equal(document.querySelector(".sff-missing").title,
    "/data/Gone\nStash does not know this folder anymore.");
});

test("the search box has focus, and focus stays inside when a favorite goes", async () => {
  await open({ folders: library, settings: { favorites: ["/data/Cooking"] } });
  assert.equal(document.activeElement, searchBox());
  const star = button("Remove Cooking from favorites", section("Favorites"));
  star.focus();
  await click(star);
  assert.equal(document.activeElement, document.querySelector(".sff-list"));
});

test("on a touch screen the list has focus, so that no keyboard covers it", async (t) => {
  t.after(() => delete window.matchMedia);
  for (const coarse of [true, false]) {
    window.matchMedia = (query) => ({ matches: query === "(pointer: coarse)" && coarse });
    await open({ folders: library });
    const expected = coarse ? document.querySelector(".sff-list") : searchBox();
    assert.ok(document.activeElement === expected, `The focus is wrong with coarse: ${coarse}`);
    act(() => root.unmount());
    document.body.replaceChildren();
  }
});

test("after closing, nothing more is requested", async (t) => {
  useFakeTime(t);
  const stash = fakeStash({ folders: library, settings: { favorites: ["/data/Cooking"] } });
  const release = stash.hold();
  show();
  await settle();
  type("tools");
  act(() => root.unmount());
  const before = stash.requests.length;
  release();
  await pass(t, 250);
  assert.equal(stash.requests.length, before);
});

test("as a browser script it loads without Stash and joins the plugin's other files", () => {
  const browserWindow = { SceneFolderFilter: { api: "kept" } };
  Object.defineProperty(browserWindow, "PluginApi", {
    get() {
      throw new Error("PluginApi was used while loading");
    },
  });
  vm.runInNewContext(fs.readFileSync(scriptPath, "utf8"), { window: browserWindow });
  assert.equal(browserWindow.SceneFolderFilter.api, "kept");
  assert.equal(typeof browserWindow.SceneFolderFilter.Picker, "function");
});
