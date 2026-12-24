// Gives Node one browser page. Require this before React or anything else that looks for a browser.
const { JSDOM } = require("jsdom");

const { window } = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/scenes",
  pretendToBeVisual: true,
});

// Node's own versions of these do not work with the page's elements.
const REPLACED = ["Event", "EventTarget", "CustomEvent", "navigator"];
const FUNCTIONS = ["getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"];

const missingClasses = Object.getOwnPropertyNames(window)
  .filter((name) => /^[A-Z]/.test(name) && !(name in globalThis));

for (const name of ["window", "document", ...REPLACED, ...FUNCTIONS, ...missingClasses]) {
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
