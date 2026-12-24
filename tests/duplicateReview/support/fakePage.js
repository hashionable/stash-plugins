// The fake Stash's page: Stash's components that plugins can patch, stand-ins for its merge
// and delete windows, the duplicate checker and one other page.
const { ORIGIN, document } = require("./browser.js");
const { GQL } = require("./fakeServer.js");
const { ApolloProvider, useQuery } = require("@apollo/client");
const React = require("react");
const ReactRouterDOM = require("react-router-dom");
const Bootstrap = require("react-bootstrap");

const h = React.createElement;
const { BrowserRouter, Link, NavLink, Route, Switch, useHistory } = ReactRouterDOM;
const { Button, ButtonGroup, Card, Dropdown, Form, Modal, Nav, Navbar, Overlay, Popover, Table } = Bootstrap;

// --- Stash's components ---

// patch.before and patch.after, as Stash applies them. A before function gets the full
// argument list, and what it returns becomes the arguments of the next one, and of the
// component. An after function gets those arguments and then the result, and returns the
// new result.
function createPatches() {
  const beforeFns = {};
  const afterFns = {};
  const runBefore = (name, args, ctx) =>
    (beforeFns[name] || []).reduce((current, fn) => fn.apply(ctx, current), args);
  const runAfter = (name, args, result, ctx) =>
    (afterFns[name] || []).reduce((current, fn) => fn.apply(ctx, args.concat(current)), result);
  return {
    before(name, fn) {
      (beforeFns[name] ||= []).push(fn);
    },
    after(name, fn) {
      (afterFns[name] ||= []).push(fn);
    },
    runBefore,
    patchable: (name, component) =>
      new Proxy(component, {
        apply(target, ctx, args) {
          const patched = runBefore(name, args, ctx);
          return runAfter(name, patched, target.apply(ctx, patched), ctx);
        },
      }),
  };
}

// Stands in for one of Stash's own windows: a real modal that records its props.
// `props` is null while it is not mounted; `renders` keeps the props of every render.
function createStubDialog(title) {
  const record = { props: null, renders: [] };
  function StubDialog(props) {
    React.useLayoutEffect(() => {
      record.props = props;
      record.renders.push(props);
    });
    React.useLayoutEffect(() => () => void (record.props = null), []);
    return h(
      Modal,
      { className: "ModalComponent", keyboard: false, show: props.show ?? true, onHide() {} },
      h(Modal.Body, null, title)
    );
  }
  return { record, StubDialog };
}

function createFakeHoverPopover() {
  const delay = 200;
  return function HoverPopover({ content, children, className, placement = "top" }) {
    const [show, setShow] = React.useState(false);
    const [target, setTarget] = React.useState(null);
    const timer = React.useRef();
    const showLater = (value) => () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setShow(value), delay);
    };
    React.useEffect(() => () => clearTimeout(timer.current), []);
    const hover = { onMouseEnter: showLater(true), onMouseLeave: showLater(false) };
    return h(
      React.Fragment,
      null,
      h("div", { className, ref: setTarget, ...hover }, children),
      target &&
        h(
          Overlay,
          { show, placement, target, container: document.body },
          h(Popover, { id: "hover-popover", className: "hover-popover-content", ...hover }, content)
        )
    );
  };
}

function Pagination({ itemsPerPage, currentPage, totalItems, onChangePage }) {
  const pageCount = Math.ceil(totalItems / itemsPerPage);
  if (pageCount <= 1) return null;
  const pages = Array.from({ length: pageCount }, (_, i) => i + 1);
  return h(
    ButtonGroup,
    { className: "pagination" },
    pages.map((page) =>
      h(
        Button,
        { key: page, variant: "secondary", active: page === currentPage, onClick: () => onChangePage(page) },
        page
      )
    )
  );
}

// --- The duplicate checker ---

const totalSize = (set) =>
  set.flatMap((scene) => scene.files).reduce((total, file) => total + file.size, 0);
const codecOf = (scene) => scene.files[0]?.video_codec;
const titleOf = (scene) => scene.title || (scene.files[0]?.path ?? "").split("/").at(-1);

