// Playing the copies in place, driven through the real view. jsdom plays nothing, so
// installMedia below stands in for the browser's own part.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFakeStash, makeScene } = require("./support/fakeStash.js");

// --- A stand-in for the browser's media elements ---

const EMPTY = 0;
const LOADING = 2;
const NO_SOURCE = 3;

/**
 * Follows the HTML standard for what the plugin depends on:
 * - Everything an element announces comes later, as a task. Tasks wait until settle(), so
 *   a test decides what happens in between. load() drops the element's waiting tasks.
 * - load() pauses without an event, goes back to 0 and to the default speed, and tries the
 *   <source> elements in order. An unusable one gets an `error` event that does not bubble.
 * - `pause` comes just before `ended`, and `ended` is already true then.
 * - A seek goes to the nearest place that can be reached; `seeking`, then `seeked`. Until
 *   then there is nothing to play, so readyState drops, and `canplay` comes again after it.
 *   When no place can be reached, a seek does nothing at all.
 * - A video with sound does not start without the owner.
 * Time stands still unless a test changes it, or gives seeks a duration with seekTakes:
 * the other videos that play then move on, and this one lands behind them.
 */
function installMedia({ window, act }) {
  const { HTMLMediaElement, HTMLVideoElement } = window;
  const states = new Map();
  const tasks = [];
  const waiting = new Map(); // by address: what goes on when a held source gets its data
  const timers = new Set();
  const media = {
    calls: [], // [name, video]
    files: {}, // by address: { usable, picture, seekable, duration }, all optional
    refusesStart: (video) => !video.muted,
    startError: null, // what every play() is refused with
    seekTakes: new Map(), // by video: seconds
    timers,
  };

  function stateOf(video) {
    if (!states.has(video)) {
      states.set(video, {
        loads: 0, networkState: EMPTY, readyState: 0, currentSrc: "", error: null, duration: NaN,
        width: 0, reach: null, time: 0, seeks: 0, seeking: false, paused: true, rate: 1,
        mayStartItself: true, promises: [],
      });
    }
    return states.get(video);
  }
  const fire = (target, type) => target.dispatchEvent(new window.Event(type));
  const queue = (video, run) => tasks.push({ video, run, loads: stateOf(video).loads });
  const isEnded = ({ readyState, time, duration }) => readyState > 0 && time >= duration;

  function settlePromises(state, name) {
    for (const { resolve, reject } of state.promises.splice(0)) {
      if (name) reject(new window.DOMException(name, name));
      else resolve();
    }
  }

  function trySource(video, source) {
    const state = stateOf(video);
    if (!source) {
      state.networkState = video.children.length > 0 ? NO_SOURCE : EMPTY;
      return;
    }
    const { usable = true, picture = true, seekable = true, duration = 30 } = media.files[source.src] ?? {};
    state.networkState = LOADING;
    if (!usable) {
      queue(video, () => {
        fire(source, "error");
        trySource(video, source.nextElementSibling);
      });
      return;
    }
    state.currentSrc = source.src;
    const receive = () => {
      queue(video, () => {
        Object.assign(state, { readyState: 1, duration, width: picture ? 1920 : 0, reach: seekable ? duration : null });
        fire(video, "loadedmetadata");
      });
      queue(video, () => {
        state.readyState = 4;
        fire(video, "canplay");
        if (video.autoplay && state.mayStartItself && state.paused && !media.refusesStart(video)) {
          state.paused = false;
          fire(video, "play");
        }
        if (!state.paused) {
          fire(video, "playing");
          settlePromises(state);
        }
      });
    };
    if (waiting.has(source.src)) waiting.set(source.src, receive);
    else receive();
  }

  function advance(video, seconds) {
    const state = stateOf(video);
    state.time = Math.min(state.time + seconds, state.duration);
  }

  function setReadyState(video, readyState) {
    const state = stateOf(video);
    const couldPlay = state.readyState >= 3;
    state.readyState = readyState;
    if (couldPlay && readyState < 3) queue(video, () => fire(video, "waiting"));
    if (!couldPlay && readyState >= 3) {
      queue(video, () => {
        fire(video, "canplay");
        if (!state.paused) fire(video, "playing");
      });
    }
  }

  function seek(video, time) {
    const state = stateOf(video);
    if (state.readyState === 0) throw new Error("a seek before the video is loaded is not modelled");
    if (state.reach === null) return;
    state.time = Math.min(Math.max(time, 0), state.reach);
    state.seeking = true;
    state.readyState = 1;
    state.seeks += 1;
    const { seeks } = state;
    queue(video, () => fire(video, "seeking"));
    queue(video, () => {
      if (state.seeks !== seeks) return; // replaced by a newer one
      for (const [other, { paused, seeking }] of states) {
        if (!paused && !seeking) advance(other, media.seekTakes.get(video) ?? 0);
      }
      state.seeking = false;
      queue(video, () => fire(video, "seeked")); // a newer one may begin before this
      setReadyState(video, 4);
    });
  }

  const reads = (read) => ({ configurable: true, get() { return read(stateOf(this)); } });
  const methods = {
    load() {
      media.calls.push(["load", this]);
      const state = stateOf(this);
      state.loads += 1;
      settlePromises(state, "AbortError");
      const isNew = state.networkState === EMPTY;
      if (!isNew) queue(this, () => fire(this, "emptied"));
      Object.assign(state, {
        readyState: 0, currentSrc: "", error: null, duration: NaN, width: 0, reach: null, time: 0,
        seeking: false, paused: true, mayStartItself: true,
      });
      this.playbackRate = this.defaultPlaybackRate;
      trySource(this, this.firstElementChild);
    },
    play() {
      media.calls.push(["play", this]);
      const state = stateOf(this);
      if (media.startError) return Promise.reject(media.startError);
      if (state.paused && media.refusesStart(this)) {
        return Promise.reject(new window.DOMException("blocked", "NotAllowedError"));
      }
      state.mayStartItself = false;
      return new Promise((resolve, reject) => {
        state.promises.push({ resolve, reject });
        if (isEnded(state)) seek(this, 0);
        const wasPaused = state.paused;
        state.paused = false;
        queue(this, () => {
          if (wasPaused) fire(this, "play");
          if (state.readyState < 4 || state.error) return;
          fire(this, "playing");
          settlePromises(state);
        });
      });
    },
    pause() {
      media.calls.push(["pause", this]);
      const state = stateOf(this);
      state.mayStartItself = false;
      if (state.paused) return;
      state.paused = true;
      queue(this, () => fire(this, "pause"));
      settlePromises(state, "AbortError");
    },
  };
  const properties = {
    networkState: reads((state) => state.networkState),
    readyState: reads((state) => state.readyState),
    currentSrc: reads((state) => state.currentSrc),
    error: reads((state) => state.error),
    duration: reads((state) => state.duration),
    paused: reads((state) => state.paused),
    seeking: reads((state) => state.seeking),
    ended: reads(isEnded),
    seekable: reads(({ reach }) => ({ length: reach === null ? 0 : 1, start: () => 0, end: () => reach })),
    currentTime: {
      ...reads((state) => state.time),
      set(time) {
        media.calls.push(["seek", this]);
        seek(this, time);
      },
    },
    playbackRate: {
      ...reads((state) => state.rate),
      set(rate) {
        if (stateOf(this).rate === rate) return;
        media.calls.push(["speed", this]);
        stateOf(this).rate = rate;
        queue(this, () => fire(this, "ratechange"));
      },
    },
  };

  const saved = Object.getOwnPropertyDescriptors(HTMLMediaElement.prototype);
  const { setInterval, clearInterval } = window;
  for (const [name, value] of Object.entries(methods)) {
    properties[name] = { configurable: true, writable: true, value };
  }
  Object.defineProperties(HTMLMediaElement.prototype, properties);
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", reads((state) => state.width));
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", reads((state) => state.width));
  window.setInterval = (run, delay) => {
    const timer = { run, delay };
    timers.add(timer);
    return timer;
  };
  window.clearInterval = (timer) => timers.delete(timer);

  async function settle() {
    do {
      await act(async () => {
        while (tasks.length > 0) {
          const { video, run, loads } = tasks.shift();
          if (loads === stateOf(video).loads) run();
          await null; // promises settle between tasks
        }
      });
    } while (tasks.length > 0);
  }

  return Object.assign(media, {
    settle,
    hold: (url) => void waiting.set(url, () => {}),
    letGo(url) {
      const receive = waiting.get(url);
      waiting.delete(url);
      receive();
      return settle();
    },
    // Playing on, without any event.
    advance,
    // Below 3 it buffers, although it still counts as playing.
    setReadyState(video, readyState) {
      setReadyState(video, readyState);
      return settle();
    },
    finish(video) {
      const state = stateOf(video);
      state.time = state.duration;
      queue(video, () => {
        state.paused = true;
        fire(video, "pause");
        fire(video, "ended");
      });
      return settle();
    },
    // The data turns out to be broken halfway, or with code 2 the connection is lost.
    breakDown(video, code = 3) {
      stateOf(video).error = { code };
      queue(video, () => fire(video, "error"));
      return settle();
    },
    // The owner uses the video's own controls, which are always allowed to start it.
    byOwner(action) {
      const { refusesStart } = media;
      media.refusesStart = () => false;
      action()?.catch?.(() => {}); // the controls have nobody waiting for play()
      media.refusesStart = refusesStart;
    },
    async second() {
      for (const { run } of [...timers]) run();
      await settle();
    },
    restore() {
      Object.defineProperties(HTMLMediaElement.prototype, saved);
      delete HTMLMediaElement.prototype.error;
      delete HTMLVideoElement.prototype.videoWidth;
      delete HTMLVideoElement.prototype.videoHeight;
      Object.assign(window, { setInterval, clearInterval });
    },
  });
}

