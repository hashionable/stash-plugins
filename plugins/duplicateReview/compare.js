// Pure logic that compares the copies in a set: scenes in, table rows and path parts out.
// Nothing here says which copy is better, only what differs.
(function () {
  "use strict";

  const core =
    (typeof window !== "undefined" && window.DuplicateReviewCore) || require("./core.js");

  const NONE = "none";
  const NEARLY_EQUAL = 1.02; // the highest value divided by the lowest
  const SHOWN_AS_RATIO = 1.1;
  const WORDS = /[^/\s._\-[\]()]+/g; // all else in a path separates words

  function copyLetter(index) {
    return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
  }

  // --- Rows with one value for each copy ---

  // 0 stands for unknown.
  function known(number) {
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  // "2.4x", "+3%", or "" when that would be +0%.
  function ratioAmount(high, low) {
    const ratio = high / low;
    if (ratio >= SHOWN_AS_RATIO) return `${ratio.toFixed(1)}x`;
    const percent = Math.round((ratio - 1) * 100);
    return percent > 0 ? `+${percent}%` : "";
  }

  // In whole seconds, so that it is the difference between the two texts.
  function durationAmount(high, low) {
    return `+${core.formatDuration(Math.floor(high) - Math.floor(low))}`;
  }

  // `number` is what the arrows compare; the texts decide what is different.
  const VALUE_FACTS = [
    {
      label: "Resolution",
      number: (file) => known(file.width) * known(file.height),
      text: (file) => `${file.width}x${file.height}`,
      amount: ratioAmount,
    },
    {
      label: "Bit rate",
      number: (file) => known(file.bit_rate),
      text: (file) => core.formatBitRate(file.bit_rate),
      amount: ratioAmount,
      canBeNear: true,
    },
    {
      label: "Size",
      number: (file) => known(file.size),
      text: (file) => core.formatSize(file.size),
      amount: ratioAmount,
      canBeNear: true,
    },
    {
      label: "Duration",
      number: (file) => known(file.duration),
      text: (file) => core.formatDuration(file.duration),
      amount: durationAmount,
    },
    { label: "Codec", text: (file) => file.video_codec },
  ];

  function valueText(fact, file) {
    if (!file || (fact.number && fact.number(file) === 0)) return NONE;
    return fact.text(file) || NONE;
  }

  // The text that more copies have than any other text, if there is one.
  function mostCommon(texts) {
    const count = (text) => texts.filter((other) => other === text).length;
    const highest = Math.max(...texts.map(count));
    const candidates = [...new Set(texts)].filter((text) => count(text) === highest);
    return candidates.length === 1 ? candidates[0] : null;
  }

  // Gives a function from a copy's index to its arrow, if it gets one. Unknown values are
  // left out, so two copies need both.
  function arrowFinder(fact, texts, numbers) {
    const knownNumbers = numbers.filter((number) => number > 0);
    const high = Math.max(...knownNumbers);
    const low = Math.min(...knownNumbers);
    if (high === low) return () => undefined;
    // Copies that show the same text get the same arrow.
    const textOf = (number) => texts[numbers.indexOf(number)];
    const isAt = (i, number) => numbers[i] === number || texts[i] === textOf(number);
    if (texts.length > 2) {
      return (i) => {
        if (isAt(i, high)) return { direction: "up", amount: "" };
        return isAt(i, low) ? { direction: "down", amount: "" } : undefined;
      };
    }
    const amount = fact.amount(high, low);
    return (i) => (amount && isAt(i, high) ? { direction: "up", amount } : undefined);
  }

  function valueRow(fact, scenes) {
    const files = scenes.map((scene) => scene.files[0]);
    const texts = files.map((file) => valueText(fact, file));
    const allCells = (emphasis) => texts.map((text) => ({ text, emphasis }));
    const { label } = fact;
    if (new Set(texts).size <= 1) return { label, isDifferent: false, cells: allCells("same") };

    const numbers = fact.number && files.map((file) => (file ? fact.number(file) : 0));
    // An unknown value is 0, which makes the ratio infinite.
    if (fact.canBeNear && Math.max(...numbers) / Math.min(...numbers) < NEARLY_EQUAL) {
      return { label, isDifferent: false, cells: allCells("near") };
    }

    const usual = mostCommon(texts);
    const arrowOf = numbers ? arrowFinder(fact, texts, numbers) : () => undefined;
    const cells = texts.map((text, i) => {
      if (text === usual) return { text, emphasis: "near" };
      const arrow = arrowOf(i);
      return { text, emphasis: "different", ...(arrow && { arrow }) };
    });
    return { label, isDifferent: true, cells };
  }

  // --- Rows with a list for each copy ---

  // Entries are { key, name }. The key tells entries with the same name apart.

  const performerName = ({ name, disambiguation }) =>
    disambiguation ? `${name} (${disambiguation})` : name;

  // Named after its zip file or folder when it has no title.
  const galleryName = ({ title, files, folder }) =>
    core.sceneTitle({ title, files: folder ? [...files, folder] : files });

  const markerName = ({ title, primary_tag, seconds }) =>
    `${title || primary_tag.name} - ${core.formatDuration(seconds)}`;

  function otherEntries({ scene_markers: markers, o_counter: oCount, files, organized }) {
    return [
      markers.length > 0 && `${markers.length} ${markers.length === 1 ? "marker" : "markers"}`,
      oCount > 0 && `O count ${oCount}`,
      files.length > 1 && `${files.length} files`,
      organized && "organized",
    ]
      .filter(Boolean)
      .map((text) => ({ key: text, name: text }));
  }

  const LIST_FACTS = [
    { label: "Tags", entries: (scene) => scene.tags.map(({ id, name }) => ({ key: id, name })) },
    {
      label: "Performers",
      entries: (scene) =>
        scene.performers.map((performer) => ({ key: performer.id, name: performerName(performer) })),
    },
    {
      label: "Groups",
      entries: (scene) => scene.groups.map(({ group }) => ({ key: group.id, name: group.name })),
    },
    {
      label: "Galleries",
      entries: (scene) =>
        scene.galleries.map((gallery) => ({ key: gallery.id, name: galleryName(gallery) })),
    },
    {
      label: "Other",
      entries: otherEntries,
      details: (scene) => scene.scene_markers.map(markerName).join(", "),
    },
  ];

  // Null when no copy has any.
  function listRow({ label, entries, details }, scenes) {
    const lists = scenes.map(entries);
    if (lists.every((list) => list.length === 0)) return null;
    const keys = lists.map((list) => new Set(list.map(({ key }) => key)));
    const isShared = ({ key }) => keys.every((set) => set.has(key));
    const names = (list) => list.map(({ name }) => name);
    const shared = names(lists[0].filter(isShared));
    const cells = lists.map((list, i) => {
      const own = names(list.filter((entry) => !isShared(entry)));
      const text = details?.(scenes[i]);
      return { own, shared: [...shared], ...(text && { details: text }) };
    });
    return { label, isDifferent: cells.some(({ own }) => own.length > 0), cells };
  }

  function compareRows(scenes) {
    return [
      ...VALUE_FACTS.map((fact) => valueRow(fact, scenes)),
      ...LIST_FACTS.map((fact) => listRow(fact, scenes)).filter(Boolean),
    ];
  }

  // --- Paths ---

  // Paths are compared as core.withForwardSlashes gives them.

  // Where `items` has the longest sequence that it shares with `others`. Of equal choices the
  // last one counts, so that in "test/test.mp4" the file name is matched before the folder.
  function sharedIndexes(items, others) {
    const lengths = Array.from({ length: items.length + 1 }, () => Array(others.length + 1).fill(0));
    for (let i = 1; i <= items.length; i += 1) {
      for (let j = 1; j <= others.length; j += 1) {
        lengths[i][j] =
          items[i - 1] === others[j - 1]
            ? lengths[i - 1][j - 1] + 1
            : Math.max(lengths[i - 1][j], lengths[i][j - 1]);
      }
    }
    const indexes = new Set();
    let i = items.length;
    let j = others.length;
    while (i > 0 && j > 0) {
      if (items[i - 1] === others[j - 1]) {
        i -= 1;
        j -= 1;
        indexes.add(i);
      } else if (lengths[i - 1][j] >= lengths[i][j - 1]) i -= 1;
      else j -= 1;
    }
    return indexes;
  }

  // One list after the other. For three or more this can miss the longest sequence when words
  // change places; leaving out what a list lacks from the start avoids the usual case.
  function sharedSequence(lists) {
    if (lists.length === 0) return [];
    const inAll = lists[0].filter((item) => lists.every((list) => list.includes(item)));
    return lists.reduce((shared, list) => {
      const indexes = sharedIndexes(shared, list);
      return shared.filter((_, i) => indexes.has(i));
    }, inAll);
  }

  // There is a gap, maybe empty, before every word and after the last one.
  function splitWords(path) {
    return { words: path.match(WORDS) ?? [], gaps: path.split(WORDS).map((gap) => [...gap]) };
  }

  function markUnshared(items, shared) {
    const indexes = sharedIndexes(items, shared);
    return items.map((text, i) => ({ text, isDifferent: !indexes.has(i) }));
  }

  // `mains` are the split main paths. Marks the words that they do not all share. Separators are
  // compared only among paths with the same words, because nothing else tells those apart.
  function markPath(path, mains, sharedWords) {
    const { words, gaps } = splitWords(path);
    const wordParts = markUnshared(words, sharedWords);
    const sameWords = mains.filter(
      (main) => main.words.length === words.length && main.words.every((word, i) => word === words[i])
    );
    return gaps.flatMap((gap, i) => {
      const shared = sameWords.length > 0 ? sharedSequence(sameWords.map((main) => main.gaps[i])) : gap;
      return [...markUnshared(gap, shared), ...wordParts.slice(i, i + 1)];
    });
  }

  // Marks the first word or separator that is not the same in the other path.
  function markFirstDifference(path, otherPath) {
    const split = (text) => {
      const { words, gaps } = splitWords(text);
      return gaps.flatMap((gap, i) => [gap.join(""), words[i] ?? ""]).filter(Boolean);
    };
    const others = split(otherPath);
    return split(path).map((text, i, items) => {
      const first = items.findIndex((item, k) => item !== others[k]);
      return { text, isDifferent: i === (first === -1 ? items.length - 1 : first) };
    });
  }

  // Gives a map from each path to its parts. Two different paths are never both without a
  // mark: a further file that only lacks something would look like a main file.
  function markPaths(mainPaths, allPaths) {
    const mains = mainPaths.map(splitWords);
    const sharedWords = sharedSequence(mains.map((main) => main.words));
    const marked = new Map();
    let unmarkedPath = null;
    for (const path of new Set([...mainPaths, ...allPaths])) {
      let parts = markPath(path, mains, sharedWords);
      if (parts.every((part) => !part.isDifferent)) {
        if (unmarkedPath === null) unmarkedPath = path;
        else parts = markFirstDifference(path, unmarkedPath);
      }
      marked.set(path, parts);
    }
    return marked;
  }

  // Joins neighbours that are marked alike, with the text as it is written in the path.
  function joinParts(parts, path) {
    const joined = [];
    let start = 0;
    for (const { text, isDifferent } of parts) {
      const written = path.slice(start, start + text.length);
      start += text.length;
      const last = joined.at(-1);
      if (last?.isDifferent === isDifferent) last.text += written;
      else joined.push({ text: written, isDifferent });
    }
    return joined;
  }

  function fileDetails(file, fileNumber) {
    const [resolution, size] = ["Resolution", "Size"].map((label) =>
      valueText(VALUE_FACTS.find((fact) => fact.label === label), file)
    );
    return `file ${fileNumber}: ${resolution}, ${size}`;
  }

  // One line for every file. `copy` is the copy's index; `fileNumber` starts at 1, the main file.
  function comparePaths(scenes) {
    const pathsOf = (files) => files.map((file) => core.withForwardSlashes(file.path));
    const marked = markPaths(
      pathsOf(scenes.flatMap((scene) => scene.files.slice(0, 1))),
      pathsOf(scenes.flatMap((scene) => scene.files))
    );
    return scenes.flatMap((scene, copy) => {
      if (scene.files.length === 0) {
        const parts = [{ text: "No file", isDifferent: false }];
        return [{ copy, fileNumber: 1, parts, details: "" }];
      }
      return scene.files.map((file, i) => ({
        copy,
        fileNumber: i + 1,
        parts: joinParts(marked.get(core.withForwardSlashes(file.path)), file.path),
        details: i === 0 ? "" : fileDetails(file, i + 1),
      }));
    });
  }

  const compare = { copyLetter, compareRows, comparePaths };

  if (typeof window !== "undefined") window.DuplicateReviewCompare = compare;
  if (typeof module !== "undefined") module.exports = compare;
})();
