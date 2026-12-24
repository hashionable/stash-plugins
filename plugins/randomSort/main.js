(function () {
  "use strict";

  const TOOLBAR_DEADLINE = 10000;
  const LOADING_DEADLINE = 1000;
  const SEEDS = 10 ** 8; // Stash's own seeds also have up to 8 digits

  // Stash's lists, and the one view of each that is a page of its own. The others are tabs, such as those of a performer.
  const PAGES = {
    FilteredSceneList: "scenes",
    FilteredImageList: "images",
    FilteredGalleryList: "galleries",
  };

  const NEEDED_FROM_STASH = [
    "React",
    "ReactDOM.createPortal",
    "libraries.ReactRouterDOM.useHistory",
    "libraries.ReactRouterDOM.useLocation",
    "libraries.Intl.useIntl",
    "patch.after",
  ];

  const has = (path) => path.split(".").reduce((part, name) => part?.[name], window.PluginApi);
  const missing = NEEDED_FROM_STASH.filter((path) => !has(path));
  if (missing.length) {
    console.error(`Random Sort is off, because these are missing: ${missing.join(", ")}`);
    return;
  }

  const { React, ReactDOM, libraries, patch } = window.PluginApi;
  const { createElement: h, useLayoutEffect, useRef, useState } = React;
  const { useHistory, useLocation } = libraries.ReactRouterDOM;
  const { useIntl } = libraries.Intl;

  const isRandom = (sort) => /^random(_\d+)?$/.test(sort ?? "");

  /** The address with a new random order, from its first page. Everything else in it stays as it is. */
  function shuffled(search) {
    const params = new URLSearchParams(search);
    const sort = params.get("sortby");
    // Stash leaves out the direction of a date only if it is descending. It keeps the direction when the user changes the
    // sorting, so without this, going back to the date would show the oldest first.
    const descending = (params.get("sortdir") ?? (sort === "date" ? "desc" : "asc")) === "desc";

    let seed;
    do {
      seed = Math.floor(Math.random() * SEEDS);
    } while (sort === `random_${seed}`);

    // The other parts stay raw text: decoding and encoding them again could change filters.
    const others = search.replace(/^\?/, "").split("&").filter((part) => part && !/^(sortby|sortdir|p)=/.test(part));
    return [...others, `sortby=random_${seed}`, ...(descending ? ["sortdir=desc"] : [])].join("&");
  }

  /**
   * The names that the page can sort by, or none if they cannot be found. Stash draws them only once its menu opens, so
   * they come from what React keeps with the element.
   */
  function findSortNames(sorting, intl) {
    const key = Object.keys(sorting).find((name) => name.startsWith("__reactFiber$"));
    let fiber = sorting[key];
    while (fiber && !fiber.memoizedProps?.options?.[0]?.messageID) fiber = fiber.return;
    return (fiber?.memoizedProps.options ?? [])
      .flatMap(({ messageID, sfwMessageID }) => [messageID, sfwMessageID])
      .filter(Boolean)
      .map((id) => intl.formatMessage({ id }));
  }

  /** Makes the sorting as wide as its longest name needs, so that the toolbar stays where it is when the name changes. */
  function fixWidth(sorting, intl) {
    const names = findSortNames(sorting, intl);
    const direction = sorting.querySelector(":scope > .btn");
    if (!names.length || !direction) return;
    const ruler = Object.assign(document.createElement("div"), { className: "btn rso-ruler" });
    ruler.append(...names.map((name) => Object.assign(document.createElement("div"), { textContent: name })));
    sorting.parentElement.append(ruler);
    const width = ruler.getBoundingClientRect().width + direction.getBoundingClientRect().width;
    ruler.remove();
    sorting.style.minWidth = `${Math.ceil(width)}px`;
  }

  /**
   * Keeps an element of our own in Stash's toolbar, directly before the sorting, and returns it.
   * React does not know about it there. While something is selected there is no sorting, and the element is taken out.
   */
  function useToolbarHost(marker, intl) {
    const [host] = useState(() => Object.assign(document.createElement("span"), { className: "rso-host" }));

    useLayoutEffect(() => {
      const surroundings = marker.current.parentElement;
      let toolbar = null;
      let fixed = null; // the sorting that has its width
      const deadline = setTimeout(() => {
        console.warn("Random Sort: there is no R button, because the toolbar of this page was not found.");
      }, TOOLBAR_DEADLINE);

      // Runs after every change to the list, also after its own.
      function place() {
        if (!surroundings.contains(toolbar)) toolbar = surroundings.querySelector(".filtered-list-toolbar");
        if (toolbar) clearTimeout(deadline);
        const sorting = toolbar?.querySelector(".sort-by-select");
        if (!sorting) {
          host.remove();
          return;
        }
        // Another plugin may have put something in between. Moving again could go on forever, if it does the same.
        const inPlace = host.parentElement === sorting.parentElement &&
          host.compareDocumentPosition(sorting) & Node.DOCUMENT_POSITION_FOLLOWING;
        if (!inPlace) sorting.before(host);
        if (sorting !== fixed) {
          fixed = sorting;
          fixWidth(sorting, intl);
        }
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

  let letGo = null; // ends what keepStill does, while it does it

  /**
   * Keeps the toolbar where it is while Stash loads the new order. Stash takes out its play button for that time, and the
   * page gets so short that its scrollbar goes. Both would move the toolbar, which is centered.
   */
  function keepStill(toolbar) {
    if (letGo) return;
    const content = toolbar.parentElement;
    const play = toolbar.querySelector(".play-button");
    const group = play?.parentElement;
    const standIn = play?.cloneNode(true);
    standIn?.classList.add("rso-stand-in");
    standIn?.setAttribute("aria-hidden", "true");
    standIn?.setAttribute("tabindex", "-1");
    let started = false;

    // Runs after every change to the list, before the browser draws it.
    function update() {
      if (content.querySelector(":scope > .LoadingIndicator")) {
        started = true;
        if (standIn && !standIn.isConnected && !group.querySelector(".play-button")) group.prepend(standIn);
      } else if (started) {
        letGo();
      }
    }

    const observer = new MutationObserver(update);
    const deadline = setTimeout(() => {
      if (!started) letGo();
    }, LOADING_DEADLINE);
    letGo = () => {
      letGo = null;
      observer.disconnect();
      clearTimeout(deadline);
      standIn?.remove();
      content.style.minHeight = "";
    };
    content.style.minHeight = `${content.offsetHeight}px`;
    observer.observe(content, { childList: true, subtree: true });
  }

  function RandomSort() {
    const history = useHistory();
    const { search } = useLocation();
    const marker = useRef(null);
    const host = useToolbarHost(marker, useIntl());
    const active = isRandom(new URLSearchParams(search).get("sortby"));
    const label = active ? "Shuffle again" : "Sort randomly";

    useLayoutEffect(() => () => letGo?.(), []);

    function shuffle() {
      keepStill(host.closest(".filtered-list-toolbar"));
      // As Stash's own sorting does, without a new step for the Back button.
      history.replace({ ...history.location, search: shuffled(history.location.search) });
    }

    return h(React.Fragment, null,
      h("span", { ref: marker, hidden: true }),
      ReactDOM.createPortal(h("button", {
        type: "button",
        className: `btn btn-secondary${active ? " active" : ""}`,
        title: label,
        "aria-label": label,
        onClick: shuffle,
      }, h("span", { className: "rso-letter" }, "R")), host));
  }

  // Without this, an error while drawing the button would take down Stash's whole page.
  class ErrorBoundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { failed: false };
    }

    static getDerivedStateFromError() {
      return { failed: true };
    }

    componentDidCatch(error) {
      console.error("Random Sort: there is no R button until you load the page again, because of an error.", error);
    }

    render() {
      return this.state.failed ? null : this.props.children;
    }
  }

  // Stash calls these with the arguments of its own component, and last what that returned.
  for (const [component, view] of Object.entries(PAGES)) {
    patch.after(component, (props, ...rest) => {
      const list = rest.at(-1);
      return props.view === view ? h(React.Fragment, null, list, h(ErrorBoundary, null, h(RandomSort))) : list;
    });
  }
})();