// --- The view ---

const address = (id, end = "") => `http://stash.test/scene/${id}/stream${end}`;
const streams = (id) => [
  { url: address(id), mime_type: "video/mp4", label: "Direct stream" },
  { url: address(id, ".mp4?resolution=ORIGINAL"), mime_type: "video/mp4", label: "MP4" },
  { url: address(id, ".webm?resolution=ORIGINAL"), mime_type: "video/webm", label: "WEBM" },
  { url: address(id, ".m3u8"), mime_type: "application/vnd.apple.mpegurl", label: "HLS" },
  { url: address(id, ".mpd"), mime_type: "application/dash+xml", label: "DASH" },
];
const playable = (id) => streams(id).slice(0, 3).map(({ url }) => url);
const scene = (id, overrides) => makeScene(id, { sceneStreams: streams(id), ...overrides });

// The set of three is the largest, so it comes first.
const groups = () => [[scene("41"), scene("42"), scene("43")], [scene("44"), scene("45")]];

async function openView(t, { id = "41", files = {}, held, ...options } = {}) {
  const stash = createFakeStash({ groups: groups(), ...options });
  const media = installMedia(stash);
  t.after(async () => {
    await stash.cleanup();
    media.restore();
    assert.equal(media.timers.size, 0, "a timer is left running");
  });
  Object.assign(media.files, files);
  if (held) media.hold(held);
  await stash.render();
  await stash.click(stash.thumbnail(id));
  return { stash, media };
}

const label = (element) => element.getAttribute("aria-label") ?? element.textContent;
const button = (scope, name) =>
  [...scope.querySelectorAll("button")].find((element) => label(element) === name);

const view = (stash) => stash.views()[0];
const card = (stash, id) => stash.document.querySelector(`.dr-copy a[href$="/scenes/${id}"]`).closest(".dr-copy");
const videoOf = (stash, id) => card(stash, id).querySelector("video");
const videos = (stash) => [...stash.document.querySelectorAll("video")];
const buttonStarting = (scope, start) =>
  [...scope.querySelectorAll("button")].find((element) => label(element).startsWith(start));
const playButton = (stash, id) => buttonStarting(card(stash, id), "Play copy ");
const backButton = (stash, id) => buttonStarting(card(stash, id), "Back to screencaps of ");
const playAllButton = (stash) => button(view(stash), "Play all copies");
const stopAllButton = (stash) => button(view(stash), "Stop all copies");

async function click({ stash, media }, target) {
  await stash.click(target);
  await media.settle();
}
const play = (page, id) => click(page, playButton(page.stash, id));
const goBack = (page, id) => click(page, backButton(page.stash, id));
const playAll = (page) => click(page, playAllButton(page.stash));
const stopAll = (page) => click(page, stopAllButton(page.stash));

// Opens the view with all three copies linked and playing, and forgets the calls so far.
async function openLinked(t, options) {
  const page = await openView(t, options);
  await playAll(page);
  page.media.calls.length = 0;
  return { ...page, linked: ["41", "42", "43"].map((id) => videoOf(page.stash, id)) };
}

async function owner(media, action) {
  media.byOwner(action);
  await media.settle();
}

const sources = (video) => [...video.children].map((source) => source.src);
const isPlaying = (video) => !video.paused;
const times = (list) => list.map((video) => video.currentTime);
const callsTo = ({ calls }, video) => calls.filter((call) => call[1] === video).map(([name]) => name);
// Never the elements themselves: printing them in a failure takes minutes.
const names = ({ calls }) => calls.map(([name]) => name);
// load() without sources is what makes the browser drop the connection.
const isStopped = (video) =>
  video.paused && video.children.length === 0 && video.networkState === EMPTY;

const UNPLAYABLE = "This video cannot be played in this browser.";
const CONNECTION_LOST = "This video stopped because of a connection problem.";
const NOT_LOADED = "This video could not be loaded because of a connection problem.";
const NONE_PLAYABLE = "None of these videos can be played in this browser.";
const allUnusable = (...ids) =>
  Object.fromEntries(ids.flatMap(playable).map((url) => [url, { usable: false }]));
const shows = (element, text) => element.textContent.includes(text);

function assertScreencaps(stash, id) {
  assert.ok(!videoOf(stash, id), `${id} still has a video`);
  assert.equal(card(stash, id).querySelector("img").getAttribute("src"), makeScene(id).paths.sprite);
  assert.ok(playButton(stash, id));
  assert.ok(!backButton(stash, id));
}

