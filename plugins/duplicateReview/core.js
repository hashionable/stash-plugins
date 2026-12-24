// Pure logic for Duplicate Review: no DOM, no network, and inputs are never mutated.
(function () {
  "use strict";

  const SIZE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];
  const PLAYLIST_TYPES = ["application/vnd.apple.mpegurl", "application/dash+xml"]; // HLS and DASH

  // --- Reading the search ---

  // With or without a base path in front.
  function isCheckerPath(pathname) {
    return /\/sceneDuplicateChecker\/?$/.test(pathname);
  }

  function totalSize(scenes) {
    return scenes.flatMap((scene) => scene.files).reduce((sum, file) => sum + file.size, 0);
  }

  function sortGroups(groups) {
    return [...groups].sort((a, b) => totalSize(b) - totalSize(a));
  }

  // --- Folders ---

  // Windows paths start with a drive letter ("C:") or a network name ("\\nas") and use
  // both separators. Elsewhere a backslash is an ordinary character in a name.
  // The result is as long as the path.
  function withForwardSlashes(path) {
    const isWindows = /^([A-Za-z]:|\\\\)/.test(path);
    return isWindows ? path.replace(/\\/g, "/") : path;
  }

  function pathParts(path) {
    return withForwardSlashes(path).split("/");
  }

  function dropTrailingEmpty(parts) {
    return parts.slice(0, parts.findLastIndex((part) => part !== "") + 1);
  }

  // The one place that says how paths are compared; names are exact. Null means the path
  // is unclear (empty or with a ".." segment) or only a root ("/" or "C:"), which names
  // no particular folder. Null never matches anything.
  function splitPath(path) {
    const parts = dropTrailingEmpty(pathParts(path || ""));
    const isRoot = parts.every((part) => part === "" || /^[A-Za-z]:$/.test(part));
    return isRoot || parts.includes("..") ? null : parts;
  }

  // The first `count` parts of a path, exactly as written there.
  function leadingPath(path, count) {
    const parts = dropTrailingEmpty(pathParts(path).slice(0, count));
    return path.slice(0, parts.join("/").length);
  }

  function isSameOrBelow(parts, folderParts) {
    return Boolean(parts && folderParts) && folderParts.every((part, i) => part === parts[i]);
  }

  // The same folder can be written with a slash at the end or with other separators.
  function isSameFolder(a, b) {
    const [parts, others] = [splitPath(a), splitPath(b)];
    return isSameOrBelow(parts, others) && parts.length === others.length;
  }

  function insideFolder(path, folder) {
    const parts = splitPath(path);
    const folderParts = splitPath(folder);
    return isSameOrBelow(parts, folderParts) && parts.length > folderParts.length;
  }

  function commonFolder(scenes) {
    if (scenes.length === 0 || scenes.some((scene) => scene.files.length === 0)) return null;
    const paths = scenes.flatMap((scene) => scene.files.map((file) => file.path));
    const split = paths.map(splitPath);
    if (split.includes(null)) return null;
    const [first, ...others] = split.map((parts) => parts.slice(0, -1));
    const firstDifference = first.findIndex((part, i) => others.some((parts) => parts[i] !== part));
    const depth = firstDifference === -1 ? first.length : firstDifference;
    const folder = leadingPath(paths[0], depth);
    return splitPath(folder) && folder;
  }

  // --- The folder filter: { folder, withSubfolders }, where folder "" means all folders ---

  // Without subfolders, only the files directly in the folder count.
  function isFileInFilter(file, { folder, withSubfolders }) {
    if (!insideFolder(file.path, folder)) return false;
    return withSubfolders || splitPath(file.path).length === splitPath(folder).length + 1;
  }

  // Every file of every copy must be in the folder. A copy without files is in none.
  function isInFilter(scenes, filter) {
    if (filter.folder === "") return true;
    const isInside = (scene) =>
      scene.files.length > 0 && scene.files.every((file) => isFileInFilter(file, filter));
    return scenes.length > 0 && scenes.every(isInside);
  }

  function filterSets(sets, filter) {
    return sets.filter((scenes) => isInFilter(scenes, filter));
  }

  // Sets that the filter hides although some of their files are in the folder.
  function hiddenCount(sets, filter) {
    return sets.filter(
      (scenes) =>
        !isInFilter(scenes, filter) &&
        scenes.some((scene) => scene.files.some((file) => isFileInFilter(file, filter)))
    ).length;
  }

  function withParents(folder) {
    const parts = splitPath(folder);
    return parts
      .map((part, i) => part !== "" && leadingPath(folder, i + 1))
      .filter((path) => path && splitPath(path));
  }

  // Every folder that would show at least one set, with how many. Paths are written as in
  // the first file found there; other spellings of the same folder count with it.
  function folderOptions(sets, withSubfolders) {
    const options = new Map();
    for (const scenes of sets) {
      const folder = commonFolder(scenes);
      if (folder === null) continue;
      const folders = withSubfolders
        ? withParents(folder)
        : [folder].filter((path) => isInFilter(scenes, { folder: path, withSubfolders }));
      for (const path of folders) {
        const key = splitPath(path).join("/");
        const option = options.get(key) ?? { path, count: 0 };
        options.set(key, { ...option, count: option.count + 1 });
      }
    }
    return [...options.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  // --- The review: a fixed list of sets, { scenes, resolved } each, and a position ---

  function hasExactly(scenes, sceneIds) {
    return scenes.length === sceneIds.length && scenes.every(({ id }) => sceneIds.includes(id));
  }

  // Opens at the set with exactly these scenes, in any order: one scene can be in two sets.
  function createReview(sets, sceneIds) {
    const index = sets.findIndex((scenes) => hasExactly(scenes, sceneIds));
    if (index === -1) return null;
    return { sets: sets.map((scenes) => ({ scenes, resolved: false })), index };
  }

  function step(review, delta) {
    let index = review.index + delta;
    while (review.sets[index]?.resolved) index += delta;
    return review.sets[index] ? { ...review, index } : review;
  }

  function applyScenes(review, setIndex, scenes) {
    const changed = { scenes, resolved: scenes.length < 2 };
    const updated = { ...review, sets: review.sets.map((set, i) => (i === setIndex ? changed : set)) };
    if (setIndex !== review.index || !changed.resolved) return updated;
    const next = step(updated, 1);
    return next === updated ? step(updated, -1) : next;
  }

  function position(review) {
    return { number: review.index + 1, total: review.sets.length };
  }

  function resolvedCount(review) {
    return review.sets.filter((set) => set.resolved).length;
  }

  function isDone(review) {
    return review.sets.every((set) => set.resolved);
  }

  // --- Playing ---

  // Best first, as Stash lists them, without those a plain video element cannot play.
  function playableStreams(scene) {
    return (scene.sceneStreams ?? []).filter((stream) => !PLAYLIST_TYPES.includes(stream.mime_type));
  }

  // --- Display text ---

  function sceneTitle(scene) {
    return scene.title || pathParts(scene.files[0]?.path || "").pop();
  }

  function formatDuration(seconds) {
    const total = Math.floor(seconds);
    const pad = (value) => String(value).padStart(2, "0");
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    const start = hours > 0 ? `${hours}:${pad(minutes)}` : String(minutes);
    return `${start}:${pad(total % 60)}`;
  }

  function formatSize(bytes) {
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return `${Number(value.toFixed(2))} ${SIZE_UNITS[unit]}`;
  }

  function formatBitRate(bps) {
    return `${(bps / 1e6).toFixed(2)} mbps`;
  }

  const core = {
    isCheckerPath,
    sortGroups,
    withForwardSlashes,
    isInFilter,
    filterSets,
    hiddenCount,
    folderOptions,
    createReview,
    step,
    applyScenes,
    position,
    isDone,
    resolvedCount,
    isSameFolder,
    playableStreams,
    sceneTitle,
    formatDuration,
    formatSize,
    formatBitRate,
  };

  if (typeof window !== "undefined") window.DuplicateReviewCore = core;
  if (typeof module !== "undefined") module.exports = core;
})();
