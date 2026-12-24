const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SCRIPT = "scripts/build-library.sh";

// Without the settings of this computer, and far from UTC.
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  LC_ALL: "C.UTF-8",
  TZ: "America/New_York",
};

const MANIFEST = "name: One\ndescription: The first.\nversion: 1.0.0\n";

function temporaryFolder(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "library-test-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// A repository of its own, with a copy of the script.
function makeRepository(t) {
  const root = path.join(temporaryFolder(t), "my library");
  const git = (args, env) => execFileSync("git", args, { cwd: root, env: { ...ENV, ...env }, encoding: "utf8" });

  const write = (files) => {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
  };

  const commit = (files, date = "2026-01-02T03:04:05Z") => {
    write(files);
    git(["add", "--all"]);
    git(["commit", "--quiet", "--message", "change"], { GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z", GIT_COMMITTER_DATE: date });
  };

  const out = path.join(root, "_site");

  const run = (args = [out], cwd = root) =>
    spawnSync("bash", [path.join(root, SCRIPT), ...args], { cwd, env: ENV, encoding: "utf8" });

  const build = (...args) => {
    const { status, stderr } = run(...args);
    assert.equal(status, 0, stderr);
    return readIndex(out);
  };

  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "..", SCRIPT), path.join(root, SCRIPT));
  write({ ".gitignore": "_site/\n" });
  git(["init", "--quiet", "--initial-branch=main"]);
  git(["config", "user.name", "Example Author"]);
  git(["config", "user.email", "author@example.com"]);
  return { root, out, git, write, commit, run, build };
}

// Takes only the exact lines that the script should write, so anything that needs a real yaml reader fails.
function readIndex(folder) {
  const [comment, ...lines] = fs.readFileSync(path.join(folder, "index.yml"), "utf8").split("\n");
  assert.match(comment, /^# /);
  assert.equal(lines.pop(), "", "the last line is not complete");

  const FORMAT = ["- id", "  name", "  version", "  date", "  path", "  sha256", "  metadata", "    description"];
  assert.equal(lines.length % FORMAT.length, 0, lines.join("\n"));
  const plugins = [];
  lines.forEach((line, index) => {
    const start = `${FORMAT[index % FORMAT.length]}:`;
    assert.ok(line.startsWith(start), line);
    const key = start.replace(/^[- ]+|:$/g, "");
    if (key === "id") plugins.push({});
    if (key === "metadata") {
      assert.equal(line, start);
      return;
    }
    const [, value] = line.slice(start.length).match(/^ '((?:[^']|'')*)'$/) ?? assert.fail(line);
    plugins.at(-1)[key] = value.replaceAll("''", "'");
  });
  return plugins;
}

function unpack(t, zip) {
  const folder = temporaryFolder(t);
  // With -^, unzip keeps line breaks in names.
  execFileSync("unzip", ["-q", "-^", zip, "-d", folder], { env: ENV });
  const names = fs.readdirSync(folder, { recursive: true })
    .filter((name) => fs.statSync(path.join(folder, name)).isFile());
  return Object.fromEntries(names.map((name) => [name, fs.readFileSync(path.join(folder, name), "utf8")]));
}

const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

test("the index has id, name, version, date, path, sha256 and metadata.description for each plugin", (t) => {
  const { out, commit, build } = makeRepository(t);
  commit({
    "plugins/two/two.yml": "name: 'It''s: \"two\"' # a comment\r\ndescription: \"a: 'b' # & {c}\"\r\nversion: \"2.0\"\r\n" +
      "ui:\r\n  css:\r\n    - two.yml\r\n",
    "plugins/One/One.yml": "# name: no\nname: One  # a comment\n" +
      "description: It's 100% \"good\", [x] \\ Été#1\nversion: 0.10\nui:\n  name: no\n",
  });

  const plugins = build();
  assert.deepEqual(plugins.map(({ sha256: checksum, ...plugin }) => plugin), [
    {
      id: "One",
      name: "One",
      version: "0.10",
      date: "2026-01-02 03:04:05",
      path: "One.zip",
      description: "It's 100% \"good\", [x] \\ Été#1",
    },
    {
      id: "two",
      name: "It's: \"two\"",
      version: "2.0",
      date: "2026-01-02 03:04:05",
      path: "two.zip",
      description: "a: 'b' # & {c}",
    },
  ]);
  for (const plugin of plugins) assert.equal(plugin.sha256, sha256(path.join(out, plugin.path)));
  assert.deepEqual(fs.readdirSync(out).sort(), ["One.zip", "index.yml", "two.zip"]);
});

