const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const core = require("../../plugins/duplicateReview/core.js");
const { copyLetter, compareRows } = require("../../plugins/duplicateReview/compare.js");

const MiB = 2 ** 20;
const GiB = 2 ** 30;

// --- Building scenes ---

const file = (path, width, height, size, mbps, duration, video_codec) => ({
  path, width, height, size, bit_rate: mbps * 1e6, duration, video_codec,
});
const named = (names) => names.map((name) => ({ id: name, name }));
const marker = (title, seconds) => ({ title, seconds, primary_tag: { id: "9", name: "Primary" } });
const scene = (files, { tags = [], performers = [], ...others } = {}) => ({
  files,
  tags: named(tags),
  performers: named(performers).map((performer) => ({ ...performer, disambiguation: "" })),
  groups: [],
  galleries: [],
  scene_markers: [],
  o_counter: null,
  organized: false,
  ...others,
});
// A copy whose only file has these values and otherwise the same ones as every other.
const withFile = (values) =>
  scene([{ ...file("/data/a.mp4", 1920, 1080, GiB, 5, 60, "h264"), ...values }]);
const withPath = (...paths) => scene(paths.map((path) => withFile({ path }).files[0]));

// --- Short forms of the results ---

// "1920x1080 up"
const valueText = ({ text, isHighest }) => (isHighest ? `${text} up` : text);
// "+Loop, Fractal"
const listText = ({ own, shared }) => [...own.map((name) => `+${name}`), ...shared].join(", ");
const cellText = (cell) => (cell.own ? listText(cell) : valueText(cell));
// "* " in front of a row that is different.
const table = (scenes) =>
  Object.fromEntries(
    compareRows(scenes).map((row) => [(row.isDifferent ? "* " : "") + row.label, row.cells.map(cellText)])
  );
const row = (label, scenes) => compareRows(scenes).find((candidate) => candidate.label === label);
const cells = (label, scenes) => row(label, scenes).cells.map(cellText);

// --- The mockup's examples ---

const ALL_TAGS = ["Fractal", "Slow zoom", "Loop", "Generated"];
const SESSION =
  "/data/library/2024/exports from the workstation/fractal sessions/session 14 - seahorse valley/" +
  "Deep zoom into the seahorse valley - complete recording - 2024-03-";

const TWO = [
  scene([file("/data/library/fractals/slow-descent-part-1.mp4", 1920, 1080, 1.42 * GiB, 8.21, 1481, "h264")], {
    tags: ALL_TAGS,
    performers: ["Test Pattern"],
    scene_markers: [marker("Start", 0), marker("", 65), marker("End", 1400)],
  }),
  scene([file("/data/library/fractals/old/slow-descent-part-1_720p.mp4", 1280, 720, 612 * MiB, 3.46, 1481, "h264")], {
    tags: ["Fractal", "Slow zoom", "Needs sorting"],
  }),
];

const LONG = [
  scene([file(`${SESSION}17 - master [1080p].mkv`, 1920, 1080, 4.87 * GiB, 18.3, 2286, "h264")], {
    tags: [...ALL_TAGS, "Seahorse valley"],
    performers: ["Test Pattern", "Colour Bars"],
  }),
  scene(
    [
      file(`${SESSION}19 - master [1080p] (1).mp4`, 1920, 1080, 1.96 * GiB, 7.36, 2282, "hevc"),
      file("/data/library/incoming/unsorted/seahorse_complete_360p.mp4", 640, 360, 214 * MiB, 0.78, 2282, "h264"),
    ],
    { tags: ALL_TAGS, performers: ["Test Pattern", "Colour Bars"], o_counter: 2 }
  ),
];

const FOUR = [
  scene([file("/data/library/fractals/spiral-study.mp4", 1920, 1080, 2.31 * GiB, 11.9, 1664, "h264")], {
    tags: ALL_TAGS,
    performers: ["Test Pattern"],
    scene_markers: [marker("Start", 0), marker("End", 60)],
  }),
  scene([file("/data/library/fractals/small/spiral-study-small.mp4", 640, 360, 188 * MiB, 0.95, 1664, "h264")], {
    tags: ["Fractal"],
  }),
  scene(
    [
      file("/data/library/2023/imports/spiral study (copy).mkv", 1920, 1080, 1.38 * GiB, 7.12, 1664, "hevc"),
      file("/data/backup/spiral-study.mkv", 1280, 720, 702 * MiB, 3.54, 1664, "h264"),
    ],
    { tags: ALL_TAGS }
  ),
  scene([file("/data/library/fractals/spiral_study_trimmed.mp4", 1920, 1080, 2.12 * GiB, 11.9, 1527, "h264")], {
    tags: ["Fractal", "Slow zoom"],
  }),
];

