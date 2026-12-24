const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { API_KEY, createFakeStash, makeScene, manifestList } = require("./support/fakeStash.js");

const pluginDir = path.join(__dirname, "../../plugins/duplicateReview");
const sets = () => [
  [makeScene("41"), makeScene("42", { tags: [{ id: "7", name: "Example" }] })],
  [makeScene("43"), makeScene("44")],
];

function open(t, options) {
  const stash = createFakeStash({ groups: sets(), ...options });
  t.after(stash.cleanup);
  return stash;
}

async function openChecker(t, options) {
  const stash = open(t, options);
  await stash.render();
  return stash;
}

const cards = (stash) => [...stash.document.querySelectorAll(".dr-view .dr-copy")];
// The IDs of the copies on screen; empty when the view is closed.
const shownScenes = (stash) =>
  cards(stash).map((card) => card.querySelector('a[href*="/scenes/"]').getAttribute("href").match(/\d+$/)[0]);

// --- What stays as it was ---

test("the thumbnail keeps its own hover popup", async (t) => {
  const stash = await openChecker(t);
  await stash.hover(stash.thumbnail("42"));
  assert.ok(stash.thumbnail("42").closest(".dr-thumb"));
  assert.ok(stash.document.querySelector('.hover-popover-content img[width="600"]'));
  assert.deepEqual(shownScenes(stash), []);
});

test("other popovers are untouched", async (t) => {
  const stash = await openChecker(t);
  assert.equal(stash.row("42").querySelectorAll(".dr-thumb").length, 1); // not its tags button
  assert.equal(stash.row("42").querySelectorAll('[data-action="review"]').length, 1);
  const image = { type: "img", props: {} };
  for (const content of [[image], [], "text", null, undefined, { type: "div", props: {} }]) {
    const props = { content, children: "child" };
    assert.equal(stash.runBefore("HoverPopover", props)[0], props);
  }
  await stash.navigate("/scenes");
  assert.ok(stash.document.querySelector(".other-page img"));
  assert.ok(!stash.document.querySelector('.dr-thumb, [data-action="review"]'));
  const props = { content: image };
  assert.equal(stash.runBefore("HoverPopover", props)[0], props);
});

test("extra patch arguments are passed through", (t) => {
  const stash = open(t);
  const extra = { any: "thing" };
  const image = { type: "img", props: {} };
  for (const [name, props] of [
    ["HoverPopover", { content: image, placement: "right" }],
    ["HoverPopover", { content: "text" }],
    ["MainNavBar.UtilityItems", { children: "child" }],
  ]) {
    const args = stash.runBefore(name, props, extra, "more");
    assert.equal(args.length, 3);
    assert.equal(args[1], extra);
    assert.equal(args[2], "more");
  }
  assert.notEqual(stash.runBefore("MainNavBar.UtilityItems", { children: "child" })[0].children, "child");
  const [patched] = stash.runBefore("HoverPopover", { content: image, placement: "right" });
  assert.equal(patched.content, image);
  assert.equal(patched.placement, "right");
});

// --- The view's host ---

test("only one view is drawn although the nav items render twice", async (t) => {
  const stash = await openChecker(t);
  assert.equal(stash.document.querySelectorAll(".nav-utility").length, 2); // Stash's own items stay
  await stash.click(stash.thumbnail("42"));
  assert.equal(stash.views().length, 1);
});

test("if the nav item that draws the view goes away, the other takes over", async (t) => {
  const stash = await openChecker(t);
  await stash.click(stash.thumbnail("42"));
  await stash.render({ showFirst: false });
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  await stash.render();
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  await stash.render({ showSecond: false });
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
});

test("leaving the checker page closes the review for good", async (t) => {
  const stash = await openChecker(t);
  await stash.click(stash.thumbnail("42"));
  await stash.navigate("/scenes");
  assert.deepEqual(shownScenes(stash), []);
  await stash.navigate("/sceneDuplicateChecker");
  assert.deepEqual(shownScenes(stash), []);
  await stash.click(stash.thumbnail("43"));
  assert.deepEqual(shownScenes(stash), ["43", "44"]);
});

