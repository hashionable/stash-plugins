// Merge and Delete: everything that changes the library. Stash's own windows do the work;
// this file decides when they open.
(function () {
  "use strict";

  const core = window.DuplicateReviewCore;
  const api = window.DuplicateReviewApi;
  const { Badge } = window.DuplicateReviewFacts;

  // PluginApi is read when drawing, so this file loads whatever Stash provides.
  function h(...args) {
    return window.PluginApi.React.createElement(...args);
  }

  // --- Text ---

  function formatCount(number, noun) {
    return `${number.toLocaleString("en-US")} ${noun}${number === 1 ? "" : "s"}`;
  }

  function sceneName(scene) {
    return core.sceneTitle(scene) || `Scene ${scene.id}`;
  }

  function SceneLink({ id, children }) {
    const { Link } = window.PluginApi.libraries.ReactRouterDOM;
    return h(Link, { to: `/scenes/${id}`, target: "_blank", rel: "noopener noreferrer" }, children);
  }

  // --- The actions ---

  /**
   * index, scenes: the set on screen. An action keeps the values it was started with.
   * isOpen: a ref, false once the view is gone; it is checked after every wait, so that
   * nothing more is sent to Stash then.
   * showScenes(index, scenes) puts a set's reloaded scenes on screen, refreshSet(index)
   * reloads, shows and gives them, or nothing if that failed. markChanged() says that the
   * checker's list is out of date.
   */
  function useActions({ index, scenes, dialogs, isOpen, showScenes, refreshSet, markChanged }) {
    const { useRef, useState } = window.PluginApi.React;
    const [isBusy, setIsBusy] = useState(false);
    const [openWindow, setOpenWindow] = useState(null); // an element
    const [message, setMessage] = useState(null); // { isError, children }
    // Unlike isBusy, this stops a second start at once, not only after the next render.
    const isRunning = useRef(false);

    const report = (...children) => setMessage({ isError: false, children });
    const reportProblem = (...children) => setMessage({ isError: true, children });

    // --- Windows: each gives a promise of the owner's answer. Only the first one counts. ---

    // Gives the ID of the scene that was merged into, or nothing when cancelled. The
    // window starts over when it gets another `scenes` array, so there is only one.
    // It only draws the titles, so they can hold the letters that tell equal names apart.
    function askMerge(kept, current) {
      const others = current.filter((scene) => scene.id !== kept.id);
      const choices = [kept, ...others].map((scene) => ({
        id: scene.id,
        title: h(
          "span",
          { className: "dr-choice" },
          h(Badge, { index: current.indexOf(scene) }),
          ` ${sceneName(scene)}`
        ),
      }));
      return new Promise((resolve) => {
        const onClose = (mergedId) => {
          if (mergedId) markChanged();
          setOpenWindow(null);
          resolve(mergedId);
        };
        setOpenWindow(h(dialogs.SceneMergeModal, { show: true, scenes: choices, onClose }));
      });
    }

    function askDeleteScene(scene) {
      const selected = [scene];
      return new Promise((resolve) => {
        const onClose = (isDeleted) => {
          if (isDeleted) markChanged();
          setOpenWindow(null);
          resolve(isDeleted);
        };
        setOpenWindow(h(dialogs.DeleteScenesDialog, { selected, onClose }));
      });
    }

    // --- Before and after ---

    // Stash lists the main file first, and the others in any order. A file keeps its ID when
    // it is moved, so the paths are compared too.
    function hasSameFiles(before, now) {
      const paths = new Map(before.files.map((file) => [file.id, file.path]));
      return (
        before.id === now.id &&
        before.files.length === now.files.length &&
        before.files[0]?.id === now.files[0]?.id &&
        now.files.every((file) => paths.get(file.id) === file.path)
      );
    }

    // Gives the set's scenes as they are now, or null when the action must not go on.
    async function checkSet() {
      try {
        const current = await api.reloadScenes(scenes.map((scene) => scene.id));
        if (!isOpen.current) return null;
        const isSame =
          current.length === scenes.length &&
          scenes.every((scene, i) => hasSameFiles(scene, current[i]));
        showScenes(index, current);
        if (isSame) return current;
        // As in core.applyScenes: the view has then moved on, so another set is on screen.
        const hasMovedOn = current.length < 2;
        reportProblem(
          hasMovedOn ? "The previous set changed, so nothing was done." : "This set changed. Check it again."
        );
      } catch (error) {
        console.error("Duplicate Review could not check a set:", error);
        reportProblem(`Nothing was changed, because this set could not be checked: ${error.message}`);
      }
      return null;
    }

    // Gives what api.checkMainFile says of each scene, or null when the view is gone. Shows
    // meanwhile that something is happening.
    async function checkDisk(toCheck) {
      report("Checking the disk. This can take up to 30 seconds.");
      const answers = await Promise.all(toCheck.map(api.checkMainFile));
      if (!isOpen.current) return null;
      setMessage(null);
      return answers;
    }

    // `action` gets the set's scenes, and gives { isCancelled: true } when Stash's window was
    // cancelled.
    async function run(action) {
      if (isRunning.current) return;
      isRunning.current = true;
      setIsBusy(true);
      setMessage(null);
      try {
        const current = await checkSet();
        if (current === null) return;
        const outcome = await action(current);
        if (!isOpen.current) return;
        const refreshed = await refreshSet(index);
        if (!refreshed && isOpen.current) markChanged(); // nobody knows, so it may have changed
        // Stash may have done its work although the reply was lost: its window then says that
        // it failed, and closes as if cancelled.
        if (outcome?.isCancelled && refreshed?.length < current.length) {
          report("This set changed while the window was open.");
        }
      } finally {
        isRunning.current = false;
        setIsBusy(false);
      }
    }

    // The scene can be one from outside the set, which the owner picked in Stash's window.
    function linkTo(id, known) {
      const scene = known.find((candidate) => candidate.id === id);
      return h(SceneLink, { id }, scene ? sceneName(scene) : `Scene ${id}`);
    }

    // --- Merge and Delete ---

    function mergeInto({ id }) {
      return run(async (current) => {
        const kept = current.find((scene) => scene.id === id);
        const mergedId = await askMerge(kept, current);
        if (!mergedId) return { isCancelled: true };
        report("Merged into ", linkTo(mergedId, current), ". All files were kept.");
      });
    }

    function deleteScene({ id }) {
      return run(async (current) => {
        const scene = current.find((candidate) => candidate.id === id);
        const others = current.filter((candidate) => candidate !== scene);
        const answers = await checkDisk(others);
        if (answers === null) return;
        if (answers.every((answer) => answer === "missing")) {
          const missing =
            others.length === 1
              ? "the other copy's main file was not found on disk"
              : "none of the other copies' main files was found on disk";
          reportProblem(
            `Nothing was changed, because ${missing}. "${sceneName(scene)}" may be the last copy left.`
          );
          return;
        }
        if (!(await askDeleteScene(scene))) return { isCancelled: true };
        // Whether its files are deleted too is up to the owner, in Stash's window.
        report(`Removed "${sceneName(scene)}" from Stash.`);
      });
    }

    return {
      mergeInto,
      deleteScene,
      openWindow,
      isBlocked: isBusy || openWindow !== null,
      message,
      clearMessage: () => setMessage(null),
    };
  }

  window.DuplicateReviewActions = { useActions, SceneLink, formatCount, sceneName };
})();
