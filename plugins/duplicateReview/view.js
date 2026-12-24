// The review view: one set at a time, over the whole window.
(function () {
  "use strict";

  const core = window.DuplicateReviewCore;
  const api = window.DuplicateReviewApi;
  const search = window.DuplicateReviewSearch;
  const { copyLetter } = window.DuplicateReviewCompare;
  const { useActions, SceneLink, sceneName } = window.DuplicateReviewActions;
  const { usePlayback, Video } = window.DuplicateReviewPlayer;
  const { Badge, Facts } = window.DuplicateReviewFacts;

  // PluginApi is read when drawing, so this file loads whatever Stash provides.
  function h(...args) {
    return window.PluginApi.React.createElement(...args);
  }

  // --- One copy ---

  const WIDE = "16 / 9"; // of most screencaps, until the picture's own shape is known

  // Stash gives a screencap address even when none was generated, so only a failed load
  // tells that it is missing.
  function useImage({ sprite, screenshot }) {
    const { useState } = window.PluginApi.React;
    const [failedUrls, setFailedUrls] = useState([]);
    const [ratio, setRatio] = useState(WIDE);
    const url = [sprite, screenshot].find((candidate) => candidate && !failedUrls.includes(candidate));
    return {
      url,
      isCover: Boolean(url) && url !== sprite,
      ratio,
      handleLoad({ currentTarget: { naturalWidth, naturalHeight } }) {
        if (naturalWidth > 0 && naturalHeight > 0) setRatio(String(naturalWidth / naturalHeight));
      },
      handleError: () => setFailedUrls((urls) => [...urls, url]),
    };
  }

  function Screencap({ image, name, canPlay, onPlay }) {
    return h(
      window.PluginApi.React.Fragment,
      null,
      image.url
        ? h("img", {
            key: image.url,
            className: "dr-image",
            src: image.url,
            alt: `${image.isCover ? "Cover" : "Screencaps"} of ${name}`,
            onLoad: image.handleLoad,
            onError: image.handleError,
          })
        : h("div", { className: "dr-no-image" }, "No image available"),
      h("button", {
        type: "button",
        className: "btn btn-secondary dr-play",
        "aria-label": `Play ${name}`,
        disabled: !canPlay,
        onClick: onPlay,
      })
    );
  }

  function PlayedVideo({ playback, played, name }) {
    if (played.hasFailed) {
      const text = played.hasLostConnection
        ? "This video could not be loaded because of a connection problem."
        : "This video cannot be played in this browser.";
      return h("div", { className: "dr-no-image", role: "alert" }, text);
    }
    return h(
      window.PluginApi.React.Fragment,
      null,
      h(Video, { key: played.run, playback, copy: played, title: name }),
      // Over the video, because it is too long for the strip.
      played.hasLostConnection &&
        h(
          "div",
          { className: "dr-over-video" },
          h(Note, { isError: true }, "This video stopped because of a connection problem. Press play to try again.")
        )
    );
  }

  // The picture or the video in its place with the title below it, and then a strip with the
  // buttons. What comes and goes is last in the strip, at its outer end, so that the buttons
  // never move.
  function Copy({ index, scene, playback, canPlay, canAct, onMerge, onDelete }) {
    const image = useImage(scene.paths);
    const title = sceneName(scene);
    const name = `copy ${copyLetter(index)}, ${title}`;
    const played = playback.copy(scene.id);
    // The text is the same at every copy; the label says which one it is.
    const action = (variant, text, label, onClick, tooltip) =>
      h(
        "button",
        {
          type: "button",
          className: `btn btn-${variant}`,
          "aria-label": label,
          title: tooltip,
          disabled: !canAct,
          onClick: () => onClick(scene),
        },
        text
      );
    return h(
      "article",
      { className: "dr-copy", "aria-label": `Copy ${copyLetter(index)}, ${title}` },
      h(
        "div",
        { className: "dr-pic", style: { "--dr-ratio": image.ratio } },
        h(
          "div",
          { className: "dr-frame" },
          played
            ? h(PlayedVideo, { playback, played, name })
            : h(Screencap, {
                image,
                name,
                canPlay: canPlay && core.playableStreams(scene).length > 0,
                onPlay: () => playback.play(scene),
              })
        ),
        h("div", { className: "dr-title", title }, h(SceneLink, { id: scene.id }, title))
      ),
      h(
        "div",
        { className: "dr-strip" },
        h(Badge, { index }),
        action("primary", "Merge", `Merge the other copies into ${name}`, onMerge, "Merge the other copies into this one"),
        action("danger", "Delete", `Delete ${name}`, onDelete),
        played &&
          h(
            "button",
            {
              type: "button",
              className: "btn btn-secondary dr-back",
              "aria-label": `Back to screencaps of ${name}`,
              onClick: () => playback.stop(played),
            },
            "Back to screencaps"
          ),
        !played &&
          image.isCover &&
          h("div", { className: "dr-cover-note" }, "No screencaps generated. Showing the cover.")
      )
    );
  }

  // --- The messages in the header ---

  const GAP = 4; // px, between an open message and the buttons of a copy

  // Where an open message can be: from the top of its place downwards, except where Merge and
  // Delete are in sight. With the pictures scrolled, that can be right below the header.
  function freeRooms(view, top) {
    const stage = view.querySelector(".dr-stage")?.getBoundingClientRect();
    const strips = [...view.querySelectorAll(".dr-strip")]
      .map((strip) => strip.getBoundingClientRect())
      .map((strip) => ({ top: Math.max(strip.top, stage.top), bottom: Math.min(strip.bottom, stage.bottom) }))
      .filter((strip) => strip.top < strip.bottom)
      .sort((a, b) => a.top - b.top);
    const rooms = [];
    let start = top;
    for (const strip of strips) {
      rooms.push({ top: start, height: strip.top - GAP - start });
      start = Math.max(start, strip.bottom + GAP);
    }
    return [...rooms, { top: start, height: window.innerHeight - GAP - start }];
  }

  // The first room that is large enough, or else the largest, where the text then scrolls.
  function placeOpenText(text) {
    const place = text.closest(".dr-messages").getBoundingClientRect();
    text.removeAttribute("style");
    text.style.left = `${place.left}px`;
    text.style.width = `${place.width}px`;
    const { height } = text.getBoundingClientRect();
    const rooms = freeRooms(text.closest(".dr-view"), place.top);
    const largest = rooms.reduce((a, b) => (b.height > a.height ? b : a));
    const room = rooms.find((each) => each.height >= height) ?? largest;
    text.style.top = `${room.top}px`;
    text.style.maxHeight = `${room.height}px`;
  }

  // Cut off where its place ends. It then opens in full while it has the focus, over what is
  // below it. Enter or a click opens it again after scrolling has closed it.
  function Message({ isError = false, className = "", children }) {
    const { React } = window.PluginApi;
    const ref = React.useRef(null);
    const [isCut, setIsCut] = React.useState(false);
    const [isOpen, setIsOpen] = React.useState(false);

    function measure() {
      const { scrollWidth, clientWidth, scrollHeight, clientHeight } = ref.current;
      setIsCut(scrollWidth > clientWidth + 1 || scrollHeight > clientHeight + 1);
    }

    // On every drawing, because the text and the room for it change.
    React.useLayoutEffect(() => {
      const text = ref.current;
      if (!isOpen) return measure();
      placeOpenText(text);
      return () => text.removeAttribute("style");
    });

    React.useEffect(() => {
      function handleResize() {
        setIsOpen(false);
        measure();
      }
      window.addEventListener("resize", handleResize);
      return () => window.removeEventListener("resize", handleResize);
    }, []);

    // The buttons of a copy could get below it.
    React.useEffect(() => {
      if (!isOpen) return;
      const handleScroll = ({ target }) => target !== ref.current && setIsOpen(false);
      document.addEventListener("scroll", handleScroll, true);
      return () => document.removeEventListener("scroll", handleScroll, true);
    }, [isOpen]);

    const open = () => isCut && setIsOpen(true);
    // Not yet when a link in it is pressed with the mouse: it would move away from under it.
    const handleFocus = ({ target, currentTarget }) =>
      (target === currentTarget || target.matches(":focus-visible")) && open();
    const whenCut = isCut && { tabIndex: 0, role: "group", "aria-label": "Whole message" };
    return h(
      "div",
      { className: `alert alert-${isError ? "danger" : "info"} ${className}`, role: isError ? "alert" : "status" },
      h(
        "div",
        {
          ref,
          className: `dr-text${isOpen ? " dr-text-open" : ""}`,
          ...whenCut,
          onFocus: handleFocus,
          onClick: open,
          onKeyDown: (event) => event.key === "Enter" && event.target === event.currentTarget && open(),
          onBlur: (event) => !event.currentTarget.contains(event.relatedTarget) && setIsOpen(false),
        },
        children
      )
    );
  }

  // --- The view ---

  const KEEPS_KEYS = "input, textarea, select, video, [contenteditable]";

  function Note({ isError = false, children }) {
    return isError
      ? h("div", { className: "alert alert-danger", role: "alert" }, children)
      : h("div", { className: "alert alert-info", role: "status" }, children);
  }

  /**
   * sceneIds: the scenes of the set to open. Its sets are those of the page's list at that
   * moment, on every page of it. giveFocusBack: called when the view is gone.
   */
  function ReviewView({ sceneIds, onClose, giveFocusBack }) {
    const { React } = window.PluginApi;
    // Null when the set is not in the list. The filter is the one that the sets passed.
    const [review, setReview] = React.useState(() => core.createReview(search.shownSets(), sceneIds));
    const [filter] = React.useState(() => search.getState().filter);
    const [dialogs, setDialogs] = React.useState(null);
    const [dialogsFailed, setDialogsFailed] = React.useState(false);
    // The latest refresh: { index, status: "running" | "done" | "failed", message }.
    const [refresh, setRefresh] = React.useState(null);

    const viewRef = React.useRef(null);
    const isOpen = React.useRef(true);
    const latestRequests = React.useRef(new Map()); // by set index

    const isFinished = review !== null && core.isDone(review);
    const currentIndex = review === null || isFinished ? null : review.index;
    const scenes = currentIndex === null ? [] : review.sets[currentIndex].scenes;
    const refreshStatus = refresh?.index === currentIndex ? refresh?.status : undefined;
    const actions = useActions({
      index: currentIndex,
      scenes,
      dialogs,
      isOpen,
      showScenes,
      refreshSet,
      markChanged,
    });
    const { isBlocked, message } = actions;
    const playback = usePlayback(currentIndex);
    const playbackMessage = playback.message();
    const canPlay = refreshStatus === "done" && !isBlocked;
    const canAct = refreshStatus === "done" && dialogs !== null && !isBlocked;

    // The checker's list is switched off at once, and refreshed on closing. When the view is
    // already gone, for example because of an error in it, that was the closing.
    function markChanged() {
      search.markChanged();
      if (!isOpen.current) search.refreshAfterView();
    }

    function showScenes(setIndex, reloaded) {
      if (reloaded.length < review.sets[setIndex].scenes.length) markChanged();
      setReview((current) => core.applyScenes(current, setIndex, reloaded));
    }

    // Reloads a set's scenes. Replies can arrive late or out of order, so one counts only
    // if it answers the newest request for that set. Gives the scenes if this one counted.
    async function refreshSet(setIndex) {
      const request = {};
      latestRequests.current.set(setIndex, request);
      const isLatest = () => isOpen.current && latestRequests.current.get(setIndex) === request;
      const finish = (result) =>
        setRefresh((current) =>
          current.index === setIndex ? { index: setIndex, ...result } : current
        );

      setRefresh({ index: setIndex, status: "running" });
      const ids = review.sets[setIndex].scenes.map((scene) => scene.id);
      try {
        const reloaded = await api.reloadScenes(ids);
        if (!isLatest()) return;
        showScenes(setIndex, reloaded);
        finish({ status: "done" });
        return reloaded;
      } catch (error) {
        if (!isLatest()) return;
        console.error("Duplicate Review could not refresh a set:", error);
        finish({ status: "failed", message: error.message });
      }
    }

    function move(delta) {
      actions.clearMessage();
      setReview((current) => core.step(current, delta));
    }

    // Before the action sends anything, so that the browser holds no file that may be deleted.
    function stopVideosFirst(action) {
      return (scene) => {
        playback.stopAll();
        action(scene);
      };
    }

    // While one of Stash's windows is open, keys and focus belong to it.
    function isWindowOpen() {
      return actions.openWindow !== null || document.body.classList.contains("modal-open");
    }

    // It closes when it loses the focus.
    function hasOpenMessage() {
      return viewRef.current.querySelector(".dr-text-open") !== null;
    }

    function handleKey(event) {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const delta = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (isBlocked || isWindowOpen() || document.fullscreenElement) return;
      if (event.target.closest?.(KEEPS_KEYS)) return;
      if (event.key === "Escape" && hasOpenMessage()) viewRef.current.focus({ preventScroll: true });
      else if (event.key === "Escape") onClose();
      else if (delta && review !== null) move(delta);
      else return;
      event.preventDefault();
      event.stopPropagation();
    }

    // A layout effect, so that a running action knows at once that the view is gone.
    React.useLayoutEffect(() => {
      isOpen.current = true;
      return () => void (isOpen.current = false);
    }, []);

    React.useEffect(() => {
      api.loadDialogs().then(
        (loaded) => isOpen.current && setDialogs(loaded),
        () => isOpen.current && setDialogsFailed(true)
      );
      if (review === null) markChanged(); // the page's list has a set that is gone
      return search.refreshAfterView;
    }, []);

    // Stash's page is inert while the view is open, so Tab cannot reach the checker behind
    // it. The view and Stash's windows are outside that element.
    React.useEffect(() => {
      const page = document.getElementById("root");
      document.body.classList.add("dr-open");
      page?.setAttribute("inert", "");
      viewRef.current.focus({ preventScroll: true });
      return () => {
        document.body.classList.remove("dr-open");
        page?.removeAttribute("inert"); // before the focus, which it would block
        giveFocusBack();
      };
    }, []);

    // In the capture phase, so that a key used here goes no further. The view sits inside
    // Stash's navigation bar as far as React is concerned, and the bar has arrow keys too.
    React.useEffect(() => {
      document.addEventListener("keydown", handleKey, true);
      return () => document.removeEventListener("keydown", handleKey, true);
    });

    // A button that gets disabled or removed while it has the focus would swallow the keys.
    React.useEffect(() => {
      const focused = document.activeElement;
      const isLost = !focused || focused === document.body || focused.disabled;
      if (isLost && !isWindowOpen()) viewRef.current.focus({ preventScroll: true });
    });

    // On arrival at a set. A layout effect, so that the buttons are never shown enabled
    // because of an earlier visit.
    React.useLayoutEffect(() => {
      for (const area of viewRef.current.querySelectorAll(".dr-stage, .dr-facts")) {
        area.scrollTop = 0;
        area.scrollLeft = 0;
      }
      if (currentIndex !== null) refreshSet(currentIndex);
    }, [currentIndex]);

    const nextReview = currentIndex === null ? review : core.step(review, 1);
    const nextIndex = nextReview === review ? null : nextReview.index;
    React.useEffect(() => {
      if (nextIndex === null) return;
      for (const { paths } of nextReview.sets[nextIndex].scenes) {
        if (paths.sprite) new Image().src = paths.sprite;
      }
    }, [nextIndex]);

    function showCopy(index) {
      const copy = viewRef.current.querySelectorAll(".dr-copy")[index];
      copy.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    function renderPlayAll() {
      const isLinked = playback.linkStatus() !== null;
      const text = isLinked ? "Stop all" : "Play all";
      const hasStreams = scenes.some((scene) => core.playableStreams(scene).length > 0);
      return h(
        "button",
        {
          type: "button",
          className: "btn btn-secondary",
          "aria-label": `${text} copies`,
          disabled: !isLinked && !(canPlay && hasStreams),
          onClick: () => (isLinked ? playback.stopAll() : playback.playAll(scenes)),
        },
        text
      );
    }

    function renderHeader() {
      const moveButton = (text, delta) =>
        h(
          "button",
          {
            type: "button",
            className: "btn btn-secondary",
            disabled: isBlocked || core.step(review, delta) === review,
            onClick: () => move(delta),
          },
          text
        );
      const { number, total } = review ? core.position(review) : {};
      const count = (value) => value.toLocaleString("en-US");
      return h(
        "div",
        { className: "dr-header" },
        h(
          "div",
          { className: "dr-counts" },
          !isFinished && review && h("strong", null, `Set ${count(number)} of ${count(total)}`),
          review && h("span", null, `${count(core.resolvedCount(review))} resolved`)
        ),
        renderMessages(),
        h(
          "div",
          { className: "dr-header-buttons" },
          review && !isFinished && renderPlayAll(),
          review && moveButton("Previous", -1),
          review && moveButton("Next", 1),
          h(
            "button",
            {
              type: "button",
              className: "btn btn-secondary",
              "aria-label": "Close",
              disabled: isBlocked,
              onClick: onClose,
            },
            "X"
          )
        )
      );
    }

    // What makes something not work now comes first, then the result of the last action. Each
    // of them can be seen without scrolling. The place is there without any message too, and
    // keeps its size, so that no button moves.
    function renderMessages() {
      const error = (key, ...children) => h(Message, { key, isError: true }, ...children);
      const messages = [
        refreshStatus === "failed" &&
          error(
            "refresh",
            `This set could not be refreshed, so its buttons are off: ${refresh.message}. ` +
              "To try again, go to another set and back, or close this view and open it again."
          ),
        dialogsFailed &&
          error(
            "dialogs",
            "Stash's merge and delete windows could not be loaded. You can look at the sets, but not change them."
          ),
        playbackMessage !== null && error("playback", playbackMessage),
        playback.linkStatus() === "loading" && h(Message, { key: "loading" }, "Loading videos..."),
        message && h(Message, { key: "result", isError: message.isError, className: "dr-result" }, ...message.children),
        currentIndex !== null &&
          !core.isInFilter(scenes, filter) &&
          h(Message, { key: "folder" }, "Some files of this set are no longer in the chosen folder."),
      ].filter(Boolean);
      const style = { "--dr-others": Math.max(messages.length - 1, 1) };
      return h("div", { className: "dr-messages", "data-count": messages.length, style }, messages);
    }

    function renderFinished() {
      return h(
        "div",
        { className: "dr-message" },
        h("p", null, filter.folder ? "Every set in this folder is resolved." : "Every set is resolved."),
        h(
          "button",
          { type: "button", className: "btn btn-primary", disabled: isBlocked, onClick: onClose },
          "Close"
        )
      );
    }

    function renderContent() {
      if (review === null) {
        const text = "This set is no longer among the duplicates. Close this view to refresh the list.";
        return h(Note, { isError: true }, text);
      }
      if (isFinished) return renderFinished();
      const copies = scenes.map((scene, index) =>
        h(Copy, {
          key: `${currentIndex}-${scene.id}`, // a scene can be in two sets
          index,
          scene,
          canAct,
          playback,
          canPlay,
          onMerge: stopVideosFirst(actions.mergeInto),
          onDelete: stopVideosFirst(actions.deleteScene),
        })
      );
      return h(
        React.Fragment,
        null,
        h("div", { className: "dr-stage" }, copies),
        h(Facts, { scenes, onShowCopy: showCopy })
      );
    }

    // Without a set, the content is only a message.
    const layout = { 0: "", 2: " dr-two" }[scenes.length] ?? " dr-many";
    return h(
      "div",
      {
        ref: viewRef,
        className: "dr-view",
        role: "dialog",
        "aria-label": "Duplicate Review",
        tabIndex: -1,
      },
      renderHeader(),
      h("div", { className: `dr-content${layout}` }, renderContent()),
      actions.openWindow
    );
  }

  window.DuplicateReviewView = { ReviewView };
})();