test("the mockup's two copies", () => {
  assert.deepEqual(table(TWO), {
    "* Resolution": ["1920x1080 up", "1280x720"],
    "* Bit rate": ["8.21 mbps up", "3.46 mbps"],
    "* Size": ["1.42 GiB up", "612 MiB"],
    Duration: ["24:41", "24:41"],
    Codec: ["h264", "h264"],
    Files: ["1", "1"],
    "* Tags": ["+Loop, +Generated, Fractal, Slow zoom", "+Needs sorting, Fractal, Slow zoom"],
    "* Performers": ["+Test Pattern", ""],
    "* Other": ["+3 markers", ""],
  });
});

test("the mockup's long example", () => {
  assert.deepEqual(table(LONG), {
    Resolution: ["1920x1080", "1920x1080"],
    "* Bit rate": ["18.30 mbps up", "7.36 mbps"],
    "* Size": ["4.87 GiB up", "1.96 GiB"],
    "* Duration": ["38:06 up", "38:02"],
    "* Codec": ["h264", "hevc"],
    "* Files": ["1", "2 up"],
    "* Tags": ["+Seahorse valley, Fractal, Slow zoom, Loop, Generated", "Fractal, Slow zoom, Loop, Generated"],
    Performers: ["Test Pattern, Colour Bars", "Test Pattern, Colour Bars"],
    "* Other": ["", "+O count 2"],
  });
});

test("the mockup's four copies", () => {
  assert.deepEqual(table(FOUR), {
    "* Resolution": ["1920x1080 up", "640x360", "1920x1080 up", "1920x1080 up"],
    "* Bit rate": ["11.90 mbps up", "0.95 mbps", "7.12 mbps", "11.90 mbps up"],
    "* Size": ["2.31 GiB up", "188 MiB", "1.38 GiB", "2.12 GiB"],
    "* Duration": ["27:44 up", "27:44 up", "27:44 up", "25:27"],
    "* Codec": ["h264", "h264", "hevc", "h264"],
    "* Files": ["1", "1", "2 up", "1"],
    "* Tags": [
      "+Slow zoom, +Loop, +Generated, Fractal",
      "Fractal",
      "+Slow zoom, +Loop, +Generated, Fractal",
      "+Slow zoom, Fractal",
    ],
    "* Performers": ["+Test Pattern", "", "", ""],
    "* Other": ["+2 markers", "", "", ""],
  });
});

test("the exact shape of rows and cells", () => {
  const rows = compareRows(TWO);
  assert.deepEqual(rows[0], {
    label: "Resolution",
    isDifferent: true,
    cells: [
      { text: "1920x1080", isHighest: true },
      { text: "1280x720" },
    ],
  });
  assert.deepEqual(rows.at(-1).cells, [
    { own: ["3 markers"], shared: [], details: "Start - 0:00, Primary - 1:05, End - 23:20" },
    { own: [], shared: [] },
  ]);
});

test("copies are named A to Z, then by number", () => {
  assert.deepEqual([0, 1, 25, 26, 27].map(copyLetter), ["A", "B", "Z", "27", "28"]);
});

// --- Values ---

const VALUE_LABELS = ["Resolution", "Bit rate", "Size", "Duration", "Codec", "Files"];

test("the lists show only when a copy has any, in a fixed order", () => {
  assert.deepEqual(compareRows([withFile(), withFile()]).map((r) => r.label), VALUE_LABELS);
  const full = {
    tags: ["T"],
    performers: ["P"],
    groups: [{ group: { id: "1", name: "G" }, scene_index: null }],
    galleries: [{ id: "1", title: "Y", files: [], folder: null }],
    organized: true,
  };
  assert.deepEqual(
    compareRows([scene([]), scene([], full)]).map((r) => r.label),
    [...VALUE_LABELS, "Tags", "Performers", "Groups", "Galleries", "Other"]
  );
});

