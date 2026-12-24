// Every call into Stash. Errors reject, and the caller decides what to show. PluginApi is
// read at the time of each call, so this file loads whatever Stash provides.
(function () {
  "use strict";

  const FOLDER_KEY = "duplicateReview.folder"; // as in version 1, so an old choice still counts
  const SUBFOLDERS_KEY = "duplicateReview.subfolders";
  const DISK_TIMEOUT = 30000; // ms; a sleeping disk can take 10 seconds or more

  function client() {
    return window.PluginApi.utils.StashService.getClient();
  }

  // Without queryDeduplication: false, Apollo can answer with the reply to an older request
  // that is still on its way, and these replies decide whether an action may go on.
  async function query(document, variables, fetchPolicy) {
    const context = { queryDeduplication: false };
    const { data } = await client().query({ query: document, variables, fetchPolicy, context });
    return data;
  }

  // One request per scene: asking for several at once fails if any of them is gone.
  async function reloadScenes(ids) {
    const { FindSceneDocument } = window.PluginApi.GQL;
    const replies = await Promise.all(ids.map((id) => query(FindSceneDocument, { id }, "no-cache")));
    return replies.map((data) => data.findScene).filter((scene) => scene !== null);
  }

  // Stash keeps listing a scene after its file was removed. So this asks for one byte of the
  // scene's direct stream, and tells whether its main file is on disk: "present", "missing"
  // or "unknown". Stash serves a generated transcode instead of the file if there is one, so
  // only the size that Stash recorded for the file proves that it is there.
  // The address can hold an API key, and an error can hold the address: neither is passed on.
  async function checkMainFile(scene) {
    const address = scene.paths.stream;
    if (!address) return "unknown";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DISK_TIMEOUT);
    try {
      const reply = await window.fetch(address, {
        headers: { Range: "bytes=0-0" },
        cache: "no-store",
        signal: controller.signal,
      });
      if (reply.status === 404) return "missing";
      const range = reply.headers.get("Content-Range") ?? "";
      const total = range.match(/^bytes 0-0\/(\d+)$/)?.[1];
      const isMainFile = reply.status === 206 && Number(total) === scene.files[0]?.size;
      return isMainFile ? "present" : "unknown";
    } catch {
      return "unknown";
    } finally {
      clearTimeout(timer);
      controller.abort(); // the rest of the reply could be a whole video
    }
  }

  // Null means that nothing was ever saved, or that the browser blocks storage.
  function load(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function save(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The choice then lasts only as long as the page does.
    }
  }

  // The folder filter of the duplicates page. Folder "" means all folders.
  function loadFilter() {
    return { folder: load(FOLDER_KEY) ?? "", withSubfolders: load(SUBFOLDERS_KEY) !== "no" };
  }

  function saveFilter({ folder, withSubfolders }) {
    save(FOLDER_KEY, folder);
    save(SUBFOLDERS_KEY, withSubfolders ? "yes" : "no");
  }

  async function loadDialogs() {
    const { components, loadableComponents, utils } = window.PluginApi;
    const [{ DeleteScenesDialog }] = await Promise.all([
      loadableComponents.DeleteScenesDialog(),
      utils.loadComponents([loadableComponents.SceneMergeDialog]),
    ]);
    const { SceneMergeModal } = components;
    if (!SceneMergeModal || !DeleteScenesDialog) {
      throw new Error("Stash's merge or delete window is not available");
    }
    return { SceneMergeModal, DeleteScenesDialog };
  }

  async function refreshChecker() {
    await client().refetchQueries({ include: ["FindDuplicateScenes"] });
  }

  function reloadPage() {
    window.location.reload();
  }

  window.DuplicateReviewApi = {
    reloadScenes,
    checkMainFile,
    loadFilter,
    saveFilter,
    loadDialogs,
    refreshChecker,
    reloadPage,
  };
})();
