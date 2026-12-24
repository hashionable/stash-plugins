const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const C = require("../../plugins/duplicateReview/core.js");

const f = (id, size = 1, path = `/data/test/${id}.mp4`) => ({ id, size, path });
const s = (id, ...files) => ({ id, title: "", files, paths: {} });
const ticked = (folder) => ({ folder, withSubfolders: true });
const insideFolder = (path, folder) => C.isInFilter([s("1", { id: "f1", size: 1, path })], ticked(folder));
const pair = (a, b) => [s(a, f(`f${a}`)), s(b, f(`f${b}`))];
const three = () => C.createReview([pair("1", "2"), pair("3", "4"), pair("5", "6")], ["3", "4"]);

test("sorts by total size of all files, ties keep order", () => {
  const a = [s("1", f("a", 5))], b = [s("2", f("b", 3), f("c", 4))], c = [s("3", f("d", 5))];
  assert.deepEqual(C.sortGroups([a, b, c]), [b, a, c]);
});
test("opens at the set with exactly the given scenes, in any order", () => {
  const sets = [pair("1", "2"), pair("1", "3"), [...pair("1", "3"), s("4")]]; // scene 1 is in all
  const review = C.createReview(sets, ["3", "1"]);
  assert.deepEqual(review, { sets: sets.map((scenes) => ({ scenes, resolved: false })), index: 1 });
  assert.equal(C.createReview(sets, ["4", "3", "1"]).index, 2);
  for (const ids of [["1"], ["2", "3"], ["1", "2", "3"], ["1", "99"], []]) {
    assert.equal(C.createReview(sets, ids), null, ids.join());
  }
  assert.equal(C.createReview([], ["1", "2"]), null);
});
test("the position counts every set, resolved ones too", () => {
  assert.deepEqual(C.position(three()), { number: 2, total: 3 });
  assert.deepEqual(C.position(C.applyScenes(three(), 1, [])), { number: 3, total: 3 });
});
test("stops at both ends", () => {
  const last = C.step(three(), 1);
  assert.equal(last.index, 2);
  assert.equal(C.step(last, 1), last);
});
test("one copy left resolves the set and moves on; stepping skips it", () => {
  const r = C.applyScenes(three(), 1, [s("3", f("f3"))]);
  assert.equal(r.index, 2);
  assert.equal(C.resolvedCount(r), 1);
  assert.equal(C.step(r, -1).index, 0);
});
test("two copies left stays put", () => {
  const r = C.applyScenes(three(), 1, pair("3", "9"));
  assert.equal(r.index, 1);
  assert.equal(r.sets[1].resolved, false);
});
test("resolving a set that is not current does not move the view", () => {
  assert.equal(C.applyScenes(three(), 0, []).index, 1);
});
test("falls back to an earlier set, then reports done", () => {
  let r = C.applyScenes(C.step(three(), 1), 2, []);
  assert.equal(r.index, 1);
  r = C.applyScenes(C.applyScenes(r, 1, []), 0, []);
  assert.equal(C.isDone(r), true);
});
test("folder match respects boundaries", () => {
  assert.equal(insideFolder("/data/test/a.mp4", "/data/test/"), true);
  assert.equal(insideFolder("/data/test2/a.mp4", "/data/test"), false);
  assert.equal(insideFolder("/data/test/../real/a.mp4", "/data/test"), false);
});
const at = (id, ...paths) => s(id, ...paths.map((p, i) => f(`${id}-${i}`, 1, p)));
const mixed = () => [
  [at("1", "/data/a/1.mp4"), at("2", "/data/a/sub/2.mp4")],
  [at("3", "/data/a/3.mp4"), at("4", "/data/b/4.mp4")],
  [at("5", "/data/b/5.mp4"), at("6", "/data/b/6.mp4")],
];
// The deepest folder that holds the whole set.
const deepest = (scenes) => C.folderOptions([scenes], true).at(-1)?.path;
test("lists folders that hold whole sets, with counts", () => {
  assert.deepEqual(C.folderOptions(mixed(), true), [
    { path: "/data", count: 3 }, { path: "/data/a", count: 1 }, { path: "/data/b", count: 1 },
  ]);
  assert.equal(deepest([at("1", "/x/1.mp4"), at("2", "/y/2.mp4")]), undefined);
  assert.equal(deepest([at("1", "/data/ab/1.mp4"), at("2", "/data/a/2.mp4")]), "/data");
});
test("formats like the checker", () => {
  assert.equal(C.formatDuration(65.4), "1:05");
  assert.equal(C.formatDuration(3725), "1:02:05");
  assert.equal(C.formatBitRate(2345678), "2.35 mbps");
  assert.equal(C.sceneTitle(s("1", f("a", 1, "/x/clip.mp4"))), "clip.mp4");
});