for (const [name, label, values, expected, isDifferent] of [
  ["size just below 1.02", "Size", [{ size: 101.9 * MiB }, { size: 100 * MiB }], ["101.9 MiB", "100 MiB"], false],
  ["size at 1.02", "Size", [{ size: 102 * MiB }, { size: 100 * MiB }], ["102 MiB up", "100 MiB"], true],
  ["bit rate below 1.02", "Bit rate", [{ bit_rate: 5e6 }, { bit_rate: 5.05e6 }], ["5.00 mbps", "5.05 mbps"], false],
  ["three sizes below 1.02", "Size", [{ size: 100 * MiB }, { size: 101 * MiB }, { size: 100 * MiB }], ["100 MiB", "101 MiB", "100 MiB"], false],
  ["sizes that differ clearly", "Size", [{ size: 100 * MiB }, { size: 109 * MiB }], ["100 MiB", "109 MiB up"], true],
  ["a tiny difference in duration counts", "Duration", [{ duration: 3600 }, { duration: 3601 }], ["1:00:00", "1:00:01 up"], true],
  ["durations a fraction apart, but shown apart", "Duration", [{ duration: 59.9 }, { duration: 60.1 }], ["0:59", "1:00 up"], true],
  ["numbers that look the same", "Duration", [{ duration: 60.1 }, { duration: 60.9 }], ["1:00", "1:00"], false],
  ["the same number of pixels", "Resolution", [{}, { width: 1080, height: 1920 }], ["1920x1080", "1080x1920"], true],
  ["one line more", "Resolution", [{}, { height: 1081 }], ["1920x1080", "1920x1081 up"], true],
  ["resolution within 2%", "Resolution", [{}, { height: 1090 }], ["1920x1080", "1920x1090 up"], true],
  ["three different values", "Duration", [{ duration: 1 }, { duration: 3 }, { duration: 2 }], ["0:01", "0:03 up", "0:02"], true],
  ["two pairs", "Codec", ["a", "a", "b", "b"].map((video_codec) => ({ video_codec })), ["a", "a", "b", "b"], true],
  ["two pairs of numbers", "Duration", [1, 1.5, 2, 2.5].map((duration) => ({ duration })), ["0:01", "0:01", "0:02 up", "0:02 up"], true],
  ["the most common value is the highest", "Duration", [2, 2, 1].map((duration) => ({ duration })), ["0:02 up", "0:02 up", "0:01"], true],
  ["one of three is missing", "Duration", [0, 5, 9].map((duration) => ({ duration })), ["none", "0:05", "0:09 up"], true],
  ["two of three are missing", "Duration", [0, 0, 9].map((duration) => ({ duration })), ["none", "none", "0:09"], true],
  ["one of two is missing", "Duration", [0, 9].map((duration) => ({ duration })), ["none", "0:09"], true],
  ["three shapes with the same pixels", "Resolution", [{}, {}, { width: 1080, height: 1920 }], ["1920x1080", "1920x1080", "1080x1920"], true],
]) {
  test(`values: ${name}`, () => {
    const scenes = values.map(withFile);
    assert.deepEqual(cells(label, scenes), expected);
    assert.equal(row(label, scenes).isDifferent, isDifferent);
  });
}

test("what is missing or unknown reads none, without an arrow on the only other copy", () => {
  const known = withFile();
  const unknown = { width: 0, height: null, size: 0, bit_rate: null, duration: NaN, video_codec: "" };
  const infinite = { width: Infinity, size: Infinity, bit_rate: Infinity, duration: Infinity, video_codec: null };
  for (const missing of [scene([]), withFile(unknown), withFile(infinite)]) {
    assert.deepEqual(table([known, missing]), {
      "* Resolution": ["1920x1080", "none"],
      "* Bit rate": ["5.00 mbps", "none"],
      "* Size": ["1 GiB", "none"],
      "* Duration": ["1:00", "none"],
      "* Codec": ["h264", "none"],
      ...(missing.files.length === 0 ? { "* Files": ["1", "none"] } : { Files: ["1", "1"] }),
    });
    for (const label of VALUE_LABELS.filter((each) => each !== "Files")) {
      assert.deepEqual(cells(label, [missing, missing]), ["none", "none"]);
    }
    const three = [known, withFile({ size: 2 * GiB }), missing];
    assert.deepEqual(cells("Size", three), ["1 GiB", "2 GiB up", "none"]);
    assert.doesNotMatch(JSON.stringify(compareRows(three)), /Infinity|NaN|null|undefined/);
  }
});

