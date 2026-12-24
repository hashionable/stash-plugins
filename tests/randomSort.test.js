require("./support/browser.js");
const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const ReactDOM = require("react-dom");
const { createRoot } = require("react-dom/client");
const ReactRouterDOM = require("react-router-dom");

const NAMES = { date: "Date", random: "Random", o_count: "O Count", o_count_sfw: "Number of likes", time: "Modification Time" };

const pluginApi = (patches) => ({
  React,
  ReactDOM,
  libraries: { ReactRouterDOM, Intl: { useIntl: () => ({ formatMessage: ({ id }) => NAMES[id] }) } },
  patch: { after: (name, patch) => patches.push({ name, patch }) },
});

const patches = [];
window.PluginApi = pluginApi(patches);
const scriptPath = require.resolve("../plugins/randomSort/main.js");
require(scriptPath);

const { act, createElement: h, Fragment, useState } = React;

const PAGES = [["FilteredSceneList", "scenes"], ["FilteredImageList", "images"], ["FilteredGalleryList", "galleries"]];

let root;
let router;
let change; // changes the state of the page, as in change({ selecting: true })

const SORT_OPTIONS = [
  { messageID: "date", value: "date" },
  { messageID: "o_count", sfwMessageID: "o_count_sfw", value: "o_counter" },
  { messageID: "time", value: "file_mod_time" },
];

/** As in Stash, the element of the sorting does not have the options itself: a component around it does. */
const SortBySelect = () => h("div", { className: "btn-group sort-by-select" },
  h("div", { className: "input-group-prepend" }, h("button", { className: "btn dropdown-toggle" }, "Date")),
  h("button", { className: "btn" }, "v"));

/** A list page of Stash, with the parts that matter here. Not patched yet. */
function ListPage({ initially }) {
  const [state, setState] = useState({ toolbar: true, ...initially });
  change = (changes) => act(() => setState((before) => ({ ...before, ...changes })));
  const { selecting, toolbar, version, loading, items = 0, options = SORT_OPTIONS } = state;
  return h("div", { className: "item-list-container" },
    toolbar && h("div", { key: version, className: "filtered-list-toolbar btn-toolbar" },
      selecting
        ? h("div", { className: "selected-items-info" }, "1")
        : h(Fragment, null,
          h("div", { className: "search-term-input" }, h("input")),
          h("div", { className: "btn-group filter-group" }, h("button", null, "Filter")),
          h(SortBySelect, { options })),
      h("div", { className: "list-operations" }, h("div", { className: "btn-group" },
        items > 0 && !loading && h("button", { className: "play-button" }, "Play"),
        h("div", { className: "dropdown" })))),
    loading
      ? h("div", { key: "loading", className: "LoadingIndicator" })
      : h("div", { className: "items" }, Array.from({ length: items }, (_, index) => h("div", { key: index }))));
}

/** Runs the patches as Stash does: with React's own arguments, and then the result. */
function PatchedList({ component, ...props }) {
  return patches
    .filter(({ name }) => name === component)
    .reduce((result, { patch }) => patch(props, undefined, result), h(ListPage, props));
}

function RouterProbe() {
  router = ReactRouterDOM.useHistory();
  return null;
}

const settle = () => act(() => new Promise(setImmediate));

function show(search = "", { component = "FilteredSceneList", view = "scenes", initially, strict } = {}) {
  const page = h(ReactRouterDOM.MemoryRouter, { initialEntries: ["/studios", { pathname: "/list", search }], initialIndex: 1 },
    h(RouterProbe),
    h(ReactRouterDOM.Route, { path: "/list" }, h(PatchedList, { component, view, initially })));
  root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root.render(strict ? h(React.StrictMode, null, page) : page));
}

const hosts = () => [...document.querySelectorAll(".rso-host")];
const button = () => hosts()[0]?.querySelector("button");
const search = () => router.location.search;
const calls = (method) => method.mock.calls.map((call) => call.arguments);