test("an error in the view closes it, is logged, and leaves the checker working", async (t) => {
  let broken = true;
  const stash = await openChecker(t, {
    beforeLoad({ PluginApi }) {
      const { createElement } = PluginApi.React;
      const Broken = () => {
        throw new Error("view is broken");
      };
      PluginApi.React.createElement = (type, props, ...children) =>
        broken && props?.className === "dr-view"
          ? createElement(Broken)
          : createElement(type, props, ...children);
    },
  });
  const logged = t.mock.method(console, "error", () => {});
  await stash.click(stash.thumbnail("42"));
  assert.deepEqual(shownScenes(stash), []);
  const ours = logged.mock.calls.filter(({ arguments: [text] }) => /^Duplicate Review/.test(text));
  assert.equal(ours.length, 1);
  assert.equal(ours[0].arguments[1].message, "view is broken");
  logged.mock.restore();

  broken = false;
  await stash.click(stash.thumbnail("42"));
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
});

// --- Loading the plugin ---

test("the manifest lists files that exist, each script ending with a newline", () => {
  assert.deepEqual(manifestList("javascript"), ["core.js", "compare.js", "api.js", "search.js", "actions.js", "player.js", "facts.js", "view.js", "folderRow.js", "ui.js"]);
  assert.deepEqual(manifestList("css"), ["duplicateReview.css"]);
  for (const name of [...manifestList("javascript"), ...manifestList("css")]) {
    assert.ok(fs.readFileSync(path.join(pluginDir, name), "utf8").endsWith("\n"), name);
  }
});

// Files are deleted only by Stash's own delete window.
test("a second run of the scripts does nothing", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const stash = await openChecker(t);
  const { link } = stash.client;
  stash.loadPlugin();
  assert.equal(stash.client.link, link);
  assert.ok(stash.window.DuplicateReviewSearch === stash.search);
  await stash.navigate("/scenes");
  await stash.navigate("/sceneDuplicateChecker");
  assert.equal(stash.document.querySelectorAll(".dr-folder").length, 1);
  assert.equal(stash.row("41").querySelectorAll('[data-action="review"]').length, 1);
  await stash.click(stash.thumbnail("41"));
  assert.equal(stash.views().length, 1);
  assert.equal(logged.mock.callCount(), 0);
});

test("reloadPage has the browser load the page again", (t) => {
  const stash = open(t);
  const logged = t.mock.method(console, "error", () => {});
  stash.api.reloadPage();
  assert.match(logged.mock.calls[0].arguments[0].message, /navigation/); // which jsdom cannot do
});

test("no plugin file can delete files by itself", () => {
  for (const name of manifestList("javascript")) {
    const source = fs.readFileSync(path.join(pluginDir, name), "utf8");
    for (const call of ["mutateDeleteFiles", "deleteFiles", "DeleteFiles"]) {
      assert.ok(!source.includes(call), `${call} in ${name}`);
    }
  }
});

