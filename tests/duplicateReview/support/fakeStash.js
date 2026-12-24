// A small stand-in for Stash's web page, for tests. It runs the shipped plugin files in
// a jsdom window, with real React, react-bootstrap, react-router and Apollo Client, on top
// of a fake PluginApi and a fake server that holds scenes in memory. No network.
//
//   const stash = createFakeStash({ groups: [[makeScene("1"), makeScene("2")]] });
//   t.after(stash.cleanup);
//   await stash.render();
//   await stash.click(stash.thumbnail("1"));
const fs = require("node:fs");
const path = require("node:path");
const { window, document } = require("./browser.js"); // before React and Apollo
const { API_KEY, GQL, MUTATIONS, createClient, createServer, makeScene } = require("./fakeServer.js");
const {
  Pagination,
  createApp,
  createFakeHoverPopover,
  createPatches,
  createStubDialog,
} = require("./fakePage.js");
const Apollo = require("@apollo/client");
const React = require("react");
const ReactDOM = require("react-dom");
const ReactDOMClient = require("react-dom/client");
const ReactRouterDOM = require("react-router-dom");
const Bootstrap = require("react-bootstrap");

const PLUGIN_DIR = path.join(__dirname, "../../../plugins/duplicateReview");

const h = React.createElement;
const storageProperty = Object.getOwnPropertyDescriptor(window, "localStorage");

const nextTick = () => new Promise((resolve) => setImmediate(resolve));
// Apollo ends its queries in timers without a delay; this comes after those.
const afterTimers = () => new Promise((resolve) => setTimeout(resolve));

// The names under `key:` in the manifest. Enough YAML for the lists it holds.
function manifestList(key) {
  const manifest = fs.readFileSync(path.join(PLUGIN_DIR, "duplicateReview.yml"), "utf8");
  const [, items] = manifest.match(new RegExp(`^ +${key}:\\n((?: +- .+\\n)+)`, "m"));
  return items.trim().split("\n").map((line) => line.replace(/^ *- /, ""));
}

// --- Putting it together ---

let inUse = false;

/**
 * groups: Scene[][], what the duplicate search finds.
 * basePath: where Stash is hosted, such as "/stash". address: the page to start on.
 * missingPhashes: how many scenes have no phash. With any, the page warns above its list.
 * beforeLoad(window): a chance to change window.PluginApi before the plugin is loaded.
 */