function assertInPlace() {
  assert.equal(hosts().length, 1);
  assert.ok(hosts()[0].previousElementSibling.matches(".filter-group"), "Not right of the filter button");
  assert.ok(hosts()[0].nextElementSibling.matches(".sort-by-select"), "Not left of the sorting");
}

/** Clicks the button while Math.random gives these seeds. The last one stays, because the router asks for more. */
function click(t, ...seeds) {
  const random = t.mock.method(Math, "random", () => ((seeds.length > 1 ? seeds.shift() : seeds[0]) + 0.5) / 10 ** 8);
  act(() => button().click());
  random.mock.restore();
}

beforeEach((t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  assert.equal(hosts().length, 0, "The button outlived the page");
  document.body.replaceChildren();
  assert.deepEqual(calls(console.error), [], "React had something to complain about");
  assert.deepEqual(calls(console.warn), []);
});

for (const [component, view] of PAGES) {
  test(`${view}: an R between the filter button and the sorting, which sorts randomly`, (t) => {
    show("sortby=title", { component, view });
    assertInPlace();
    assert.equal(button().textContent, "R");
    click(t, 123);
    assert.equal(search(), "?sortby=random_123");
  });

  test(`${view}: not on a tab of another page`, () => {
    show("", { component, view: `performer_${view}` });
    assert.equal(hosts().length, 0);
  });
}

test("only the lists of scenes, images and galleries are patched", () => {
  assert.deepEqual(patches.map(({ name }) => name), PAGES.map(([component]) => component));
});

test("every click gives a new order, from the first page and without steps for the Back button", (t) => {
  show("sortby=title&p=7");
  const { length } = router;
  for (const seed of [1, 2, 3]) {
    click(t, seed);
    assert.equal(search(), `?sortby=random_${seed}`);
    act(() => router.replace({ pathname: "/list", search: `${search()}&p=4` }));
  }
  assert.equal(router.length, length);
  assert.equal(router.action, "REPLACE");
});

test("the same order never comes twice in a row", (t) => {
  show("sortby=random_5");
  click(t, 5, 5, 6);
  assert.equal(search(), "?sortby=random_6");
});

test("the search and the other filters stay exactly as they are", (t) => {
  const others = "q=a%20%26%20b&c=(%22type%22:%22tags%22,%22value%22:%22p=1%2Bsortby=x%22)&c=(%22type%22:%22organized%22)";
  show(`${others}&sortby=title&perPage=60&disp=2&z=3&p=4`);
  click(t, 9);
  assert.equal(search(), `?${others}&perPage=60&disp=2&z=3&sortby=random_9`);
});

test("the direction stays, so that going back to the date shows the newest first again", (t) => {
  for (const [before, direction] of [
    ["sortby=date", "&sortdir=desc"],
    ["sortby=date&sortdir=asc", ""],
    ["sortby=title", ""],
    ["sortby=title&sortdir=desc", "&sortdir=desc"],
    ["sortby=random_8&sortdir=desc", "&sortdir=desc"],
    ["", ""],
  ]) {
    show(before);
    click(t, 4);
    assert.equal(search(), `?sortby=random_4${direction}`, before);
    act(() => root.unmount());
  }
});

test("the button shows whether the order is random, also when it was chosen elsewhere", () => {
  show("sortby=date");
  for (const [sort, active, label] of [
    ["random_77", true, "Shuffle again"],
    ["random", true, "Shuffle again"],
    ["title", false, "Sort randomly"],
  ]) {
    act(() => router.replace({ pathname: "/list", search: `sortby=${sort}` }));
    assert.equal(button().classList.contains("active"), active, sort);
    assert.equal(button().title, label);
    assert.equal(button().getAttribute("aria-label"), label);
  }
});

