// The folder filter of the duplicates page. A link in front of Stash's own passes on only the
// sets in the chosen folder, so that the page's count, pages and bulk selection follow by
// themselves. It keeps the last whole reply, and answers a folder change from it. Every other
// search goes to the server.
// No reply may bring back a scene that is gone: the owner could then delete its last copy. So
// the link also notices when a delete, a merge or any other mutation finishes. What was asked
// before that moment is out of date, and is asked again instead of being shown or reused.
// Until the page has a list that is up to date, the state says so, and the Folder row switches
// the old one off.
(function () {
  "use strict";

  if (window.DuplicateReviewLoaded) return; // see ui.js

  const SEARCH = "FindDuplicateScenes";
  const ROW_TIMEOUT = 2000; // ms, for the Folder row to appear with a filtered list

  const core = window.DuplicateReviewCore;
  const api = window.DuplicateReviewApi;

  // --- State, replaced as a whole on every change ---

  let state = {
    sets: null, // the last whole reply, in the page's order
    filter: { folder: "", withSubfolders: true },
    emptied: null, // the folder that was left because it had no sets any more
    needsReset: false, // the page number and the ticks must be cleared, because of that
    needsUntick: false, // only the ticks must be cleared: they may be for copies that are left alone
    changeFailed: false, // the last change of the filter was undone, because its search failed
    listState: "fresh", // can the list on the page be trusted? See currentListState.
    refreshFailed: false, // it cannot, and nothing is on its way to change that
  };
  const listeners = new Set();

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function getState() {
    return state;
  }

  function update(change) {
    state = { ...state, ...change };
    state = { ...state, ...currentListState() };
    listeners.forEach((listener) => listener());
  }

  // --- The kept reply ---

  // Searches are numbered in the order in which they are asked.
  let newestSearch = 0;
  let newestOutdated = 0; // this search and older ones were asked before a mutation finished
  let kept = null; // { number, variables, result }, what the list on the page was made from

  function hasSameContent(a, b) {
    const text = (object) => JSON.stringify(Object.entries(object).sort());
    return text(a) === text(b);
  }

  // --- The list on the page, and whether it can be trusted ---

  // The search and the filter that it was made with: { number, variables, filter }. Null while
  // there was no list yet.
  let list = null;

  // False while the page searches with other settings than before, and when that failed: it
  // draws no list then. During a refresh, and after a failed one, the old list stays.
  let hasList = false;

  let isChangedByView = false; // since the list was made
  let hasRefreshFailed = false; // the last one that has ended
  const running = new Set(); // { variables } of every search that is on its way to the server

  function isRefreshing() {
    return [...running].some(({ variables }) => hasSameContent(variables, list.variables));
  }

  // A change that the kept reply can answer is not waiting for anything.
  function isChangeWaiting() {
    return !hasSameContent(state.filter, list.filter) && !isKeptCurrent(list.variables);
  }

  // "fresh": nothing is known against the list. "refreshing": the server is asked for a new one,
  // for example after Stash's own Delete. "outdated": it holds scenes that are gone, or that are
  // not in the chosen folder.
  function currentListState() {
    if (!hasList) return { listState: "fresh", refreshFailed: false };
    const isOld = isChangedByView || (hasRefreshFailed && list.number <= newestOutdated);
    const isWaiting = isRefreshing();
    const listState = isOld || isChangeWaiting() ? "outdated" : isWaiting ? "refreshing" : "fresh";
    return { listState, refreshFailed: isOld && hasRefreshFailed && !isWaiting };
  }

  // After anything that currentListState goes by.
  function checkListState() {
    const { listState, refreshFailed } = currentListState();
    if (listState !== state.listState || refreshFailed !== state.refreshFailed) update({});
  }

  // At once and not when the refresh arrives: a tick from before the change could be on the last
  // copy of a set. A search that is on its way may have been answered before the change.
  function markChanged() {
    if (!isOnChecker()) return;
    newestOutdated = newestSearch;
    isChangedByView = true;
    update({ needsUntick: true });
  }

  // --- Keeping a reply ---

  // Has the folder just lost its last set? A list that was empty before this reply, or that
  // other search settings emptied, is the owner's own doing: the folder then stays.
  function isEmptiedBy(sets, variables) {
    const { filter } = state;
    if (filter.folder === "" || core.filterSets(sets, filter).length > 0) return false;
    if (kept === null) return true;
    return hasSameContent(kept.variables, variables) && shownSets().length > 0;
  }

  function isOnChecker() {
    return core.isCheckerPath(window.location.pathname);
  }

  // The settings that the page searches with now. An empty list when it is not open.
  function pageSettings() {
    const queries = [...client().getObservableQueries().values()];
    return queries.filter(({ queryName }) => queryName === SEARCH).map(({ variables }) => variables);
  }

  // Apollo can let a search run on after the page left it for other settings, or was closed.
  // Such a reply is not drawn, so it must not change what is known about the list.
  function isForPage(variables) {
    return isOnChecker() && pageSettings().some((settings) => hasSameContent(settings, variables));
  }

  function isNewerThanKept(number, variables) {
    return kept === null || number > kept.number || !hasSameContent(kept.variables, variables);
  }

  function nameOfSet(scenes) {
    return scenes.map(({ id }) => id).sort().join();
  }

  // Stash itself keeps every tick when a new list comes, also those that are then on another
  // page. In a set that was not in the list before, all copies can be ticked: for example two
  // of three, after the third was deleted elsewhere.
  function areTicksUnsafe(sets, variables) {
    if (list === null) return false; // there was nothing to tick
    if (state.sets === null || !hasSameContent(list.variables, variables)) return true;
    const oldSets = new Set(state.sets.map(nameOfSet));
    return sets.some((scenes) => !oldSets.has(nameOfSet(scenes)));
  }

  function keep(number, variables, result) {
    const change = { sets: core.sortGroups(result.data.findDuplicateScenes) };
    if (areTicksUnsafe(change.sets, variables)) change.needsUntick = true;
    if (isEmptiedBy(change.sets, variables)) {
      change.emptied = state.filter.folder;
      change.filter = { ...state.filter, folder: "" };
      change.needsReset = true;
      api.saveFilter(change.filter);
    }
    kept = { number, variables, result };
    update(change);
  }

  // --- The link ---

  // True only while setFilter has the page ask again.
  let mayUseMemory = false;

  // With the filter of this moment, which can be newer than the request.
  function applyFilter(result) {
    if (state.filter.folder === "") return result;
    const sets = core.filterSets(result.data.findDuplicateScenes, state.filter);
    return { ...result, data: { ...result.data, findDuplicateScenes: sets } };
  }

  function setList(number, variables) {
    list = { number, variables, filter: state.filter };
    hasList = true;
    if (number <= newestOutdated) return;
    isChangedByView = false;
    hasRefreshFailed = false;
  }

  function passToPage({ number, variables, result }) {
    setList(number, variables);
    checkRowSoon();
    if (state.changeFailed) update({ changeFailed: false });
    checkListState();
    return applyFilter(result);
  }

  // After a failed search Stash leaves the old list on the page, so the filter goes back to the
  // one of that list. Done here and not in setFilter: when a refresh by Stash takes over the
  // search, Apollo ends the wait there early and without an error.
  function handleFailure(variables) {
    if (isForPage(variables)) {
      hasRefreshFailed = true;
      if (list !== null && !hasSameContent(state.filter, list.filter)) {
        api.saveFilter(list.filter);
        update({ filter: list.filter, changeFailed: true });
        checkRowSoon();
      }
    }
    checkListState();
  }

  // The kept reply must answer the newest search, and no mutation may have finished since.
  // Otherwise that search is still running, or it failed, or something may be deleted by now.
  function isKeptCurrent(variables) {
    return (
      kept !== null &&
      kept.number === newestSearch &&
      kept.number > newestOutdated &&
      hasSameContent(kept.variables, variables)
    );
  }

  function newObservable(subscriber) {
    return new window.PluginApi.libraries.Apollo.Observable(subscriber);
  }

  // One that ended without an answer has failed, if nothing else is on its way.
  function endSearch(search) {
    if (!running.delete(search) || !hasList) return;
    const isForList = hasSameContent(search.variables, list.variables);
    if (isForList && !isRefreshing()) hasRefreshFailed = true;
    checkListState();
  }

  // Gives { number, result } for a reply that no mutation has made out of date, and sends the
  // search again until there is one. Apollo joins the refresh after a second delete to the
  // search that is still running after the first, so the page would not ask again itself.
  function askUntilFresh(operation, forward, guard) {
    const { variables } = operation;
    const search = { variables };
    return newObservable((observer) => {
      let request;
      function ask() {
        newestSearch += 1;
        const number = newestSearch;
        request = forward(operation).subscribe({
          next(result) {
            if (number > newestOutdated) {
              running.delete(search);
              return observer.next({ number, result });
            }
            request.unsubscribe();
            if (guard(isOnChecker, () => true)) ask();
            else observer.complete(); // the page was left, so nobody waits for a list
          },
          error(error) {
            running.delete(search);
            guard(() => handleFailure(variables), returnToList);
            observer.error(error);
          },
          complete: () => observer.complete(),
        });
      }
      running.add(search);
      ask();
      // Not for other settings: Apollo then asks while React is drawing the page.
      if (hasList) guard(checkListState);
      return () => {
        guard(() => endSearch(search));
        request.unsubscribe();
      };
    });
  }

  function isFailed(result) {
    return result.errors?.length > 0 || !result.data?.findDuplicateScenes;
  }

  function takeReply(number, variables, result) {
    if (isFailed(result)) {
      handleFailure(variables);
      return result;
    }
    if (!isForPage(variables) || !isNewerThanKept(number, variables)) {
      checkListState();
      return applyFilter(result);
    }
    keep(number, variables, result);
    // The old list was switched off meanwhile, but its ticks may not stay in any case.
    if (list !== null && !hasSameContent(list.filter, state.filter)) update({ needsReset: true });
    return passToPage(kept);
  }

  // --- A mistake in this file must never take the list away ---

  // Gives a function that runs `work`. If that throws, `otherwise` gives the answer. The error
  // is logged once for each search.
  function createGuard() {
    let hasLogged = false;
    return function guard(work, otherwise = () => {}) {
      try {
        return work();
      } catch (error) {
        if (!hasLogged) console.error("Duplicate Review could not handle the search for duplicates:", error);
        hasLogged = true;
        return otherwise();
      }
    };
  }

  // Not saved: the next search may go well.
  function showAllFolders() {
    kept = null;
    update({ sets: null, emptied: null, filter: { ...state.filter, folder: "" } });
  }

  // The reply as it came, with every folder in it. Nothing is known of the ticks, so they go.
  function passWhole(number, variables, result, guard) {
    if (!guard(() => isForPage(variables), () => true)) return result;
    if (isFailed(result)) {
      returnToList();
      return result;
    }
    const hadFolder = list !== null && list.filter.folder !== "";
    showAllFolders();
    setList(number, variables);
    update({ changeFailed: false, needsReset: state.needsReset || hadFolder, needsUntick: true });
    return result;
  }

  // Stash keeps the old list after an error, so the filter must be the one of that list.
  function returnToList() {
    hasRefreshFailed = true;
    update({ filter: list?.filter ?? state.filter });
  }

  // --- What goes through the link ---

  function isMutation({ query }) {
    return query.definitions.some(({ operation }) => operation === "mutation");
  }

  // Passes a mutation through as it is. One that failed counts too: the server may have done
  // its work before the connection broke. Only the first sign of the end counts, so that a
  // search asked right after it is not taken for an older one.
  function watchMutation(operation, forward) {
    return newObservable((observer) => {
      let hasFinished = false;
      const pass = (type) => (value) => {
        if (!hasFinished) newestOutdated = newestSearch;
        hasFinished = true;
        observer[type](value);
        checkListState();
      };
      const running = forward(operation).subscribe({
        next: pass("next"),
        error: pass("error"),
        complete: pass("complete"),
      });
      return () => running.unsubscribe();
    });
  }

  function handleSearch(operation, forward, guard) {
    const { variables } = operation;
    const pass = (number, result, work) =>
      guard(work, () => passWhole(number, variables, result, guard));
    const isFolderChange = mayUseMemory;
    mayUseMemory = false;
    const memory = guard(() => (isFolderChange && isKeptCurrent(variables) ? kept : null), () => null);
    if (memory !== null) {
      // Filtered on delivery: Apollo joins a second change made right now to this answer.
      const { number, result } = memory;
      const { Observable } = window.PluginApi.libraries.Apollo;
      return Observable.of(result).map(() => pass(number, result, () => passToPage(memory)));
    }
    guard(() => {
      const isOther = list !== null && !hasSameContent(list.variables, variables);
      if (isOther && isForPage(variables)) hasList = false;
    }, showAllFolders);
    return askUntilFresh(operation, forward, guard).map(({ number, result }) =>
      pass(number, result, () => takeReply(number, variables, result))
    );
  }

  function handle(operation, forward) {
    if (operation.operationName === SEARCH) {
      const guard = createGuard();
      return guard(isOnChecker, () => true) ? handleSearch(operation, forward, guard) : forward(operation);
    }
    return isMutation(operation) ? watchMutation(operation, forward) : forward(operation);
  }

  function client() {
    return window.PluginApi.utils.StashService.getClient();
  }

  let isInstalled = false;

  function install() {
    if (isInstalled) return;
    isInstalled = true;
    update({ filter: api.loadFilter() });
    const { ApolloLink } = window.PluginApi.libraries.Apollo;
    client().setLink(new ApolloLink(handle).concat(client().link));
  }

  // --- For the page's Folder row ---

  async function refresh() {
    try {
      await api.refreshChecker();
    } catch (error) {
      console.error("Duplicate Review could not refresh the list of duplicates:", error);
    }
  }

  // Apollo joins this to a search of the page that is still running, and then nothing reaches
  // the link. The permission must not stay behind for a later search.
  function applyChange() {
    mayUseMemory = true;
    try {
      return refresh();
    } finally {
      mayUseMemory = false;
    }
  }

  // If that cannot be told, the page is asked, and the link deals with the mistake.
  function isPageSearching() {
    try {
      return pageSettings().length > 0;
    } catch {
      return true;
    }
  }

  // Resolves when the page has its answer, or when that failed: see `changeFailed`.
  async function setFilter(change) {
    const filter = { ...state.filter, ...change };
    api.saveFilter(filter);
    update({ filter, emptied: null, changeFailed: false });
    if (!isPageSearching()) return; // its first search will be filtered
    await applyChange();
  }

  // --- The filter is never at work without being visible ---

  let shownRows = 0;
  let rowTimer;

  // Called when the page's Folder row appears. Returns what to call when it goes.
  function rowShown() {
    shownRows += 1;
    return () => {
      shownRows -= 1;
      checkRowSoon();
    };
  }

  function checkRowSoon() {
    clearTimeout(rowTimer);
    if (state.filter.folder !== "") rowTimer = setTimeout(checkRow, ROW_TIMEOUT);
  }

  // Without a list there is no row either, and the next list is checked again. When the whole
  // list has to come from the server and that fails, handleFailure starts the next check.
  async function checkRow() {
    if (shownRows > 0 || !hasList || !isForPage(list.variables)) return;
    update({ filter: { ...state.filter, folder: "" } }); // not saved: the row may be back next time
    await applyChange();
    if (state.filter.folder !== "") return;
    console.error("Duplicate Review could not show its folder filter, so the whole list is shown.");
  }

  function resetDone() {
    update({ needsReset: false, needsUntick: false });
  }

  // When the view goes. Only the Folder row can clear the ticks. Without it, the browser loads
  // the whole page again.
  function refreshAfterView() {
    if (!isOnChecker()) return;
    if (state.needsUntick && shownRows === 0) api.reloadPage();
    else if (isChangedByView) refresh();
  }

  function shownSets() {
    return core.filterSets(state.sets ?? [], state.filter);
  }

  // On leaving the page.
  function forget() {
    kept = null;
    list = null;
    hasList = false;
    isChangedByView = false;
    hasRefreshFailed = false;
    clearTimeout(rowTimer);
    update({ sets: null, emptied: null, needsReset: false, needsUntick: false, changeFailed: false });
  }

  window.DuplicateReviewSearch = {
    install,
    subscribe,
    getState,
    setFilter,
    refresh,
    markChanged,
    refreshAfterView,
    resetDone,
    rowShown,
    shownSets,
    forget,
  };
})();
