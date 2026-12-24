require("./support/browser.js");
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const ReactDOM = require("react-dom");
const { createRoot } = require("react-dom/client");
const ReactRouterDOM = require("react-router-dom");
const Bootstrap = require("react-bootstrap");
const { gql } = require("@apollo/client/core");
const { fakeStash } = require("./support/fakeStash.js");

/** All that the plugin needs from Stash, except what fakeStash adds. Patches are kept in the given list. */
const pluginApi = (patches = []) => ({
  React,
  ReactDOM,
  GQL: { FindRootFoldersForSelectDocument: {} },
  libraries: { ReactRouterDOM, Bootstrap, Apollo: { gql } },
  patch: { after: (name, patch) => patches.push({ name, patch }) },
});

const patches = [];
window.PluginApi = pluginApi(patches);
fakeStash();
const { withFolder, readFolderFilter } = require("../plugins/sceneFolderFilter/filterUrl.js");
require("../plugins/sceneFolderFilter/api.js");
require("../plugins/sceneFolderFilter/picker.js");
const scriptPath = require.resolve("../plugins/sceneFolderFilter/main.js");
require(scriptPath);

const { act, createElement: h, Fragment, useState } = React;

const library = [
  { id: "1", path: "/data" },
  { id: "2", path: "/data/Workshop", parent: "1" },
  { id: "3", path: "/data/Cooking", parent: "1" },
];
const WORKSHOP = { id: "2", path: "/data/Workshop" };
const COOKING = { id: "3", path: "/data/Cooking" };

const encode = (criterion) => encodeURIComponent(JSON.stringify(criterion).replace(/{/g, "(").replace(/}/g, ")"));
const label = ({ id, path }) => ({ id, label: path });
const folderCriterion = (items, excluded = []) => `c=${encode({
  type: "folder",
  modifier: "INCLUDES",
  value: { items: items.map(label), excluded: excluded.map(label), depth: -1 },
})}`;

let root;
let router;
let change; // changes the state of the page, as in change({ selecting: true })

/** Stash's list of scenes, with the parts that matter here. Not patched yet. */
function SceneListPage({ initially }) {
  const [state, setState] = useState({ toolbar: true, ...initially });
  change = (changes) => act(() => setState((before) => ({ ...before, ...changes })));
  if (state.loading) return null;

  const { selecting, version, scenes = 0 } = state;
  return h("div", { className: "item-list-container" },
    h("div", { className: "sidebar" }, h("div", { className: "search-term-input" }, h("input"))),
    state.toolbar && h("div", { key: version, className: "filtered-list-toolbar btn-toolbar" },
      selecting
        ? h("div", { className: "selected-items-info" }, "1")
        : h(Fragment, null,
          h("div", { className: "search-term-input" }, h("input")),
          h("div", { className: "btn-group" }, h("button", { className: "filter-button" }, "Filter"))),
      h("div", { className: "operations" })),
    h("div", { className: "scenes" }, Array.from({ length: scenes }, (_, index) => h("div", { key: index }))));
}

/** Runs the patches as Stash does: with React's own arguments, and then the result. */
function FilteredSceneList(...args) {
  return patches
    .filter(({ name }) => name === "FilteredSceneList")
    .reduce((result, { patch }) => patch(...args, result), h(SceneListPage, args[0]));
}

function RouterProbe() {
  router = ReactRouterDOM.useHistory();
  return null;
}

const settle = () => act(() => new Promise(setImmediate));

/** Shows the page without waiting for anything. */
function show(search = "", { view = "scenes", initially, strict } = {}) {
  const page = h(ReactRouterDOM.MemoryRouter, { initialEntries: ["/studios", { pathname: "/scenes", search }], initialIndex: 1 },
    h(RouterProbe),
    h(ReactRouterDOM.Route, { path: "/scenes" }, h(FilteredSceneList, { view, initially })));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(strict ? h(React.StrictMode, null, page) : page));
}

async function open(search, options) {
  const stash = fakeStash({ folders: library, ...options });
  show(search, options);
  await settle();
  return stash;
}

/** For elements. assert.equal would describe both in full, with all of React behind them. */
const assertSame = (actual, expected) => assert.ok(actual === expected, "Not the expected element");