test("the zip has the plugin's committed files at its top level, and its checksum matches", (t) => {
  const { out, commit, build } = makeRepository(t);
  const files = {
    "one.yml": `${MANIFEST}ui:\n  css:\n    - "a (b) & c.css"\n  javascript:\n  - -main.js # first\n  - sub/Été 夏.js\n  - https://example.com/x.js\n`,
    "a (b) & c.css": "a",
    "-main.js": "b\r\n",
    "sub/Été 夏.js": "c",
    "line\nbreak 'x' $HOME *.txt": "d",
    ".hidden": "",
  };
  commit(Object.fromEntries(Object.entries(files).map(([name, content]) => [`plugins/one/${name}`, content])));

  const [plugin] = build();
  const zip = path.join(out, "one.zip");
  assert.deepEqual(unpack(t, zip), files);
  assert.equal(plugin.sha256, sha256(zip));
});

test("the date is that of the last commit that touched the plugin, in UTC as YYYY-MM-DD HH:MM:SS", (t) => {
  const { commit, build } = makeRepository(t);
  commit({ "plugins/one/one.yml": MANIFEST }, "2026-03-04T05:06:07Z");
  assert.equal(build()[0].date, "2026-03-04 05:06:07");
  commit({ "plugins/one/more.js": "" }, "2026-03-05T01:02:03+02:00");
  assert.equal(build()[0].date, "2026-03-04 23:02:03");
});

test("a commit elsewhere does not change the date", (t) => {
  const { out, commit, build } = makeRepository(t);
  commit({ "plugins/one/one.yml": MANIFEST });
  const before = build();
  commit({ "README.md": "", "plugins/onemore/onemore.yml": MANIFEST }, "2026-05-05T05:05:05Z");
  // The checksum neither: the same files make the same zip, with their times taken from the date.
  assert.deepEqual(build()[0], before[0]);
  const listing = execFileSync("unzip", ["-Z", "-T", path.join(out, "one.zip")], { env: { ...ENV, TZ: "UTC" }, encoding: "utf8" });
  assert.match(listing, /20260102\.03040[45] one\.yml/);
});

test("a missing version, or a listed file that is not there, stops the build with a message", (t) => {
  const { out, commit, write, build, run } = makeRepository(t);
  commit({ "plugins/one/one.yml": MANIFEST });
  const before = build();

  const list = (files) => `${MANIFEST}ui:\n  javascript:\n    - one.yml\n${files}`;
  for (const [manifest, message] of [
    ["name: One\ndescription: x\nui:\n  version: 1\n", /plugins\/one\/one\.yml.*version/],
    ["name: One\ndescription: x\nversion: # later\n", /plugins\/one\/one\.yml.*version/],
    ["name: One\ndescription: x\nversion: ''\n", /plugins\/one\/one\.yml.*version/],
    ["description: x\nversion: 1\n", /plugins\/one\/one\.yml.*name/],
    ["name: One\nversion: 1\n", /plugins\/one\/one\.yml.*description/],
    [list("    - gone.js\n"), /gone\.js/],
    [list("  css:\n  - 'gone 2.css'\n"), /gone 2\.css/],
  ]) {
    commit({ "plugins/one/one.yml": manifest });
    write({ "plugins/one/gone.js": "" });
    const { status, stderr } = run();
    fs.rmSync(path.join(out, "../plugins/one/gone.js"));
    assert.notEqual(status, 0, manifest);
    assert.match(stderr, message);
  }
  assert.deepEqual(readIndex(out), before, "the earlier build should stay");
});

test("a manifest that the script cannot read for sure stops the build", (t) => {
  const { commit, run } = makeRepository(t);
  for (const manifest of [
    "name: One\nversion: 1\ndescription: >\n  long\n",
    "name: One\nversion: 1\ndescription: starts here\n  and goes on\n",
    "name: One\nversion: 1\ndescription: \"a \\\" b\"\n",
    "name: One\nversion: 1\ndescription: 'open\n",
    "name: One\nversion: 1\ndescription: two: parts\n",
    `${MANIFEST}ui:\n  javascript: [gone.js]\n`,
    `${MANIFEST}ui: { css: [gone.css] }\n`,
  ]) {
    commit({ "plugins/one/one.yml": manifest });
    const { status, stderr } = run();
    assert.notEqual(status, 0, manifest);
    assert.match(stderr, /plugins\/one\/one\.yml/);
  }
});