test("gone while something is selected, back once afterwards", async () => {
  show();
  for (let round = 0; round < 3; round++) {
    change({ selecting: true });
    await settle();
    assert.equal(hosts().length, 0);
    change({ selecting: false });
    await settle();
    assertInPlace();
  }
});

test("one button after redraws, a late toolbar and in React's strict mode", async () => {
  show("", { initially: { toolbar: false }, strict: true });
  assert.equal(hosts().length, 0);
  change({ toolbar: true });
  await settle();
  assertInPlace();
  change({ version: 2 });
  change({ version: 3, items: 40 });
  await settle();
  assertInPlace();
});

test("another plugin that wants the same place does not start an endless fight", async () => {
  show();
  const sorting = () => document.querySelector(".sort-by-select");
  const other = document.createElement("span");
  let moves = 0;
  const observer = new MutationObserver(() => {
    if (moves < 50 && other.nextElementSibling !== sorting()) {
      moves++;
      sorting().before(other);
    }
  });
  observer.observe(sorting().parentElement, { childList: true });
  sorting().parentElement.append(document.createElement("i"));
  await settle();
  observer.disconnect();
  assert.equal(moves, 1);
  assert.equal(hosts().length, 1);
});

const list = () => document.querySelector(".item-list-container");
const group = () => [...document.querySelector(".list-operations .btn-group").children].map(({ className }) => className);
const STAND_IN = ["play-button rso-stand-in", "dropdown"];
const REAL = ["play-button", "dropdown"];

/** jsdom has no layout, so the list gets its height here. */
function useHeight(t, height) {
  t.mock.getter(HTMLElement.prototype, "offsetHeight", () => height);
}

test("the toolbar and the height of the page stay while the new order loads, also with quick clicks", async (t) => {
  useHeight(t, 5000);
  show("", { initially: { items: 40 } });
  for (const clicks of [1, 3]) {
    click(t, 10 * clicks);
    assert.equal(list().style.minHeight, "5000px");
    assert.deepEqual(group(), REAL);
    change({ loading: true });
    for (let more = 1; more < clicks; more++) click(t, 10 * clicks + more);
    await settle();
    assert.deepEqual(group(), STAND_IN);
    assert.equal(document.querySelector(".rso-stand-in").getAttribute("aria-hidden"), "true");
    assert.equal(list().style.minHeight, "5000px");
    change({ loading: false });
    await settle();
    assert.deepEqual(group(), REAL);
    assert.equal(list().style.minHeight, "");
  }
});

test("no play button is made up where there was none, or where nothing was found", async (t) => {
  useHeight(t, 5000);
  show();
  click(t, 1);
  change({ loading: true });
  await settle();
  assert.deepEqual(group(), ["dropdown"]);
  assert.equal(list().style.minHeight, "5000px");
  change({ loading: false, items: 40 });
  await settle();
  assert.deepEqual(group(), REAL);

  click(t, 2);
  change({ loading: true });
  await settle();
  assert.deepEqual(group(), STAND_IN);
  change({ loading: false, items: 0 });
  await settle();
  assert.deepEqual(group(), ["dropdown"]);
  assert.equal(list().style.minHeight, "");
});

test("nothing is kept when Stash loads for another reason, or does not load at all", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  useHeight(t, 5000);
  show("", { initially: { items: 40 } });
  change({ loading: true });
  await settle();
  assert.deepEqual(group(), ["dropdown"]);
  change({ loading: false });
  await settle();

  click(t, 1);
  assert.equal(list().style.minHeight, "5000px");
  t.mock.timers.tick(1000);
  assert.equal(list().style.minHeight, "");
});

test("leaving the page while it loads, and coming back, works as before", async (t) => {
  useHeight(t, 5000);
  show("", { initially: { items: 40 } });
  click(t, 1);
  change({ loading: true });
  await settle();
  act(() => router.push("/studios"));
  act(() => router.goBack());
  await settle();
  click(t, 2);
  change({ loading: true });
  await settle();
  assert.deepEqual(group(), STAND_IN);
  change({ loading: false });
  await settle();
  assert.deepEqual(group(), REAL);
});

