// The folder filter when its row cannot be shown, and together with the review view.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Pagination } = require("./support/fakePage.js");
const {
  SEARCH,
  ALL,
  IN_A,
  IN_B,
  openChecker,
  savedAs,
  folderRows,
  chosenText,
  statusTexts,
  choose,
  refresh,
  searches,
  saved,
  assertNothingTicked,
  button,
  clickInRow,
} = require("./support/folderRow.js");

const view = (stash) => stash.views()[0];
const shownInView = (stash) =>
  [...view(stash).querySelectorAll(".dr-copy .dr-title a")].map((a) => a.getAttribute("href").match(/\d+$/)[0]);

// --- Never at work without being visible ---

const NOT_SHOWN = "Duplicate Review could not show its folder filter, so the whole list is shown.";

// Catches the plugin's wait of 2 seconds. The returned function lets it run out.
function catchWait(t, window) {
  const { setTimeout, clearTimeout } = window;
  const waiting = new Map();
  let nextId = -1;
  t.mock.method(window, "setTimeout", (callback, delay, ...args) => {
    if (delay !== 2000) return setTimeout.call(window, callback, delay, ...args);
    waiting.set((nextId -= 1), callback);
    return nextId;
  });
  t.mock.method(window, "clearTimeout", (id) => waiting.delete(id) || clearTimeout.call(window, id));
  return (stash) =>
    stash.act(() => {
      const callbacks = [...waiting.values()];
      waiting.clear();
      callbacks.forEach((callback) => callback());
      return callbacks.length;
    });
}

const withoutPatch = ({ PluginApi }) => (PluginApi.components.Pagination = Pagination);
// The plugin's own, without React's warnings.
const messages = (logged) =>
  logged.mock.calls.map(({ arguments: [text] }) => text).filter((text) => /^Duplicate Review/.test(text));

test("without a visible row the whole list is shown", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  let letWaitEnd;
  const beforeLoad = (window) => {
    savedAs("/data/a")(window);
    withoutPatch(window);
    letWaitEnd = catchWait(t, window);
  };
  const stash = await openChecker(t, { beforeLoad });
  assert.equal(folderRows(stash).length, 0);
  assert.deepEqual(stash.rows(), IN_A);
  assert.equal(await letWaitEnd(stash), 1);
  assert.deepEqual(stash.rows(), ALL);
  assert.equal(searches(stash), 1); // from memory
  assert.deepEqual(saved(stash), { folder: "/data/a", withSubfolders: true }); // still remembered
  assert.deepEqual(messages(logged), [NOT_SHOWN]);
  await refresh(stash);
  assert.deepEqual(stash.rows(), ALL);
  assert.equal(await letWaitEnd(stash), 0);
});

// Stash then keeps its old list on the page, and the filter with it.
test("without a visible row the whole list is shown also after a failed refresh", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  let letWaitEnd;
  const beforeLoad = (window) => {
    savedAs("/data/a")(window);
    withoutPatch(window);
    letWaitEnd = catchWait(t, window);
  };
  const stash = await openChecker(t, { beforeLoad });
  stash.server.fail(SEARCH);
  await assert.rejects(refresh(stash));
  assert.deepEqual(stash.rows(), IN_A);
  assert.equal(await letWaitEnd(stash), 1); // asks the server, which fails again
  assert.deepEqual(stash.rows(), IN_A);
  assert.ok(!messages(logged).includes(NOT_SHOWN));

  stash.server.recover(SEARCH);
  assert.equal(await letWaitEnd(stash), 1);
  assert.deepEqual(stash.rows(), ALL);
  assert.equal(messages(logged).filter((text) => text === NOT_SHOWN).length, 1);
  assert.equal(await letWaitEnd(stash), 0);
});

test("going back to earlier settings is not taken for a list without a row", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  let letWaitEnd;
  const beforeLoad = (window) => {
    savedAs("/data/a")(window);
    letWaitEnd = catchWait(t, window);
  };
  const stash = await openChecker(t, { beforeLoad });
  stash.server.hold(SEARCH);
  await stash.setSearch("?distance=4");
  await stash.setSearch("");
  assert.equal(folderRows(stash).length, 0); // Stash is searching
  assert.equal(await letWaitEnd(stash), 1);
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), IN_A);
  assert.equal(folderRows(stash).length, 1);
  assert.deepEqual(messages(logged), []);
});

