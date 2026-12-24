const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const core = require("../../plugins/duplicateReview/core.js");
const { copyLetter, compareRows, comparePaths } = require("../../plugins/duplicateReview/compare.js");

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

// "1920x1080 different up 2.3x"
const valueText = ({ text, emphasis, arrow }) =>
  [text, emphasis, arrow?.direction, arrow?.amount].filter(Boolean).join(" ");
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
// Different parts in braces: "/data/{old}/clip.mp4"
const marked = ({ parts }) =>
  parts.map(({ text, isDifferent }) => (isDifferent ? `{${text}}` : text)).join("");
const joined = ({ parts }) => parts.map(({ text }) => text).join("");
const markedPaths = (...paths) => comparePaths(paths.map((path) => withPath(path))).map(marked);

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
    "* Resolution": ["1920x1080 different up 2.3x", "1280x720 different"],
    "* Bit rate": ["8.21 mbps different up 2.4x", "3.46 mbps different"],
    "* Size": ["1.42 GiB different up 2.4x", "612 MiB different"],
    Duration: ["24:41 same", "24:41 same"],
    Codec: ["h264 same", "h264 same"],
    "* Tags": ["+Loop, +Generated, Fractal, Slow zoom", "+Needs sorting, Fractal, Slow zoom"],
    "* Performers": ["+Test Pattern", ""],
    "* Other": ["+3 markers", ""],
  });
  assert.deepEqual(comparePaths(TWO).map(marked), [
    "/data/library/fractals/slow-descent-part-1.mp4",
    "/data/library/fractals/{old}/slow-descent-part-1_{720p}.mp4",
  ]);
});

test("the mockup's long example", () => {
  assert.deepEqual(table(LONG), {
    Resolution: ["1920x1080 same", "1920x1080 same"],
    "* Bit rate": ["18.30 mbps different up 2.5x", "7.36 mbps different"],
    "* Size": ["4.87 GiB different up 2.5x", "1.96 GiB different"],
    "* Duration": ["38:06 different up +0:04", "38:02 different"],
    "* Codec": ["h264 different", "hevc different"],
    "* Tags": ["+Seahorse valley, Fractal, Slow zoom, Loop, Generated", "Fractal, Slow zoom, Loop, Generated"],
    Performers: ["Test Pattern, Colour Bars", "Test Pattern, Colour Bars"],
    "* Other": ["", "+O count 2, +2 files"],
  });
  assert.deepEqual(comparePaths(LONG).map(marked), [
    `${SESSION}{17} - master [1080p].{mkv}`,
    `${SESSION}{19} - master [1080p] ({1}).{mp4}`,
    "/data/library/{incoming}/{unsorted}/seahorse_complete_{360p}.{mp4}",
  ]);
});

test("the mockup's four copies", () => {
  assert.deepEqual(table(FOUR), {
    "* Resolution": ["1920x1080 near", "640x360 different down", "1920x1080 near", "1920x1080 near"],
    "* Bit rate": ["11.90 mbps near", "0.95 mbps different down", "7.12 mbps different", "11.90 mbps near"],
    "* Size": ["2.31 GiB different up", "188 MiB different down", "1.38 GiB different", "2.12 GiB different"],
    "* Duration": ["27:44 near", "27:44 near", "27:44 near", "25:27 different down"],
    "* Codec": ["h264 near", "h264 near", "hevc different", "h264 near"],
    "* Tags": [
      "+Slow zoom, +Loop, +Generated, Fractal",
      "Fractal",
      "+Slow zoom, +Loop, +Generated, Fractal",
      "+Slow zoom, Fractal",
    ],
    "* Performers": ["+Test Pattern", "", "", ""],
    "* Other": ["+2 markers", "", "+2 files", ""],
  });
  const lines = comparePaths(FOUR);
  assert.deepEqual(lines.map(marked), [
    "/data/library/{fractals}/spiral-study.{mp4}",
    "/data/library/{fractals}/{small}/spiral-study-{small}.{mp4}",
    "/data/library/{2023}/{imports}/spiral study ({copy}).{mkv}",
    "/data/{backup}/spiral-study.{mkv}",
    "/data/library/{fractals}/spiral_study_{trimmed}.{mp4}",
  ]);
  assert.deepEqual(
    lines.map(({ copy, fileNumber, details }) => [copy, fileNumber, details]),
    [[0, 1, ""], [1, 1, ""], [2, 1, ""], [2, 2, "file 2: 1280x720, 702 MiB"], [3, 1, ""]]
  );
});