// --- One copy ---

test("screencaps are shown first, with no video element", async (t) => {
  const { stash, media } = await openView(t);
  assert.equal(videos(stash).length, 0);
  for (const id of ["41", "42", "43"]) assertScreencaps(stash, id);
  assert.deepEqual(names(media), []);
});

test("play replaces only that copy's screencap, muted, with every playable stream in order", async (t) => {
  const page = await openView(t);
  const { stash } = page;
  await play(page, "42");
  const video = videoOf(stash, "42");
  assert.ok(!card(stash, "42").querySelector("img"));
  assert.ok(!playButton(stash, "42"));
  assert.ok(backButton(stash, "42"));
  assert.equal(shows(card(stash, "42"), "Back to screencaps"), true);
  assert.deepEqual(sources(video), playable("42"));
  assert.deepEqual([...video.children].map((source) => source.type), ["video/mp4", "video/mp4", "video/webm"]);
  assert.equal(video.muted, true);
  assert.equal(video.controls, true);
  assert.equal(video.autoplay || isPlaying(video), true);
  assert.ok(video.hasAttribute("playsinline"));
  assert.equal(video.getAttribute("aria-label"), "Video of copy B, Scene 42");
  assert.ok(isPlaying(video)); // the stand-in refuses to start a video with sound
  for (const id of ["41", "43"]) assertScreencaps(stash, id);
});

test("a stream without a type is offered without one", async (t) => {
  const sceneStreams = [{ url: address("41"), mime_type: null, label: null }];
  const page = await openView(t, { groups: [[scene("41", { sceneStreams }), scene("42")]] });
  await play(page, "41");
  assert.equal(videoOf(page.stash, "41").firstElementChild.hasAttribute("type"), false);
});

test("two copies can play at the same time", async (t) => {
  const page = await openView(t);
  await play(page, "41");
  await play(page, "43");
  assert.ok(isPlaying(videoOf(page.stash, "41")));
  assert.ok(isPlaying(videoOf(page.stash, "43")));
  assertScreencaps(page.stash, "42");
});

test("Back to screencaps stops the video and restores the image", async (t) => {
  const page = await openView(t);
  await play(page, "41");
  await play(page, "42");
  const video = videoOf(page.stash, "41");
  await goBack(page, "41");
  assert.ok(isStopped(video));
  assertScreencaps(page.stash, "41");
  assert.ok(isPlaying(videoOf(page.stash, "42")));
});

test("sound that the owner turned on stays on when the view is drawn again", async (t) => {
  const page = await openView(t);
  await play(page, "41");
  const video = videoOf(page.stash, "41");
  await owner(page.media, () => (video.muted = false));
  await play(page, "42");
  assert.ok(videoOf(page.stash, "41") === video);
  assert.equal(video.muted, false);
  assert.ok(isPlaying(video));
});

test("a start that the browser blocks leaves the video on screen, paused", async (t) => {
  const page = await openView(t);
  page.media.refusesStart = () => true;
  await play(page, "41");
  const video = videoOf(page.stash, "41");
  assert.ok(video.paused);
  assert.ok(video.controls);
  assert.ok(!shows(view(page.stash), UNPLAYABLE));
  await owner(page.media, () => video.play());
  assert.ok(isPlaying(video));
});

test("play is disabled until the set has been refreshed, and when there are no playable streams", async (t) => {
  const [, , , ...unplayable] = streams("42");
  const set = [scene("41"), scene("42", { sceneStreams: unplayable }), scene("43", { sceneStreams: [] })];
  const { stash } = await openView(t, { groups: [set, groups()[1]], id: "44" });
  stash.server.hold("FindScene");
  await stash.click(button(view(stash), "Previous"));
  const disabled = () => ["41", "42", "43"].map((id) => playButton(stash, id).disabled);
  assert.deepEqual(disabled(), [true, true, true]);
  await stash.release("FindScene");
  assert.deepEqual(disabled(), [false, true, true]);

  // On a second visit the streams are known, but the files may have changed.
  await stash.click(button(view(stash), "Next"));
  stash.server.hold("FindScene");
  await stash.click(button(view(stash), "Previous"));
  assert.deepEqual(disabled(), [true, true, true]);
  await stash.release("FindScene");
});

test("play stays disabled when the set could not be refreshed", async (t) => {
  const { stash } = await openView(t);
  const logged = t.mock.method(console, "error", () => {});
  stash.server.fail("FindScene");
  await stash.click(button(view(stash), "Next"));
  logged.mock.restore();
  assert.equal(playButton(stash, "44").disabled, true);
  assert.equal(playAllButton(stash).disabled, true);
});

// --- Sources that do not work ---

test("when no source plays, a message says so and Back to screencaps works", async (t) => {
  const page = await openView(t, { files: allUnusable("41") });
  const { stash } = page;
  await stash.click(playButton(stash, "41"));
  const video = videoOf(stash, "41");
  assert.ok(!shows(card(stash, "41"), UNPLAYABLE));
  await page.media.settle(); // an error on each source, the last one included
  assert.ok(shows(card(stash, "41").querySelector('[role="alert"]'), UNPLAYABLE));
  assert.ok(isStopped(video));
  assert.ok(!shows(card(stash, "42"), UNPLAYABLE));
  assert.ok(!shows(view(stash), NONE_PLAYABLE)); // only one was tried
  await goBack(page, "41");
  assertScreencaps(stash, "41");
  assert.ok(!shows(view(stash), UNPLAYABLE));
});

test("an unusable source is skipped by the browser and is not a failure", async (t) => {
  const [first, second] = playable("41");
  const page = await openView(t, { files: { [first]: { usable: false } } });
  await play(page, "41");
  const video = videoOf(page.stash, "41");
  assert.equal(video.currentSrc, second);
  assert.ok(isPlaying(video));
  assert.ok(!shows(view(page.stash), UNPLAYABLE));
});

test("a source that breaks while playing is followed by the next, from the same point and at the same speed", async (t) => {
  const page = await openView(t);
  const { stash, media } = page;
  const [first, second, third] = playable("41");
  await play(page, "41");
  const video = videoOf(stash, "41");
  assert.equal(video.currentSrc, first);
  await owner(media, () => (video.playbackRate = 1.5));
  media.advance(video, 12);
  await media.breakDown(video);
  assert.deepEqual([video.currentSrc, video.currentTime, video.playbackRate], [second, 12, 1.5]);
  assert.ok(isPlaying(video));
  await owner(media, () => video.pause());
  await media.breakDown(video, 4); // of a kind that the browser does not know after all
  assert.deepEqual([video.currentSrc, video.currentTime], [third, 12]);
  assert.ok(video.paused, "a paused video must not start by itself");
  await media.breakDown(video);
  assert.ok(shows(card(stash, "41"), UNPLAYABLE));
  assert.ok(isStopped(video));
});

