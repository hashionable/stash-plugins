// Merge and Delete, driven through the real view. What counts here is the
// server afterwards: which files still exist, and which requests were sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const { inspect } = require("node:util");
const { renderToStaticMarkup } = require("react-dom/server");
const { API_KEY, createFakeStash, makeScene } = require("./support/fakeStash.js");

const CHANGED = "This set changed. Check it again.";
const PREVIOUS_CHANGED = "The previous set changed, so nothing was done.";

const fileAt = (id, path, size = 1000) => ({ ...makeScene("0").files[0], id, path, size });
const bigScene = (id) => makeScene(id, { files: [fileAt(`f${id}`, `/data/test/${id}.mp4`, 4096)] });

// Sets of two, three and two copies, in the order of the review: the largest comes first.
// The file of scene 41 is f41, and so on, all in /data/test.
const groups = () => [
  [bigScene("41"), bigScene("42")],
  [makeScene("43"), makeScene("44"), makeScene("47")],
  [makeScene("45"), makeScene("46")],
];

async function openView(t, { id = "41", folder = "", ...options } = {}) {
  const stash = createFakeStash({ groups: groups(), ...options });
  t.after(stash.cleanup);
  await stash.render();
  if (folder !== "") await stash.act(() => stash.search.setFilter({ folder }));
  await stash.click(stash.thumbnail(id));
  return stash;
}

// --- What the owner sees ---

const view = (stash) => stash.views()[0];
const cards = (stash) => [...stash.document.querySelectorAll(".dr-view .dr-copy")];
const sceneId = (link) => link.getAttribute("href").match(/\d+$/)[0];
const shownScenes = (stash) => cards(stash).map((card) => sceneId(card.querySelector("a")));

function button(scope, name) {
  const label = (element) => element.getAttribute("aria-label") ?? element.textContent;
  return [...scope.querySelectorAll("button")].find((element) => label(element) === name);
}

// By the text on it, "Merge" or "Delete". Its name also has the copy's letter and title.
const actionButton = (stash, id, text) =>
  [...cards(stash)[shownScenes(stash).indexOf(id)].querySelectorAll(".dr-strip button")].find(
    (element) => element.textContent === text
  );
const act = (stash, id, name) => stash.click(actionButton(stash, id, name));
const merge = (stash, id) => act(stash, id, "Merge");
const remove = (stash, id) => act(stash, id, "Delete");
const next = (stash) => stash.click(button(view(stash), "Next"));

const result = (stash) => stash.document.querySelector(".dr-result");
const resultText = (stash) => result(stash)?.textContent ?? null;

function assertResult(stash, role, ...texts) {
  assert.ok(result(stash), "no message");
  assert.ok(result(stash).matches(`[role="${role}"]`), `not a ${role}: ${resultText(stash)}`);
  for (const text of texts) assert.ok(resultText(stash).includes(text), `${text} in: ${resultText(stash)}`);
}

function assertLinksTo(stash, id) {
  const link = result(stash).querySelector("a");
  assert.equal(sceneId(link), id);
  assert.equal(link.target, "_blank");
}

// The text of a React element.
function drawnText(element) {
  const box = document.createElement("div");
  box.innerHTML = renderToStaticMarkup(element);
  return box.textContent;
}

// --- What reached the server ---

const requests = (stash, name) => stash.log.filter((entry) => entry.name === name).length;
const fileIds = (stash, id) => stash.server.scenes.get(id).files.map((file) => file.id);
// Stash's window draws each title as it is given: the copy's letter and its name.
const mergeChoices = (stash) =>
  Array.from(stash.dialogs.merge.props.scenes, ({ id, title }) => ({ id, title: drawnText(title) }));

function assertNothingDeleted(stash) {
  assert.deepEqual(stash.server.deletedFiles, []);
}

function assertNoWindow(stash) {
  // Not assert.equal: printing a DOM node in a failure takes minutes.
  assert.ok(stash.dialogs.merge.props === null, "the merge window is open");
  assert.ok(stash.dialogs.delete.props === null, "the delete window is open");
}

