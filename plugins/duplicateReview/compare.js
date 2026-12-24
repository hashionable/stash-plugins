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
    // Of the scene, not of its first file.
    { label: "Files", ofScene: true, number: ({ files }) => files.length, text: ({ files }) => String(files.length) },
  ];

  function valueText(fact, source) {
    if (!source || (fact.number && fact.number(source) === 0)) return NONE;
    return fact.text(source) || NONE;
  }

  // Which copies get an arrow: all with the highest value, if a lower one is known. Copies
  // that show the same text are alike.
  function findHighest(texts, numbers) {
    const knownNumbers = numbers.filter((number) => number > 0);
    const high = Math.max(...knownNumbers);
    if (high === Math.min(...knownNumbers)) return texts.map(() => false);
    const highText = texts[numbers.indexOf(high)];
    return texts.map((text) => text === highText);
  }

  function valueRow(fact, scenes) {
    const sources = scenes.map((scene) => (fact.ofScene ? scene : scene.files[0]));
    const texts = sources.map((source) => valueText(fact, source));
    const { label } = fact;
    const equalRow = { label, isDifferent: false, cells: texts.map((text) => ({ text })) };
    if (new Set(texts).size <= 1) return equalRow;

    const numbers = fact.number ? sources.map((source) => (source ? fact.number(source) : 0)) : [];
    // An unknown value is 0, which makes the ratio infinite.
    if (fact.canBeNear && Math.max(...numbers) / Math.min(...numbers) < NEARLY_EQUAL) return equalRow;

    const isHighest = fact.number ? findHighest(texts, numbers) : [];
    const cells = texts.map((text, i) => ({ text, ...(isHighest[i] && { isHighest: true }) }));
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

  function otherEntries({ scene_markers: markers, o_counter: oCount, organized }) {
    return [
      markers.length > 0 && `${markers.length} ${markers.length === 1 ? "marker" : "markers"}`,
      oCount > 0 && `O count ${oCount}`,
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