const deepFreeze = (value) => {
  if (value && typeof value === "object") Object.values(Object.freeze(value)).forEach(deepFreeze);
  return value;
};
test("never mutates its input", () => {
  const groups = deepFreeze([pair("1", "2"), [s("3", f("f3", 9)), s("4", f("f4"))]]);
  assert.deepEqual(C.sortGroups(groups), [groups[1], groups[0]]);
  const review = deepFreeze(C.createReview(groups, ["2", "1"]));
  assert.equal(C.step(review, 1).index, 1);
  assert.equal(C.applyScenes(review, 0, deepFreeze([])).index, 1);
  assert.equal(review.index, 0);
  assert.equal(review.sets[0].resolved, false);
  assert.equal(C.folderOptions(groups, true).length, 2);
});
test("folder match accepts both separators and refuses anything unclear", () => {
  assert.equal(insideFolder("C:\\clips\\a.mp4", "C:\\clips\\"), true);
  assert.equal(insideFolder("C:\\clips\\..\\real\\a.mp4", "C:/clips"), false);
  assert.equal(insideFolder("/data/test", "/data/test"), false);
  assert.equal(insideFolder("/data/real/a.mp4", "/"), false);
  assert.equal(insideFolder(undefined, "/data/test"), false);
});
test("no folder for sets in the root, a copy without files, or an unclear path", () => {
  assert.equal(deepest([at("1", "/1.mp4"), at("2", "/data/2.mp4")]), undefined);
  assert.equal(deepest([at("1", "C:\\a\\1.mp4"), at("2", "C:\\b\\2.mp4")]), undefined);
  assert.equal(deepest([at("1", "/data/1.mp4"), at("2")]), undefined);
  assert.equal(deepest([at("1", "/data/1.mp4"), at("2", "/data/../data/2.mp4")]), undefined);
  assert.equal(deepest([]), undefined);
});
test("a common folder covers every file and keeps the first file's separators", () => {
  assert.equal(deepest([at("1", "/data/a/1.mp4", "/data/b/1.mkv"), at("2", "/data/a/2.mp4")]), "/data");
  assert.equal(deepest([at("1", "C:\\x\\a\\1.mp4"), at("2", "C:/x/a/b/2.mp4")]), "C:\\x\\a");
});
test("a folder name with a space at the end is its own folder", () => {
  const groups = [
    [at("1", "/data/test/1.mp4"), at("2", "/data/test/2.mp4")],
    [at("3", "/data/test /3.mp4"), at("4", "/data/test /4.mp4")],
  ];
  assert.deepEqual(C.folderOptions(groups, true).map((o) => o.path), ["/data", "/data/test", "/data/test "]);
  assert.deepEqual(C.filterSets(groups, ticked("/data/test ")), [groups[1]]);
  assert.deepEqual(C.filterSets(groups, ticked("/data/test")), [groups[0]]);
});
test("a backslash in a Linux path is part of the name, not a separator", () => {
  const odd = [at("1", "/data/test\\1.mp4"), at("2", "/data/test\\2.mp4")];
  assert.equal(insideFolder("/data/test\\1.mp4", "/data/test"), false);
  assert.equal(insideFolder("/data/test/1.mp4", "/data/test\\"), false);
  assert.equal(C.isInFilter(odd, ticked("/data/test")), false);
  assert.equal(C.isInFilter(odd, ticked("/data")), true);
  assert.equal(deepest(odd), "/data");
  assert.equal(C.sceneTitle(odd[0]), "test\\1.mp4");
});
test("a backslash separates in Windows drive and network paths", () => {
  assert.equal(insideFolder("C:\\test\\1.mp4", "C:\\test"), true);
  assert.equal(insideFolder("C:/test\\1.mp4", "C:/test/"), true);
  assert.equal(insideFolder("\\\\nas\\test\\1.mp4", "\\\\nas\\test\\"), true);
  assert.equal(insideFolder("\\\\nas\\test2\\1.mp4", "\\\\nas\\test"), false);
  assert.equal(deepest([at("1", "\\\\nas\\a\\1.mp4"), at("2", "\\\\nas\\a\\2.mp4")]), "\\\\nas\\a");
  assert.equal(deepest([at("1", "\\\\one\\a\\1.mp4"), at("2", "\\\\two\\a\\2.mp4")]), undefined);
});
test("folder options leave out sets without a common folder and count each set once", () => {
  assert.deepEqual(C.folderOptions([[at("1", "/x/1.mp4"), at("2", "/y/2.mp4")]], true), []);
  assert.deepEqual(
    C.folderOptions([
      [at("1", "C:\\x\\a\\1.mp4"), at("2", "C:\\x\\a\\2.mp4")],
      [at("3", "C:\\x\\3.mp4"), at("4", "C:\\x\\4.mp4")],
    ], true),
    [{ path: "C:\\x", count: 2 }, { path: "C:\\x\\a", count: 1 }],
  );
});