// Hides expected errors from the test output and returns their texts.
function captureErrors(t) {
  const logged = t.mock.method(console, "error", () => {});
  return () => logged.mock.calls.map(({ arguments: [text, error] }) => `${text} ${error?.message}`);
}

// --- Merge and Delete ---

test("Merge puts that copy first and passes a stable scenes array", async (t) => {
  const stash = await openView(t, { id: "43" });
  await merge(stash, "44");
  assert.deepEqual(mergeChoices(stash), [
    { id: "44", title: "Copy B Scene 44" }, // the letters of the view, not of this order
    { id: "43", title: "Copy A Scene 43" },
    { id: "47", title: "Copy C Scene 47" },
  ]);
  assert.equal(stash.dialogs.merge.props.show, true);
  await stash.render(); // draws everything again
  await stash.act(() => stash.navigateNow("/sceneDuplicateChecker?distance=0"));
  assert.equal(new Set(stash.dialogs.merge.renders.map((props) => props.scenes)).size, 1);
});

test("Delete passes only that copy to Stash's delete window", async (t) => {
  const stash = await openView(t);
  stash.server.scenes.get("42").files[0].size = 5;
  await remove(stash, "42");
  const { selected } = stash.dialogs.delete.props;
  assert.deepEqual(Array.from(selected, (scene) => scene.id), ["42"]);
  assert.equal(selected[0].files[0].size, 5); // as it is now, not as it was found
  await stash.owner.deleteScenes();
  assert.deepEqual(stash.server.deletedFiles, ["f42"]);
  assert.ok(stash.server.scenes.has("41"));
});

test("after a merge or delete the set is refreshed, and moves on when one copy is left", async (t) => {
  const stash = await openView(t);
  await merge(stash, "42");
  await stash.owner.merge();
  assertNoWindow(stash);
  assert.deepEqual(shownScenes(stash), ["43", "44", "47"]);
  assertResult(stash, "status", "Merged into Scene 42", "All files were kept");
  assertLinksTo(stash, "42");
  assertNothingDeleted(stash);

  await remove(stash, "44");
  await stash.owner.deleteScenes();
  assertNoWindow(stash);
  assert.deepEqual(shownScenes(stash), ["43", "47"]);
  assertResult(stash, "status", 'Removed "Scene 44" from Stash.');
  assert.equal(actionButton(stash, "43", "Delete").disabled, false);

  await remove(stash, "43");
  await stash.owner.deleteScenes();
  assert.deepEqual(shownScenes(stash), ["45", "46"]);
  assert.deepEqual(stash.server.deletedFiles, ["f44", "f43"]); // and nothing by the merge
});

test("the message of a merge into a swapped copy links to that copy", async (t) => {
  const stash = await openView(t);
  await merge(stash, "41");
  await stash.owner.merge({ destination: "42" });
  assertResult(stash, "status", "Merged into Scene 42");
  assertLinksTo(stash, "42");
});

test("a merge into a scene that is not one of the copies is reported with its ID", async (t) => {
  const stash = await openView(t);
  await merge(stash, "41");
  await stash.owner.merge({ destination: "45", sources: ["41", "42"] });
  assertResult(stash, "status", "Merged into Scene 45");
  assertLinksTo(stash, "45");
});

test("cancelling either window changes nothing", async (t) => {
  const stash = await openView(t);
  const before = structuredClone([...stash.server.scenes]);
  for (const [start, cancel] of [[merge, "cancelMerge"], [remove, "cancelDelete"]]) {
    await start(stash, "41");
    const refreshes = requests(stash, "FindScene");
    await stash.owner[cancel]();
    assertNoWindow(stash);
    assert.equal(requests(stash, "FindScene"), refreshes + 2); // refreshed all the same
    assert.equal(resultText(stash), null);
    assert.deepEqual(shownScenes(stash), ["41", "42"]);
    assert.equal(actionButton(stash, "41", "Delete").disabled, false);
  }
  assert.deepEqual([...stash.server.scenes], before);
  assert.ok(stash.log.every((entry) => entry.kind === "query"));
});