// Copied from Stash's SceneDuplicateChecker.tsx: the state, when it searches, what clears the
// ticks, what each button acts on, and the keys that decide which rows stay mounted. Left out:
// the search settings (use the address), the page size menu, Edit, the other ways to select,
// and most columns. Scenes without a phash are only asked for with `hasMissingPhashes`.
// `onTicks` is told which scenes the page holds as ticked, in the list or not, and which ones
// "Delete checked" would delete.
function createChecker({ components, dialogs, onTicks, hasMissingPhashes }) {
  const { HoverPopover, Pagination } = components;
  const { SceneMergeModal, DeleteScenesDialog } = dialogs;

  function SceneRow({ scene, isFirst, isChecked, onCheck, onDelete, onMerge }) {
    const thumbnail = (width) => h("img", { src: scene.paths.sprite, alt: "", width });
    const tags = scene.tags.map((tag) => h("span", { key: tag.id }, tag.name));
    return h(
      "tr",
      { className: isFirst ? "duplicate-group" : "" },
      h("td", null, h(Form.Check, { checked: isChecked, onChange: (e) => onCheck(e.currentTarget.checked) })),
      h("td", null, h(HoverPopover, { content: thumbnail(600), placement: "right" }, thumbnail(100))),
      h(
        "td",
        { className: "text-left" },
        h("p", null, h(Link, { to: `/scenes/${scene.id}` }, " ", titleOf(scene), " ")),
        h("p", { className: "scene-path" }, scene.files[0]?.path ?? "")
      ),
      h(
        "td",
        { className: "scene-details" },
        tags.length > 0 &&
          h(HoverPopover, { content: tags, placement: "bottom" }, h("button", null, tags.length))
      ),
      h("td", null, codecOf(scene) ?? ""),
      h(
        "td",
        null,
        h(
          Button,
          { className: "edit-button", variant: "danger", "data-action": "delete", onClick: onDelete },
          "Delete"
        ),
        h(Button, { className: "edit-button", "data-action": "merge", onClick: onMerge }, "Merge")
      )
    );
  }

  return function Checker() {
    const history = useHistory();
    const query = new URLSearchParams(history.location.search);
    const currentPage = Number.parseInt(query.get("page") ?? "1", 10);
    const pageSize = Number.parseInt(query.get("size") ?? "20", 10);

    const [isMultiDelete, setIsMultiDelete] = React.useState(false);
    const [deletingScenes, setDeletingScenes] = React.useState(false);
    const [checkedScenes, setCheckedScenes] = React.useState({});
    const [selectedScenes, setSelectedScenes] = React.useState(null);
    const [mergeScenes, setMergeScenes] = React.useState();

    const checkedIds = Object.keys(checkedScenes).filter((id) => checkedScenes[id]);

    const { data, loading, refetch } = useQuery(GQL.FindDuplicateScenesDocument, {
      fetchPolicy: "no-cache",
      variables: {
        distance: Number.parseInt(query.get("distance") ?? "0", 10),
        duration_diff: Number.parseFloat(query.get("durationDiff") ?? "1"),
      },
    });
    const sets = React.useMemo(
      () => [...(data?.findDuplicateScenes ?? [])].sort((a, b) => totalSize(b) - totalSize(a)),
      [data?.findDuplicateScenes]
    );
    // In every set, not only in those on this page.
    const checkedInList = sets.flat().filter((scene) => checkedScenes[scene.id]);
    React.useLayoutEffect(() => onTicks(checkedIds, checkedInList));
    React.useLayoutEffect(() => () => onTicks([], []), []);
    const { data: missingPhash } = useQuery(GQL.FindScenesDocument, {
      variables: { scene_filter: { is_missing: "phash" } },
      skip: !hasMissingPhashes,
    });
    const codecs = [...new Set(sets.flat().map(codecOf).filter(Boolean))].sort();
    const requestedCodec = query.get("selectedCodec");
    const selectedCodec = codecs.includes(requestedCodec) ? requestedCodec : codecs[0];

    if (loading) return h("div", { className: "LoadingIndicator" }, "Loading");
    if (!data) return h("div", { className: "ErrorMessage" }, "Error searching for duplicates.");

    const shownSets = sets.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    function setQuery(changes) {
      const newQuery = new URLSearchParams(query);
      for (const [key, value] of Object.entries(changes)) {
        if (value !== undefined) newQuery.set(key, String(value));
        else newQuery.delete(key);
      }
      history.push({ search: newQuery.toString() });
    }

    const resetCheckboxSelection = () =>
      setCheckedScenes(Object.fromEntries(Object.keys(checkedScenes).map((id) => [id, false])));

    function onChangePage(newPage) {
      setQuery({ page: newPage === 1 ? undefined : newPage });
      resetCheckboxSelection();
    }

    function selectAllButPreferredCodec() {
      const others = shownSets
        .filter((set) => set.some((scene) => codecOf(scene) === selectedCodec))
        .flatMap((set) => set.filter((scene) => codecOf(scene) !== selectedCodec));
      setCheckedScenes(Object.fromEntries(others.map((scene) => [scene.id, true])));
    }

    function openDelete(scenes, isMulti) {
      setSelectedScenes(scenes);
      setDeletingScenes(true);
      setIsMultiDelete(isMulti);
    }

    function onDeleteDialogClosed(deleted) {
      setDeletingScenes(false);
      if (deleted) {
        setSelectedScenes(null);
        refetch();
        if (isMultiDelete) setCheckedScenes({});
      }
      resetCheckboxSelection();
    }

    // With ticked copies in the set, only those are merged into this one.
    function openMerge(set, scene) {
      const others = set.filter((other) => other !== scene);
      const ticked = others.filter((other) => checkedScenes[other.id]);
      const sources = ticked.length > 0 ? ticked : others;
      setMergeScenes([scene, ...sources].map((each) => ({ id: each.id, title: titleOf(each) })));
    }

    function onMergeDialogClosed(mergedId) {
      setMergeScenes(undefined);
      if (mergedId) refetch();
    }

    // Stash's button has only an icon.
    const onDeleteChecked = () => openDelete(checkedInList, true);
    const renderPagination = () =>
      h(
        "div",
        { className: "d-flex mt-2 mb-2" },
        h(
          "h6",
          { className: "mr-auto align-self-center" },
          `${sets.length} ${sets.length === 1 ? "set" : "sets"} of duplicates found.`
        ),
        checkedIds.length > 0 &&
          h(ButtonGroup, null, h(Button, { variant: "danger", onClick: onDeleteChecked }, "Delete checked")),
        h(Pagination, {
          itemsPerPage: pageSize,
          currentPage,
          totalItems: sets.length,
          metadataByline: [],
          onChangePage,
        })
      );

    // As in Stash, a row keeps its element only while the same scene is at the same place:
    // the fragment goes by its place, and the row in it by its scene.
    const renderRow = (set, setIndex) => (scene, i) =>
      h(
        React.Fragment,
        { key: i },
        i === 0 && setIndex !== 0 ? h("tr", { className: "separator" }) : undefined,
        h(SceneRow, {
          key: scene.id,
          scene,
          isFirst: i === 0,
          isChecked: Boolean(checkedScenes[scene.id]),
          onCheck: (isChecked) => setCheckedScenes({ ...checkedScenes, [scene.id]: isChecked }),
          onDelete: () => openDelete([scene], false),
          onMerge: () => openMerge(set, scene),
        })
      );

    return h(
      Card,
      { id: "scene-duplicate-checker", className: "col col-xl-12 mx-auto" },
      h(
        "div",
        { className: "duplicate-checker" },
        deletingScenes &&
          selectedScenes &&
          h(DeleteScenesDialog, { selected: selectedScenes, onClose: onDeleteDialogClosed }),
        mergeScenes && h(SceneMergeModal, { scenes: mergeScenes, onClose: onMergeDialogClosed, show: true }),
        h("h4", null, "Duplicate Scenes"),
        h(
          Form,
          null,
          h(
            Dropdown,
            { className: "" },
            h(Dropdown.Toggle, { variant: "secondary" }, "Select Options…"),
            h(
              Dropdown.Menu,
              { className: "bg-secondary text-white" },
              h(Dropdown.Item, { onClick: resetCheckboxSelection }, "Select None"),
              codecs.length > 0 &&
                h(Dropdown.Item, { onClick: selectAllButPreferredCodec }, "Select all but preferred codec")
            )
          )
        ),
        missingPhash?.findScenes.count > 0 &&
          h("p", { className: "lead" }, `Missing phashes for ${missingPhash.findScenes.count} scenes.`),
        renderPagination(),
        h(
          Table,
          { responsive: true, striped: true, className: "duplicate-checker-table" },
          h("tbody", null, shownSets.map((set, setIndex) => set.map(renderRow(set, setIndex))))
        ),
        sets.length === 0 && h("h4", { className: "text-center mt-4" }, "No duplicates found."),
        renderPagination()
      )
    );
  };
}

