const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const scriptPath = require.resolve("../plugins/sceneFolderFilter/filterUrl.js");
const { readFolderFilter, withFolder, withoutFolder } = require(scriptPath);

const clips = { id: "7", path: "/data/Clips" };

test("a folder survives the round trip", () => {
  for (const name of ["Clips", 'a (b) "c"', "50% & more + #1; x=y?", "C:\\Media\\{x}", "Été 夏"]) {
    const folder = { id: "7", path: `/data/${name}` };
    assert.deepEqual(readFolderFilter(withFolder("?sortby=date", folder)),
      { folders: [folder], excluded: [], depth: -1 });
  }
});

test("everything else stays as it was, and the page number goes", () => {
  const other = 'c=("type":"tags","value":("items":[],"depth":0),"modifier":"INCLUDES")';
  const search = `?q=a%2520b&${other}&sortby=date&p=4`;
  const filtered = withFolder(search, clips);
  assert.ok(filtered.startsWith(`q=a%2520b&${other}&sortby=date&c=`));
  assert.equal(withoutFolder(`?${filtered}&p=3`), `q=a%2520b&${other}&sortby=date`);
});

test("choosing replaces an earlier folder", () => {
  const search = withFolder(withFolder("", { id: "1", path: "/data" }), clips);
  assert.deepEqual(readFolderFilter(search).folders, [clips]);
});

test("clearing never leaves an empty address, which would load the default filter", () => {
  assert.equal(withoutFolder(withFolder("", clips)), "p=1");
});

test("no folder filter, or an unreadable one, reads as null", () => {
  for (const search of ["", "?sortby=date", "?c=%7Bbroken", '?c=("type":"path")', '?c=("type":"folder")',
    '?c=("type":"folder","value":("items":"x"))', "?c=null"]) {
    assert.equal(readFolderFilter(search), null);
  }
});

test("the address holds the filter in the format Stash reads", () => {
  const search = withFolder("", { id: "7", path: "/data/a (b) {c}" });
  assert.equal(new URLSearchParams(search).get("c"),
    '("type":"folder","modifier":"INCLUDES","value":("items":[("id":"7","label":"/data/a (b) {c}")],"excluded":[],"depth":-1))');
});

test("a filter set in Stash itself is read in full", () => {
  const search = '?c=("type":"folder","modifier":"INCLUDES","value":("items":[("id":"7","label":"/data/Clips"),' +
    '("id":"8","label":"/data/New%20%5C%22(1)%5C%22")],"excluded":[("id":"9","label":"/data/Clips/Old")],"depth":2))&sortby=date';
  assert.deepEqual(readFolderFilter(search), {
    folders: [clips, { id: "8", path: '/data/New "(1)"' }],
    excluded: [{ id: "9", path: "/data/Clips/Old" }],
    depth: 2,
  });
});

test("a folder filter that cannot be read can still be cleared", () => {
  assert.equal(withoutFolder('?c=("type":"folder")&sortby=date'), "sortby=date");
});

test("as a browser script it joins the plugin's other files", () => {
  const window = { SceneFolderFilter: { api: "kept" } };
  vm.runInNewContext(fs.readFileSync(scriptPath, "utf8"), { window, URLSearchParams });
  assert.equal(window.SceneFolderFilter.api, "kept");
  const { filterUrl } = window.SceneFolderFilter;
  assert.equal(filterUrl.withFolder("", clips), withFolder("", clips));
});