test("the exact shape of rows, cells and paths", () => {
  const rows = compareRows(TWO);
  assert.deepEqual(rows[0], {
    label: "Resolution",
    isDifferent: true,
    cells: [
      { text: "1920x1080", emphasis: "different", arrow: { direction: "up", amount: "2.3x" } },
      { text: "1280x720", emphasis: "different" },
    ],
  });
  assert.deepEqual(rows.at(-1).cells, [
    { own: ["3 markers"], shared: [], details: "Start - 0:00, Primary - 1:05, End - 23:20" },
    { own: [], shared: [] },
  ]);
  assert.deepEqual(row("Bit rate", FOUR).cells[1].arrow, { direction: "down", amount: "" });
  assert.deepEqual(comparePaths(TWO)[1], {
    copy: 1,
    fileNumber: 1,
    parts: [
      { text: "/data/library/fractals/", isDifferent: false },
      { text: "old", isDifferent: true },
      { text: "/slow-descent-part-1_", isDifferent: false },
      { text: "720p", isDifferent: true },
      { text: ".mp4", isDifferent: false },
    ],
    details: "",
  });
});

test("copies are named A to Z, then by number", () => {
  assert.deepEqual([0, 1, 25, 26, 27].map(copyLetter), ["A", "B", "Z", "27", "28"]);
});

// --- Values ---

const VALUE_LABELS = ["Resolution", "Bit rate", "Size", "Duration", "Codec"];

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
  ["size just below 1.02", "Size", [{ size: 101.9 * MiB }, { size: 100 * MiB }], ["101.9 MiB near", "100 MiB near"], false],
  ["size at 1.02", "Size", [{ size: 102 * MiB }, { size: 100 * MiB }], ["102 MiB different up +2%", "100 MiB different"], true],
  ["bit rate below 1.02", "Bit rate", [{ bit_rate: 5e6 }, { bit_rate: 5.05e6 }], ["5.00 mbps near", "5.05 mbps near"], false],
  ["three sizes below 1.02", "Size", [{ size: 100 * MiB }, { size: 101 * MiB }, { size: 100 * MiB }], ["100 MiB near", "101 MiB near", "100 MiB near"], false],
  ["a ratio just below 1.1", "Size", [{ size: 100 * MiB }, { size: 109 * MiB }], ["100 MiB different", "109 MiB different up +9%"], true],
  ["a ratio of 1.1", "Size", [{ size: 100 * MiB }, { size: 110 * MiB }], ["100 MiB different", "110 MiB different up 1.1x"], true],
  ["a tiny difference in duration counts", "Duration", [{ duration: 3600 }, { duration: 3601 }], ["1:00:00 different", "1:00:01 different up +0:01"], true],
  ["durations a fraction apart, but shown apart", "Duration", [{ duration: 59.9 }, { duration: 60.1 }], ["0:59 different", "1:00 different up +0:01"], true],
  ["numbers that look the same", "Duration", [{ duration: 60.1 }, { duration: 60.9 }], ["1:00 same", "1:00 same"], false],
  ["the same number of pixels", "Resolution", [{}, { width: 1080, height: 1920 }], ["1920x1080 different", "1080x1920 different"], true],
  ["an arrow that would say +0%", "Resolution", [{}, { height: 1081 }], ["1920x1080 different", "1920x1081 different"], true],
  ["resolution within 2%", "Resolution", [{}, { height: 1090 }], ["1920x1080 different", "1920x1090 different up +1%"], true],
  ["three different values", "Duration", [{ duration: 1 }, { duration: 3 }, { duration: 2 }], ["0:01 different down", "0:03 different up", "0:02 different"], true],
  ["two pairs", "Codec", ["a", "a", "b", "b"].map((video_codec) => ({ video_codec })), ["a different", "a different", "b different", "b different"], true],
  ["two pairs of numbers", "Duration", [1, 1.5, 2, 2.5].map((duration) => ({ duration })), ["0:01 different down", "0:01 different down", "0:02 different up", "0:02 different up"], true],
  ["the most common value is the highest", "Duration", [2, 2, 1].map((duration) => ({ duration })), ["0:02 near", "0:02 near", "0:01 different down"], true],
  ["one of three is missing", "Duration", [0, 5, 9].map((duration) => ({ duration })), ["none different", "0:05 different down", "0:09 different up"], true],
  ["two of three are missing", "Duration", [0, 0, 9].map((duration) => ({ duration })), ["none near", "none near", "0:09 different"], true],
  ["one of two is missing", "Duration", [0, 9].map((duration) => ({ duration })), ["none different", "0:09 different"], true],
  ["three shapes with the same pixels", "Resolution", [{}, {}, { width: 1080, height: 1920 }], ["1920x1080 near", "1920x1080 near", "1080x1920 different"], true],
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
      "* Resolution": ["1920x1080 different", "none different"],
      "* Bit rate": ["5.00 mbps different", "none different"],
      "* Size": ["1 GiB different", "none different"],
      "* Duration": ["1:00 different", "none different"],
      "* Codec": ["h264 different", "none different"],
    });
    for (const label of VALUE_LABELS) {
      assert.deepEqual(cells(label, [missing, missing]), ["none same", "none same"]);
    }
    const three = [known, withFile({ size: 2 * GiB }), missing];
    assert.deepEqual(cells("Size", three), ["1 GiB different down", "2 GiB different up", "none different"]);
    assert.doesNotMatch(JSON.stringify([compareRows(three), comparePaths(three)]), /Infinity|NaN|null|undefined/);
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