const minWidth = () => document.querySelector(".sort-by-select").style.minWidth;

/** jsdom has no layout. Here every letter is 10 pixels wide, a line as wide as its longest name, and other things 40. */
function useWidths(t) {
  t.mock.method(Element.prototype, "getBoundingClientRect", function () {
    const isRuler = this.classList.contains("rso-ruler");
    return { width: isRuler ? Math.max(...[...this.children].map(({ textContent }) => 10 * textContent.length)) : 40 };
  });
}

test("the sorting is as wide as its longest name, also after it was gone", async (t) => {
  useWidths(t);
  show();
  assert.equal(minWidth(), `${10 * NAMES.time.length + 40}px`);
  for (const changes of [{ selecting: true }, { selecting: false }, { version: 2 }]) {
    change(changes);
    await settle();
  }
  assert.equal(minWidth(), `${10 * NAMES.time.length + 40}px`);
  assert.equal(document.querySelectorAll(".rso-ruler").length, 0);
});

test("the names for Stash's SFW mode count too", (t) => {
  useWidths(t);
  show("", { initially: { options: SORT_OPTIONS.slice(0, 2) } });
  assert.equal(minWidth(), `${10 * NAMES.o_count_sfw.length + 40}px`);
});

test("where the names cannot be found, the sorting keeps its own width and the button works", (t) => {
  useWidths(t);
  for (const options of [null, [], [{ value: "date" }]]) {
    show("sortby=date", { initially: { options } });
    assert.equal(minWidth(), "");
    assertInPlace();
    click(t, 7);
    assert.match(search(), /sortby=random_7/);
    act(() => root.unmount());
  }
});

test("leaving the page takes the button away, and coming back brings it again", async () => {
  show();
  act(() => router.push("/studios"));
  assert.equal(hosts().length, 0);
  act(() => router.goBack());
  await settle();
  assertInPlace();
});

test("an error in the button leaves Stash's page alone", (t) => {
  const { createPortal } = ReactDOM;
  t.after(() => { ReactDOM.createPortal = createPortal; });
  ReactDOM.createPortal = () => { throw new Error("broken"); };
  show();
  assert.ok(document.querySelector(".sort-by-select"), "Stash's page is gone");
  assert.equal(hosts().length, 0);
  const own = calls(console.error).filter(([message]) => String(message).startsWith("Random Sort:"));
  console.error.mock.resetCalls();
  assert.equal(own.length, 1);
});

test("without a toolbar, the console says so after 10 seconds, but not once the page was left", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  show("", { initially: { toolbar: false } });
  t.mock.timers.tick(9999);
  assert.equal(calls(console.warn).length, 0);
  t.mock.timers.tick(20001);
  assert.equal(calls(console.warn).length, 1);
  assert.match(calls(console.warn)[0][0], /^Random Sort: .*toolbar/);
  console.warn.mock.resetCalls();
  act(() => root.unmount());

  show("", { initially: { toolbar: false } });
  act(() => router.push("/studios"));
  t.mock.timers.tick(30000);
});

test("without the parts it needs, nothing is patched and the console names what is missing", () => {
  const before = window.PluginApi;
  const added = [];
  const load = (api) => {
    delete require.cache[scriptPath];
    window.PluginApi = api;
    try {
      require(scriptPath);
    } finally {
      window.PluginApi = before;
    }
    const reported = calls(console.error);
    console.error.mock.resetCalls();
    return reported;
  };
  assert.deepEqual(load({ ...pluginApi(added), libraries: {} }), [[
    "Random Sort is off, because these are missing: libraries.ReactRouterDOM.useHistory, " +
    "libraries.ReactRouterDOM.useLocation, libraries.Intl.useIntl",
  ]]);
  assert.equal(load(undefined).length, 1);
  assert.equal(added.length, 0);
});