test("changes that are not committed stay out, and the script says so", (t) => {
  const { out, commit, write, build, run } = makeRepository(t);
  commit({ "plugins/one/one.yml": MANIFEST, "plugins/one/a.js": "old" });
  assert.equal(run().stderr, "");

  write({ "README.md": "" });
  assert.equal(run().stderr, "", "only changes in the plugins matter");

  write({ "plugins/one/a.js": "new", "plugins/one/stray.js": "", "plugins/new/new.yml": MANIFEST });
  const { stderr } = run();
  assert.match(stderr, /not committed/);
  assert.match(stderr, /plugins\/one\/stray\.js/);
  assert.equal(build().length, 1);
  assert.deepEqual(unpack(t, path.join(out, "one.zip")), { "one.yml": MANIFEST, "a.js": "old" });
});

test("a folder without a manifest is left out, and the script says so", (t) => {
  const { commit, build, run } = makeRepository(t);
  commit({ "plugins/one/one.yml": MANIFEST, "plugins/shared/x.js": "", "plugins/README.md": "" });
  assert.deepEqual(build().map(({ id }) => id), ["one"]);
  assert.match(run().stderr, /plugins\/shared/);
});

test("building again replaces the earlier library, also when a plugin is gone", (t) => {
  const { out, git, commit, build } = makeRepository(t);
  commit({ "plugins/one/one.yml": MANIFEST, "plugins/two/two.yml": MANIFEST });
  build();
  git(["rm", "--quiet", "-r", "plugins/two"]);
  commit({});
  build();
  assert.deepEqual(fs.readdirSync(out).sort(), ["index.yml", "one.zip"]);
});

test("a folder with anything else in it is left alone", (t) => {
  const { root, out, commit, build, run } = makeRepository(t);
  commit({ "plugins/one/one.yml": MANIFEST });

  const refuses = (folder) => {
    const list = () => fs.readdirSync(folder, { recursive: true }).filter((name) => !name.startsWith(".git")).sort();
    const before = list();
    const { status, stderr } = run([folder]);
    assert.notEqual(status, 0, folder);
    assert.match(stderr, /did not make/);
    assert.deepEqual(list(), before);
  };

  refuses(root);
  for (const name of ["index.yml", "one.zip", ".hidden", "line\nbreak"]) {
    const folder = temporaryFolder(t);
    fs.writeFileSync(path.join(folder, name), "- path: 'one.zip'\n");
    refuses(folder);
  }

  for (const name of ["notes.txt", "other.zip"]) {
    build();
    fs.writeFileSync(path.join(out, name), "");
    refuses(out);
    fs.rmSync(path.join(out, name));
  }
});

test("it works from any directory, with an address relative to that directory", (t) => {
  const { commit, run } = makeRepository(t);
  commit({ "plugins/one/one.yml": MANIFEST });
  const elsewhere = temporaryFolder(t);
  const { status, stderr } = run(["-new/the library"], elsewhere);
  assert.equal(status, 0, stderr);
  assert.equal(readIndex(path.join(elsewhere, "-new/the library")).length, 1);
});

test("without the full history, a folder to write to, or any plugin, it stops with a message", (t) => {
  const { root, commit, run } = makeRepository(t);
  commit({ "README.md": "" });
  assert.notEqual(run().status, 0);
  assert.match(run().stderr, /no plugins/i);

  commit({ "plugins/one/one.yml": MANIFEST });
  for (const args of [[], [""], ["a", "b"]]) {
    assert.notEqual(run(args).status, 0);
    assert.match(run(args).stderr, /OUT_DIR/);
  }

  // The date would be that of the only commit there is.
  const copy = path.join(temporaryFolder(t), "copy");
  execFileSync("git", ["clone", "--quiet", "--depth=1", `file://${root}`, copy], { env: ENV });
  fs.mkdirSync(path.join(copy, "scripts"), { recursive: true });
  fs.copyFileSync(path.join(root, SCRIPT), path.join(copy, SCRIPT));
  const { status, stderr } = spawnSync("bash", [path.join(copy, SCRIPT), path.join(copy, "_site")], { env: ENV, encoding: "utf8" });
  assert.notEqual(status, 0);
  assert.match(stderr, /history/);
});