test("when the next source cannot be moved within, it plays from its start", async (t) => {
  const page = await openView(t, { files: { [playable("41")[1]]: { seekable: false } } });
  await play(page, "41");
  const video = videoOf(page.stash, "41");
  page.media.advance(video, 12);
  await page.media.breakDown(video);
  assert.equal(video.currentTime, 0);
  assert.ok(isPlaying(video));
});

test("a source with sound but no picture is passed over, and the point is not lost", async (t) => {
  const [first, second, third] = playable("41");
  const page = await openView(t, { files: { [second]: { picture: false } } });
  await play(page, "41");
  const video = videoOf(page.stash, "41");
  assert.equal(video.currentSrc, first);
  page.media.advance(video, 12);
  await page.media.breakDown(video);
  assert.deepEqual([video.currentSrc, video.currentTime], [third, 12]);
  assert.ok(isPlaying(video));
});

test("a lost connection keeps the source, says so, and Play goes on from there", async (t) => {
  const page = await openView(t);
  const { stash, media } = page;
  await play(page, "41");
  const video = videoOf(stash, "41");
  media.advance(video, 12);
  await media.breakDown(video, 2);
  assert.ok(shows(card(stash, "41").querySelector('[role="alert"]'), CONNECTION_LOST));
  assert.ok(videoOf(stash, "41") === video);
  assert.equal(video.currentSrc, playable("41")[0]);
  assert.ok(video.paused); // so that its controls offer Play

  await owner(media, () => video.play());
  assert.deepEqual([video.currentSrc, video.currentTime], [playable("41")[0], 12]);
  assert.ok(isPlaying(video));
  assert.ok(!shows(view(stash), CONNECTION_LOST));

  await media.breakDown(video, 2);
  await goBack(page, "41");
  assert.ok(isStopped(video));
  assertScreencaps(stash, "41");
});

test("when Play after a lost connection fails too, the browser is not blamed", async (t) => {
  const page = await openView(t);
  const { stash, media } = page;
  await play(page, "41");
  const video = videoOf(stash, "41");
  await media.breakDown(video, 2);
  Object.assign(media.files, allUnusable("41"));
  await owner(media, () => video.play());
  assert.ok(shows(card(stash, "41"), NOT_LOADED));
  assert.ok(!shows(card(stash, "41"), UNPLAYABLE));
  await goBack(page, "41");
  assertScreencaps(stash, "41");
});

test("a refused start is logged, unless it was blocked or cut short", async (t) => {
  const page = await openView(t);
  const { stash, media } = page;
  const logged = t.mock.method(console, "error", () => {});
  const { DOMException } = stash.window;
  for (const name of ["NotAllowedError", "AbortError", "NotSupportedError"]) {
    media.startError = new DOMException(name, name);
    await playAll(page);
    await stopAll(page);
  }
  const names = logged.mock.calls.map(({ arguments: [text, error] }) => [text, error.name]);
  logged.mock.restore();
  assert.deepEqual(names, Array(3).fill(["Duplicate Review could not start a video:", "NotSupportedError"]));
});

// --- When videos stop ---

const stops = {
  "going to the next set": ({ stash }) => stash.click(button(view(stash), "Next")),
  "an arrow key": ({ stash }) => stash.press(view(stash), "ArrowRight"),
  "closing the view": ({ stash }) => stash.click(button(view(stash), "Close")),
  Escape: ({ stash }) => stash.press(view(stash), "Escape"),
  "leaving the page": ({ stash }) => stash.navigate("/scenes"),
};
for (const [name, act] of Object.entries(stops)) {
  test(`${name} stops all videos, linked or not`, async (t) => {
    const page = await openLinked(t);
    const { stash, media, linked } = page;
    await goBack(page, "43");
    await play(page, "43");
    const all = [...linked, videoOf(stash, "43")];
    await act(page);
    assert.deepEqual(all.map(isStopped), [true, true, true, true]);
    assert.equal(media.timers.size, 0);
    await media.settle();
    assert.equal(videos(stash).length, 0);
  });
}

test("moving to another set stops all videos and shows screencaps", async (t) => {
  const page = await openView(t);
  const { stash } = page;
  await play(page, "41");
  await click(page, button(view(stash), "Next"));
  for (const id of ["44", "45"]) assertScreencaps(stash, id);
  await click(page, button(view(stash), "Previous"));
  for (const id of ["41", "42", "43"]) assertScreencaps(stash, id);
});

test("a copy that is also in the next set does not go on playing there", async (t) => {
  const shared = scene("41");
  const page = await openView(t, { groups: [[shared, scene("42"), scene("43")], [shared, scene("45")]] });
  await play(page, "41");
  const video = videoOf(page.stash, "41");
  page.media.calls.length = 0;
  await click(page, button(view(page.stash), "Next"));
  assert.ok(isStopped(video));
  assertScreencaps(page.stash, "41");
  assert.ok(page.media.calls.every((call) => call[1] === video)); // no video was even begun
});

test("trying to move past the last set leaves the videos alone", async (t) => {
  const page = await openView(t, { groups: [[scene("41"), scene("42")]] });
  await play(page, "41");
  await page.stash.press(view(page.stash), "ArrowRight");
  assert.ok(isPlaying(videoOf(page.stash, "41")));
});

for (const [name, dialog] of [["Merge", "merge"], ["Delete", "delete"]]) {
  test(`${name} stops all videos before its first request`, async (t) => {
    const page = await openView(t);
    const { stash } = page;
    await playAll(page);
    await goBack(page, "43");
    await play(page, "43");
    const all = videos(stash);
    assert.equal(all.length, 3);
    const stoppedAtRequest = [];
    const { query } = stash.server;
    stash.server.query = (...args) => {
      stoppedAtRequest.push(all.every(isStopped));
      return query(...args);
    };
    await click(page, buttonStarting(card(stash, "42"), `${name} `));
    assert.ok(stoppedAtRequest.length > 0);
    assert.ok(stoppedAtRequest.every(Boolean), `${stoppedAtRequest}`);
    assert.ok(stash.dialogs[dialog].props);
    assert.equal(videos(stash).length, 0);
    for (const id of ["41", "42", "43"]) assert.equal(playButton(stash, id).disabled, true);
    assert.equal(playAllButton(stash).disabled, true);
  });
}

test("playing works again after an action, and leaves its message alone", async (t) => {
  const page = await openView(t);
  const { stash } = page;
  await stash.click(buttonStarting(card(stash, "41"), "Delete copy "));
  await stash.owner.deleteScenes();
  const text = 'Removed "Scene 41" from Stash.';
  assert.ok(shows(view(stash), text));
  await play(page, "42");
  assert.ok(isPlaying(videoOf(stash, "42")));
  await goBack(page, "42");
  await playAll(page);
  assert.deepEqual(videos(stash).map(isPlaying), [true, true]);
  await stopAll(page);
  assert.ok(shows(view(stash), text));
});

// --- Keys ---