const hosts = () => [...document.querySelectorAll(".sff-host")];
const labelOf = (element) => element.getAttribute("aria-label") ?? element.textContent;
const find = (name, area = document) => [...area.querySelectorAll("button")].find((button) => labelOf(button) === name);
const clearButton = () => find("Clear the folder filter");
const popup = () => document.querySelector(".sff-popover");
const toolbar = () => document.querySelector(".filtered-list-toolbar");
const toolbarSearch = () => toolbar().querySelector(".search-term-input");
const search = () => router.location.search;
const filteredIds = () => readFolderFilter(search())?.folders.map(({ id }) => id);

function folderButton() {
  const button = [...document.querySelectorAll("button")].find((element) => labelOf(element).startsWith("Filter by folder"));
  assert.ok(button, "There is no folder button");
  return button;
}

/** What a browser does for a click with the mouse. */
async function press(element) {
  const fire = (type) => act(() => {
    element.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  });
  fire("mousedown");
  act(() => element.closest("button, input, [tabindex]")?.focus());
  fire("mouseup");
  fire("click");
  await settle();
}

/** Presses a key where the focus is, and tells whether the browser would still do what it does for that key. */
async function pressKey(key, code, { shiftKey = false } = {}) {
  const target = document.activeElement;
  const isText = key.length === 1 || key === "Enter";
  const goesOn = [];
  for (const type of ["keydown", ...(isText ? ["keypress"] : []), "keyup"]) {
    const event = new window.KeyboardEvent(type, {
      key, shiftKey, keyCode: code, charCode: type === "keypress" ? code : 0, bubbles: true, cancelable: true,
    });
    act(() => goesOn.push(target.dispatchEvent(event)));
  }
  await settle();
  return goesOn.every(Boolean);
}

const pressEscape = () => pressKey("Escape", 27);
const pressTab = (options) => pressKey("Tab", 9, options);

/** Listens where Stash's shortcuts do, and returns the list of what arrives there. */
function listenForShortcuts(t) {
  const arrived = [];
  const listen = ({ type, key }) => arrived.push(`${type} ${key}`);
  for (const type of ["keydown", "keypress"]) {
    document.addEventListener(type, listen);
    t.after(() => document.removeEventListener(type, listen));
  }
  return arrived;
}

async function openPopup() {
  await press(folderButton());
  assert.ok(popup(), "The pop-up did not open");
}

function assertInPlace() {
  assert.equal(hosts().length, 1);
  assertSame(hosts()[0].previousElementSibling, toolbarSearch());
  assert.ok(hosts()[0].nextElementSibling.querySelector(".filter-button"));
  assert.ok(hosts()[0].contains(folderButton()));
}

const calls = (method) => method.mock.calls.map((call) => call.arguments);

// React-Bootstrap 1 causes this one by itself, in development only.
const isAboutBootstrap = ([message, component]) => message.includes("defaultProps") && component === "Overlay";
const errors = () => calls(console.error).filter((parts) => !isAboutBootstrap(parts));

beforeEach((t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  assert.equal(hosts().length, 0, "The button outlived the page");
  assert.ok(!popup(), "The pop-up outlived the page");
  document.body.replaceChildren();
  assert.deepEqual(errors(), [], "React had something to complain about");
  assert.deepEqual(calls(console.warn), []);
});

test("the button is directly right of the search box", async () => {
  await open();
  assertInPlace();
  assert.equal(folderButton().textContent, "");
  assert.equal(labelOf(folderButton()), "Filter by folder");
  assert.equal(folderButton().getAttribute("aria-expanded"), "false");
  assert.ok(!folderButton().classList.contains("active"));
});

test("not on another view", async () => {
  await open("", { view: "performer_scenes" });
  assert.ok(toolbarSearch());
  assert.equal(hosts().length, 0);
});

test("the button appears once a page that was loading shows its toolbar", async () => {
  await open("", { initially: { loading: true } });
  assert.equal(hosts().length, 0);
  change({ loading: false, toolbar: false });
  await settle();
  assert.equal(hosts().length, 0);
  change({ toolbar: true });
  await settle();
  assertInPlace();
});

test("gone while scenes are selected, back once afterwards", async () => {
  await open(folderCriterion([WORKSHOP]));
  for (let round = 0; round < 3; round++) {
    change({ selecting: true });
    await settle();
    assert.equal(hosts().length, 0);
    change({ selecting: false });
    await settle();
    assertInPlace();
    assert.equal(folderButton().textContent, "Workshop");
  }
});