for (const [missing, remove] of [
  ["PluginApi", (window) => delete window.PluginApi],
  ["React", (window) => delete window.PluginApi.React],
  ["ReactDOM", (window) => delete window.PluginApi.ReactDOM],
  ["the router", (window) => delete window.PluginApi.libraries.ReactRouterDOM],
  ["Apollo's link", (window) => delete window.PluginApi.libraries.Apollo.ApolloLink],
  ["Apollo's Observable", (window) => delete window.PluginApi.libraries.Apollo.Observable],
  ["setLink", (window) => (window.PluginApi.utils.StashService.getClient = () => ({}))],
  ["getObservableQueries", (window) => (window.PluginApi.utils.StashService.getClient().getObservableQueries = undefined)],
  ["useHistory", (window) => delete window.PluginApi.libraries.ReactRouterDOM.useHistory],
  ["useLocation", (window) => delete window.PluginApi.libraries.ReactRouterDOM.useLocation],
  ["libraries", (window) => delete window.PluginApi.libraries],
  ["patch", (window) => delete window.PluginApi.patch],
  ["patch.after", (window) => delete window.PluginApi.patch.after],
  ["the scene query", (window) => delete window.PluginApi.GQL.FindSceneDocument],
  ["StashService", (window) => delete window.PluginApi.utils.StashService],
]) {
  test(`without ${missing} it logs once and leaves the checker untouched`, async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const stash = await openChecker(t, { beforeLoad: remove });
    assert.equal(logged.mock.callCount(), 1);
    assert.match(logged.mock.calls[0].arguments[0], /^Duplicate Review is off/);
    assert.ok(!stash.document.querySelector('.dr-thumb, [data-action="review"], .dr-folder'));
    await stash.click(stash.thumbnail("42"));
    assert.deepEqual(shownScenes(stash), []);
  });
}

// --- Stash calls ---

test("no query may be answered by an older one that is still on its way", async (t) => {
  const stash = open(t);
  const query = t.mock.method(stash.client, "query");
  await stash.api.reloadScenes(["41"]);
  assert.deepEqual(stash.log.map(({ name, context }) => [name, context]), [
    ["FindScene", { queryDeduplication: false }],
  ]);
  assert.equal(query.mock.calls[0].arguments[0].fetchPolicy, "no-cache"); // nor by the cache
});

test("reloadScenes drops missing scenes and keeps order", async (t) => {
  const stash = open(t);
  const ids = async (wanted) => Array.from(await stash.api.reloadScenes(wanted), (scene) => scene.id);
  assert.deepEqual(await ids(["44", "99", "41", "42"]), ["44", "41", "42"]);
  stash.server.scenes.delete("41");
  assert.deepEqual(await ids(["44", "99", "41", "42"]), ["44", "42"]);
  assert.deepEqual(await ids([]), []);
});

test("reloadScenes returns current files, with streams", async (t) => {
  const stash = open(t);
  await stash.api.reloadScenes(["41"]);
  stash.server.mergeScenes("41", ["42"]);
  const [scene] = await stash.api.reloadScenes(["41"]);
  assert.deepEqual(scene.files.map((file) => file.id), ["f41", "f42"]);
  assert.equal(scene.sceneStreams.length, 1);
});

test("reloadScenes fails as a whole, so a failed call never looks like a deleted scene", async (t) => {
  const stash = open(t);
  stash.server.fail("FindScene", "server is down");
  await assert.rejects(stash.api.reloadScenes(["41", "42"]), /server is down/);
});

test("checkMainFile asks for one byte, past the cache, and ends the request unread", async (t) => {
  const stash = open(t);
  const { setTimeout, clearTimeout } = stash.window;
  const timers = [];
  t.mock.method(stash.window, "setTimeout", (...args) => {
    timers.push(setTimeout.apply(stash.window, args));
    return timers.at(-1);
  });
  const cleared = t.mock.method(stash.window, "clearTimeout", (id) => clearTimeout.call(stash.window, id));
  assert.equal(await stash.api.checkMainFile(makeScene("41")), "present");
  const [{ variables, headers, cache }] = stash.log;
  assert.deepEqual({ variables, headers, cache }, {
    variables: { id: "41" }, headers: { Range: "bytes=0-0" }, cache: "no-store",
  });
  assert.deepEqual(stash.server.disk.replies, [{ isEnded: true, isRead: false }]);
  assert.equal(timers.length, 1);
  assert.deepEqual(cleared.mock.calls.map((call) => call.arguments[0]), timers); // no wait stays behind
});