test("arrow keys are left to the video when it has focus", async (t) => {
  const page = await openView(t);
  const { stash } = page;
  await play(page, "41");
  const video = videoOf(stash, "41");
  video.tabIndex = 0; // jsdom does not know that a video with controls can have the focus
  video.focus();
  for (const key of ["ArrowRight", "ArrowLeft", "ArrowUp", " ", "Escape"]) {
    const event = await stash.press(video, key);
    assert.equal(event.defaultPrevented, false, key);
    assert.ok(videoOf(stash, "41") === video, key);
  }
  await stash.press(view(stash), "ArrowRight");
  assert.ok(shows(view(stash), "Set 2 of 2"));
});

test("keys belong to the browser in full screen", async (t) => {
  const page = await openView(t);
  const { stash } = page;
  await play(page, "41");
  stash.document.fullscreenElement = videoOf(stash, "41"); // jsdom has no full screen
  t.after(() => delete stash.document.fullscreenElement);
  for (const key of ["Escape", "ArrowRight"]) {
    assert.equal((await stash.press(view(stash), key)).defaultPrevented, false);
    assert.ok(videoOf(stash, "41"), key);
  }
});

test("the arrow keys still move after a click on play", async (t) => {
  const page = await openView(t);
  const { stash } = page;
  playButton(stash, "41").focus();
  await play(page, "41"); // the button is gone, and the focus with it
  await stash.press(stash.document.activeElement, "ArrowRight");
  assert.ok(shows(view(stash), "Set 2 of 2"));
});

// --- Play all ---

const LOADING_TEXT = "Loading videos...";

test("Play all waits for every copy, then starts them together, muted", async (t) => {
  const page = await openView(t, { held: playable("42")[0] });
  const { stash, media } = page;
  await playAll(page);
  const all = videos(stash);
  assert.equal(all.length, 3);
  assert.deepEqual(all.map(isPlaying), [false, false, false]);
  assert.ok(shows(view(stash).querySelector(".dr-header"), LOADING_TEXT));
  assert.ok(stopAllButton(stash));
  // The owner may already use the controls of a copy that is there.
  await owner(media, () => all[0].play());
  media.advance(all[0], 5);
  assert.deepEqual(all.map(isPlaying), [true, false, false]);

  media.calls.length = 0;
  await media.letGo(playable("42")[0]);
  assert.deepEqual(all.map(isPlaying), [true, true, true]);
  assert.deepEqual(times(all), [0, 0, 0]);
  assert.deepEqual(all.map((video) => video.muted), [true, true, true]);
  assert.deepEqual(all.slice(1).map((video) => callsTo(media, video)), [["play"], ["play"]]);
  assert.ok(!shows(view(stash), LOADING_TEXT));
  assert.equal(stopAllButton(stash).textContent, "Stop all");
});

test("a copy that cannot play does not hold up the rest", async (t) => {
  const page = await openView(t, { files: allUnusable("41") });
  const { stash } = page;
  await playAll(page);
  assert.ok(shows(card(stash, "41"), UNPLAYABLE));
  assert.deepEqual(videos(stash).map(isPlaying), [true, true]);
  assert.ok(!shows(view(stash), NONE_PLAYABLE));
  assert.ok(stopAllButton(stash));
  for (const id of ["42", "43"]) await goBack(page, id);
  assert.ok(playAllButton(stash));
  assert.ok(!shows(view(stash), NONE_PLAYABLE)); // the others did play
});

test("a copy without playable streams keeps its screencaps during Play all", async (t) => {
  const page = await openView(t, { groups: [[scene("41"), scene("42", { sceneStreams: [] }), scene("43")]] });
  await playAll(page);
  assertScreencaps(page.stash, "42");
  assert.deepEqual(videos(page.stash).map(isPlaying), [true, true]);
});

test("a copy sent back to its screencaps while loading does not hold up the rest", async (t) => {
  const page = await openView(t, { held: playable("42")[0] });
  await playAll(page);
  await goBack(page, "42");
  assert.deepEqual(videos(page.stash).map(isPlaying), [true, true]);
  assert.ok(!shows(view(page.stash), LOADING_TEXT));
});

test("a copy that the owner played to its end while the others load starts with them", async (t) => {
  const page = await openView(t, { held: playable("42")[0] });
  const { stash, media } = page;
  await playAll(page);
  await owner(media, () => videoOf(stash, "41").play());
  await media.finish(videoOf(stash, "41"));
  await media.letGo(playable("42")[0]);
  assert.deepEqual(videos(stash).map(isPlaying), [true, true, true]);
  assert.deepEqual(times(videos(stash)), [0, 0, 0]);
});

test("a copy that cannot seek and was played while the others load is loaded again for the start", async (t) => {
  const [direct] = playable("41");
  const page = await openView(t, { held: playable("42")[0], files: { [direct]: { seekable: false } } });
  const { stash, media } = page;
  await playAll(page);
  const all = videos(stash);
  await owner(media, () => all[0].play());
  media.advance(all[0], 5);
  media.hold(direct);
  await media.letGo(playable("42")[0]);
  assert.deepEqual(all.map(isPlaying), [false, false, false]);
  assert.ok(shows(view(stash), LOADING_TEXT));
  await media.letGo(direct);
  assert.deepEqual(all.map(isPlaying), [true, true, true]);
  assert.deepEqual(times(all), [0, 0, 0]);
  assert.equal(all[0].currentSrc, direct);
});

test("a copy that broke while loading, and starts at 0 again, leads like any first copy", async (t) => {
  const [, second] = playable("41");
  const page = await openView(t, { held: playable("42")[0], files: { [second]: { seekable: false } } });
  const { stash, media } = page;
  await playAll(page);
  const all = videos(stash);
  await owner(media, () => all[0].play());
  media.advance(all[0], 5);
  await media.breakDown(all[0]); // its next source cannot go on at 5
  await media.letGo(playable("42")[0]);
  assert.deepEqual(times(all), [0, 0, 0]);
  media.advance(all[0], 5);
  await media.second();
  assert.deepEqual(times(all), [5, 5, 5]);
});

test("the start waits for a copy that the owner moved while the others load", async (t) => {
  const page = await openView(t, { held: playable("42")[0] });
  const { stash, media } = page;
  await playAll(page);
  const all = videos(stash);
  await media.setReadyState(all[0], 2);
  await media.letGo(playable("42")[0]);
  assert.deepEqual(all.map(isPlaying), [false, false, false]);
  await media.setReadyState(all[0], 4);
  assert.deepEqual(all.map(isPlaying), [true, true, true]);
});

test("the speed that the owner chose last while loading is used for all", async (t) => {
  const page = await openView(t, { held: playable("42")[0] });
  const { stash, media } = page;
  await playAll(page);
  const all = videos(stash);
  await owner(media, () => (all[0].playbackRate = 2));
  await owner(media, () => (all[2].playbackRate = 1.5));
  await media.breakDown(all[0]); // its next source starts at the normal speed
  await media.letGo(playable("42")[0]);
  assert.deepEqual(all.map((video) => video.playbackRate), [1.5, 1.5, 1.5]);
  assert.deepEqual(all.map(isPlaying), [true, true, true]);
});