test("one button after quick redraws", async () => {
  await open();
  change({ selecting: true });
  change({ selecting: false });
  change({ version: 2 });
  change({ selecting: true });
  change({ version: 3, selecting: false });
  await settle();
  assertInPlace();
});

test("one button that works in React's strict mode", async () => {
  await open("", { strict: true });
  assertInPlace();
  await openPopup();
  await press(find("Cooking", popup()));
  assert.deepEqual(filteredIds(), ["3"]);
  assertInPlace();
});

test("another plugin that wants the same place does not start an endless fight", async () => {
  await open();
  const other = document.createElement("span");
  let moves = 0;
  const observer = new MutationObserver(() => {
    if (moves < 50 && other.previousElementSibling !== toolbarSearch()) {
      moves++;
      toolbarSearch().after(other);
    }
  });
  observer.observe(toolbar(), { childList: true });
  toolbar().append(document.createElement("i"));
  await settle();
  observer.disconnect();
  assert.equal(moves, 1);
  assert.equal(hosts().length, 1);
  assertSame(hosts()[0].previousElementSibling, other);
});

test("only the surroundings of the list are watched, and only while the page is shown", async (t) => {
  const observe = t.mock.method(MutationObserver.prototype, "observe");
  const disconnect = t.mock.method(MutationObserver.prototype, "disconnect");
  await open();
  assert.equal(calls(observe).length, 1);
  assertSame(calls(observe)[0][0], document.querySelector(".item-list-container").parentElement);
  const { length: before } = calls(disconnect);
  act(() => router.push("/studios"));
  assert.equal(calls(disconnect).length, before + 1);
});

test("a change in the list of scenes leaves the button alone", async (t) => {
  await open();
  const after = t.mock.method(Element.prototype, "after");
  change({ scenes: 40 });
  await settle();
  assert.equal(calls(after).length, 0);
  assertInPlace();
});

test("the button opens the pop-up with the search box ready, and closes it again", async () => {
  await open();
  await openPopup();
  assert.equal(folderButton().getAttribute("aria-expanded"), "true");
  assertSame(popup().parentElement, document.body);
  assert.equal(popup().getAttribute("role"), "dialog");
  assertSame(document.activeElement, popup().querySelector("input"));
  assert.ok(find("Cooking", popup()));

  await press(folderButton());
  assert.ok(!popup());
  assert.equal(folderButton().getAttribute("aria-expanded"), "false");
});

test("the button also works without a mouse, where there is only a click", async () => {
  await open();
  act(() => folderButton().click());
  await settle();
  assert.ok(popup());
  act(() => folderButton().click());
  await settle();
  assert.ok(!popup());
});

test("choosing sets the folder in the address and closes the pop-up", async () => {
  await open("q=summer&sortby=date&p=4");
  await openPopup();
  const { length } = router;
  await press(find("Workshop", popup()));
  assert.equal(search(), `?${withFolder("q=summer&sortby=date", WORKSHOP)}`);
  assert.equal(router.action, "REPLACE");
  assert.equal(router.length, length);
  assert.equal(router.location.pathname, "/scenes");
  assert.ok(!popup());
  assert.equal(folderButton().textContent, "Workshop");
  assertSame(document.activeElement, folderButton());
});

test("choosing replaces the folder, and starts from the address as it is by then", async () => {
  await open(folderCriterion([WORKSHOP]));
  await openPopup();
  assert.deepEqual([...popup().querySelectorAll("[aria-current]")].map(labelOf), ["Workshop"]);
  act(() => router.replace({ pathname: "/scenes", search: `q=winter&${folderCriterion([WORKSHOP])}` }));
  await press(find("Cooking", popup()));
  assert.equal(search(), `?${withFolder("q=winter", COOKING)}`);
  assert.equal(folderButton().textContent, "Cooking");
});

test("x shows only with a folder filter, and keeps the search, sorting and other filters", async () => {
  const others = `q=summer&sortby=date&c=${encode({ type: "organized", modifier: "EQUALS", value: "true" })}`;
  await open(others);
  assert.ok(!clearButton());

  act(() => router.replace({ pathname: "/scenes", search: `${others}&${folderCriterion([WORKSHOP])}&p=3` }));
  assertSame(clearButton().parentElement, folderButton().parentElement);
  await press(clearButton());
  assert.equal(search(), `?${others}`);
  assert.equal(router.action, "REPLACE");
  assert.ok(!clearButton());
  assert.equal(folderButton().textContent, "");
  assertSame(document.activeElement, folderButton());
});

