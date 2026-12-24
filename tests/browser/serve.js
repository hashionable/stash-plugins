// Serves the demo page to this computer only. Start it with "npm run demo", stop it with Ctrl+C.
const { createReadStream, readdirSync } = require("node:fs");
const { createServer } = require("node:http");
const { extname, join } = require("node:path");

const ROOT = join(__dirname, "../..");
const PORT = process.env.PORT ?? 8060;

const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
};

// Only these can be requested, by their address on the page.
const files = new Map(Object.entries({
  "/": "tests/browser/demo.html",
  "/demo.js": "tests/browser/demo.js",
  "/fakeStash.js": "tests/support/fakeStash.js",
  "/bootstrap.css": "node_modules/bootstrap/dist/css/bootstrap.min.css",
  "/react.js": "node_modules/react/umd/react.production.min.js",
  "/react-dom.js": "node_modules/react-dom/umd/react-dom.production.min.js",
  "/react-router-dom.js": "node_modules/react-router-dom/umd/react-router-dom.min.js",
  "/react-bootstrap.js": "node_modules/react-bootstrap/dist/react-bootstrap.min.js",
}));

function addFolder(address, folder, types) {
  for (const name of readdirSync(join(ROOT, folder), { recursive: true })) {
    if (types.includes(extname(name))) files.set(`${address}/${name.replaceAll("\\", "/")}`, `${folder}/${name}`);
  }
}

addFolder("/plugin", "plugins/sceneFolderFilter", [".js", ".css"]);
addFolder("/graphql", "node_modules/graphql", [".mjs"]);

const server = createServer((request, response) => {
  const file = files.get(request.url.split("?")[0]);
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  // Never kept by the browser, so a changed file shows after loading the page again.
  response.writeHead(200, { "Content-Type": TYPES[extname(file)], "Cache-Control": "no-store" });
  createReadStream(join(ROOT, file)).pipe(response);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Demo page: http://127.0.0.1:${server.address().port}/`);
});