// Stash gives the same answer as for Cancel when it does not know that its request worked.
for (const [name, start, request, finish] of [
  ["Merge", merge, "SceneMerge", async ({ owner }) => {
    await owner.merge(); // the window stays open, with an error
    await owner.cancelMerge();
  }],
  ["Delete", remove, "ScenesDestroy", ({ owner }) => owner.deleteScenes()],
]) {
  test(`${name}: a lost reply followed by cancel is reported, also after the view moves on`, async (t) => {
    const stash = await openView(t);
    await start(stash, "41");
    stash.server.loseReply(request);
    await finish(stash);
    assertNoWindow(stash);
    assert.deepEqual(shownScenes(stash), ["43", "44", "47"]);
    assertResult(stash, "status");
    assert.equal(resultText(stash), "This set changed while the window was open.");
    await next(stash);
    assert.equal(resultText(stash), null);
  });
}

test("a copy that went while a window was open is reported when the set stays", async (t) => {
  const stash = await openView(t, { id: "43" });
  await merge(stash, "43");
  stash.server.scenes.delete("44");
  await stash.owner.cancelMerge();
  assert.deepEqual(shownScenes(stash), ["43", "47"]);
  assertResult(stash, "status", "This set changed while the window was open.");
});

test("a failed merge leaves Stash's window open, and a second try works", async (t) => {
  const stash = await openView(t);
  await merge(stash, "41");
  stash.server.fail("SceneMerge");
  await stash.owner.merge();
  assert.ok(stash.dialogs.merge.props);
  assert.equal(resultText(stash), null);
  stash.server.recover("SceneMerge");
  await stash.owner.merge();
  assertNoWindow(stash);
  assertResult(stash, "status", "Merged into Scene 41");
});

test("a delete that fails in Stash's window changes nothing, and can be tried again", async (t) => {
  const stash = await openView(t);
  stash.server.fail("ScenesDestroy", "disk is read-only");
  await remove(stash, "41");
  await stash.owner.deleteScenes();
  assertNoWindow(stash);
  assertNothingDeleted(stash);
  assert.equal(resultText(stash), null);
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  stash.server.recover("ScenesDestroy");
  await remove(stash, "41");
  await stash.owner.deleteScenes();
  assert.deepEqual(stash.server.deletedFiles, ["f41"]);
});

test("a copy removed from the merge window stays, and so does the set", async (t) => {
  const stash = await openView(t, { id: "43" });
  await merge(stash, "43");
  await stash.owner.merge({ sources: ["44"] });
  assertNothingDeleted(stash);
  assert.deepEqual(fileIds(stash, "43"), ["f43", "f44"]);
  assert.deepEqual(shownScenes(stash), ["43", "47"]);
  assertResult(stash, "status", "Merged into Scene 43");
});

test("a merge is still reported when the set cannot be refreshed after it", async (t) => {
  captureErrors(t);
  const stash = await openView(t);
  await merge(stash, "41");
  stash.server.fail("FindScene", "server is down");
  await stash.owner.merge();
  assertNoWindow(stash);
  assertResult(stash, "status", "Merged into Scene 41");
  assert.ok(view(stash).textContent.includes("This set could not be refreshed, so its buttons are off"));
  assert.equal(actionButton(stash, "41", "Delete").disabled, true);
});

test("a copy without a file can be merged into and deleted", async (t) => {
  const sets = groups();
  sets[0][0].files = [];
  const stash = await openView(t, { groups: sets });
  await merge(stash, "41");
  assert.deepEqual(mergeChoices(stash).map((scene) => scene.id), ["41", "42"]);
  await stash.owner.cancelMerge();
  await remove(stash, "41");
  assert.deepEqual(Array.from(stash.dialogs.delete.props.selected, (scene) => scene.id), ["41"]);
});

test("after Stash's window closes, the keys work again", async (t) => {
  for (const [start, cancel] of [[merge, "cancelMerge"], [remove, "cancelDelete"]]) {
    await t.test(cancel, async (t) => {
      const stash = await openView(t);
      actionButton(stash, "41", "Delete").focus();
      await start(stash, "41");
      assert.ok(!view(stash).contains(stash.document.activeElement)); // the window has the focus
      await stash.owner[cancel]();
      assert.ok(view(stash).contains(stash.document.activeElement));
      await stash.press(stash.document.activeElement, "ArrowRight");
      assert.deepEqual(shownScenes(stash), ["43", "44", "47"]);
    });
  }
});