test("x as the only filter does not leave the address empty", async () => {
  await open(folderCriterion([WORKSHOP]));
  await press(clearButton());
  assert.equal(search(), "?p=1");
});

test("x also closes an open pop-up", async () => {
  await open(folderCriterion([WORKSHOP]));
  await openPopup();
  act(() => clearButton().click());
  await settle();
  assert.ok(!popup());
  assert.ok(!clearButton());
});

test("a filter set in the sidebar shows on the button", async () => {
  await open();
  const expected = [
    [[[WORKSHOP]], "Workshop", "/data/Workshop"],
    [[[WORKSHOP, COOKING]], "2 folders", "/data/Workshop\n/data/Cooking"],
    [[[], [COOKING]], "Folder filter", "Not in /data/Cooking"],
    [[[WORKSHOP], [COOKING]], "Workshop", "/data/Workshop\nNot in /data/Cooking"],
  ];
  for (const [folders, text, title] of expected) {
    act(() => router.replace({ pathname: "/scenes", search: folderCriterion(...folders) }));
    assert.equal(folderButton().textContent, text);
    assert.equal(labelOf(folderButton()), `Filter by folder: ${text}`);
    assert.equal(folderButton().title, title);
    assert.ok(folderButton().classList.contains("active"));
    assert.ok(clearButton());
  }
});

test("the name on the button comes from the path, whatever system the folder is on", async () => {
  await open();
  const names = [
    ["/data/New/Clips", "Clips"],
    ["D:\\Media\\Clips", "Clips"],
    ["D:\\", "D:\\"],
    ["/", "/"],
    ["\\\\nas\\Share", "\\\\nas\\Share"],
    ["\\\\nas\\Share\\Clips", "Clips"],
  ];
  for (const [path, name] of names) {
    act(() => router.replace({ pathname: "/scenes", search: folderCriterion([{ id: "9", path }]) }));
    assert.equal(folderButton().textContent, name);
  }
});

test("a damaged folder filter in the address does not break the page", async () => {
  await open(folderCriterion([{ id: "9" }]));
  assert.equal(folderButton().textContent, "9");
  act(() => router.replace({ pathname: "/scenes", search: folderCriterion([]) }));
  assert.equal(folderButton().textContent, "");
  assert.ok(!clearButton());
});

test("Escape and a click outside close the pop-up; Escape returns focus to the button", async () => {
  await open();
  await openPopup();
  await pressEscape();
  assert.ok(!popup());
  assertSame(document.activeElement, folderButton());

  await openPopup();
  const input = toolbarSearch().querySelector("input");
  await press(input);
  assert.ok(!popup());
  assertSame(document.activeElement, input);
});

test("Escape in the pop-up closes only the pop-up, wherever its focus is", async (t) => {
  const arrived = listenForShortcuts(t);
  await open();
  const places = {
    "the search box": () => popup().querySelector("input"),
    "an arrow": () => find("Show subfolders of data", popup()),
    "a star": () => find("Add Cooking to favorites", popup()),
    "the list": () => popup().querySelector(".sff-list"),
    "the edge": () => popup(),
  };
  for (const [name, place] of Object.entries(places)) {
    await openPopup();
    act(() => place().focus());
    assertSame(document.activeElement, place());
    await pressEscape();
    assert.ok(!popup(), `Still open after Escape on ${name}`);
    assert.deepEqual(arrived, [], `Escape on ${name} reached Stash`);
  }
});

test("keys pressed in the pop-up work there, but do not reach Stash's shortcuts", async (t) => {
  const arrived = listenForShortcuts(t);
  await open();
  await openPopup();
  for (const place of [popup().querySelector("input"), find("Cooking", popup())]) {
    act(() => place.focus());
    for (const [key, code] of [["f", 102], [" ", 32], ["Enter", 13], ["Tab", 9]]) {
      assert.ok(await pressKey(key, code), `"${key}" does nothing any more`);
    }
  }
  assert.deepEqual(arrived, []);
  assert.ok(popup());
});

test("keys on the button in the toolbar reach Stash's shortcuts only while the pop-up is closed", async (t) => {
  const arrived = listenForShortcuts(t);
  await open();
  await openPopup();
  act(() => folderButton().focus());
  await pressKey("f", 102);
  await pressEscape();
  assert.ok(!popup());
  assert.deepEqual(arrived, []);

  assertSame(document.activeElement, folderButton());
  await pressKey("f", 102);
  await pressEscape();
  assert.deepEqual(arrived, ["keydown f", "keypress f", "keydown Escape"]);
});