test("when every copy fails, Play all ends and says so", async (t) => {
  const page = await openView(t, { files: allUnusable("41", "42", "43") });
  const { stash } = page;
  await playAll(page);
  assert.ok(shows(view(stash).querySelector('.dr-header [role="alert"]'), NONE_PLAYABLE));
  assert.ok(!shows(view(stash), LOADING_TEXT));
  assert.ok(playAllButton(stash));
  for (const id of ["41", "42", "43"]) await goBack(page, id);
  assert.ok(!shows(view(stash), NONE_PLAYABLE));
  for (const id of ["41", "42", "43"]) assertScreencaps(stash, id);
});

test("Stop all returns every copy to screencaps", async (t) => {
  const page = await openLinked(t);
  const { stash, media, linked } = page;
  await media.finish(linked[0]); // no longer linked
  await stopAll(page);
  assert.ok(linked.every(isStopped));
  for (const id of ["41", "42", "43"]) assertScreencaps(stash, id);
  assert.ok(playAllButton(stash));
});

test("Stop all works while the videos are loading", async (t) => {
  const page = await openView(t, { held: playable("42")[0] });
  const { stash, media } = page;
  await playAll(page);
  const all = videos(stash);
  await stopAll(page);
  assert.ok(all.every(isStopped));
  assert.ok(!shows(view(stash), LOADING_TEXT));
  await media.letGo(playable("42")[0]);
  for (const id of ["41", "42", "43"]) assertScreencaps(stash, id);
});

test("Play all is disabled until the set has been refreshed", async (t) => {
  const { stash } = await openView(t);
  stash.server.hold("FindScene");
  await stash.click(button(view(stash), "Next"));
  assert.equal(playAllButton(stash).disabled, true);
  await stash.release("FindScene");
  assert.equal(playAllButton(stash).disabled, false);
});

test("Play all is disabled when no copy can be played", async (t) => {
  const none = { sceneStreams: [] };
  const { stash } = await openView(t, { groups: [[scene("41", none), scene("42", none)]] });
  assert.equal(playAllButton(stash).disabled, true);
});

test("Play all restarts and links a copy that was playing on its own", async (t) => {
  const page = await openView(t);
  const { stash, media } = page;
  await play(page, "41");
  const alone = videoOf(stash, "41");
  media.advance(alone, 9);
  await playAll(page);
  assert.ok(isStopped(alone));
  assert.deepEqual(times(videos(stash)), [0, 0, 0]);
  assert.deepEqual(videos(stash).map(isPlaying), [true, true, true]);
  await owner(media, () => videoOf(stash, "41").pause());
  assert.deepEqual(videos(stash).map(isPlaying), [false, false, false]);
});

// --- Linked copies ---

test("pausing, playing, seeking or changing speed on one linked copy does the same on the others, once each", async (t) => {
  const { media, linked } = await openLinked(t);
  const changes = [
    ["pause", (video) => video.pause(), (video) => video.paused],
    ["seek", (video) => (video.currentTime = 20), (video) => video.currentTime === 20],
    ["speed", (video) => (video.playbackRate = 2), (video) => video.playbackRate === 2],
    ["play", (video) => video.play(), isPlaying],
    ["seek", (video) => (video.currentTime = 7), (video) => video.currentTime === 7], // while playing
  ];
  for (const [name, change, isChanged] of changes) {
    // Not the first copy, so that nothing depends on which one the owner uses.
    await owner(media, () => change(linked[1]));
    assert.deepEqual(linked.map(isChanged), [true, true, true], name);
    assert.deepEqual(linked.map((video) => callsTo(media, video)), [[name], [name], [name]]);
    media.calls.length = 0;
  }
});

test("quick changes before the browser reports them end as the owner left them", async (t) => {
  const { media, linked } = await openLinked(t);
  const [first, second, third] = linked;
  await owner(media, () => {
    first.pause();
    first.play();
  });
  assert.deepEqual(linked.map(isPlaying), [true, true, true]);
  await owner(media, () => {
    for (const time of [5, 10, 15]) first.currentTime = time;
  });
  assert.deepEqual(times(linked), [15, 15, 15]);

  // The owner goes on while the others are still answering the previous change.
  second.addEventListener("seeking", () => (first.currentTime = 25), { once: true });
  second.addEventListener("seeked", () => (first.currentTime = 28), { once: true });
  first.currentTime = 20;
  await media.settle();
  assert.deepEqual(times(linked), [28, 28, 28]);

  third.addEventListener("pause", () => void first.play(), { once: true });
  first.pause();
  await media.settle();
  assert.deepEqual(linked.map(isPlaying), [true, true, true]);
});

test("moving back to where a copy was sent earlier is still followed", async (t) => {
  const { media, linked } = await openLinked(t);
  await owner(media, () => (linked[0].currentTime = 10));
  linked.forEach((video) => media.advance(video, 15));
  await owner(media, () => (linked[1].currentTime = 10)); // was sent to 10 before
  assert.deepEqual(times(linked), [10, 10, 10]);
});

test("a small difference is left alone when seeking", async (t) => {
  const { media, linked } = await openLinked(t);
  await owner(media, () => (linked[0].currentTime = 0.2));
  assert.deepEqual(times(linked), [0.2, 0, 0]);
});

test("a copy that drifts more than 0.3 seconds is moved back, unless it cannot seek there", async (t) => {
  const { stash, media, linked } = await openLinked(t, { files: { [playable("43")[0]]: { seekable: false } } });
  assert.deepEqual([...media.timers].map(({ delay }) => delay), [1000]);
  media.advance(linked[0], 10);
  media.advance(linked[1], 9.8);
  media.advance(linked[2], 9);
  await media.second();
  assert.deepEqual(times(linked), [10, 9.8, 9]);
  media.advance(linked[1], -0.2);
  await media.second();
  assert.deepEqual(times(linked), [10, 10, 9]);
  assert.deepEqual(media.calls.map(([name, video]) => [name, linked.indexOf(video)]), [["seek", 1]]);
  assert.ok(videos(stash).every(isPlaying));
});

for (const [name, file] of [["cannot seek", { seekable: false }], ["is shorter", { duration: 10 }]]) {
  test(`a seek is not undone when the first copy cannot follow it, because it ${name}`, async (t) => {
    const page = await openLinked(t, { files: { [playable("41")[0]]: file } });
    const { media, linked } = page;
    linked.forEach((video) => media.advance(video, 2));
    await owner(media, () => (linked[1].currentTime = 20));
    assert.deepEqual(times(linked), [2, 20, 20]);
    await media.second();
    assert.deepEqual(times(linked), [2, 20, 20]);
    media.advance(linked[2], 4); // the copies that did follow keep in step
    await media.second();
    assert.deepEqual(times(linked), [2, 20, 20]);
    await goBack(page, "42"); // the lead goes, and the first copy still does not take over
    await media.second();
    assert.deepEqual(times([linked[0], linked[2]]), [2, 20]);
    assert.ok(isPlaying(linked[0]) && isPlaying(linked[2]));
  });
}

test("the copy that the owner last moved leads, and the first one when that copy is gone", async (t) => {
  const page = await openLinked(t);
  const { media, linked } = page;
  await owner(media, () => (linked[2].currentTime = 10));
  media.advance(linked[2], 5);
  await media.second();
  assert.deepEqual(times(linked), [15, 15, 15]);
  await goBack(page, "43");
  media.advance(linked[1], 5);
  await media.second();
  assert.deepEqual(times(linked.slice(0, 2)), [15, 15]);
});

