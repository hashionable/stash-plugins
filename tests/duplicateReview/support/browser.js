// One jsdom window per test file. React DOM and Apollo Client look for a browser when they
// are loaded, so every file that needs them requires this one first.
const { JSDOM, VirtualConsole } = require("jsdom");

const ORIGIN = "http://stash.test";

const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (error) => console.error(error));
const { window } = new JSDOM("<!DOCTYPE html><html><body></body></html>", {
  url: `${ORIGIN}/`,
  runScripts: "outside-only",
  pretendToBeVisual: true,
  virtualConsole,
});
const { document } = window;
window.console = console;
for (const name of Object.getOwnPropertyNames(window)) {
  if (!(name in globalThis)) {
    Object.defineProperty(globalThis, name, { configurable: true, get: () => window[name] });
  }
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// In development builds, React 18 warns about react-bootstrap 1's own code, which is what
// Stash uses. Everything else is let through, the same warnings about other code included.
function isLibraryWarning([text, ...details]) {
  if (/^Warning: findDOMNode is deprecated/.test(text)) return true;
  if (!/^Warning: %s: Support for defaultProps will be removed/.test(text)) return false;
  const [component] = String(details.at(-1)).trim().split("\n");
  return component.includes("/node_modules/react-bootstrap/");
}
const consoleError = console.error;
console.error = (...args) => {
  if (!isLibraryWarning(args)) consoleError(...args);
};

module.exports = { ORIGIN, window, document };