function createFakeStash({
  groups = [],
  basePath = "",
  address = "/sceneDuplicateChecker",
  missingPhashes = 0,
  beforeLoad = () => {},
} = {}) {
  if (inUse) throw new Error("The previous fake Stash was not cleaned up");
  window.history.replaceState(null, "", basePath + address);

  const server = createServer(groups, missingPhashes);
  const client = createClient(server);
  const { before, after, runBefore, patchable } = createPatches();
  const merge = createStubDialog("Merge");
  const destroy = createStubDialog("Delete scenes");
  const toasts = [];
  const toast = {
    success: (message) => toasts.push({ type: "success", message }),
    error: (error) => toasts.push({ type: "error", message: error?.message ?? String(error) }),
  };

  const SceneMergeModal = patchable("SceneMergeModal", merge.StubDialog);
  const components = {
    Pagination: patchable("Pagination", Pagination),
    HoverPopover: patchable("HoverPopover", createFakeHoverPopover()),
    "MainNavBar.UtilityItems": patchable("MainNavBar.UtilityItems", ({ children }) =>
      h(React.Fragment, null, children)
    ),
  };
  const loadableComponents = {
    // Like Stash's code splitting: the component exists only once this has been loaded.
    async SceneMergeDialog() {
      components.SceneMergeModal = SceneMergeModal;
      return { SceneMergeModal };
    },
    async DeleteScenesDialog() {
      return { DeleteScenesDialog: destroy.StubDialog, default: destroy.StubDialog };
    },
  };

  // Copies, so that a test can change them without affecting other tests.
  window.PluginApi = {
    React: { ...React },
    ReactDOM: { ...ReactDOM },
    ReactDOMClient: { ...ReactDOMClient },
    GQL: { ...GQL },
    libraries: {
      Apollo: { ...Apollo },
      ReactRouterDOM: { ...ReactRouterDOM },
      Bootstrap: { ...Bootstrap },
    },
    loadableComponents,
    components,
    utils: {
      StashService: { getClient: () => client },
      loadComponents: async (loaders) => void (await Promise.all(loaders.map((load) => load()))),
    },
    hooks: { useToast: () => toast },
    patch: { before, after },
  };
  window.fetch = server.fetchStream; // jsdom has none
  beforeLoad(window);

  // Stash serves a plugin's scripts as one file, in manifest order.
  function loadPlugin() {
    const scripts = manifestList("javascript");
    window.eval(scripts.map((name) => fs.readFileSync(path.join(PLUGIN_DIR, name), "utf8")).join(""));
  }
  loadPlugin();

  inUse = true;
  const container = document.body.appendChild(document.createElement("div"));
  container.id = "root"; // as in Stash
  const root = ReactDOMClient.createRoot(container);
  let history;
  let ticked = [];
  let tickedInList = [];
  const App = createApp({
    client,
    components,
    dialogs: { SceneMergeModal, DeleteScenesDialog: destroy.StubDialog },
    basePath,
    onHistory: (value) => (history = value),
    onTicks: (ids, inList) => void ([ticked, tickedInList] = [ids, inList]),
    hasMissingPhashes: missingPhashes > 0,
  });

  // Runs `action`, then waits until every reply that is not held has arrived and is drawn:
  // until two turns in a row bring no new request, because a drawing can lead to one a little
  // later.
  async function act(action = () => {}) {
    let result;
    await React.act(async () => {
      result = await action();
      await nextTick();
    });
    for (let quietTurns = 0; quietTurns < 2; ) {
      const requests = server.log.length;
      await React.act(nextTick);
      quietTurns = server.log.length === requests ? quietTurns + 1 : 0;
    }
    return result;
  }

  // What is inert gets no event in a browser: it goes to the element around it. jsdom does not
  // know that.
  function reachable(target) {
    const inert = target.closest("[inert]");
    return inert === null ? target : reachable(inert.parentElement);
  }

  // Sends an event as the browser would, and returns it.
  async function fire(target, type, EventType, init) {
    const event = new window[EventType](type, { bubbles: true, cancelable: true, ...init });
    await act(() => void reachable(target).dispatchEvent(event));
    return event;
  }

  function openWindowProps(record) {
    if (record.props === null) throw new Error("This Stash window is not open");
    return record.props;
  }

  // As in Stash, through the same client as every query.
  const mutate = (name, variables) => client.mutate({ mutation: MUTATIONS[name], variables });

  // The owner's part in Stash's own windows, followed by what Stash does then. None of
  // these waits for a reply that is held.
  const owner = {
    // `destination` and `sources` stand for changes made inside the merge window. When the
    // merge fails, the window stays open.
    merge({ destination, sources } = {}) {
      const { scenes, onClose } = openWindowProps(merge.record);
      const ids = scenes.map((scene) => scene.id);
      const target = destination ?? ids[0];
      const finish = async () => {
        try {
          const source = sources ?? ids.filter((id) => id !== target);
          await mutate("SceneMerge", { destination: target, source });
          onClose(target);
        } catch (error) {
          toast.error(error);
        }
      };
      return act(() => void finish());
    },
    cancelMerge: () => act(() => openWindowProps(merge.record).onClose()),
    deleteScenes() {
      const { selected, onClose } = openWindowProps(destroy.record);
      const finish = async () => {
        try {
          await mutate("ScenesDestroy", { ids: selected.map((scene) => scene.id), delete_file: true });
          onClose(true);
        } catch (error) {
          toast.error(error);
          onClose(false);
        }
      };
      return act(() => void finish());
    },
    cancelDelete: () => act(() => openWindowProps(destroy.record).onClose(false)),
  };

  const LIST = ".duplicate-checker-table";
  const row = (id) => document.querySelector(`${LIST} a[href$="/scenes/${id}"]`).closest("tr");
  const click = (target) => fire(target, "click", "MouseEvent");
  const selectOptions = () => [...document.querySelectorAll(".duplicate-checker .dropdown-item")];
  const deleteCheckedButton = () => document.querySelector(".duplicate-checker .d-flex .btn-danger");

  return {
    window,
    document,
    loadPlugin, // once more
    api: window.DuplicateReviewApi,
    search: window.DuplicateReviewSearch,
    // server.scenes is the live data: change it to act as if someone else did.
    // server.deletedFiles has the ID of every file deleted from the disk.
    // server.hold/release(name), server.fail/recover(name) and server.loseReply(name)
    // affect later requests by operation name: FindDuplicateScenes, FindScenes, FindScene,
    // SceneMerge, ScenesDestroy, and Stream for the disk.
    // server.disk: every main file is on disk, except the file IDs in `missing`. `transcodes`
    // maps a scene ID to the size of its transcode. `ignoresRange`: whole files, status 200.
    // `replies` has { isEnded, isRead } for every request, in order.
    server,
    // The real Apollo Client. Whether a query may be answered by the cache is not in the log:
    // watch client.query for that.
    client,
    // Every request that reached the server: { kind, name, variables }, and for queries
    // { context: { queryDeduplication } }.
    log: server.log,
    // A change that Stash does not follow with a search: mutate("ScenesDestroy", { ids }).
    mutate: (name, variables) => act(() => mutate(name, variables)),
    toasts,
    owner,
    dialogs: { merge: merge.record, delete: destroy.record },
    act,
    render: ({ showFirst = true, showSecond = true } = {}) =>
      act(() => root.render(h(App, { showFirst, showSecond }))),
    release: (name) => act(() => server.release(name)),
    click,
    // With the old keyCode for Escape, the one that react-bootstrap's windows look at.
    press: (target, key, init) =>
      fire(target, "keydown", "KeyboardEvent", { key, keyCode: key === "Escape" ? 27 : 0, ...init }),
    select: (target, value) =>
      act(() => {
        target.value = value;
        target.dispatchEvent(new window.Event("change", { bubbles: true }));
      }),
    failImage: (image) => act(() => void image.dispatchEvent(new window.Event("error"))),
    async hover(target) {
      await fire(target, "mouseover", "MouseEvent");
      await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
    },
    // When this is done, the page left behind has no query in Apollo any more.
    async navigate(to) {
      await act(() => history.push(to));
      await act(afterTimers);
    },
    // The browser's Back button.
    goBack: () =>
      act(async () => {
        const arrived = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
        window.history.back();
        await arrived;
      }),
    // Within an act: the page has changed when this returns, before any waiting code runs.
    navigateNow: (to) => ReactDOM.flushSync(() => history.push(to)),
    // Changes the page's address to this whole search, such as "?distance=4&page=2".
    setSearch: (search) => act(() => history.push({ search })),
    row,
    // The scene IDs of the rows on this page of the list, in order.
    rows: () =>
      [...document.querySelectorAll(`${LIST} td.text-left a`)].map((a) => a.getAttribute("href").match(/\d+$/)[0]),
    // Clicks the row's checkbox.
    tick: (id) => click(row(id).querySelector('input[type="checkbox"]')),
    // Every scene that the page holds as ticked, also when it is on another page or not in the
    // list at all: it would be deleted once it is in the list.
    ticked: () => ticked,
    // The scenes that the next click on "Delete checked" would put in Stash's delete window.
    // None when there is no such button, or when it is switched off.
    deletable: () => (deleteCheckedButton()?.closest("[inert]") === null ? tickedInList : []),
    // Opens Stash's delete window for the ticked scenes. Then use owner.deleteScenes().
    async deleteChecked() {
      const target = deleteCheckedButton();
      if (target === null) throw new Error("There is no Delete checked button: nothing is ticked");
      await click(target);
    },
    // Stash's menu above the list, and an item of it.
    openSelectOptions: () => click(document.querySelector(".duplicate-checker .dropdown-toggle")),
    hasSelectOption: (name) => selectOptions().some((item) => item.textContent === name),
    selectOption: (name) => click(selectOptions().find((item) => item.textContent === name)),
    thumbnail: (id) => row(id).querySelector("img"),
    views: () => [...document.querySelectorAll(".dr-view")],
    // What a component would receive after the plugin's patch.
    runBefore: (name, ...args) => runBefore(name, args),
    breakStorage() {
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() {
          throw new Error("storage is blocked");
        },
      });
    },
    async cleanup() {
      await act(() => root.unmount());
      window.DuplicateReviewSearch.forget(); // ends its wait for the Folder row
      client.stop();
      await afterTimers();
      Object.defineProperty(window, "localStorage", storageProperty);
      window.localStorage.clear();
      document.body.replaceChildren();
      document.body.removeAttribute("class");
      document.body.removeAttribute("style");
      delete window.fetch;
      delete window.PluginApi;
      delete window.DuplicateReviewCore;
      delete window.DuplicateReviewCompare;
      delete window.DuplicateReviewApi;
      delete window.DuplicateReviewSearch;
      delete window.DuplicateReviewActions;
      delete window.DuplicateReviewPlayer;
      delete window.DuplicateReviewFacts;
      delete window.DuplicateReviewView;
      delete window.DuplicateReviewFolderRow;
      delete window.DuplicateReviewLoaded;
      inUse = false;
    },
  };
}

module.exports = { API_KEY, createFakeStash, makeScene, manifestList };
