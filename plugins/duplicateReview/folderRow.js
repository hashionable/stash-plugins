// The Folder row above the page's list: the choice of the folder filter, and what there is to
// say about it. Stash draws its pagination above and below the list, and hands it the function
// that goes to a page and clears every tick. So the row is drawn from there, and uses that.
// It also switches Stash's list off while that is out of date.
(function () {
  "use strict";

  const core = window.DuplicateReviewCore;
  const search = window.DuplicateReviewSearch;
  const { formatCount } = window.DuplicateReviewActions;

  // PluginApi is read when drawing, so this file loads whatever Stash provides.
  function h(...args) {
    return window.PluginApi.React.createElement(...args);
  }

  // --- The options ---

  // A saved folder can be written differently from its option. The option then stands for it.
  // One without sets has no option of its own, and comes first.
  function folderChoices(sets, { folder, withSubfolders }) {
    const options = core.folderOptions(sets, withSubfolders);
    if (folder === "") return { options, chosen: "" };
    const same = options.find(({ path }) => core.isSameFolder(path, folder));
    if (same) return { options, chosen: same.path };
    return { options: [{ path: folder, count: 0 }, ...options], chosen: folder };
  }

  // --- The notes ---

  function hiddenNote(sets, filter) {
    const count = core.hiddenCount(sets, filter);
    if (count === 0) return null;
    const [verb, whose] = count === 1 ? ["is", "its"] : ["are", "their"];
    const number = formatCount(count, "more set");
    return `${number} ${verb} hidden, because only some of ${whose} copies are in this folder.`;
  }

  function emptyNote(sets, shown, filter) {
    if (filter.folder === "" || shown.length > 0) return null;
    const isInSubfolders = core.filterSets(sets, { ...filter, withSubfolders: true }).length > 0;
    return isInSubfolders
      ? "No sets are directly in this folder."
      : "No sets in this folder with these search settings.";
  }

  function codecsOf(sets) {
    return sets.flat().map((scene) => scene.files[0]?.video_codec).filter(Boolean);
  }

  // Stash only offers the codecs in its list, and takes the first one when the chosen one is
  // not there. "Select all but preferred codec" would then tick other copies than expected.
  function codecNote(sets, shown, chosen) {
    const [first] = codecsOf(shown).sort();
    if (!chosen || !first || codecsOf(shown).includes(chosen)) return null;
    if (!codecsOf(sets).includes(chosen)) return null; // not because of the folder
    return `No copy here is ${chosen}, so Stash now uses ${first} as the preferred codec.`;
  }

  function notesFor({ sets, filter, emptied }, chosenCodec) {
    const shown = core.filterSets(sets, filter);
    return [
      emptied !== null && `No duplicates left in ${emptied}. Showing all folders.`,
      hiddenNote(sets, filter),
      emptyNote(sets, shown, filter),
      codecNote(sets, shown, chosenCodec),
    ].filter(Boolean);
  }

  // --- The row ---

  // Stash's function adds an entry to the browser's history. This has it replace the current
  // one instead. It still clears every tick, which changing only the address would not do.
  function changePageInPlace(history, onChangePage, page) {
    const { push } = history;
    history.push = history.replace;
    try {
      onChangePage(page);
    } finally {
      history.push = push;
    }
  }

  // The page can only go to a page that exists, and must not keep a tick when `search` says so.
  // "POP" means that the address was opened, or reached with Back or Forward. A new entry would
  // then lead Back to the same address again, and never out of the page.
  function usePageInOrder({ itemsPerPage, currentPage, totalItems, onChangePage }, { needsReset, needsUntick }) {
    const lastPage = Math.ceil(totalItems / itemsPerPage);
    const history = window.PluginApi.libraries.ReactRouterDOM.useHistory();
    window.PluginApi.React.useLayoutEffect(() => {
      if (needsReset) {
        onChangePage(1);
      } else if (totalItems > 0 && currentPage > lastPage) {
        if (history.action === "POP") changePageInPlace(history, onChangePage, lastPage);
        else onChangePage(lastPage);
      } else if (needsUntick) {
        changePageInPlace(history, onChangePage, currentPage);
      }
      if (needsReset || needsUntick) search.resetDone();
    }, [needsReset, needsUntick, currentPage, lastPage]);
  }

  // --- Switching the list off ---

  const LIST_STATES = ["fresh", "refreshing", "outdated"]; // see search.js

  // As in Stash's SceneDuplicateChecker.tsx: "Select Options..." with its items, the buttons for
  // the ticked rows beside both counts, and the ticks.
  const SELECT_OPTIONS = "form .dropdown";
  const BULK_BUTTONS = ":scope > .d-flex > :is(.btn, .btn-group:not(.pagination))";
  const TICKS = 'table input[type="checkbox"]';
  const SWITCHED_OFF = {
    refreshing: [SELECT_OPTIONS, BULK_BUTTONS, TICKS].join(),
    outdated: [SELECT_OPTIONS, BULK_BUTTONS, "table"].join(),
  };

  let waitsForFocus = null; // an element in the list

  // Something that is switched off cannot have the focus, so it gets it later.
  function focusInList(element) {
    if (element.closest("[inert]")) waitsForFocus = element;
    else if (element.isConnected) element.focus({ preventScroll: true });
  }

  function giveFocusLater() {
    const element = waitsForFocus;
    waitsForFocus = null;
    const isFocusFree = [null, document.body].includes(document.activeElement);
    if (element?.isConnected && isFocusFree) focusInList(element);
  }

  // An inert element can be neither clicked nor focused, and neither can what is in it. React
  // can draw new rows and buttons at any time. Returns what switches everything on again.
  function switchOff(checker, listState) {
    const elements = new Set();
    function apply() {
      for (const element of checker.querySelectorAll(SWITCHED_OFF[listState])) {
        element.setAttribute("inert", "");
        elements.add(element);
      }
    }
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(checker, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      elements.forEach((element) => element.removeAttribute("inert"));
    };
  }

  // The page draws a new list a moment after `search` has passed it on, and a click could come in
  // between. So more is only switched on in a transition, which React does after all else.
  function useListSwitch(rowRef, listState) {
    const { React } = window.PluginApi;
    const [applied, setApplied] = React.useState("fresh");
    React.useLayoutEffect(() => {
      const apply = () => setApplied(listState);
      const isLess = LIST_STATES.indexOf(listState) < LIST_STATES.indexOf(applied);
      if (isLess) React.startTransition(apply);
      else apply();
    }, [listState]);
    React.useLayoutEffect(() => {
      if (applied === "fresh") return giveFocusLater();
      return switchOff(rowRef.current.closest(".duplicate-checker"), applied);
    }, [applied]);
    return applied;
  }

  function FilterControls(props) {
    const { React, libraries } = window.PluginApi;
    const state = React.useSyncExternalStore(search.subscribe, search.getState);
    const { filter, changeFailed, refreshFailed } = state;
    const sets = state.sets ?? [];
    const address = libraries.ReactRouterDOM.useLocation().search;
    const chosenCodec = new URLSearchParams(address).get("selectedCodec");
    const selectId = React.useId();
    const rowRef = React.useRef(null);

    React.useLayoutEffect(() => search.rowShown(), []);
    usePageInOrder(props, state);
    const listState = useListSwitch(rowRef, state.listState);

    const { options, chosen } = React.useMemo(() => folderChoices(sets, filter), [state.sets, filter]);
    const notes = React.useMemo(() => notesFor({ ...state, sets }, chosenCodec), [state, chosenCodec]);
    const isRefreshing = listState !== "fresh" && !refreshFailed;

    // The ticks go first: none may be left when the new list appears.
    function change(filterChange) {
      props.onChangePage(1);
      search.setFilter(filterChange);
    }

    const option = (value, text) => h("option", { key: value, value }, text);
    return h(
      "div",
      { ref: rowRef, className: "dr-folder", role: "group", "aria-label": "Filter by folder" },
      h("label", { htmlFor: selectId }, "Folder"),
      h(
        "select",
        {
          id: selectId,
          className: "form-control input-control dr-folder-select",
          value: chosen,
          onChange: (event) => change({ folder: event.target.value }),
        },
        option("", `All folders (${formatCount(sets.length, "set")})`),
        options.map(({ path, count }) => option(path, `${path} (${formatCount(count, "set")})`))
      ),
      h(
        "label",
        { className: "dr-folder-check" },
        h("input", {
          type: "checkbox",
          checked: filter.withSubfolders,
          onChange: (event) => change({ withSubfolders: event.target.checked }),
        }),
        "Include subfolders"
      ),
      h(
        "div",
        { className: "dr-folder-notes" },
        changeFailed &&
          h("p", { role: "alert" }, "The list could not be refreshed, so the folder was not changed."),
        refreshFailed &&
          h(
            "p",
            { role: "alert" },
            "The list could not be refreshed and is out of date. Nothing in it can be used until it is refreshed. ",
            h("button", { type: "button", className: "btn btn-secondary", onClick: search.refresh }, "Try again")
          ),
        // Always there, because screen readers only speak of changes in what they know.
        h("div", { role: "status" }, notes.map((note) => h("p", { key: note }, note)))
      ),
      h("div", { className: "dr-folder-refreshing", role: "status" }, isRefreshing && h("p", null, "Refreshing the list..."))
    );
  }

  // --- Its place on the page ---

  // Of the two paginations, the one before the list.
  function isAboveList(bar) {
    const list = bar.parentElement.querySelector("table");
    return Boolean(list && bar.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  // Gets the props of Stash's Pagination, and is drawn next to it.
  function FolderRow(props) {
    const { React, ReactDOM } = window.PluginApi;
    const anchor = React.useRef(null);
    const [place, setPlace] = React.useState(null);

    // On every drawing: Stash's warning about missing phashes can appear between the row and
    // its bar. The warning moves and not the row, which can have the focus.
    React.useLayoutEffect(() => {
      const bar = anchor.current.closest(".d-flex");
      while (place?.nextSibling && place.nextSibling !== bar) place.before(place.nextSibling);
    });

    React.useLayoutEffect(() => {
      const bar = anchor.current.closest(".d-flex");
      if (!bar || !isAboveList(bar)) return;
      const container = document.createElement("div");
      container.className = "dr-folder-place";
      bar.before(container);
      setPlace(container);
      return () => container.remove();
    }, []);

    return h(
      React.Fragment,
      null,
      h("span", { ref: anchor, hidden: true }),
      place && ReactDOM.createPortal(h(FilterControls, props), place)
    );
  }

  window.DuplicateReviewFolderRow = { FolderRow, focusInList };
})();