test("Tab moves within the pop-up", async () => {
  await open();
  await openPopup();
  const moves = [
    [popup().querySelector("input"), {}],
    [popup().querySelector(".sff-list"), {}],
    [popup().querySelector(".sff-list"), { shiftKey: true }],
    [find("Cooking", popup()), {}],
    [find("Cooking", popup()), { shiftKey: true }],
    [popup(), {}],
  ];
  for (const [element, options] of moves) {
    act(() => element.focus());
    assert.ok(await pressTab(options), "The browser does not move the focus any more");
    assert.ok(popup());
    assertSame(document.activeElement, element); // jsdom itself does not move it
  }
});

test("Tab past the last button closes the pop-up and goes on from the folder button", async () => {
  await open();
  await openPopup();
  act(() => find("Add Workshop to favorites", popup()).focus());
  assert.ok(await pressTab(), "The browser does not go on to what comes after the folder button");
  assert.ok(!popup());
  assertSame(document.activeElement, folderButton());
});

test("the last button may also be a folder, while the stars are disabled", async (t) => {
  t.mock.method(window.SceneFolderFilter.api, "loadFavorites", () => Promise.reject(new Error("no answer")));
  await open();
  await openPopup();
  assert.ok(find("Add Workshop to favorites", popup()).disabled);
  act(() => find("Workshop", popup()).focus());
  await pressTab();
  assert.ok(!popup());
  assertSame(document.activeElement, folderButton());
});

test("Shift+Tab before the search box closes the pop-up and stops at the folder button", async () => {
  await open();
  for (const place of [() => popup().querySelector("input"), () => popup()]) {
    await openPopup();
    act(() => place().focus());
    assert.ok(!await pressTab({ shiftKey: true }), "The browser would go past the folder button");
    assert.ok(!popup());
    assertSame(document.activeElement, folderButton());
  }
});

/** Types in the pop-up's search box. */
function typeInPopup(text) {
  const input = popup().querySelector("input");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function assertTabStays(text) {
  const input = popup().querySelector("input");
  assertSame(document.activeElement, input);
  assert.ok(!await pressTab(), "The browser would move the focus out of the pop-up");
  assert.ok(popup(), "Tab closed the pop-up");
  assertSame(document.activeElement, input);
  assert.equal(input.value, text);
}

async function assertTabMoves() {
  assert.ok(await pressTab(), "The browser does not move the focus any more");
  assert.ok(popup());
}

test("Tab in the search box waits while the folders load", async () => {
  const stash = await open();
  const releaseFavorites = stash.hold();
  await openPopup();
  await assertTabStays("");
  const releaseTop = stash.hold();
  releaseFavorites();
  releaseTop();
  await settle();
  await assertTabMoves();
});

test("Tab waits at the end of the favorites while the tree loads", async (t) => {
  let answer;
  const topFolders = () => new Promise((resolve) => { answer = resolve; });
  t.mock.method(window.SceneFolderFilter.api, "topFolders", topFolders);
  await open("", { settings: { favorites: ["/data/Cooking"] } });
  await openPopup();
  await assertTabMoves(); // to the favorite
  const star = find("Remove Cooking from favorites", popup());
  act(() => star.focus());
  assert.ok(!await pressTab());
  assert.ok(popup());
  assertSame(document.activeElement, star);

  await act(async () => answer([{ id: "1", path: "/data", name: "data", hasChildren: false }]));
  await assertTabMoves();
});

test("Tab in the search box waits before and during a search, also with earlier results", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stash = await open();
  await openPopup();
  for (const text of ["cook", "work"]) {
    typeInPopup(text);
    await assertTabStays(text); // the search has not started
    const release = stash.hold();
    act(() => t.mock.timers.tick(250));
    await settle();
    await assertTabStays(text); // it has no answer yet
    release();
    await settle();
    await assertTabMoves();
  }
  typeInPopup("nothing");
  act(() => t.mock.timers.tick(250));
  await settle();
  await pressTab();
  assert.ok(!popup(), "Tab is a trap when nothing is found");
});

test("Shift+Tab and Escape leave the pop-up also while it loads", async () => {
  const stash = await open();
  const release = stash.hold();
  for (const leave of [() => pressTab({ shiftKey: true }), pressEscape]) {
    await openPopup();
    await assertTabStays("");
    await leave();
    assert.ok(!popup());
    assertSame(document.activeElement, folderButton());
  }
  release();
});