test("Other: markers, O count, files and organized", () => {
  const { files } = withPath("/data/a.mp4", "/data/b.mp4");
  const full = scene(files, { scene_markers: [marker("", 5)], o_counter: 1, organized: true });
  assert.deepEqual(cells("Other", [scene([]), full]), ["", "+1 marker, +O count 1, +2 files, +organized"]);
  assert.deepEqual(cells("Other", [full, full])[0], "1 marker, O count 1, 2 files, organized");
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

// --- Paths ---

const PATH_EXAMPLES = [
  ["identical", ["/data/a b.mp4", "/data/a b.mp4"], ["/data/a b.mp4", "/data/a b.mp4"]],
  ["only one", ["/data/a b.mp4"], ["/data/a b.mp4"]],
  ["another folder, same file name", ["/data/test/test.mp4", "/data/old/test.mp4"], ["/data/{test}/test.mp4", "/data/{old}/test.mp4"]],
  ["a word more", ["/data/clip.mp4", "/data/clip (1).mp4"], ["/data/clip.mp4", "/data/clip ({1}).mp4"]],
  ["only separators differ", ["/data/a-b.mp4", "/data/a b.mp4"], ["/data/a{-}b.mp4", "/data/a{ }b.mp4"]],
  ["a separator more", ["/data/a - b.mp4", "/data/a-b.mp4"], ["/data/a{ }-{ }b.mp4", "/data/a-b.mp4"]],
  ["separators around the name", ["/data/[a].mp4", "/data/a.mp4"], ["/data/{[}a{]}.mp4", "/data/a.mp4"]],
  ["a word and a separator differ", ["/data/a-b.mp4", "/data/a b.mkv"], ["/data/a-b.{mp4}", "/data/a b.{mkv}"]],
  ["letter case counts", ["/data/Clip.mp4", "/data/clip.mp4"], ["/data/{Clip}.mp4", "/data/{clip}.mp4"]],
  ["swapped words, a third path without one", ["/x y", "/y x", "/x"], ["/x {y}", "/{y} x", "/x"]],
  ["only separators differ, but a third has a word more", ["/v/a-b.mp4", "/v/a_b.mp4", "/v/a_b c.mp4"], ["/v/a{-}b.mp4", "/v/a{_}b.mp4", "/v/a_b {c}.mp4"]],
  ["two with the same words, which a third lacks", ["/v/a-b.mp4", "/v/a_b.mp4", "/v/a.mp4"], ["/v/a{-b}.mp4", "/v/a{_b}.mp4", "/v/a.mp4"]],
  ["Windows folders", ["D:\\Videos\\Keep\\clip.mp4", "D:\\Videos\\Dupes\\clip.mp4"], ["D:\\Videos\\{Keep}\\clip.mp4", "D:\\Videos\\{Dupes}\\clip.mp4"]],
  ["Windows network folders", ["\\\\nas\\a\\x.mp4", "\\\\nas\\b\\x.mp4"], ["\\\\nas\\{a}\\x.mp4", "\\\\nas\\{b}\\x.mp4"]],
  ["both Windows separators are the same", ["D:\\v\\a-b.mp4", "D:/v/a b.mp4"], ["D:\\v\\a{-}b.mp4", "D:/v/a{ }b.mp4"]],
  ["one Windows path written in two ways", ["D:\\v\\a.mp4", "D:/v\\a.mp4"], ["D:\\v\\a.mp4", "D:/v\\a.mp4"]],
  ["elsewhere a backslash is part of a name", ["/v/a\\b.mp4", "/v/a\\c.mp4"], ["/v/{a\\b}.mp4", "/v/{a\\c}.mp4"]],
];

for (const [name, paths, expected] of PATH_EXAMPLES) {
  test(`paths: ${name}`, () => assert.deepEqual(markedPaths(...paths), expected));
}

test("paths: two different paths are never both without a mark", () => {
  const paths = [
    ...new Set([
      ...PATH_EXAMPLES.flatMap(([, examples]) => examples),
      ...[TWO, LONG, FOUR].flat().flatMap(({ files }) => files.map(({ path }) => path)),
    ]),
  ].filter((path) => path !== "D:/v\\a.mp4"); // the same as "D:\\v\\a.mp4"
  const checkLines = (scenes) => {
    const unmarked = comparePaths(scenes).filter(({ parts }) => parts.every((part) => !part.isDifferent));
    const different = new Set(unmarked.map(joined));
    different.delete("No file");
    assert.ok(different.size < 2, [...different].join(" and "));
  };
  for (const first of paths) {
    for (const second of paths) {
      checkLines([withPath(first), withPath(second)]);
      checkLines([withPath(first, second), scene([])]);
    }
  }
  // Every three of the short ones; with the long ones this takes many seconds.
  const short = paths.filter((path) => path.length < 16);
  for (const first of short) {
    for (const second of short) {
      for (const third of short) {
        checkLines([withPath(first), withPath(second), withPath(third)]);
        checkLines([withPath(first, third), withPath(second)]);
      }
    }
  }
});

test("paths: a further file that only lacks something is marked where it first differs", () => {
  const lines = (...further) => comparePaths([withPath("/v/old/a - b.mp4", ...further), withPath("/v/old/a - b c.mp4")]);
  assert.deepEqual(lines("/v/a - b.mp4", "/v/old/a-b.mp4").map(marked), [
    "/v/old/a - b.mp4",
    "/v/{a} - b.mp4",
    "/v/old/a{-}b.mp4",
    "/v/old/a - b {c}.mp4",
  ]);
});

test("paths: joining the parts always gives the exact path", () => {
  const paths = [
    "/data/ a\n(b)..[c]__.mp4", "a\tb", "/", "...", "", "C:\\clips\\a b.mp4", "C:/clips\\a b.mp4", "/d/a\\b", "/d/\u{1F3AC} é.mp4", "/data//x/", "/data/x",
  ];
  for (const first of paths) {
    for (const second of paths) {
      const lines = comparePaths([withPath(first, second), withPath(second)]);
      assert.deepEqual(lines.map(joined), [first, second, second]);
    }
  }
});

test("paths: a further file is compared with the main files", () => {
  const lines = comparePaths([withPath("/data/a-b.mp4", "/data/a_b.mp4", "/old/a-b.mp4"), withPath("/data/a b.mp4")]);
  assert.deepEqual(lines.map(marked), ["/data/a{-}b.mp4", "/data/a{_}b.mp4", "/{old}/a-b.mp4", "/data/a{ }b.mp4"]);
  assert.deepEqual(lines.map((line) => line.fileNumber), [1, 2, 3, 1]);
});

test("paths: a copy without a file has one line and marks nothing in the others", () => {
  assert.deepEqual(comparePaths([scene([]), withPath("/data/a.mp4")]), [
    { copy: 0, fileNumber: 1, parts: [{ text: "No file", isDifferent: false }], details: "" },
    { copy: 1, fileNumber: 1, parts: [{ text: "/data/a.mp4", isDifferent: false }], details: "" },
  ]);
  assert.deepEqual(comparePaths([scene([]), scene([])]).map(marked), ["No file", "No file"]);
});

test("paths: unknown values of a further file read none", () => {
  const { files } = withPath("/data/a.mp4", "/data/b.mp4");
  const other = { ...files[1], width: 0, size: null };
  assert.equal(comparePaths([scene([files[0], other])])[1].details, "file 2: none, none");
});

// --- As a script ---

test("changes nothing in the scenes", () => {
  const before = structuredClone(FOUR);
  compareRows(FOUR);
  comparePaths(FOUR);
  assert.deepEqual(FOUR, before);
});

test("loads as a plain browser script after core.js", () => {
  const source = fs.readFileSync(require.resolve("../../plugins/duplicateReview/compare.js"), "utf8");
  assert.ok(source.endsWith("\n"));
  const window = { DuplicateReviewCore: core };
  vm.runInNewContext(source, { window });
  assert.deepEqual(Object.keys(window.DuplicateReviewCompare), ["copyLetter", "compareRows", "comparePaths"]);
  assert.equal(window.DuplicateReviewCompare.compareRows(TWO)[2].cells[1].text, "612 MiB");
});