const seeksOf = (media, video) => callsTo(media, video).filter((name) => name === "seek").length;

test("a copy that keeps landing behind is moved at most twice, until the owner plays or seeks", async (t) => {
  const { media, linked } = await openLinked(t);
  const [first, second, third] = linked;
  let delay = 1;
  // Every seek takes longer than the one before, so that aiming ahead does not help.
  const slowSeconds = async (count) => {
    for (let i = 0; i < count; i += 1) {
      media.seekTakes.set(second, (delay += 1));
      await media.second();
    }
  };
  linked.slice(1).forEach((video) => media.advance(video, 1));
  media.advance(first, 1);
  media.advance(second, -0.5);
  await slowSeconds(4);
  assert.equal(seeksOf(media, second), 2);
  assert.equal(seeksOf(media, first) + seeksOf(media, third), 0);
  assert.ok(linked.every(isPlaying));

  media.calls.length = 0;
  await owner(media, () => first.pause());
  await owner(media, () => first.play());
  await slowSeconds(3);
  assert.equal(seeksOf(media, second), 2);

  media.calls.length = 0;
  delay = 0.5;
  media.seekTakes.set(second, delay);
  await owner(media, () => (first.currentTime = 1));
  assert.equal(seeksOf(media, second), 1); // follows the owner
  await slowSeconds(3);
  assert.equal(seeksOf(media, second), 3);
});

test("the second move aims ahead, and a copy back in step may be moved again later", async (t) => {
  const { media, linked } = await openLinked(t);
  const [first, second, third] = linked;
  media.seekTakes.set(second, 1);
  for (let round = 1; round <= 2; round += 1) {
    media.calls.length = 0;
    media.advance(first, 5);
    media.advance(third, 5);
    await media.second();
    assert.equal(first.currentTime - second.currentTime, 1); // landed behind
    await media.second();
    assert.equal(first.currentTime - second.currentTime, 0);
    await media.second();
    assert.equal(seeksOf(media, second), 2);
  }
});

test("a move does not aim past what a copy can reach", async (t) => {
  const { media, linked } = await openLinked(t);
  const [first, second, third] = linked;
  media.advance(first, 28.5);
  media.advance(third, 28.5);
  media.seekTakes.set(second, 1);
  await media.second();
  assert.deepEqual(times(linked), [29.5, 28.5, 29.5]);
  media.seekTakes.clear();
  await media.second(); // 30.5 is past the end
  assert.deepEqual(times(linked), [29.5, 29.5, 29.5]);
});

test("a buffering copy is neither moved nor followed", async (t) => {
  const { media, linked } = await openLinked(t);
  linked.slice(1).forEach((video) => media.advance(video, 5));
  await media.setReadyState(linked[0], 2); // the lead
  await media.second();
  assert.deepEqual(times(linked), [0, 5, 5]);
  await media.setReadyState(linked[1], 2);
  await media.setReadyState(linked[0], 4);
  await media.second();
  assert.deepEqual(times(linked), [0, 5, 0]);
  await media.setReadyState(linked[1], 3);
  await media.second();
  assert.deepEqual(times(linked), [0, 0, 0]);
  assert.ok(linked.every(isPlaying));
});

test("the check for drift runs only while linked copies play", async (t) => {
  const page = await openLinked(t);
  const { media, linked } = page;
  assert.equal(media.timers.size, 1);
  await owner(media, () => linked[2].pause());
  assert.equal(media.timers.size, 0);
  await owner(media, () => linked[2].play());
  assert.equal(media.timers.size, 1);
  await media.finish(linked[0]);
  await media.finish(linked[1]);
  assert.equal(media.timers.size, 1);
  await media.finish(linked[2]);
  assert.equal(media.timers.size, 0);
  assert.ok(playAllButton(page.stash)); // to start again
});

test("a copy that is still on its way to a point is not moved again, nor followed", async (t) => {
  const { media, linked } = await openLinked(t);
  linked.forEach((video) => media.advance(video, 10));
  linked[1].currentTime = 3; // its events have not come yet
  media.calls.length = 0;
  for (const { run } of [...media.timers]) run();
  assert.deepEqual(names(media), []);
  await media.settle();
  linked[0].currentTime = 20;
  media.calls.length = 0;
  for (const { run } of [...media.timers]) run();
  assert.deepEqual(names(media), []);
});

test("a copy that has just reached its end does not take the others there", async (t) => {
  const { media, linked } = await openLinked(t, { files: { [playable("41")[0]]: { duration: 10 } } });
  media.advance(linked[0], 10);
  media.advance(linked[1], 9);
  await media.second();
  assert.deepEqual(times(linked), [10, 9, 0]);
});

test("volume is not linked, and copies started on their own are not linked", async (t) => {
  const page = await openLinked(t);
  const { stash, media, linked } = page;
  await owner(media, () => {
    linked[0].muted = false;
    linked[0].volume = 0.4;
  });
  assert.deepEqual(linked.map((video) => [video.muted, video.volume]), [[false, 0.4], [true, 1], [true, 1]]);

  await goBack(page, "43");
  await play(page, "43");
  const alone = videoOf(stash, "43");
  await owner(media, () => linked[0].pause());
  assert.deepEqual([linked[1].paused, alone.paused], [true, false]);
  await owner(media, () => (alone.currentTime = 12));
  await owner(media, () => (alone.playbackRate = 2));
  await owner(media, () => alone.pause());
  await owner(media, () => alone.play());
  assert.deepEqual([linked[0], linked[1]].map((video) => [video.currentTime, video.playbackRate, video.paused]), [
    [0, 1, true],
    [0, 1, true],
  ]);
});

test("two copies started one by one do not follow each other", async (t) => {
  const page = await openView(t);
  await play(page, "41");
  await play(page, "42");
  await owner(page.media, () => videoOf(page.stash, "41").pause());
  assert.ok(isPlaying(videoOf(page.stash, "42")));
  assert.equal(page.media.timers.size, 0);
});

test("a copy that ends or goes back to screencaps leaves the others playing", async (t) => {
  const page = await openLinked(t, { files: { [playable("41")[0]]: { duration: 10 } } });
  const { stash, media, linked } = page;
  const [short, second, third] = linked;
  linked.forEach((video) => media.advance(video, 10));
  await media.finish(short); // with a pause just before the end
  assert.deepEqual(linked.map(isPlaying), [false, true, true]);
  assert.deepEqual(callsTo(media, short), []);
  assert.ok(videoOf(stash, "41") === short);
  assert.equal(short.autoplay, false);

  await owner(media, () => (second.currentTime = 20));
  await owner(media, () => second.pause());
  await owner(media, () => second.play());
  assert.deepEqual(times(linked), [10, 20, 20]);
  assert.ok(short.paused);
  await owner(media, () => short.play()); // again, on its own
  assert.deepEqual(times(linked), [0, 20, 20]);

  await goBack(page, "42");
  assertScreencaps(stash, "42");
  assert.ok(isPlaying(third));
  assert.ok(stopAllButton(stash));
});