for (const [name, expected, reply] of [
  ["the recorded size", "present", [206, "bytes 0-0/1000"]],
  ["another size", "unknown", [206, "bytes 0-0/1001"]],
  ["an unknown size", "unknown", [206, "bytes 0-0/*"]],
  ["another range", "unknown", [206, "bytes 0-9/1000"]],
  ["no Content-Range", "unknown", [206]],
  ["the whole file", "unknown", [200]],
  ["the whole file, with the right Content-Range", "unknown", [200, "bytes 0-0/1000"]],
  ["404", "missing", [404]],
  ["403", "unknown", [403]],
  ["500", "unknown", [500]],
]) {
  test(`checkMainFile: ${name} means ${expected}, and the request is ended`, async (t) => {
    const stash = open(t);
    let signal;
    stash.window.fetch = async (address, options) => {
      ({ signal } = options);
      const [status, range] = reply;
      return new Response("x", { status, headers: range ? { "Content-Range": range } : {} });
    };
    assert.equal(await stash.api.checkMainFile(makeScene("41")), expected);
    assert.equal(signal.aborted, true);
  });
}

test("checkMainFile is unknown without an address, without a file, or when the request fails", async (t) => {
  const stash = open(t);
  const logged = t.mock.method(console, "error", () => {});
  const scene = makeScene("41");
  for (const stream of [null, undefined, ""]) {
    assert.equal(await stash.api.checkMainFile({ ...scene, paths: { stream } }), "unknown");
  }
  assert.equal(stash.log.length, 0);
  assert.equal(await stash.api.checkMainFile({ ...scene, files: [] }), "unknown");
  stash.server.fail("Stream", `Failed to fetch ${API_KEY}`);
  assert.equal(await stash.api.checkMainFile(scene), "unknown");
  assert.equal(logged.mock.callCount(), 0);
});

test("saveFilter does nothing when the storage is full", (t) => {
  const stash = open(t);
  const full = () => {
    throw new Error("quota exceeded");
  };
  t.mock.method(stash.window.Storage.prototype, "setItem", full);
  assert.doesNotThrow(() => stash.api.saveFilter({ folder: "/data/test", withSubfolders: false }));
  assert.deepEqual({ ...stash.api.loadFilter() }, { folder: "", withSubfolders: true });
});

test("loadDialogs gives Stash's merge and delete windows", async (t) => {
  const stash = open(t);
  const { components, loadableComponents } = stash.window.PluginApi;
  assert.equal(components.SceneMergeModal, undefined);
  const dialogs = await stash.api.loadDialogs();
  assert.ok(dialogs.SceneMergeModal);
  assert.equal(dialogs.SceneMergeModal, components.SceneMergeModal);
  const module = await loadableComponents.DeleteScenesDialog();
  assert.equal(dialogs.DeleteScenesDialog, module.DeleteScenesDialog);
});

for (const [missing, breakIt] of [
  ["merge window", (api) => (api.loadableComponents.SceneMergeDialog = async () => ({}))],
  ["merge window's loader", (api) => delete api.loadableComponents.SceneMergeDialog],
  ["delete window", (api) => (api.loadableComponents.DeleteScenesDialog = async () => ({}))],
  ["delete window's loader", (api) => delete api.loadableComponents.DeleteScenesDialog],
]) {
  test(`loadDialogs rejects without the ${missing}`, async (t) => {
    const stash = open(t, { beforeLoad: ({ PluginApi }) => breakIt(PluginApi) });
    await assert.rejects(stash.api.loadDialogs());
  });
}

test("refreshChecker reloads the checker's list", async (t) => {
  const stash = await openChecker(t);
  stash.server.scenes.delete("44");
  assert.ok(stash.row("43"));
  await stash.act(() => stash.api.refreshChecker());
  assert.equal(stash.document.querySelectorAll("tbody tr").length, 2);
  stash.server.fail("FindDuplicateScenes");
  await assert.rejects(stash.act(() => stash.api.refreshChecker()), /FindDuplicateScenes failed/);
});
