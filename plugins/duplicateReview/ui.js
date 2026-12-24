// Hooks the review view into Stash: opens and closes it, and draws the ways to open it.
(function () {
  "use strict";

  // Two copies of the plugin, or a second run of its scripts, would draw everything twice.
  if (window.DuplicateReviewLoaded) return;

  const { PluginApi } = window;

  // --- Nothing is patched unless everything the view needs is there ---

  const needed = {
    "DuplicateReviewCore": window.DuplicateReviewCore,
    "DuplicateReviewApi": window.DuplicateReviewApi,
    "DuplicateReviewSearch": window.DuplicateReviewSearch,
    "DuplicateReviewActions": window.DuplicateReviewActions,
    "DuplicateReviewPlayer": window.DuplicateReviewPlayer,
    "DuplicateReviewView": window.DuplicateReviewView,
    "DuplicateReviewFolderRow": window.DuplicateReviewFolderRow,
    "React 18": PluginApi?.React?.useSyncExternalStore,
    "ReactDOM.createPortal": PluginApi?.ReactDOM?.createPortal,
    "ReactRouterDOM.useLocation": PluginApi?.libraries?.ReactRouterDOM?.useLocation,
    "ReactRouterDOM.useHistory": PluginApi?.libraries?.ReactRouterDOM?.useHistory,
    "ReactRouterDOM.Link": PluginApi?.libraries?.ReactRouterDOM?.Link,
    "Apollo.ApolloLink": PluginApi?.libraries?.Apollo?.ApolloLink,
    "Apollo.Observable": PluginApi?.libraries?.Apollo?.Observable,
    "patch.before": PluginApi?.patch?.before,
    "patch.after": PluginApi?.patch?.after,
    "GQL.FindSceneDocument": PluginApi?.GQL?.FindSceneDocument,
    "StashService.getClient": PluginApi?.utils?.StashService?.getClient,
    "setLink of Stash's client": PluginApi?.utils?.StashService?.getClient?.()?.setLink,
    "getObservableQueries of Stash's client":
      PluginApi?.utils?.StashService?.getClient?.()?.getObservableQueries,
  };
  const missing = Object.keys(needed).filter((name) => !needed[name]);
  if (missing.length > 0) {
    console.error(`Duplicate Review is off, because these are missing: ${missing.join(", ")}`);
    return;
  }
  window.DuplicateReviewLoaded = true;

  const { React, ReactDOM } = PluginApi;
  const { useLocation } = PluginApi.libraries.ReactRouterDOM;
  const core = window.DuplicateReviewCore;
  const search = window.DuplicateReviewSearch;
  const { ReviewView } = window.DuplicateReviewView;
  const { FolderRow, focusInList } = window.DuplicateReviewFolderRow;
  const h = React.createElement;

  // --- Store: which set's review is open, and which Hosts are mounted ---

  // `trigger` is the thumbnail or button that was clicked, which gets the focus back.
  let state = { sceneIds: null, trigger: null, hostIds: [] };
  const listeners = new Set();

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function update(change) {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  }

  // Does nothing while a review is open: replacing it could drop a running merge or delete.
  function openReview(sceneIds, trigger) {
    if (state.sceneIds !== null) return;
    update({ sceneIds, trigger });
  }

  function closeReview() {
    update({ sceneIds: null, trigger: null });
  }

  function addHost(hostId) {
    update({ hostIds: [...state.hostIds, hostId] });
    return () => update({ hostIds: state.hostIds.filter((id) => id !== hostId) });
  }

  // --- The view's place on the page ---

  // Without this, an error in what the plugin draws would take Stash's whole page down with it.
  class ErrorBoundary extends React.Component {
    state = { failed: false };

    static getDerivedStateFromError() {
      return { failed: true };
    }

    componentDidCatch(error) {
      console.error(this.props.message, error);
      this.props.onError?.();
    }

    render() {
      return this.state.failed ? null : this.props.children;
    }
  }

  // Stash shows the navigation items twice at once, so two Hosts are mounted. Only the
  // first draws.
  function Host() {
    const { sceneIds, trigger, hostIds } = React.useSyncExternalStore(subscribe, () => state);
    const hostId = React.useId();
    const onChecker = core.isCheckerPath(useLocation().pathname);

    React.useEffect(() => addHost(hostId), [hostId]);
    React.useEffect(() => {
      if (onChecker) return;
      closeReview();
      search.forget();
    }, [onChecker]);

    if (sceneIds === null || !onChecker || hostIds[0] !== hostId) return null;
    const view = h(ReviewView, {
      key: sceneIds.join(" "),
      sceneIds,
      onClose: closeReview,
      giveFocusBack: () => focusInList(trigger),
    });
    const message = "Duplicate Review closed because of an error:";
    return h(ErrorBoundary, { message, onError: closeReview }, ReactDOM.createPortal(view, document.body));
  }

  // --- The rows of the page's list ---

  // The page does not tell a thumbnail which scene it is for, but its row links to it.
  function sceneLinkInRow(row) {
    const links = [...row.querySelectorAll('a[href*="/scenes/"]')];
    return links.find((link) => /\/scenes\/\d+$/.test(link.pathname));
  }

  function sceneIdInRow(row) {
    return sceneLinkInRow(row)?.pathname.match(/\d+$/)[0];
  }

  // From the set's first row, which the page marks, up to the row between two sets.
  function rowsOfSet(row) {
    const isFirst = ({ classList }) => classList.contains("duplicate-group");
    const isInSet = (next) => next && !isFirst(next) && !next.classList.contains("separator");
    let first = row;
    while (first && !isFirst(first)) first = first.previousElementSibling;
    if (!first) return [];
    const rows = [first];
    while (isInSet(rows.at(-1).nextElementSibling)) rows.push(rows.at(-1).nextElementSibling);
    return rows;
  }

  // --- The two ways to open a row's set ---

  function openFromTrigger({ currentTarget }) {
    const row = currentTarget.closest("tr");
    const sceneIds = row ? rowsOfSet(row).map(sceneIdInRow) : [];
    if (sceneIds.length > 0 && !sceneIds.includes(undefined)) openReview(sceneIds, currentTarget);
  }

  function handleThumbnailKey(event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openFromTrigger(event);
  }

  // Sits next to the thumbnail, so that it comes and goes with the row, and draws the button
  // left of the row's Delete button.
  function ReviewButton() {
    const anchor = React.useRef(null);
    const [place, setPlace] = React.useState(null);
    const [title, setTitle] = React.useState("");

    React.useLayoutEffect(() => {
      const deleteButton = anchor.current.closest("tr")?.querySelector('[data-action="delete"]');
      if (!deleteButton) return;
      const span = document.createElement("span");
      deleteButton.before(span);
      setPlace(span);
      return () => span.remove();
    }, []);

    // On every drawing: a row stays when its scene gets another title.
    React.useLayoutEffect(() => {
      const row = anchor.current.closest("tr");
      const link = row && sceneLinkInRow(row);
      if (link) setTitle(link.textContent.trim() || `Scene ${sceneIdInRow(row)}`);
    });

    const button = h(
      "button",
      {
        type: "button",
        className: "btn btn-success edit-button",
        "data-action": "review",
        "aria-label": `Review ${title}`,
        onClick: openFromTrigger,
      },
      "Review"
    );
    return h(
      React.Fragment,
      null,
      h("span", { ref: anchor, hidden: true }),
      place && ReactDOM.createPortal(button, place)
    );
  }

  // --- Patches ---

  function isThumbnail({ content }) {
    return core.isCheckerPath(window.location.pathname) && content?.type === "img";
  }

  // A before function gets the component's arguments and returns the ones to use.
  PluginApi.patch.before("HoverPopover", (props, ...rest) => {
    if (!isThumbnail(props)) return [props, ...rest];
    const trigger = h(
      "span",
      {
        role: "button",
        tabIndex: 0,
        className: "dr-thumb",
        title: "Review side by side",
        onClick: openFromTrigger,
        onKeyDown: handleThumbnailKey,
      },
      props.children
    );
    return [{ ...props, children: trigger }, ...rest];
  });

  // An after function gets the arguments and then the result, and returns the new result.
  // Beside the popover and not in it: React would take pointing at the button for pointing
  // at the thumbnail, and show the popup.
  PluginApi.patch.after("HoverPopover", (props, ...rest) => {
    const popover = rest.at(-1);
    return isThumbnail(props) ? h(React.Fragment, null, popover, h(ReviewButton)) : popover;
  });

  // Called for the pagination above the list and for the one below.
  PluginApi.patch.after("Pagination", (props, ...rest) => {
    const pagination = rest.at(-1);
    if (!core.isCheckerPath(window.location.pathname)) return pagination;
    const message = "Duplicate Review could not draw its folder filter:";
    return h(React.Fragment, null, pagination, h(ErrorBoundary, { message }, h(FolderRow, props)));
  });

  PluginApi.patch.before("MainNavBar.UtilityItems", (props, ...rest) => {
    const children = h(React.Fragment, null, props.children, h(Host));
    return [{ ...props, children }, ...rest];
  });

  search.install();
})();
