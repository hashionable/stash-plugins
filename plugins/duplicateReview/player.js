// Plays copies' videos in the place of their screencaps: one by one, or linked by "Play
// all", which keeps them at the same point.
(function () {
  "use strict";

  const core = window.DuplicateReviewCore;

  const MAX_APART = 0.3; // seconds
  const CHECK_INTERVAL = 1000; // milliseconds
  const MAX_MOVES = 2; // in a row, that did not help

  // From MediaError: the source is broken or of a kind that the browser does not know.
  const UNUSABLE = [3, 4];

  // Without its sources and a load(), the browser would keep the connection open, and Stash
  // would go on converting. This is the only way a video is stopped.
  function stopVideo(video) {
    video.pause();
    video.replaceChildren();
    video.load();
  }

  // A stream that Stash converts while it plays often cannot be moved within.
  function canSeekTo(video, time) {
    const { seekable } = video;
    for (let i = 0; i < seekable.length; i += 1) {
      if (seekable.start(i) <= time && time <= seekable.end(i)) return true;
    }
    return false;
  }

  function createSource({ url, mime_type: type }) {
    const source = document.createElement("source");
    source.src = url;
    if (type) source.type = type;
    return source;
  }

  /**
   * The videos of one set. onChange() is called after every change to what is on screen.
   * A copy is in `copies` from its start until it goes back to screencaps:
   * run: another number for every start, so that each gets a new element. streams: as they
   * were at the start, so a refresh of the set cannot disturb a playing video. isLinked.
   * hasFailed: no source works. hasLostConnection: until it can play again. video: the
   * element, null when it is not there or stopped. isReady: a source works. sentTo: where
   * this file is moving it. resumeAt: where to go on once a new load has begun to arrive,
   * null at any other time. isLeftBehind: it could not go where the others are. moves: how
   * often in a row it was moved into step without success.
   */
  function createPlayback(onChange) {
    const copies = new Map(); // by scene ID
    let runs = 0;
    let message = null;
    // While copies are linked: { hasStarted, isPaused, rate, timer, soughtIn }. isPaused and
    // rate are what all linked copies should have. A copy that reports the same has only done
    // as it was told; one that reports something else was changed by the owner. Events come
    // late, so the copy itself is looked at, never the kind of event. soughtIn is the copy
    // that the owner last moved to another point.
    let link = null;

    const linkedCopies = () => [...copies.values()].filter((copy) => copy.isLinked);
    const isFollowed = (copy) => copy.isLinked && link.hasStarted;
    const canPlayOn = ({ isReady, video }) => isReady && video.readyState >= 3; // not buffering

    // --- Moving a video, and telling this apart from the owner doing it ---

    function sendTo(copy, time) {
      copy.sentTo = time;
      copy.video.currentTime = time;
    }

    // Gives false when the copy cannot get there.
    function bringTo(copy, time) {
      if (Math.abs(copy.video.currentTime - time) <= MAX_APART) return true;
      if (!canSeekTo(copy.video, time)) return false;
      sendTo(copy, time);
      return true;
    }

    function handleSeeking(copy) {
      const { currentTime } = copy.video;
      const isOurs = copy.sentTo !== null && Math.abs(currentTime - copy.sentTo) <= MAX_APART;
      if (isOurs || !isFollowed(copy)) return;
      link.soughtIn = copy;
      for (const other of linkedCopies()) {
        other.moves = 0;
        if (other.resumeAt === null) other.isLeftBehind = !bringTo(other, currentTime);
        else other.resumeAt = currentTime;
      }
    }

    function handleSeeked(copy) {
      if (!copy.video.seeking) copy.sentTo = null; // if not, a newer move is under way
    }

    // --- Playing, pausing and speed ---

    function setPaused(isPaused) {
      link.isPaused = isPaused;
      clearInterval(link.timer);
      if (isPaused) return;
      linkedCopies().forEach((copy) => (copy.moves = 0));
      link.timer = setInterval(checkDrift, CHECK_INTERVAL);
    }

    // The browser may refuse to start a video. It then stays on screen, paused. If that goes
    // for all of them, the link is paused too, so that playing one plays the others.
    function startVideo(video) {
      video.play().catch((error) => {
        // Cut short by a pause or a load(), or blocked by the browser.
        if (!["AbortError", "NotAllowedError"].includes(error.name)) {
          console.error("Duplicate Review could not start a video:", error);
        }
        if (!link?.hasStarted || link.isPaused) return;
        if (linkedCopies().every((copy) => copy.video.paused)) setPaused(true);
      });
    }

    function applyPaused() {
      for (const { video } of linkedCopies()) {
        if (video.ended || video.paused === link.isPaused) continue; // play() would start it over
        if (link.isPaused) video.pause();
        else startVideo(video);
      }
    }

    function handlePlayOrPause(copy) {
      const { video } = copy;
      if (!video.paused) {
        video.autoplay = false; // or the next source would start by itself
        if (copy.hasLostConnection && video.error) reload(copy, copy.resumeAt ?? video.currentTime);
      }
      // At the end of a video, the browser reports a pause first.
      if (!isFollowed(copy) || video.ended || video.paused === link.isPaused) return;
      setPaused(video.paused);
      applyPaused();
    }

    // Also while loading, so that the speed chosen last is the one that all start with.
    function handleRateChange(copy) {
      const { playbackRate } = copy.video;
      if (!copy.isLinked || playbackRate === link.rate) return;
      link.rate = playbackRate;
      for (const { video } of linkedCopies()) {
        if (video.playbackRate !== playbackRate) video.playbackRate = playbackRate;
      }
    }

    // --- Keeping linked copies in step ---

    // The copy that the others are compared with. Null when nobody can lead.
    function findLead(linked) {
      const able = linked.filter((copy) => !copy.isLeftBehind);
      return able.includes(link.soughtIn) ? link.soughtIn : (able[0] ?? null);
    }

    function checkDrift() {
      const isSteady = (copy) => canPlayOn(copy) && !copy.video.seeking && !copy.video.ended;
      const playing = linkedCopies().filter((copy) => !copy.video.paused); // some may be blocked
      const lead = findLead(playing);
      if (lead === null || !isSteady(lead)) return;
      for (const copy of playing) {
        if (copy !== lead && isSteady(copy)) bringIntoStep(copy, lead.video.currentTime);
      }
    }

    // The others play on while a copy seeks, so it can land behind them each time. Moving it
    // again and again would only make it stutter.
    function bringIntoStep(copy, time) {
      const { video } = copy;
      const behind = time - video.currentTime;
      if (Math.abs(behind) <= MAX_APART) {
        copy.moves = 0;
        return;
      }
      if (copy.moves === MAX_MOVES) return;
      const ahead = copy.moves > 0 ? Math.max(behind, 0) : 0; // what the last move fell short
      const goal = [time + ahead, time].find((candidate) => canSeekTo(video, candidate));
      if (goal === undefined) return;
      copy.moves += 1;
      sendTo(copy, goal);
    }

    // --- The link ---

    function startWhenReady() {
      const linked = linkedCopies();
      if (link.hasStarted || !linked.every(canPlayOn)) return;
      // The owner may have used a copy's controls while the others were loading.
      const away = linked.filter(({ video }) => video.currentTime !== 0);
      const stuck = away.filter(({ video }) => !canSeekTo(video, 0));
      if (stuck.length > 0) {
        for (const copy of stuck) {
          copy.video.pause();
          reload(copy, 0);
        }
        return; // until these can play again
      }
      link.hasStarted = true;
      linked.forEach((copy) => (copy.isLeftBehind = false));
      away.forEach((copy) => sendTo(copy, 0));
      setPaused(false);
      applyPaused();
      onChange();
    }

    function endLink() {
      clearInterval(link?.timer);
      link = null;
    }

    function leaveLink(copy) {
      if (!copy.isLinked) return;
      copy.isLinked = false;
      if (linkedCopies().length > 0) startWhenReady();
      else endLink();
    }

    // --- One copy, from its element's arrival to its stop ---

    function handleReady(copy) {
      copy.isReady = true;
      if (copy.isLinked) startWhenReady();
      if (!copy.hasLostConnection) return;
      copy.hasLostConnection = false;
      onChange();
    }

    function handleMetadata(copy) {
      const { video, resumeAt } = copy;
      // Some browsers play the sound of a video whose picture they do not know.
      if (video.videoWidth === 0 && video.videoHeight === 0) {
        tryNextSource(copy);
        return;
      }
      if (resumeAt === null) return;
      copy.resumeAt = null;
      copy.isLeftBehind = !bringTo(copy, resumeAt);
    }

    function handleError(copy) {
      if (UNUSABLE.includes(copy.video.error.code)) tryNextSource(copy);
      else loseConnection(copy);
    }

    // The source itself is fine. Pausing makes the video's controls offer Play, which loads
    // it again. It leaves the link, so that the pause does not reach the others.
    function loseConnection(copy) {
      copy.hasLostConnection = true;
      leaveLink(copy);
      copy.video.pause();
      onChange();
    }

    // For a source that seemed usable at first. The browser skips the others by itself.
    function tryNextSource(copy) {
      const { video } = copy;
      const sources = [...video.children];
      const current = sources.findIndex((source) => source.src === video.currentSrc);
      sources.slice(0, Math.max(current, 0) + 1).forEach((source) => source.remove());
      if (video.children.length === 0) {
        fail(copy);
        return;
      }
      reload(copy, copy.resumeAt ?? video.currentTime);
    }

    function reload(copy, resumeAt) {
      const { video } = copy;
      const { playbackRate, paused } = video;
      Object.assign(copy, { resumeAt, isReady: false, sentTo: null });
      video.load(); // which pauses, and goes back to the normal speed
      video.playbackRate = playbackRate;
      if (!paused) startVideo(video);
    }

    function attach(copy, video) {
      copy.video = video;
      copy.listeners = new AbortController();
      const { signal } = copy.listeners;
      const handlers = {
        loadedmetadata: handleMetadata,
        canplay: handleReady,
        error: handleError,
        play: handlePlayOrPause,
        pause: handlePlayOrPause,
        ratechange: handleRateChange,
        seeking: handleSeeking,
        seeked: handleSeeked,
        ended: leaveAtEnd,
      };
      for (const [type, handle] of Object.entries(handlers)) {
        video.addEventListener(type, () => handle(copy), { signal });
      }
      video.autoplay = !copy.isLinked; // linked copies wait for each other
      // Before the sources, because browsers do not start a video that has sound.
      video.defaultMuted = true;
      video.muted = true;
      const sources = copy.streams.map(createSource);
      // The browser tries them in order, and only the source itself hears that it is
      // unusable. After the last one, none is left.
      sources.at(-1).addEventListener("error", () => fail(copy), { signal });
      video.replaceChildren(...sources);
      video.load();
    }

    // The listeners go first, so that stopping one copy does not reach the others.
    function release(copy) {
      if (copy.video === null) return;
      copy.listeners.abort();
      stopVideo(copy.video);
      copy.video = null;
    }

    function fail(copy) {
      const wasLinked = copy.isLinked;
      release(copy);
      copy.hasFailed = true;
      leaveLink(copy);
      if (wasLinked && [...copies.values()].every(({ hasFailed }) => hasFailed)) {
        message = "None of these videos can be played in this browser.";
      }
      onChange();
    }

    function leaveAtEnd(copy) {
      if (!isFollowed(copy)) return; // before the start, it goes back to 0 with the others
      leaveLink(copy);
      onChange();
    }

    function remove(copy) {
      release(copy);
      copies.delete(copy.id);
      leaveLink(copy);
      onChange();
    }

    function add(scene, isLinked) {
      runs += 1;
      copies.set(scene.id, {
        id: scene.id,
        run: runs,
        streams: core.playableStreams(scene),
        isLinked,
        hasFailed: false,
        video: null,
        listeners: null,
        isReady: false,
        sentTo: null,
        resumeAt: null,
        isLeftBehind: false,
        moves: 0,
        hasLostConnection: false,
      });
    }

    function stopEverything() {
      copies.forEach(release);
      copies.clear();
      endLink();
      message = null;
    }

    return {
      copy: (id) => copies.get(id),
      // Null, "loading" or "playing"; the last also while the linked copies are paused.
      linkStatus: () => link && (link.hasStarted ? "playing" : "loading"),
      message: () => message,
      play(scene) {
        message = null;
        add(scene, false);
        onChange();
      },
      playAll(scenes) {
        stopEverything();
        const playable = scenes.filter((scene) => core.playableStreams(scene).length > 0);
        if (playable.length > 0) {
          link = { hasStarted: false, isPaused: true, rate: 1, timer: null, soughtIn: null };
        }
        playable.forEach((scene) => add(scene, true));
        onChange();
      },
      stop(copy) {
        message = null;
        remove(copy);
      },
      stopAll() {
        stopEverything();
        onChange();
      },
      attach,
      // When the element goes for another reason, such as a copy that is no longer in the set.
      detach: (copy) => copy.video !== null && remove(copy),
    };
  }

  // Every set starts with only screencaps, so a copy that is in two sets does not play on.
  function usePlayback(setIndex) {
    const { useLayoutEffect, useMemo, useReducer } = window.PluginApi.React;
    const [, redraw] = useReducer((count) => count + 1, 0);
    const playback = useMemo(() => createPlayback(redraw), [setIndex]);
    useLayoutEffect(() => () => playback.stopAll(), [playback]);
    return playback;
  }

  // Give it a key with copy.run. attach() sets what changes while the video is there, such
  // as its sources and its sound, so that drawing it again leaves that alone.
  function Video({ playback, copy, title }) {
    const { createElement, useLayoutEffect, useRef } = window.PluginApi.React;
    const videoRef = useRef(null);
    useLayoutEffect(() => {
      playback.attach(copy, videoRef.current);
      return () => playback.detach(copy);
    }, []);
    return createElement("video", {
      ref: videoRef,
      className: "dr-video",
      "aria-label": `Video of ${title}`,
      controls: true,
      playsInline: true,
      preload: "auto",
    });
  }

  window.DuplicateReviewPlayer = { usePlayback, Video };
})();
