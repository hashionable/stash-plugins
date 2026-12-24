// The messages in the header of the view: their order, and opening one that is cut off. jsdom
// knows no sizes, so these tests say themselves how large a text is.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./support/fakeStash.js");

const sets = () => [
  [makeScene("41"), makeScene("42")],
  [makeScene("43"), makeScene("44")],
];

async function openView(t, options) {
  const stash = createFakeStash({ groups: sets(), ...options });
  t.after(stash.cleanup);
  await stash.render();
  await stash.click(stash.thumbnail("41"));
  return stash;
}

const view = (stash) => stash.views()[0];
const place = (stash) => view(stash).querySelector(".dr-header > .dr-messages");
const messages = (stash) => [...place(stash).children].map((message) => message.textContent);
const text = (stash, index = 0) => place(stash).querySelectorAll(".dr-text")[index];
const isOpen = (element) => element.classList.contains("dr-text-open");
const focus = (stash, element) => stash.act(() => element.focus());
const button = (stash, name) => [...view(stash).querySelectorAll("button")].find((each) => each.textContent === name);

// Sizes in px for every element that matches `selector`, as layout would give them.
function setSize(t, stash, selector, sizes) {
  const { prototype } = stash.window.Element;
  for (const [name, value] of Object.entries(sizes)) {
    const original = Object.getOwnPropertyDescriptor(prototype, name);
    Object.defineProperty(prototype, name, {
      configurable: true,
      get() {
        return this.matches(selector) ? value : original.get.call(this);
      },
    });
    t.after(() => Object.defineProperty(prototype, name, original));
  }
}
const cutOff = (t, stash) => setSize(t, stash, ".dr-text", { scrollWidth: 900, clientWidth: 400 });

// A delete that is done, followed by a set that cannot be loaded.
async function deleteAndFail(stash) {
  await stash.click(button(stash, "Delete"));
  stash.server.fail("FindScene", "server is down");
  await stash.owner.deleteScenes();
}

test("what does not work now comes first, then the result, all in one place", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openView(t);
  assert.deepEqual(messages(stash), []); // the place is there, and empty
  await deleteAndFail(stash);
  assert.equal(messages(stash).length, 2);
  assert.match(messages(stash)[0], /^This set could not be refreshed, so its buttons are off: server is down\./);
  assert.match(messages(stash)[1], /^Removed "Scene 41"/);
  assert.equal(view(stash).querySelectorAll('[role="alert"], [role="status"]').length, 2); // nowhere else
  assert.equal(place(stash).dataset.count, "2");
});

test("Loading videos comes before an older result", async (t) => {
  const stash = await openView(t);
  for (const name of ["load", "play", "pause"]) {
    t.mock.method(stash.window.HTMLMediaElement.prototype, name, () => {}); // jsdom has none
  }
  stash.server.disk.missing.add("f42");
  await stash.click(button(stash, "Delete"));
  assert.match(messages(stash)[0], /^Nothing was changed/);
  await stash.click(button(stash, "Play all"));
  assert.equal(messages(stash)[0], "Loading videos...");
  assert.match(messages(stash)[1], /^Nothing was changed/);
});

test("a message that is not cut off is only text", async (t) => {
  const stash = await openView(t);
  stash.server.disk.missing.add("f42");
  await stash.click(button(stash, "Delete"));
  assert.ok(!text(stash).hasAttribute("tabindex"));
  await stash.click(text(stash));
  assert.ok(!isOpen(text(stash)));
});

test("a message that is cut off opens with the focus, and closes without it", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openView(t);
  cutOff(t, stash);
  await deleteAndFail(stash);
  const first = text(stash);
  assert.equal(first.tabIndex, 0);
  assert.ok(first.getAttribute("role") && first.getAttribute("aria-label"));
  assert.ok(!isOpen(first));

  await focus(stash, first);
  assert.ok(isOpen(first));
  assert.notEqual(first.style.maxHeight, "");
  await focus(stash, text(stash, 1));
  assert.deepEqual([isOpen(first), isOpen(text(stash, 1))], [false, true]);
  assert.equal(first.getAttribute("style"), null);
});

test("Escape closes an open message, and then the view", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openView(t);
  cutOff(t, stash);
  await deleteAndFail(stash);
  await focus(stash, text(stash));
  await stash.press(stash.document.activeElement, "Escape");
  assert.ok(!isOpen(text(stash)));
  assert.equal(stash.views().length, 1);
  await stash.press(stash.document.activeElement, "Escape");
  assert.equal(stash.views().length, 0);
});

test("scrolling closes an open message, and Enter or a click opens it again", async (t) => {
  t.mock.method(console, "error", () => {});
  const stash = await openView(t);
  cutOff(t, stash);
  await deleteAndFail(stash);
  const first = text(stash);
  const scroll = (element) => stash.act(() => void element.dispatchEvent(new stash.window.Event("scroll")));
  await focus(stash, first);
  await scroll(first); // its own text
  assert.ok(isOpen(first));
  await scroll(view(stash).querySelector(".dr-stage"));
  assert.ok(!isOpen(first));
  await stash.press(first, "Enter");
  assert.ok(isOpen(first));
  await scroll(view(stash).querySelector(".dr-stage"));
  await stash.click(first);
  assert.ok(isOpen(first));
  await stash.act(() => void stash.window.dispatchEvent(new stash.window.Event("resize")));
  assert.ok(!isOpen(first));
});

test("the link in a message that is cut off can be clicked", async (t) => {
  const stash = await openView(t);
  cutOff(t, stash);
  await stash.click(button(stash, "Merge"));
  await stash.owner.merge();
  const link = text(stash).querySelector("a");
  assert.match(messages(stash)[0], /^Merged into Scene 41/);
  link.matches = (selector) => selector !== ":focus-visible" && stash.window.Element.prototype.matches.call(link, selector);
  await focus(stash, link); // as when the mouse button goes down on it
  assert.ok(!isOpen(text(stash)));
  delete link.matches;
  await focus(stash, view(stash));
  await focus(stash, link); // as with the Tab key
  assert.ok(isOpen(text(stash)));
});
