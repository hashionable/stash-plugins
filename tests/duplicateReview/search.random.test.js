// The folder filter in front of Stash's search, the ticks, and the review view: anything in any
// order, and Stash's "Delete checked" never holds what the owner would not want to lose.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./support/fakeStash.js");

const SEARCH = "FindDuplicateScenes";

const sceneAt = (id, size, path, codec) =>
  makeScene(id, { files: [{ ...makeScene(id).files[0], size, path, video_codec: codec }] });

// Without waiting for the reply, which may be held.
const chooseNow = (stash, change) => stash.act(() => void stash.search.setFilter(change));
const ids = (sets) => Array.from(sets ?? []).flatMap((scenes) => Array.from(scenes, ({ id }) => id));
const saved = (stash) => ({ ...stash.api.loadFilter() });
const folderNow = (stash) => stash.search.getState().filter.folder;
const checker = (stash) => stash.document.querySelector(".duplicate-checker");
const buttonIn = (scope, text) => [...(scope?.querySelectorAll("button") ?? [])].find((each) => each.textContent === text);
// What the Folder row shows, whatever the plugin believes. Null when there is no row.
function shownFilter(stash) {
  const row = stash.document.querySelector(".dr-folder");
  if (row === null) return null;
  return { folder: row.querySelector("select").value, withSubfolders: row.querySelector("input").checked };
}
// So quickly that Apollo has not ended the old page's search yet.
function leaveAndReturn(stash) {
  const { search } = stash.window.location;
  stash.navigateNow("/scenes");
  stash.navigateNow(`/sceneDuplicateChecker${search}`);
}