// --- The disk: Delete stops when no other copy is there ---

const CHECKING = "Checking the disk. This can take up to 30 seconds.";
// Lets the wait for the disk run out at once, instead of after 30 seconds.
function catchTimeouts(t, stash) {
  const { setTimeout } = stash.window;
  const waiting = [];
  t.mock.method(stash.window, "setTimeout", (callback, delay, ...args) => {
    if (delay !== 30000) return setTimeout.call(stash.window, callback, delay, ...args);
    waiting.push(callback);
    return 0;
  });
  return () => {
    assert.ok(waiting.length > 0, "nothing is waiting");
    return stash.act(() => waiting.splice(0).forEach((callback) => callback()));
  };
}

const streamed = (stash) =>
  stash.log.filter((entry) => entry.name === "Stream").map((entry) => entry.variables.id);

// Each gives what the disk says about the file of 42. `finish`, if any, is needed for the answer.
const DISK_PROBLEMS = [
  ["is missing", "missing", ({ server }) => server.disk.missing.add("f42")],
  ["has a transcode", "unknown", ({ server }) => server.disk.transcodes.set("42", 777)],
  ["is missing but has a transcode", "unknown", ({ server }) => {
    server.disk.missing.add("f42");
    server.disk.transcodes.set("42", 777);
  }],
  ["is served whole, without a range", "unknown", ({ server }) => (server.disk.ignoresRange = true)],
  ["cannot be asked for", "unknown", ({ server }) =>
    server.fail("Stream", `Failed to fetch http://stash.test/scene/42/stream?apikey=${API_KEY}`)],
  ["gives no answer in time", "unknown", (stash, t) => {
    stash.server.hold("Stream");
    return catchTimeouts(t, stash);
  }],
];

test("while the disk is checked, no other action or key does anything", async (t) => {
  const stash = await openView(t);
  stash.server.hold("Stream");
  const buttons = ["Delete", "Merge"].map((name) => actionButton(stash, "41", name));
  await remove(stash, "41");
  const sent = stash.log.length;
  await stash.act(() => buttons.forEach((element) => element.click()));
  for (const key of ["ArrowRight", "Escape"]) await stash.press(view(stash), key);
  assert.equal(button(view(stash), "Close").disabled, true);
  assert.deepEqual(shownScenes(stash), ["41", "42"]);
  assert.equal(stash.log.length, sent);
  await stash.release("Stream");
  assert.equal(requests(stash, "Stream"), 1);
  assert.ok(stash.dialogs.merge.props === null);
  assert.ok(stash.dialogs.delete.props);
});

test("Delete stops when no other copy's main file is on disk", async (t) => {
  for (const [id, others, text] of [
    ["41", ["42"], "the other copy's main file was not found on disk"],
    ["43", ["44", "47"], "none of the other copies' main files was found on disk"],
  ]) {
    await t.test(`${others.length} missing`, async (t) => {
      const stash = await openView(t, { id });
      for (const other of others) stash.server.disk.missing.add(`f${other}`);
      await remove(stash, id);
      assertNoWindow(stash);
      assert.equal(stash.dialogs.delete.renders.length, 0);
      assertResult(stash, "alert");
      assert.equal(
        resultText(stash),
        `Nothing was changed, because ${text}. "Scene ${id}" may be the last copy left.`
      );
      assert.deepEqual(streamed(stash), others); // not the copy itself
      assert.ok(stash.log.every((entry) => entry.kind === "query"));
      assert.ok(stash.server.scenes.has(id));
    });
  }
});