// --- The whole page ---

function createApp({ client, components, dialogs, basePath, onHistory, onTicks, hasMissingPhashes }) {
  const { HoverPopover } = components;
  const UtilityItems = components["MainNavBar.UtilityItems"];
  const Checker = createChecker({ components, dialogs, onTicks, hasMissingPhashes });

  function OtherPage() {
    const image = h("img", { src: `${ORIGIN}/other.jpg`, alt: "" });
    return h("div", { className: "other-page" }, h(HoverPopover, { content: image }, image));
  }

  function HistoryProbe() {
    onHistory(useHistory());
    return null;
  }

  // Stash shows the utility items twice at once: in the collapsing menu and next to it.
  return function App({ showFirst, showSecond }) {
    const items = h(UtilityItems, null, h(NavLink, { className: "nav-utility", to: "/stats" }, "Stats"));
    const page = h(
      BrowserRouter,
      { basename: basePath },
      h(HistoryProbe),
      h(
        Navbar,
        { collapseOnSelect: true, fixed: "top", expand: "xl", expanded: false, onToggle() {} },
        h(Navbar.Collapse, null, h(Nav, null, showFirst && items)),
        h(Nav, { className: "navbar-buttons" }, showSecond && items)
      ),
      h(
        Switch,
        null,
        h(Route, { path: "/sceneDuplicateChecker", component: Checker }),
        h(Route, { component: OtherPage })
      )
    );
    return h(ApolloProvider, { client }, page);
  };
}

module.exports = { Pagination, createApp, createFakeHoverPopover, createPatches, createStubDialog };