// Numbers from 0 up to 1, the same ones for the same seed (mulberry32).
function randomNumbers(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

// The settings that a search is made with, as the page reads them from its address.
const settingsIn = (search) => ({ distance: Number(new URLSearchParams(search).get("distance") ?? 0) });

const PLACES = ["/data/a", "/data/a/sub", "/data/b", "/data/c"];

function randomGroups(pick) {
  return Array.from({ length: 7 }, (_, i) => {
    const [place, other] = [pick(PLACES), pick(PLACES)];
    const ids = [1, 2, 3, 4].slice(0, pick([2, 2, 3, 3, 4])).map((n) => String(i * 4 + n));
    return ids.map((id, n) => {
      const folder = n === 0 ? place : pick([place, place, place, other]);
      return sceneAt(id, 1000 - i, `${folder}/${id}.mp4`, pick(["h264", "hevc"]));
    });
  });
}

// The settings decide what is found: at distance 4 the last three sets are not.
const foundWith = ({ distance }, sets) =>
  sets.filter(([scene]) => distance !== 4 || Number(scene.id) <= 16);

async function runAtRandom(stash, random, core) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const { server } = stash;
  const steps = [];
  const gone = new Set(); // scenes whose delete or merge has finished
  const holds = [];
  const goneApart = new Set(); // those of them that the page was not told about, while it lists them
  let deletedAfter = -1; // the number of searches asked before the last delete without a refresh

  // The answer to each search carries its number as the title of its scenes. The last request
  // for the page's settings is remembered with how it went.
  const asked = [];
  const query = server.query;
  server.query = async (name, variables, context) => {
    if (name !== SEARCH) return query(name, variables, context);
    const request = { distance: variables.distance, outcome: "running" };
    asked.push(request);
    const number = asked.length;
    try {
      const { findDuplicateScenes } = await query(name, variables, context);
      request.outcome = "answered";
      const found = foundWith(variables, findDuplicateScenes);
      return { findDuplicateScenes: found.map((set) => set.map((scene) => ({ ...scene, title: `#${number}` }))) };
    } catch (error) {
      request.outcome = "failed";
      throw error;
    }
  };

  const settings = () => settingsIn(stash.window.location.search);
  const isAway = () => !core.isCheckerPath(stash.window.location.pathname);
  const listText = () => {
    if (checker(stash) === null) return "";
    return stash.rows().map((id) => `${id}${stash.row(id).querySelector("a").textContent}`).join();
  };

  // Every list that appears must be without the scenes that are gone by then. Stash itself keeps
  // an old list while it searches and after a failed search, and pages through it: a
  // change of the page or its size is therefore not checked, and neither is a list that did not change.
  let drawn = listText();
  let isPaging = false;
  function checkDrawn() {
    const text = listText();
    if (text !== drawn && text !== "" && !isPaging) {
      const back = stash.rows().filter((id) => gone.has(id));
      assert.deepEqual(back, [], `deleted scenes are back after: ${steps.join(" | ")}`);
    }
    if (text !== "") drawn = text;
  }
  const observer = new stash.window.MutationObserver(checkDrawnSafely);
  let problem = null;
  function checkDrawnSafely() {
    try {
      checkDrawn();
    } catch (error) {
      problem ??= error;
    }
  }
  observer.observe(stash.document.getElementById("root"), { childList: true, subtree: true });

  // Once nothing is running, the list on the page is the kept reply with the filter. It is also
  // what the server has now, except where Stash itself shows its error or keeps an old list:
  // the last search for the page's settings has failed then, or something was deleted after it
  // without a refresh.
  function checkList(isEnd = false) {
    const trace = steps.join(" | ");
    const { filter, sets } = stash.search.getState();
    assert.deepEqual(saved(stash), { ...filter }, `saved after: ${trace}`);
    if (isAway() || asked.some(({ outcome }) => outcome === "running")) return;
    const params = new URLSearchParams(stash.window.location.search);
    const [size, page] = [Number(params.get("size") ?? 20), Number(params.get("page") ?? 1)];
    const onThisPage = (all) => ids(Array.from(all).slice((page - 1) * size, page * size));
    if (checker(stash) !== null) {
      assert.deepEqual(stash.rows(), onThisPage(stash.search.shownSets()), `the list after: ${trace}`);
    }
    const last = asked.findLastIndex(({ distance }) => distance === settings().distance);
    const isOld = asked[last]?.outcome === "failed" || last < deletedAfter;
    if (isOld) return assert.equal(isEnd, false, `still an old list after: ${trace}`);
    const present = [...server.scenes.values()];
    const all = stash.groups
      .map((set) => set.map(({ id }) => present.find((scene) => scene.id === id)).filter(Boolean))
      .filter((set) => set.length > 1);
    const found = core.sortGroups(foundWith(settings(), all));
    const shown = onThisPage(core.filterSets(found, filter));
    assert.deepEqual(stash.rows(), shown, `the fresh list after: ${trace}`);
    assert.deepEqual(ids(sets), ids(found), `the kept sets after: ${trace}`);
  }

  // --- What "Delete checked" would delete ---

  const setOf = new Map(stash.groups.flatMap((set, i) => set.map(({ id }) => [id, i])));
  const lastChange = new Map(); // by set: the step after which the page knew that a copy is gone
  const tickedAt = new Map(); // by scene: the step in which it was ticked
  let listed = new Set(server.scenes.keys()); // on the page's list, as far as this test looked

  function noteTicks() {
    const ticked = stash.ticked();
    for (const id of tickedAt.keys()) if (!ticked.includes(id)) tickedAt.delete(id);
    for (const id of ticked) if (!tickedAt.has(id)) tickedAt.set(id, steps.length);
  }

  function noteGone(id) {
    gone.add(id);
    lastChange.set(setOf.get(id), steps.length);
  }

  // A delete that Stash does not follow with a search becomes known with the next list.
  function noteList() {
    if (stash.search.getState().sets === null) return;
    listed = new Set(ids(stash.search.getState().sets));
    for (const id of goneApart) {
      if (listed.has(id)) continue;
      goneApart.delete(id);
      lastChange.set(setOf.get(id), steps.length);
    }
  }

  let deletableCount = 0;
  function checkDeletable() {
    noteList();
    noteTicks();
    const trace = steps.join(" | ");
    const deletable = stash.deletable();
    deletableCount += deletable.length;
    const idsToDelete = new Set(Array.from(deletable, ({ id }) => id));
    for (const [i, set] of stash.groups.entries()) {
      const left = set.map(({ id }) => id).filter((id) => server.scenes.has(id) || goneApart.has(id));
      if (left.length === 0 || !left.every((id) => idsToDelete.has(id))) continue;
      // Ticked while the page showed the set as it is now.
      const isShown = set.every(({ id }) => left.includes(id) || !listed.has(id));
      const isOwnersWish = isShown && left.every((id) => tickedAt.get(id) > (lastChange.get(i) ?? -1));
      assert.ok(isOwnersWish, `every copy of ${left} would be deleted after: ${trace}`);
    }
    const filter = shownFilter(stash);
    const outside = deletable.filter((scene) => filter !== null && !core.isInFilter([scene], filter));
    assert.deepEqual(ids([outside]), [], `outside the folder after: ${trace}`);
  }

  const go = (search) => stash.setSearch(search);
  const randomRow = () => (isAway() || checker(stash) === null ? undefined : pick(stash.rows()));
  const clickInRow = (id, action) => stash.click(stash.row(id).querySelector(`[data-action="${action}"]`));
  const { dialogs, owner } = stash;

  // Counted as gone from when Apollo has the answer, before the page hears of it.
  async function noteWhatGoes(finish) {
    const before = [...server.scenes.keys()];
    const { mutate } = stash.client;
    stash.client.mutate = async (options) => {
      const reply = await mutate.call(stash.client, options);
      before.forEach((each) => server.scenes.has(each) || noteGone(each));
      return reply;
    };
    await finish();
    stash.client.mutate = mutate;
  }

  // Confirms the window that is open, if any: what was clicked can be switched off, or the
  // action can have stopped because the set changed.
  async function confirm() {
    const known = ({ id }) => server.scenes.has(id);
    if (dialogs.delete.props !== null) {
      const isPossible = Array.from(dialogs.delete.props.selected).every(known);
      return isPossible ? noteWhatGoes(owner.deleteScenes) : owner.cancelDelete();
    }
    if (dialogs.merge.props !== null) {
      const isPossible = Array.from(dialogs.merge.props.scenes).every(known);
      return isPossible ? noteWhatGoes(owner.merge) : owner.cancelMerge();
    }
  }

  const removeBy = (action) => async () => {
    const id = randomRow();
    if (!id) return;
    await clickInRow(id, action);
    await confirm();
  };

  const view = () => stash.views()[0];
  const actInView = (color, isWanted = () => true) => async () => {
    const copies = [...(view()?.querySelectorAll(".dr-copy") ?? [])].filter(isWanted);
    if (copies.length === 0) return;
    const [before, goneBefore] = [asked.length, gone.size];
    await stash.click(pick(copies).querySelector(`.dr-strip .btn-${color}`));
    const isOpen = dialogs.delete.props !== null || dialogs.merge.props !== null;
    await confirm();
    if (isOpen) deletedAfter = before; // the page is not refreshed before the view closes
    // Without a list there is nothing to tick or delete. The ticks then go when one comes.
    if (gone.size === goneBefore || shownFilter(stash) === null) return;
    assert.deepEqual(stash.ticked(), [], `ticks after: ${steps.join(" | ")}`);
  };
  const isUnticked = (copy) => !stash.ticked().includes(copy.querySelector("a").pathname.match(/\d+$/)[0]);
  const clickIfThere = (button) => button && !button.disabled && stash.click(button);
  const actions = {
    folder: () => chooseNow(stash, { folder: pick(["", "/data", "/data/", ...PLACES, "/data/none"]) }),
    checkbox: () => chooseNow(stash, { withSubfolders: random() < 0.5 }),
    both: () => stash.act(() => {
      stash.search.setFilter({ folder: pick(PLACES) });
      stash.search.setFilter({ withSubfolders: random() < 0.7 });
    }),
    delete: removeBy("delete"),
    merge: removeBy("merge"),
    tick: async () => {
      for (let i = 0; i < 3; i++) if (randomRow()) await stash.tick(randomRow());
    },
    tickAllButOne: async () => {
      const id = randomRow();
      const set = id && stash.groups[setOf.get(id)].map((scene) => scene.id).filter((each) => each !== id);
      for (const each of set ?? []) if (stash.rows().includes(each)) await stash.tick(each);
    },
    selectCodec: async () => {
      if (!randomRow()) return;
      await stash.openSelectOptions();
      const name = "Select all but preferred codec";
      if (stash.hasSelectOption(name)) await stash.selectOption(name);
    },
    deleteChecked: async () => {
      if (stash.deletable().length === 0) return;
      await stash.deleteChecked();
      await confirm();
    },
    openView: async () => {
      const id = randomRow();
      if (id) await clickInRow(id, "review");
    },
    viewDelete: actInView("danger"),
    viewDeleteUnticked: actInView("danger", isUnticked),
    viewMerge: actInView("primary"),
    viewNext: () => clickIfThere(buttonIn(view(), "Next")),
    closeView: () => clickIfThere(buttonIn(view(), "X")),
    tryAgain: () => clickIfThere(buttonIn(checker(stash), "Try again")),
    deleteApart: async () => {
      const all = [...server.scenes.keys()];
      const isBesideTicks = (id) => stash.groups[setOf.get(id)].some((scene) => stash.ticked().includes(scene.id));
      const risky = all.filter((id) => !stash.ticked().includes(id) && isBesideTicks(id));
      const id = pick(risky.length > 0 && random() < 0.7 ? risky : all);
      deletedAfter = asked.length;
      if (listed.has(id)) goneApart.add(id);
      await stash.mutate("ScenesDestroy", { ids: [id] });
      gone.add(id);
    },
    refresh: () => isAway() || stash.act(() => void stash.api.refreshChecker().catch(() => {})),
    scan: () => stash.act(() => void stash.client.resetStore().catch(() => {})),
    hold: () => void holds.push(server.hold(SEARCH)),
    letOneGo: () => holds.length > 0 && stash.act(holds.splice(Math.floor(random() * holds.length), 1)[0]),
    fail: () => server.fail(SEARCH),
    recover: () => server.recover(SEARCH),
    settings: async () => {
      if (isAway()) return;
      const search = pick(["", "?distance=4", "?distance=4&size=2", "?size=2"]);
      isPaging = settingsIn(search).distance === settings().distance; // only the size then
      await go(search);
      isPaging = false;
    },
    page: async () => {
      if (isAway()) return;
      const params = new URLSearchParams(stash.window.location.search);
      params.set("size", "2");
      params.set("page", pick(["1", "2"]));
      isPaging = true;
      await go(`?${params}`);
      isPaging = false;
    },
    leave: () => stash.navigate("/scenes"),
    return: () => isAway() && stash.navigate(pick(["/sceneDuplicateChecker", "/sceneDuplicateChecker?distance=4"])),
    leaveAndReturn: () => isAway() || stash.act(() => leaveAndReturn(stash)),
    wait: () => stash.act(() => new Promise((resolve) => setTimeout(resolve, 6))),
  };
  // What can be done anywhere, and in each of the three places.
  const anywhere = ["deleteApart", "refresh", "scan", "hold", "letOneGo", "fail", "recover", "recover"];
  const onPage = [
    ...["folder", "folder", "checkbox", "both", "settings", "page", "leave", "leaveAndReturn", "wait"],
    ...["delete", "delete", "merge", "deleteChecked", "openView", "openView", "openView", "tryAgain"],
    ...["tick", "tickAllButOne", "tickAllButOne", "tickAllButOne", "selectCodec"],
  ];
  const inView = [
    ...["viewDelete", "viewDeleteUnticked", "viewDeleteUnticked", "viewMerge", "viewNext"],
    ...["closeView", "closeView", "closeView", "settings", "leave"],
  ];
  function pickName() {
    if (isAway()) return pick(["return", "return", "folder", ...anywhere]);
    return pick([...anywhere, ...(view() ? inView : onPage)]);
  }

  async function take(name) {
    steps.push(name);
    await actions[name]();
    steps[steps.length - 1] += `(${folderNow(stash)}${stash.search.getState().filter.withSubfolders ? "" : " only"})`;
    checkDrawnSafely();
    if (problem) throw problem;
    checkDeletable();
    checkList();
  }
  for (let i = 0; i < STEPS; i++) await take(pickName());
  steps.push("release all");
  await stash.act(() => holds.splice(0).forEach((letGo) => letGo()));
  checkList();
  for (const name of ["recover", "closeView", "return", "refresh"]) await take(name);
  checkList(true);
  assert.equal(checker(stash).querySelectorAll("[inert]").length, 0, `still off after: ${steps.join(" | ")}`);
  observer.disconnect();
  return deletableCount;
}

// These seeds were picked: some of them fail if the ticks stay, if the old list is not switched
// off, or if an out-of-date reply is used. To run one alone:
// SEEDS=1 FIRST_SEED=n node --test tests/search.random.test.js
const SEEDS = Number(process.env.SEEDS ?? 21);
const FIRST_SEED = Number(process.env.FIRST_SEED ?? 161);
const STEPS = 24;

test("the list, the kept reply and the filter agree after any sequence", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  const failed = [];
  for (let seed = FIRST_SEED; seed < FIRST_SEED + SEEDS; seed++) {
    const random = randomNumbers(seed);
    const groups = randomGroups((list) => list[Math.floor(random() * list.length)]);
    const stash = createFakeStash({ groups });
    try {
      await stash.render();
      await runAtRandom({ ...stash, groups }, random, stash.window.DuplicateReviewCore);
    } catch (error) {
      failed.push(`seed ${seed}: ${error.message}`);
    } finally {
      await stash.cleanup();
    }
  }
  assert.equal(failed.length, 0, `${failed.length} seeds failed:\n${failed.slice(0, 5).join("\n")}`);
});