// --- Lists ---

const tagged = (...tags) => scene([], { tags });

test("lists: names as in version 1", () => {
  const performers = [{ id: "1", name: "Ann", disambiguation: "singer" }, { id: "2", name: "Bob", disambiguation: null }];
  const groups = [{ group: { id: "1", name: "Series" }, scene_index: 1 }];
  const galleries = [
    { id: "1", title: "Titled", files: [{ path: "/data/x.zip" }], folder: null },
    { id: "2", title: "", files: [{ path: "/data/y.zip" }], folder: null },
    { id: "3", title: null, files: [], folder: { path: "/data/stills" } },
  ];
  const scenes = [scene([], { performers: [] }), { ...scene([]), performers, groups, galleries }];
  assert.deepEqual(cells("Performers", scenes), ["", "+Ann (singer), +Bob"]);
  assert.deepEqual(cells("Groups", scenes), ["", "+Series"]);
  assert.deepEqual(cells("Galleries", scenes), ["", "+Titled, +y.zip, +stills"]);
});

test("lists: only what every copy has is shared, in one order", () => {
  assert.deepEqual(cells("Tags", [tagged("A", "B", "C"), tagged("C", "B"), tagged("B", "C", "D")]), [
    "+A, B, C",
    "B, C",
    "+D, B, C",
  ]);
  assert.equal(row("Tags", [tagged("A", "B"), tagged("B", "A")]).isDifferent, false);
});

test("lists: a comma in a name does not make two entries", () => {
  assert.deepEqual(row("Tags", [tagged("A, B"), tagged("A", "B")]), {
    label: "Tags",
    isDifferent: true,
    cells: [{ own: ["A, B"], shared: [] }, { own: ["A", "B"], shared: [] }],
  });
});

test("lists: entries with the same name are told apart", () => {
  const gallery = (id) => ({ id, title: "Stills", files: [], folder: null });
  const holding = (...ids) => scene([], { galleries: ids.map(gallery) });
  assert.deepEqual(cells("Galleries", [holding("1", "2"), holding("1")]), ["+Stills, Stills", "Stills"]);
  assert.equal(row("Galleries", [holding("1", "2"), holding("2", "1")]).isDifferent, false);
  assert.deepEqual(cells("Galleries", [holding("1"), holding("2")]), ["+Stills", "+Stills"]);
});

test("Files counts every file of a scene", () => {
  const three = withPath("/data/a.mp4", "/data/b.mp4", "/data/c.mp4");
  assert.deepEqual(cells("Files", [withFile(), three, three]), ["1", "3 up", "3 up"]);
  assert.equal(row("Files", [three, three]).isDifferent, false);
});

test("Other: markers, O count and organized", () => {
  const { files } = withPath("/data/a.mp4", "/data/b.mp4");
  const full = scene(files, { scene_markers: [marker("", 5)], o_counter: 1, organized: true });
  assert.deepEqual(cells("Other", [scene([]), full]), ["", "+1 marker, +O count 1, +organized"]);
  assert.deepEqual(cells("Other", [full, full])[0], "1 marker, O count 1, organized");
  assert.equal(row("Other", [scene([]), scene([], { o_counter: 0 })]), undefined);
});

test("Other: the same number of markers is shared, each copy names its own", () => {
  const scenes = ["Start", "Intro"].map((title) => scene([], { scene_markers: [marker(title, 0)] }));
  assert.deepEqual(row("Other", scenes), {
    label: "Other",
    isDifferent: false,
    cells: [
      { own: [], shared: ["1 marker"], details: "Start - 0:00" },
      { own: [], shared: ["1 marker"], details: "Intro - 0:00" },
    ],
  });
});

// --- As a script ---

test("changes nothing in the scenes", () => {
  const before = structuredClone(FOUR);
  compareRows(FOUR);
  assert.deepEqual(FOUR, before);
});

test("loads as a plain browser script after core.js", () => {
  const source = fs.readFileSync(require.resolve("../../plugins/duplicateReview/compare.js"), "utf8");
  assert.ok(source.endsWith("\n"));
  const window = { DuplicateReviewCore: core };
  vm.runInNewContext(source, { window });
  assert.deepEqual(Object.keys(window.DuplicateReviewCompare), ["copyLetter", "compareRows"]);
  assert.equal(window.DuplicateReviewCompare.compareRows(TWO)[2].cells[1].text, "612 MiB");
});