test("Delete goes on when another copy is on disk, or when that is not known", async (t) => {
  const cases = {
    "all are there": () => {},
    "one of two is missing": ({ disk }) => disk.missing.add("f44"),
    "one is missing, of the other only a transcode is seen": ({ disk }) => {
      disk.missing.add("f44");
      disk.transcodes.set("47", 777);
    },
    "nothing can be asked": (server) => server.fail("Stream"),
    "only the copy itself is missing": ({ disk }) => disk.missing.add("f43"),
  };
  for (const [name, apply] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const stash = await openView(t, { id: "43" });
      apply(stash.server);
      stash.server.hold("Stream");
      await remove(stash, "43");
      assertNoWindow(stash);
      assert.equal(resultText(stash), CHECKING);
      await stash.release("Stream");
      assert.equal(resultText(stash), null);
      assert.ok(stash.dialogs.delete.props);
      await stash.owner.deleteScenes();
      assert.deepEqual(stash.server.deletedFiles, ["f43"]);
    });
  }
});

for (const [problem, outcome, apply] of DISK_PROBLEMS) {
  const effect = outcome === "missing" ? "stops" : "goes on";
  test(`Delete ${effect} when the only other file ${problem}, and the API key is shown nowhere`, async (t) => {
    const output = [];
    for (const method of ["error", "warn", "log", "info", "debug"]) {
      t.mock.method(console, method, (...args) => output.push(inspect(args, { depth: 9 })));
    }
    const stash = await openView(t);
    const finish = apply(stash, t);
    await remove(stash, "41");
    if (typeof finish === "function") await finish();
    assert.deepEqual(streamed(stash), ["42"]);
    assert.equal(stash.dialogs.delete.props === null, outcome === "missing");
    assert.equal(resultText(stash) === null, outcome !== "missing");
    assert.ok(!stash.document.body.innerHTML.includes(API_KEY));
    assert.ok(!output.join("\n").includes(API_KEY));
  });
}

// --- The check at the start of every action ---

const STARTS = [["Merge", merge], ["Delete", remove]];

test("each action stops with a message when the set changed since it was shown", async (t) => {
  const changes = {
    "a copy is gone": [(scenes) => scenes.delete("44"), ["43", "47"]],
    "the last copy is gone": [(scenes) => scenes.delete("47"), ["43", "44"]],
    "a copy has another file": [(scenes) => (scenes.get("44").files[0].id = "new"), ["43", "44", "47"]],
    "a copy got a file more": [
      (scenes) => scenes.get("44").files.push(fileAt("more", "/data/test/more.mp4")),
      ["43", "44", "47"],
    ],
    "a copy lost a file": [(scenes) => scenes.get("47").files.pop(), ["43", "44", "47"]],
    "a copy has another second file": [
      (scenes) => (scenes.get("47").files[1].id = "new"),
      ["43", "44", "47"],
    ],
    "a copy has another main file": [(scenes) => scenes.get("47").files.reverse(), ["43", "44", "47"]],
    "another file of a copy was moved": [
      (scenes) => (scenes.get("47").files[1].path = "/data/test/moved.mp4"),
      ["43", "44", "47"],
    ],
    "a file left the folder": [
      (scenes) => (scenes.get("44").files[0].path = "/data/other/44.mp4"),
      ["43", "44", "47"],
    ],
    "only one copy is left": [
      (scenes) => ["44", "47"].forEach((id) => scenes.delete(id)),
      ["45", "46"],
      PREVIOUS_CHANGED,
    ],
  };
  for (const [action, start] of STARTS) {
    for (const [change, [apply, shown, text = CHANGED]] of Object.entries(changes)) {
      await t.test(`${action}: ${change}`, async (t) => {
        const sets = groups();
        sets[1][2].files.push(fileAt("f47b", "/data/test/47b.mp4"));
        const stash = await openView(t, { id: "43", folder: "/data/test", groups: sets });
        apply(stash.server.scenes);
        await start(stash, "43");
        assertNoWindow(stash);
        assertResult(stash, "alert");
        assert.equal(resultText(stash), text);
        assert.deepEqual(shownScenes(stash), shown);
        assert.ok(stash.log.every((entry) => entry.kind === "query"));
      });
    }
  }
});