test("a copy that is at its end is not started again by the others", async (t) => {
  const { media, linked } = await openLinked(t);
  await owner(media, () => linked[1].pause());
  media.advance(linked[0], 30); // ended, but not reported yet
  await owner(media, () => linked[1].play());
  assert.deepEqual(times(linked), [30, 0, 0]);
  assert.ok(linked[0].paused);
});

test("moving past the end of a shorter copy leaves that copy where it is, and linked", async (t) => {
  const { media, linked } = await openLinked(t, { files: { [playable("41")[0]]: { duration: 10 } } });
  await owner(media, () => (linked[1].currentTime = 20));
  assert.deepEqual(times(linked), [0, 20, 20]);
  await owner(media, () => (linked[1].currentTime = 5));
  assert.deepEqual(times(linked), [5, 5, 5]);
});

test("a linked copy that breaks goes on with its next source without disturbing the others", async (t) => {
  const { stash, media, linked } = await openLinked(t);
  await owner(media, () => (linked[1].playbackRate = 1.5));
  linked.forEach((video) => media.advance(video, 10));
  media.calls.length = 0;
  const next = playable("41")[1];
  media.hold(next);
  await media.breakDown(linked[0]);
  await media.second(); // the first copy has nothing yet, so there is no point to go by
  assert.deepEqual(times(linked.slice(1)), [10, 10]);
  await media.letGo(next);
  assert.deepEqual(linked.map((video) => [video.currentTime, video.playbackRate, video.paused]), [
    [10, 1.5, false],
    [10, 1.5, false],
    [10, 1.5, false],
  ]);
  assert.deepEqual(linked.slice(1).flatMap((video) => callsTo(media, video)), []);
  await owner(media, () => linked[0].pause()); // still linked
  assert.ok(linked.every((video) => video.paused));
  assert.ok(stopAllButton(stash));
});

test("a linked copy that cannot go on at its point does not take the others back", async (t) => {
  const { media, linked } = await openLinked(t, { files: { [playable("41")[1]]: { seekable: false } } });
  linked.forEach((video) => media.advance(video, 10));
  await media.breakDown(linked[0]);
  await media.second();
  assert.deepEqual(times(linked), [0, 10, 10]);
  assert.ok(linked.every(isPlaying));
});

test("a copy whose next source is still loading joins the others where the owner went", async (t) => {
  const { media, linked } = await openLinked(t);
  linked.forEach((video) => media.advance(video, 10));
  const next = playable("41")[1];
  media.hold(next);
  await media.breakDown(linked[0]);
  await owner(media, () => (linked[1].currentTime = 20));
  await media.letGo(next);
  assert.deepEqual(times(linked), [20, 20, 20]);
});

test("a linked copy that loses its connection leaves the others playing", async (t) => {
  const page = await openLinked(t);
  const { stash, media, linked } = page;
  linked.forEach((video) => media.advance(video, 10));
  await media.breakDown(linked[0], 2);
  assert.ok(shows(card(stash, "41"), CONNECTION_LOST));
  assert.deepEqual(linked.map(isPlaying), [false, true, true]);
  await owner(media, () => linked[1].pause());
  await owner(media, () => linked[0].play()); // on its own from now on
  assert.deepEqual(linked.map(isPlaying), [true, false, false]);
  await stopAll(page);
  assert.ok(linked.every(isStopped));
});

test("a linked copy that fails for good leaves the others playing", async (t) => {
  const { stash, media, linked } = await openLinked(t);
  for (let i = 0; i < 3; i += 1) await media.breakDown(linked[0]);
  assert.ok(shows(card(stash, "41"), UNPLAYABLE));
  assert.deepEqual(linked.slice(1).map(isPlaying), [true, true]);
  await owner(media, () => linked[1].pause());
  assert.ok(linked[2].paused);
});

test("when the browser blocks the start of Play all, playing one copy plays them all", async (t) => {
  const page = await openView(t);
  const { stash, media } = page;
  media.refusesStart = () => true;
  await playAll(page);
  const all = videos(stash);
  assert.deepEqual(all.map(isPlaying), [false, false, false]);
  assert.ok(!shows(view(stash), UNPLAYABLE));
  assert.equal(media.timers.size, 0);
  media.refusesStart = () => false; // a click on a control gives permission
  await owner(media, () => all[1].play());
  assert.deepEqual(all.map(isPlaying), [true, true, true]);
});

test("a linked copy that alone is blocked does not hold the others back", async (t) => {
  const page = await openView(t);
  const { stash, media } = page;
  media.refusesStart = (video) => video === videoOf(stash, "41");
  await playAll(page);
  const all = videos(stash);
  assert.deepEqual(all.map(isPlaying), [false, true, true]);
  assert.equal(media.timers.size, 1);
  media.advance(all[1], 5);
  await media.second();
  assert.deepEqual(times(all), [0, 5, 5]); // the other two keep in step
  await owner(media, () => all[0].play()); // joins in
  assert.deepEqual(all.map(isPlaying), [true, true, true]);
});

// --- When the set is refreshed ---

// The view refreshes a set only when nothing plays, so this draws the player by itself.
test("new scene objects and addresses for the same copies leave their videos alone", async (t) => {
  const { stash, media } = await openView(t);
  const { React, ReactDOMClient } = stash.window.PluginApi;
  const { usePlayback, Video } = stash.window.DuplicateReviewPlayer;
  const h = React.createElement;
  let playback;
  function Page({ scenes }) {
    playback = usePlayback(0);
    return scenes.map(({ id }) => {
      const copy = playback.copy(id);
      return copy && h(Video, { key: `${id}-${copy.run}`, playback, copy, title: id });
    });
  }
  const container = stash.document.createElement("div");
  const root = ReactDOMClient.createRoot(container);
  const draw = async (scenes) => {
    await stash.act(() => root.render(h(Page, { scenes })));
    await media.settle();
  };
  const signed = (id, key) =>
    scene(id, { sceneStreams: streams(id).map((stream) => ({ ...stream, url: `${stream.url}#${key}` })) });

  const before = ["41", "42", "43"].map((id) => signed(id, "a"));
  await draw(before);
  await stash.act(() => playback.playAll(before));
  await media.settle();
  const all = [...container.querySelectorAll("video")];
  const addresses = all.map(sources);
  media.calls.length = 0;
  await draw(["41", "42", "43"].map((id) => signed(id, "b")));
  assert.deepEqual(names(media), []);
  assert.deepEqual(all.map(sources), addresses);
  assert.ok(all.every((video, i) => isPlaying(video) && container.children[i] === video));

  await draw([signed("42", "c"), signed("43", "c")]); // one copy went
  assert.ok(isStopped(all[0]));
  assert.deepEqual(all.map(isPlaying), [false, true, true]);
  await owner(media, () => all[1].pause());
  assert.ok(all[2].paused);
  await stash.act(() => root.unmount());
  assert.ok(all.every(isStopped));
});