test("the wait for the row ends well when it is there, or when the page is searching or gone", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  let letWaitEnd;
  const beforeLoad = (window) => {
    savedAs("/data/a")(window);
    letWaitEnd = catchWait(t, window);
  };
  const stash = await openChecker(t, { beforeLoad });
  assert.equal(await letWaitEnd(stash), 1);
  assert.deepEqual(stash.rows(), IN_A);

  stash.server.hold(SEARCH);
  await stash.setSearch("?distance=4"); // Stash shows no list meanwhile, so no row either
  assert.equal(folderRows(stash).length, 0);
  await letWaitEnd(stash);
  await stash.release(SEARCH);
  assert.deepEqual(stash.rows(), IN_A);

  await stash.navigate("/scenes");
  assert.equal(await letWaitEnd(stash), 0);
  assert.equal(stash.search.getState().filter.folder, "/data/a");
  assert.deepEqual(messages(logged), []);
});

test("an error in the row leaves the page working, with the whole list", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  let letWaitEnd;
  const beforeLoad = (window) => {
    savedAs("/data/a")(window);
    letWaitEnd = catchWait(t, window);
    const { React } = window.PluginApi;
    const { createElement } = React;
    const Broken = () => {
      throw new Error("row is broken");
    };
    React.createElement = (type, props, ...children) =>
      props?.["aria-label"] === "Filter by folder"
        ? createElement(Broken)
        : createElement(type, props, ...children);
  };
  const stash = await openChecker(t, { beforeLoad });
  assert.deepEqual(stash.rows(), IN_A);
  await letWaitEnd(stash);
  assert.deepEqual(stash.rows(), ALL);
  assert.equal(messages(logged).filter((text) => text === NOT_SHOWN).length, 1);
});

test("other pages' Pagination is untouched", async (t) => {
  const stash = await openChecker(t);
  await stash.navigate("/scenes");
  const { React, ReactDOMClient, components } = stash.window.PluginApi;
  const props = { itemsPerPage: 1, currentPage: 1, totalItems: 3, onChangePage() {} };
  const drawInPage = async (component) => {
    const page = stash.document.body.appendChild(stash.document.createElement("div"));
    const root = ReactDOMClient.createRoot(page);
    t.after(() => stash.act(() => root.unmount()));
    const list = React.createElement("div", { className: "d-flex" }, React.createElement(component, props));
    await stash.act(() => root.render(React.createElement("div", null, list, React.createElement("table"))));
    return page.innerHTML;
  };
  assert.equal(await drawInPage(components.Pagination), await drawInPage(Pagination));
  assert.equal(folderRows(stash).length, 0);
});

// --- With the review view ---

async function clearFolderInView(stash) {
  await choose(stash, "/data/b");
  await clickInRow(stash, "5", "review");
  assert.deepEqual(shownInView(stash), IN_B);
  const [deleteCopy] = [...view(stash).querySelectorAll("button")].filter((each) => each.textContent === "Delete");
  await stash.click(deleteCopy);
  await stash.owner.deleteScenes();
  assert.deepEqual([...stash.server.scenes.keys()], ALL.filter((id) => id !== "5"));
  await stash.click(button(view(stash), "Close"));
  assert.equal(stash.views().length, 0);
}

test("clearing a folder in the view and closing shows all folders, with the note", async (t) => {
  const stash = await openChecker(t);
  await clearFolderInView(stash);
  assert.deepEqual(stash.rows(), ["1", "2", "3", "4", "7", "8", "9", "10"]);
  assert.equal(chosenText(stash), "All folders (4 sets)");
  assert.deepEqual(statusTexts(stash), ["No duplicates left in /data/b. Showing all folders."]);
  assertNothingTicked(stash);
});

// In version 1, the view then opened at another set.
test("then Review opens the clicked set", async (t) => {
  const stash = await openChecker(t);
  await clearFolderInView(stash);
  await clickInRow(stash, "8", "review");
  assert.deepEqual(shownInView(stash), ["7", "8"]);
  assert.ok(view(stash).textContent.includes("Set 3 of 4"));
});