test("an action stops when a file was moved since the set was shown", async (t) => {
  for (const [name, start] of STARTS) {
    await t.test(name, async (t) => {
      const stash = await openView(t);
      stash.server.scenes.get("42").files[0].path = "/data/library/42.mp4"; // still the same file ID
      await start(stash, "41");
      assertNoWindow(stash);
      assertResult(stash, "alert");
      assert.equal(resultText(stash), CHANGED);
      assert.deepEqual(shownScenes(stash), ["41", "42"]);
      assert.ok(stash.log.every((entry) => entry.kind === "query"));
      await start(stash, "41"); // the new path is on screen now
      assert.ok(stash.dialogs.merge.props || stash.dialogs.delete.props);
    });
  }
});

test("the other files of a copy may come in another order", async (t) => {
  const sets = groups();
  sets[0][1].files.push(fileAt("b", "/data/test/b.mp4"), fileAt("c", "/data/test/c.mp4"));
  const stash = await openView(t, { groups: sets });
  const { files } = stash.server.scenes.get("42");
  files.push(files.splice(1, 1)[0]);
  await merge(stash, "41");
  assert.ok(stash.dialogs.merge.props);
});

test("after a change the new state is on screen and the action can be started again", async (t) => {
  const stash = await openView(t, { id: "43" });
  stash.server.scenes.delete("44");
  await merge(stash, "43");
  assertResult(stash, "alert", CHANGED);
  await merge(stash, "43");
  assert.equal(resultText(stash), null);
  assert.deepEqual(mergeChoices(stash).map((scene) => scene.id), ["43", "47"]);
});

test("when the check at the start fails, nothing opens and it says so", async (t) => {
  const errors = captureErrors(t);
  const stash = await openView(t);
  stash.server.fail("FindScene", "server is down");
  for (const [, start] of STARTS) {
    await start(stash, "41");
    assertNoWindow(stash);
    assertResult(stash, "alert", "Nothing was changed", "server is down");
  }
  assert.equal(errors().length, 2);
  assert.match(errors()[0], /^Duplicate Review could not check a set/);
  stash.server.recover("FindScene");
  await merge(stash, "41");
  assert.ok(stash.dialogs.merge.props);
});

// --- One action at a time, and none after the view is gone ---

test("a second start of any action does nothing, even before the buttons are disabled", async (t) => {
  const stash = await openView(t);
  const before = requests(stash, "FindScene");
  const [first, second] = [actionButton(stash, "41", "Merge"), actionButton(stash, "42", "Delete")];
  await stash.act(() => {
    first.click();
    first.click();
    second.click();
  });
  assert.equal(requests(stash, "FindScene"), before + 2); // one check of two copies
  assert.ok(stash.dialogs.merge.props);
  assert.ok(stash.dialogs.delete.props === null);
  assert.deepEqual(mergeChoices(stash).map((scene) => scene.id), ["41", "42"]);
});

test("while an action runs, the header and the keys are off", async (t) => {
  const stash = await openView(t, { id: "43" });
  const assertBlocked = async () => {
    for (const name of ["Previous", "Next", "Close"]) {
      assert.equal(button(view(stash), name).disabled, true, name);
    }
    for (const key of ["ArrowRight", "Escape"]) await stash.press(view(stash), key);
    assert.deepEqual(shownScenes(stash), ["43", "44", "47"]);
  };
  stash.server.hold("FindScene");
  await merge(stash, "43");
  await assertBlocked(); // during the check at the start
  await stash.release("FindScene");
  await assertBlocked(); // with the merge window open
  stash.server.hold("FindScene");
  await stash.owner.cancelMerge();
  await assertBlocked(); // during the refresh at the end
  await stash.release("FindScene");
  assert.equal(button(view(stash), "Close").disabled, false);
});