// --- The folder filter ---

const unticked = (folder) => ({ folder, withSubfolders: false });
const idsOf = (sets) => sets.map((scenes) => scenes.map(({ id }) => id).join("+"));
const neighbours = () => [
  [at("1", "/data/a/1.mp4"), at("2", "/data/a/2.mp4")],
  [at("3", "/data/a/b/3.mp4"), at("4", "/data/a/b/4.mp4")],
  [at("5", "/data/ab/5.mp4"), at("6", "/data/ab/6.mp4")],
  [at("7", "/data/a b/7.mp4"), at("8", "/data/a b/8.mp4")],
  [at("9", "/data/a/9.mp4"), at("10", "/data/ab/10.mp4")], // half inside
  [at("11", "/data/a/11.mp4"), at("12", "/data/a/b/12.mp4")], // one directly, one below
  [at("13", "/data/a/13.mp4"), s("14")], // a scene without files
];

for (const folder of ["/data/a", "/data/a/"]) {
  test(`the filter ${folder} takes its own files and subfolders, not its neighbours`, () => {
    const sets = neighbours();
    assert.deepEqual(idsOf(C.filterSets(sets, ticked(folder))), ["1+2", "3+4", "11+12"]);
    assert.equal(C.hiddenCount(sets, ticked(folder)), 2); // 9+10 and 13+14
    assert.deepEqual(idsOf(C.filterSets(sets, unticked(folder))), ["1+2"]);
    assert.equal(C.hiddenCount(sets, unticked(folder)), 3); // and 11+12
  });
}
test("every file of a copy counts, not only the first", () => {
  const scenes = [at("1", "/data/a/1.mp4", "/data/b/1.mkv"), at("2", "/data/a/2.mp4")];
  assert.equal(C.isInFilter(scenes, ticked("/data/a")), false);
  assert.equal(C.isInFilter(scenes, ticked("/data")), true);
  assert.equal(C.isInFilter(scenes, unticked("/data")), false);
});
test("a scene without files is only in All folders", () => {
  const scenes = [at("1", "/data/a/1.mp4"), s("2")];
  assert.equal(C.isInFilter(scenes, ticked("/data/a")), false);
  assert.equal(C.isInFilter(scenes, unticked("/data/a")), false);
  assert.equal(C.isInFilter(scenes, ticked("")), true);
  assert.equal(C.isInFilter(scenes, unticked("")), true);
  assert.equal(C.isInFilter([], ticked("/data/a")), false);
});
test("All folders keeps every set and hides none", () => {
  assert.deepEqual(C.filterSets(neighbours(), unticked("")), neighbours());
  assert.equal(C.hiddenCount(neighbours(), unticked("")), 0);
});
test("the filter knows Windows folders", () => {
  const sets = [
    [at("1", "C:\\x\\y.mp4"), at("2", "C:/x/z.mp4")],
    [at("3", "C:\\x\\sub\\y.mp4"), at("4", "C:\\x\\sub\\z.mp4")],
    [at("5", "C:\\xy\\y.mp4"), at("6", "C:\\xy\\z.mp4")],
  ];
  for (const folder of ["C:\\x", "C:\\x\\"]) {
    assert.deepEqual(idsOf(C.filterSets(sets, ticked(folder))), ["1+2", "3+4"]);
    assert.deepEqual(idsOf(C.filterSets(sets, unticked(folder))), ["1+2"]);
  }
});
test("the same folder can be written in several ways", () => {
  assert.equal(C.isSameFolder("/data/a", "/data/a/"), true);
  assert.equal(C.isSameFolder("C:\\clips\\a", "C:/clips/a/"), true);
  for (const other of ["/data", "/data/a/b", "/data/A", "", "/"]) {
    assert.equal(C.isSameFolder("/data/a", other), false, other);
    assert.equal(C.isSameFolder(other, "/data/a"), false, other);
  }
  assert.equal(C.isSameFolder("", ""), false);
});
test("a root or an unclear folder matches nothing", () => {
  for (const folder of ["/", " ", "/data/../data", "C:\\"]) {
    assert.deepEqual(C.filterSets(neighbours(), ticked(folder)), [], folder);
    assert.equal(C.hiddenCount(neighbours(), ticked(folder)), 0, folder);
  }
});
test("folder options follow the checkbox", () => {
  assert.deepEqual(C.folderOptions(neighbours(), true), [
    { path: "/data", count: 6 },
    { path: "/data/a", count: 3 },
    { path: "/data/a b", count: 1 },
    { path: "/data/a/b", count: 1 },
    { path: "/data/ab", count: 1 },
  ]);
  assert.deepEqual(C.folderOptions(neighbours(), false), [
    { path: "/data/a", count: 1 },
    { path: "/data/a b", count: 1 },
    { path: "/data/a/b", count: 1 },
    { path: "/data/ab", count: 1 },
  ]);
});
test("the count of every folder option is the number of sets it would show", () => {
  const groups = [
    ...neighbours(),
    ...mixed(),
    [at("20", "C:\\x\\a\\1.mp4"), at("21", "C:\\x\\a\\2.mp4")],
    [at("22", "C:/x/a/3.mp4"), at("23", "C:/x/a/4.mp4")], // the same folder, written differently
    [at("24", "\\\\nas\\a\\1.mp4"), at("25", "\\\\nas\\a\\b\\2.mp4")],
    [at("26", "/data/odd//1.mp4"), at("27", "/data/odd//2.mp4")],
    [at("28", "/28.mp4"), at("29", "/29.mp4")],
    [at("30", "/data/../data/a/30.mp4"), at("31", "/data/a/31.mp4")],
  ];
  for (const withSubfolders of [true, false]) {
    const options = C.folderOptions(groups, withSubfolders);
    assert.ok(options.length > 5);
    for (const { path, count } of options) {
      assert.ok(count > 0, path);
      assert.equal(count, C.filterSets(groups, { folder: path, withSubfolders }).length, path);
    }
    assert.equal(options.filter(({ path }) => /^C:.x.a$/.test(path)).length, 1);
  }
});
test("knows the checker's address, with or without a base path", () => {
  for (const path of ["/sceneDuplicateChecker", "/sceneDuplicateChecker/", "/stash/sceneDuplicateChecker"]) {
    assert.equal(C.isCheckerPath(path), true, path);
  }
  for (const path of ["/", "/scenes", "/sceneDuplicateChecker2", "/sceneDuplicateChecker/more"]) {
    assert.equal(C.isCheckerPath(path), false, path);
  }
});

