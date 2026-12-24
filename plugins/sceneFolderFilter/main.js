(function () {
  "use strict";

  const OPEN_LABEL = "Filter by folder";
  const CLEAR_LABEL = "Clear the folder filter";
  const TOOLBAR_DEADLINE = 10000;
  const POPUP_MARGIN = 8; // pixels to the edges of the window

  const NEEDED_FROM_STASH = [
    "React",
    "ReactDOM.createPortal",
    "libraries.ReactRouterDOM.useHistory",
    "libraries.ReactRouterDOM.useLocation",
    "libraries.Bootstrap.Overlay",
    "libraries.Apollo.gql",
    "patch.after",
    "utils.StashService.getClient",
    "GQL.FindRootFoldersForSelectDocument", // only where Stash has the Folder filter
  ];
  const OWN_FILES = { filterUrl: "filterUrl.js", api: "api.js", Picker: "picker.js" };

  function findMissing() {
    const has = (path) => path.split(".").reduce((part, name) => part?.[name], window.PluginApi);
    return [
      ...NEEDED_FROM_STASH.filter((path) => !has(path)),
      ...Object.keys(OWN_FILES).filter((name) => !window.SceneFolderFilter?.[name]).map((name) => OWN_FILES[name]),
    ];
  }

  const missing = findMissing();
  if (missing.length) {
    console.error(`Scene Folder Filter is off, because these are missing: ${missing.join(", ")}`);
    return;
  }

  const { React, ReactDOM, libraries, patch } = window.PluginApi;
  const { createElement: h, useCallback, useLayoutEffect, useRef, useState } = React;
  const { useHistory, useLocation } = libraries.ReactRouterDOM;
  const { Overlay } = libraries.Bootstrap;
  const { filterUrl, Picker, Icon, splitPath } = window.SceneFolderFilter;

  // Addresses can be edited by hand, so the path may be missing.
  const pathOf = ({ id, path }) => String(path || id);

  function describe({ folders, excluded }) {
    if (!folders.length && !excluded.length) return { text: "", title: OPEN_LABEL };
    const names = folders.map((folder) => splitPath(pathOf(folder)).name);
    return {
      text: names.length > 1 ? `${names.length} folders` : names[0] ?? "Folder filter",
      title: [...folders.map(pathOf), ...excluded.map((folder) => `Not in ${pathOf(folder)}`)].join("\n"),
    };
  }

  // Stash's shortcuts listen on the document. Escape, for one, would also hide its sidebar. Keyup goes on, because the
  // pop-up closes on it.
  const stopEvent = (event) => event.stopPropagation();
  const KEEP_KEYS = { onKeyDown: stopEvent, onKeyPress: stopEvent };

  // Popper positions the pop-up below the button. This also keeps it within the window, where it then scrolls.
  const fitHeight = {
    name: "fitHeight",
    enabled: true,
    phase: "beforeWrite",
    requires: ["computeStyles"],
    fn({ state }) {
      const { bottom } = state.elements.reference.getBoundingClientRect();
      const space = document.documentElement.clientHeight - bottom - 2 * POPUP_MARGIN;
      state.styles.popper.maxHeight = `${Math.max(0, Math.floor(space))}px`;
    },
  };

  /**
   * Keeps an element of our own in Stash's toolbar, directly after the search box, and returns it.
   * React does not know about it there. While scenes are selected there is no search box, and the element is taken out.
   */
  function useToolbarHost(marker, onRemoved) {
    const [host] = useState(() => Object.assign(document.createElement("span"), { className: "sff-host" }));

    useLayoutEffect(() => {
      const surroundings = marker.current.parentElement;
      let toolbar = null;
      const deadline = setTimeout(() => {
        console.warn("Scene Folder Filter: there is no folder button, because the toolbar of the Scenes page was not found.");
      }, TOOLBAR_DEADLINE);

      // Runs after every change to the list, also after its own.
      function place() {
        if (!surroundings.contains(toolbar)) toolbar = surroundings.querySelector(".filtered-list-toolbar");
        if (toolbar) clearTimeout(deadline);
        const searchBox = toolbar?.querySelector(".search-term-input");
        if (!searchBox) {
          host.remove();
          onRemoved();
          return;
        }
        // Another plugin may have put something in between. Moving again could go on forever, if it does the same.
        const inPlace = host.parentElement === searchBox.parentElement &&
          host.compareDocumentPosition(searchBox) & Node.DOCUMENT_POSITION_PRECEDING;
        if (!inPlace) searchBox.after(host);
      }

      const observer = new MutationObserver(place);
      observer.observe(surroundings, { childList: true, subtree: true });
      place();
      return () => {
        observer.disconnect();
        clearTimeout(deadline);
        host.remove();
      };
    }, []);

    return host;
  }

  function FolderFilter() {
    const history = useHistory();
    const { search } = useLocation();
    const [open, setOpen] = useState(false);
    const [searching, setSearching] = useState(false);
    const marker = useRef(null);
    const button = useRef(null);
    const popper = useRef(null);
    const [popperConfig] = useState(() => ({
      modifiers: [{
        ...fitHeight,
        effect({ instance }) {
          popper.current = instance;
        },
      }],
    }));
    const host = useToolbarHost(marker, useCallback(() => setOpen(false), []));

    const { folders, excluded } = filterUrl.readFolderFilter(search) ?? { folders: [], excluded: [] };
    const { text, title } = describe({ folders, excluded });

    // The pop-up is wider during a search, which Popper does not notice. It has to move the pop-up before the browser
    // draws the new width, so Bootstrap's scheduleUpdate, which waits, could be too late.
    useLayoutEffect(() => {
      popper.current?.forceUpdate();
    }, [searching]);

    const closeAndFocusButton = useCallback(() => {
      setOpen(false);
      button.current.focus();
    }, []);

    // As Stash's own filters do, without a new step for the Back button.
    const changeAddress = useCallback((edit) => {
      closeAndFocusButton();
      history.replace({ ...history.location, search: edit(history.location.search) });
    }, [history]);

    const choose = useCallback((folder) => {
      changeAddress((current) => filterUrl.withFolder(current, folder));
    }, [changeAddress]);

    const clear = () => changeAddress(filterUrl.withoutFolder);

    function hide({ type, target }) {
      if (type === "keyup") closeAndFocusButton();
      // The button closes the pop-up itself. Closing it here as well would make the click open it again.
      else if (!button.current.contains(target)) setOpen(false);
    }

    // The pop-up is at the end of the page, but for Tab it is as if it came right after the button.
    function keyDownInPopup(event) {
      stopEvent(event);
      if (event.key !== "Tab") return;
      const { target, currentTarget: popup, shiftKey } = event;
      const wanted = shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
      // Earlier search results are about to go, so Tab does not go to them.
      const next = `input, button:enabled${shiftKey ? "" : ":not(.sff-loading *)"}`;
      const staysInside = [...popup.querySelectorAll(next)]
        .some((element) => target.compareDocumentPosition(element) & wanted);
      if (staysInside) return;
      // More to go to is on its way. Shift+Tab and Escape still leave.
      if (!shiftKey && popup.querySelector(".sff-loading")) {
        event.preventDefault();
        return;
      }
      closeAndFocusButton();
      // Without Shift, the browser now moves on from the button.
      if (shiftKey) event.preventDefault();
    }

    const controls = h("div", { className: "btn-group", role: "group", ...(open && KEEP_KEYS) },
      h("button", {
        ref: button,
        type: "button",
        className: `btn btn-secondary sff-button${text ? " active" : ""}`,
        title,
        "aria-label": text ? `${OPEN_LABEL}: ${text}` : OPEN_LABEL,
        "aria-haspopup": "dialog",
        "aria-expanded": open,
        onClick: () => {
          setSearching(false);
          setOpen(!open);
        },
      }, h(Icon, { name: "folder" }), text && h("span", { className: "sff-label" }, text)),
      text && h("button", {
        type: "button",
        className: "btn btn-secondary sff-button",
        title: CLEAR_LABEL,
        "aria-label": CLEAR_LABEL,
        onClick: clear,
      }, h(Icon, { name: "clear" })));

    // Made here and not below, so that it is not drawn again whenever the pop-up is only moved.
    const picker = h(Picker, {
      currentIds: folders.map(({ id }) => id),
      onChoose: choose,
      onSearching: setSearching,
    });

    return h(React.Fragment, null,
      h("span", { ref: marker, hidden: true }),
      ReactDOM.createPortal(controls, host),
      h(Overlay, {
        show: open,
        target: button,
        container: document.body,
        placement: "bottom-start",
        containerPadding: POPUP_MARGIN,
        popperConfig,
        transition: false,
        rootClose: true,
        rootCloseEvent: "mousedown", // a click also ends a text selection that began inside
        onHide: hide,
      }, ({ ref, style }) => h("div", {
        ref,
        style,
        ...KEEP_KEYS,
        onKeyDown: keyDownInPopup,
        tabIndex: -1, // so that a click on its edge keeps the focus, and with it the keys, inside
        className: `popover sff-popover${searching ? " sff-searching" : ""}`,
        role: "dialog",
        "aria-label": OPEN_LABEL,
      }, h("div", { className: "popover-body" }, picker))));
  }

  // Without this, an error while drawing the button or the pop-up would take down Stash's whole page.
  class ErrorBoundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { failed: false };
    }

    static getDerivedStateFromError() {
      return { failed: true };
    }

    componentDidCatch(error) {
      console.error("Scene Folder Filter: there is no folder button until you load the page again, because of an error.",
        error);
    }

    render() {
      return this.state.failed ? null : this.props.children;
    }
  }

  // Stash calls this with the arguments of its own component, and last what that returned.
  patch.after("FilteredSceneList", (props, ...rest) => {
    const list = rest.at(-1);
    return props.view === "scenes" ? h(React.Fragment, null, list, h(ErrorBoundary, null, h(FolderFilter))) : list;
  });
})();