test("leaving the page in the middle of an action sends nothing more to Stash", async (t) => {
  // Each stage: what is waiting for a reply when the page is left.
  const stages = {
    "the check at the start": async (stash) => {
      stash.server.hold("FindScene");
      await remove(stash, "41"); // it would ask the disk next
      return "FindScene";
    },
    "the disk check before Stash's delete window": async (stash) => {
      stash.server.hold("Stream");
      await remove(stash, "41");
      assert.equal(requests(stash, "Stream"), 1);
      return "Stream";
    },
    "the merge": async (stash) => {
      await merge(stash, "41");
      stash.server.hold("SceneMerge");
      await stash.owner.merge();
      return "SceneMerge";
    },
    "the delete": async (stash) => {
      await remove(stash, "41");
      stash.server.hold("ScenesDestroy");
      await stash.owner.deleteScenes();
      return "ScenesDestroy";
    },
    "a delete that fails": async (stash) => {
      await remove(stash, "41");
      stash.server.hold("ScenesDestroy");
      stash.server.fail("ScenesDestroy");
      await stash.owner.deleteScenes();
      return "ScenesDestroy";
    },
    "the refresh at the end": async (stash) => {
      await merge(stash, "41");
      stash.server.hold("FindScene");
      await stash.owner.merge();
      return "FindScene";
    },
  };
  for (const [name, reach] of Object.entries(stages)) {
    await t.test(name, async (t) => {
      captureErrors(t);
      const stash = await openView(t);
      const waitingFor = await reach(stash);
      await stash.navigate("/scenes");
      const sent = stash.log.length;
      await stash.release(waitingFor);
      assert.equal(stash.log.length, sent);
      assert.equal(stash.views().length, 0);
      assertNoWindow(stash);
    });
  }
});

test("the checker is refreshed if the view goes away between the merge and the next reply", async (t) => {
  const stash = await openView(t);
  await merge(stash, "41");
  stash.server.hold("FindScene");
  await stash.owner.merge();
  const searches = requests(stash, "FindDuplicateScenes");
  await stash.render({ showFirst: false }); // a new view opens in the second place
  assert.equal(requests(stash, "FindDuplicateScenes"), searches + 1);
  await stash.release("FindScene");
});

test("closing after a change refreshes the checker", async (t) => {
  const stash = await openView(t);
  await merge(stash, "41");
  await stash.owner.merge();
  await stash.click(button(view(stash), "Close"));
  assert.deepEqual(stash.rows(), ["43", "44", "47", "45", "46"]);
});

// When the refresh works, the missing copy alone has the checker refreshed.
test("closing after a change refreshes the checker, also when the set could not be refreshed", async (t) => {
  for (const [name, start, finish] of [["Merge", merge, "merge"], ["Delete", remove, "deleteScenes"]]) {
    await t.test(name, async (t) => {
      captureErrors(t);
      const stash = await openView(t);
      await start(stash, "41");
      stash.server.fail("FindScene", "server is down");
      await stash.owner[finish]();
      await stash.click(button(view(stash), "Close"));
      assert.deepEqual(stash.rows(), ["43", "44", "47", "45", "46"]);
    });
  }
});

// --- The message ---

test("the result message stays after the view moves on, and clears on the next move", async (t) => {
  const stash = await openView(t, { folder: "/data/test" });
  const resolveFirst = async () => {
    const [id] = shownScenes(stash);
    await merge(stash, id);
    await stash.owner.merge();
    assertResult(stash, "status", "Merged into");
    assertLinksTo(stash, id);
  };
  await resolveFirst();
  assert.deepEqual(shownScenes(stash), ["43", "44", "47"]);
  await next(stash);
  assert.equal(resultText(stash), null);
  assert.deepEqual(shownScenes(stash), ["45", "46"]);

  await resolveFirst();
  assert.deepEqual(shownScenes(stash), ["43", "44", "47"]);

  await resolveFirst(); // the last set
  assert.ok(view(stash).textContent.includes("Every set in this folder is resolved."));
  assertResult(stash, "status", "Merged into");
});

test("starting another action clears the message", async (t) => {
  const stash = await openView(t);
  await merge(stash, "41");
  await stash.owner.merge();
  assertResult(stash, "status", "Merged into");
  await remove(stash, "43");
  assert.equal(resultText(stash), null);
});

test("links in messages include Stash's base path", async (t) => {
  const stash = await openView(t, { basePath: "/stash" });
  await merge(stash, "41");
  await stash.owner.merge();
  assert.equal(result(stash).querySelector("a").getAttribute("href"), "/stash/scenes/41");
});