test("clicks inside keep the pop-up open, also when they remove what was clicked", async () => {
  const stash = await open("", { settings: { favorites: ["/data/Cooking"] } });
  await openPopup();
  const favorites = () => popup().querySelector("section");
  const star = find("Remove Cooking from favorites", favorites());
  await press(star.querySelector("path"));
  assert.ok(!star.isConnected);
  assert.ok(popup());
  assert.deepEqual(stash.settings.favorites, []);
  await press(popup().querySelector("h6"));
  assert.ok(popup());
});

test("selecting text in the pop-up and letting go outside keeps it open", async () => {
  await open();
  await openPopup();
  const fire = (element, type) => act(() => {
    element.dispatchEvent(new window.MouseEvent(type, { bubbles: true, button: 0 }));
  });
  fire(popup().querySelector("input"), "mousedown");
  fire(document.body, "mouseup");
  fire(document.body, "click"); // browsers send it to what both places have in common
  await settle();
  assert.ok(popup());
});

test("the pop-up closes when scenes are selected, and stays closed afterwards", async () => {
  await open();
  await openPopup();
  change({ selecting: true });
  await settle();
  assert.ok(!popup());
  change({ selecting: false });
  await settle();
  assertInPlace();
  assert.ok(!popup());
});

test("the pop-up is no higher than the room below the button", async (t) => {
  let windowHeight;
  t.mock.getter(document.documentElement, "clientHeight", () => windowHeight);
  await open();
  folderButton().getBoundingClientRect = () => new DOMRect(100, 60, 40, 40);
  for (const [height, expected] of [[500, "384px"], [200, "84px"], [90, "0px"]]) {
    windowHeight = height;
    await openPopup();
    assert.equal(popup().style.maxHeight, expected);
    await pressEscape();
  }
});

test("the pop-up is wider while there is search text, and at once inside the window", async (t) => {
  // jsdom has no layout, so the window and the pop-up get their widths here.
  t.mock.getter(document.documentElement, "clientWidth", () => 1000);
  t.mock.getter(HTMLElement.prototype, "offsetWidth", function offsetWidth() {
    if (!this.matches(".sff-popover")) return 0;
    return this.classList.contains("sff-searching") ? 800 : 500;
  });
  const left = () => Number(/^translate(?:3d)?\((-?[\d.]+)px/.exec(popup().style.transform)[1]);
  await open();
  for (const [buttonLeft, browsing, searching] of [[100, 100, 100], [400, 400, 192], [900, 492, 192]]) {
    folderButton().getBoundingClientRect = () => new DOMRect(buttonLeft, 60, 40, 40);
    await openPopup();
    assert.equal(left(), browsing);
    const input = popup().querySelector("input");
    // Nothing is awaited in between, because the browser could draw the pop-up in the wrong place then.
    for (const text of ["c", "co", "", "  ", "  c"]) {
      typeInPopup(text);
      const wide = text.includes("c");
      assert.equal(popup().classList.contains("sff-searching"), wide, `"${text}"`);
      assert.equal(left(), wide ? searching : browsing, `"${text}" with the button at ${buttonLeft}`);
      assertSame(document.activeElement, input);
      assert.equal(input.value, text);
    }
    await pressEscape();
  }
});

test("after closing during a search, the pop-up opens again as for browsing", async () => {
  await open();
  for (const close of [pressEscape, () => press(folderButton()), () => press(toolbarSearch())]) {
    await openPopup();
    assert.ok(!popup().classList.contains("sff-searching"));
    typeInPopup("cook");
    assert.ok(popup().classList.contains("sff-searching"));
    await close();
    assert.ok(!popup());
  }
  await openPopup();
  assert.ok(!popup().classList.contains("sff-searching"));
});

test("leaving the page removes the button without errors", async () => {
  await open();
  await openPopup();
  const [host] = hosts();
  act(() => router.push("/studios"));
  await settle();
  assert.ok(!host.parentElement);
  assert.equal(hosts().length, 0);
  assert.ok(!popup());

  act(() => router.goBack());
  await settle();
  assertInPlace();
});

/** What the plugin itself reported. React reports the same error in its own words, which are dropped here. */
function takeOwnErrors() {
  const own = calls(console.error).filter(([message]) => String(message).startsWith("Scene Folder Filter:"));
  console.error.mock.resetCalls();
  return own;
}

test("an error in the pop-up takes away the button and the pop-up, but not Stash's page", async (t) => {
  // React cannot draw an object as a name.
  const broken = [{ id: "1", path: "/data", name: {}, hasChildren: false }];
  const topFolders = t.mock.method(window.SceneFolderFilter.api, "topFolders", async () => broken);
  await open();
  await press(folderButton());
  assert.ok(toolbarSearch(), "Stash's page is gone");
  assert.ok(!popup());
  assert.equal(hosts().length, 0);
  const own = takeOwnErrors();
  assert.equal(own.length, 1);
  assert.ok(own[0][1] instanceof Error);

  change({ scenes: 40 });
  assert.equal(document.querySelectorAll(".scenes > div").length, 40);
  topFolders.mock.restore();
  act(() => router.push("/studios"));
  act(() => router.goBack());
  await openPopup();
});

test("an error in the button leaves Stash's page alone, at first and later", async (t) => {
  const fail = () => {
    throw new Error("broken");
  };
  const { filterUrl } = window.SceneFolderFilter;
  const first = t.mock.method(filterUrl, "readFolderFilter", fail);
  await open();
  assert.ok(toolbarSearch(), "Stash's page is gone");
  assert.equal(hosts().length, 0);
  assert.equal(takeOwnErrors().length, 1);
  first.mock.restore();
  act(() => root.unmount());

  await open();
  assertInPlace();
  t.mock.method(filterUrl, "readFolderFilter", fail);
  act(() => router.replace({ pathname: "/scenes", search: folderCriterion([WORKSHOP]) }));
  assert.ok(toolbarSearch(), "Stash's page is gone");
  assert.equal(hosts().length, 0);
  assert.equal(takeOwnErrors().length, 1);
});

test("without a toolbar, the console says so after 10 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  show("", { initially: { toolbar: false } });
  t.mock.timers.tick(9999);
  assert.equal(calls(console.warn).length, 0);
  t.mock.timers.tick(20001);
  const warnings = calls(console.warn);
  console.warn.mock.resetCalls();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0][0], /^Scene Folder Filter: .*toolbar/);
});