// --- Text and streams ---

test("formats sizes in base 1024 with at most 2 decimals", () => {
  assert.equal(C.formatSize(0), "0 B");
  assert.equal(C.formatSize(1023), "1023 B");
  assert.equal(C.formatSize(1536), "1.5 KiB");
  assert.equal(C.formatSize(1234567), "1.18 MiB");
  assert.equal(C.formatSize(3 * 1024 ** 3), "3 GiB");
  assert.equal(C.formatSize(2048 * 1024 ** 4), "2048 TiB");
});
test("a scene's own title wins over its file name", () => {
  assert.equal(C.sceneTitle({ ...s("1", f("a")), title: "Named" }), "Named");
  assert.equal(C.sceneTitle(s("1", f("a", 1, "C:\\x\\clip.mp4"))), "clip.mp4");
  assert.equal(C.sceneTitle(s("1")), "");
});
test("playableStreams keeps order and drops HLS and DASH", () => {
  const stream = (url, mime_type) => ({ url, mime_type, label: url });
  const sceneStreams = [
    stream("direct", "video/mp4"),
    stream("hls", "application/vnd.apple.mpegurl"),
    stream("webm", "video/webm"),
    stream("dash", "application/dash+xml"),
    stream("unknown", null),
  ];
  const urls = C.playableStreams({ ...s("1"), sceneStreams }).map((v) => v.url);
  assert.deepEqual(urls, ["direct", "webm", "unknown"]);
});
test("playableStreams is empty when streams are not loaded", () => {
  assert.deepEqual(C.playableStreams(s("1")), []);
  assert.deepEqual(C.playableStreams({ ...s("1"), sceneStreams: null }), []);
});
test("loads as a plain browser script that can be joined to others", () => {
  const source = fs.readFileSync(require.resolve("../../plugins/duplicateReview/core.js"), "utf8");
  assert.ok(source.endsWith("\n"));
  const window = {};
  vm.runInNewContext(source, { window });
  assert.deepEqual(Object.keys(window.DuplicateReviewCore), Object.keys(C));
});
