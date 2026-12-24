// Pure logic that compares the copies in a set: scenes in, table rows out.
// Nothing here says which copy is better, only what differs.
(function () {
  "use strict";

  const core =
    (typeof window !== "undefined" && window.DuplicateReviewCore) || require("./core.js");

  const NONE = "none";
  const NEARLY_EQUAL = 1.02; // the highest value divided by the lowest

  function copyLetter(index) {
    return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
  }

  // --- Rows with one value for each copy ---

  // 0 stands for unknown.
  function known(number) {
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  // `number` is what the arrows compare; the texts decide what is different.
  const VALUE_FACTS = [
    {
      label: "Resolution",
      number: (file) => known(file.width) * known(file.height),
      text: (file) => `${file.width}x${file.height}`,
    },
    {
      label: "Bit rate",
      number: (file) => known(file.bit_rate),
      text: (file) => core.formatBitRate(file.bit_rate),
      canBeNear: true,
    },
    {
      label: "Size",
      number: (file) => known(file.size),
      text: (file) => core.formatSize(file.size),
      canBeNear: true,
    },
    {
      label: "Duration",
      number: (file) => known(file.duration),
      text: (file) => core.formatDuration(file.duration),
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

  // Gives a function from a copy's index to "up" for the highest value, "down" for the lowest
  // or nothing. Unknown values are left out, so there must be two known ones.
  function arrowFinder(texts, numbers) {
    const knownNumbers = numbers.filter((number) => number > 0);
    const high = Math.max(...knownNumbers);
    const low = Math.min(...knownNumbers);
    if (high === low) return () => undefined;
    // Copies that show the same text get the same arrow.
    const textOf = (number) => texts[numbers.indexOf(number)];
    const isAt = (i, number) => numbers[i] === number || texts[i] === textOf(number);
    return (i) => {
      if (isAt(i, high)) return "up";
      return isAt(i, low) ? "down" : undefined;
    };
  }

  function valueRow(fact, scenes) {
    const files = scenes.map((scene) => scene.files[0]);
    const texts = files.map((file) => valueText(fact, file));
    const { label } = fact;
    const equalRow = { label, isDifferent: false, cells: texts.map((text) => ({ text })) };
    if (new Set(texts).size <= 1) return equalRow;

    const numbers = fact.number && files.map((file) => (file ? fact.number(file) : 0));
    // An unknown value is 0, which makes the ratio infinite.
    if (fact.canBeNear && Math.max(...numbers) / Math.min(...numbers) < NEARLY_EQUAL) return equalRow;

    const usual = mostCommon(texts);
    const arrowOf = numbers ? arrowFinder(texts, numbers) : () => undefined;
    const cells = texts.map((text, i) => {
      const arrow = text === usual ? undefined : arrowOf(i);
      return { text, ...(arrow && { arrow }) };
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
      files.length > 1 && `${files.length} files in this scene`,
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

  const compare = { copyLetter, compareRows };

  if (typeof window !== "undefined") window.DuplicateReviewCompare = compare;
  if (typeof module !== "undefined") module.exports = compare;
})();