test("no warning if there was a toolbar, scenes are selected, or the page was left", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const initially of [{}, { selecting: true }, { toolbar: false }]) {
    show("", { initially });
    if (initially.toolbar === false) act(() => router.push("/studios"));
    else change({ loading: true });
    t.mock.timers.tick(30000);
    act(() => root.unmount());
  }
  assert.equal(calls(console.warn).length, 0);
});

/** Loads main.js again, with other parts around it, and tells what it did. */
function load(api, parts = window.SceneFolderFilter) {
  const before = { PluginApi: window.PluginApi, SceneFolderFilter: window.SceneFolderFilter };
  delete require.cache[scriptPath];
  Object.assign(window, { PluginApi: api, SceneFolderFilter: parts });
  try {
    require(scriptPath);
  } finally {
    Object.assign(window, before);
  }
  const reported = errors();
  console.error.mock.resetCalls();
  return reported;
}

test("without the parts it needs, nothing is patched and the console names what is missing", () => {
  const added = [];
  const api = pluginApi(added);
  api.utils = window.PluginApi.utils;
  assert.deepEqual(load(api), []);
  assert.deepEqual(added.map(({ name }) => name), ["FilteredSceneList"]);

  added.length = 0;
  api.GQL = {};
  api.libraries.Bootstrap = {};
  api.libraries.ReactRouterDOM = undefined;
  assert.deepEqual(load(api), [[
    "Scene Folder Filter is off, because these are missing: libraries.ReactRouterDOM.useHistory, " +
    "libraries.ReactRouterDOM.useLocation, libraries.Bootstrap.Overlay, GQL.FindRootFoldersForSelectDocument",
  ]]);
  assert.equal(added.length, 0);

  for (const nothing of [undefined, {}]) {
    const [[message], ...more] = load(nothing, null);
    assert.equal(more.length, 0);
    const names = [
      "React", "ReactDOM.createPortal", "useHistory", "useLocation", "Bootstrap.Overlay", "Apollo.gql", "patch.after",
      "StashService.getClient", "GQL.FindRootFoldersForSelectDocument", "filterUrl.js", "api.js", "picker.js",
    ];
    for (const name of names) assert.ok(message.includes(name), `${name} is not named`);
  }
});
