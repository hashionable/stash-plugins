(function () {
  "use strict";

  const SEARCH_DELAY = 250;
  const LOADING = { status: "loading", folders: [] };
  const FAILED = { status: "failed", folders: [] };

  // Drawn here, 16 by 16, so that hundreds of rows stay light.
  const ICONS = {
    arrow: "M5.5 3 10.5 8 5.5 13",
    clear: "M4 4 12 12M12 4 4 12",
    folder: "M1.5 3.5h4.7l1.6 1.8h6.7v7.7h-13z",
    star: "M8 1.6 9.9 5.7 14.4 6.2 11.1 9.3 12 13.8 8 11.5 4 13.8 4.9 9.3 1.6 6.2 6.1 5.7z",
  };

  function Icon({ name }) {
    const { createElement: h } = window.PluginApi.React;
    return h("svg", { className: `sff-icon sff-icon-${name}`, viewBox: "0 0 16 16", "aria-hidden": true },
      h("path", { d: ICONS[name] }));
  }

  // Stash has folders from Windows and other systems, whatever this browser runs on.
  function splitPath(path) {
    const separator = path.startsWith("/") ? "/" : "\\";
    const end = path.lastIndexOf(separator);
    const name = path.slice(end + 1);
    const parent = path.slice(0, end);
    // "/", "C:\" and "\\server\share" have no parent, and Stash names them by their path.
    if (!name || /^\\\\[^\\]*$/.test(parent)) return { name: path, parent: "" };
    // "/" and "C:\" keep their slash.
    return { name, parent: /^([A-Za-z]:)?$/.test(parent) ? parent + separator : parent };
  }

  // Made once, because localeCompare with options is slow for folders with thousands of subfolders.
  const names = new Intl.Collator(undefined, { numeric: true });

  function byName(a, b) {
    return names.compare(a.name, b.name) || a.path.localeCompare(b.path);
  }

  const readyTree = (folders) => ({ status: "ready", folders: [...folders].sort(byName) });

  // Everything that needs React, made when the pop-up is first shown.
  function createPicker(React) {
    const { createElement: h, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React;
    const { api } = window.SceneFolderFilter;

    const indent = (level) => ({ "--sff-level": level });

    function Message({ level = 0, loading, onRetry, children }) {
      const className = `sff-message text-muted${loading ? " sff-loading" : ""}`;
      return h("div", { className, style: indent(level), role: "status" },
        children,
        onRetry && h("button", { type: "button", className: "btn btn-primary btn-sm sff-retry", onClick: onRetry }, "Try again"));
    }

    const loadingMessage = (level) => h(Message, { level, loading: true }, "Loading...");
    const failedMessage = (onRetry, level) => h(Message, { level, onRetry }, "Could not load the folders.");

    // "open" is left out where a folder cannot be opened, as in Favorites. A favorite's id is null if Stash does not
    // know the folder, and undefined while that is being looked up. Top-level folders have no star. A favorite does not
    // say that it is one, so one that was starred earlier can still be removed there.
    const Row = memo(function Row({ folder, level = 0, parent, open, current, starred, onToggle, onChoose, onStar }) {
      const { id, name, path, isTop } = folder;
      const title = id === null ? `${path}\nStash does not know this folder anymore.` : path;
      const label = [
        h(Icon, { key: "icon", name: "folder" }),
        h("span", { key: "name", className: "sff-name" }, name),
        parent && h("span", { key: "parent", className: "sff-parent text-muted" },
          h("span", { className: "sff-path" }, h("bdi", { dir: "ltr" }, parent))),
      ];
      return h("div", { className: "sff-row", style: indent(level) },
        open !== undefined && h("button", {
          type: "button",
          className: "btn minimal sff-arrow",
          "aria-label": `Show subfolders of ${name}`,
          "aria-expanded": open,
          onClick: () => onToggle(folder, !open),
        }, h(Icon, { name: "arrow" })),
        id == null
          ? h("span", { className: `sff-folder${id === null ? " sff-missing" : ""}`, title }, label)
          : h("button", {
            type: "button",
            className: `btn minimal sff-folder${current ? " active" : ""}`,
            title,
            "aria-current": current || undefined,
            onClick: () => onChoose({ id, path }),
          }, label),
        !isTop && h("button", {
          type: "button",
          className: `btn minimal sff-star${starred ? " text-warning" : ""}`,
          "aria-label": starred ? `Remove ${name} from favorites` : `Add ${name} to favorites`,
          "aria-pressed": Boolean(starred),
          disabled: starred === undefined,
          onClick: () => onStar(folder, !starred),
        }, h(Icon, { name: "star" })));
    });

    return function Picker({ currentIds, onChoose, onSearching }) {
      const [text, setText] = useState("");
      const query = text.trim();

      const [top, setTop] = useState(LOADING);
      const [openIds, setOpenIds] = useState(() => new Set());
      const [subfolders, setSubfolders] = useState({}); // by the id of their parent
      const requestedIds = useRef(new Set());

      const [savedPaths, setSavedPaths] = useState(null);
      const [unsaved, setUnsaved] = useState([]); // stars clicked but not yet saved, as { path, on }
      const [favoriteIds, setFavoriteIds] = useState(() => new Map()); // by path; null if Stash has no such folder
      const [favoritesStatus, setFavoritesStatus] = useState(null); // "failed", or "loading" after Try again
      const [treeShown, setTreeShown] = useState(false);
      const [saveError, setSaveError] = useState(null);

      const [results, setResults] = useState(LOADING);
      const [searchAttempt, setSearchAttempt] = useState(0);

      const searchBox = useRef(null);
      const list = useRef(null);
      const treeSection = useRef(null);
      const treePlace = useRef(null); // where the tree was before a change; see rememberTreePlace
      const shown = useRef(false);

      // The pop-up opens at the current folder. That ends when the list is there, or when the user is quicker.
      const goingToCurrent = useRef(currentIds.length > 0);
      const [parentIds, setParentIds] = useState(null); // the folders that the current one is in
      const stayHere = useCallback(() => {
        goingToCurrent.current = false;
      }, []);

      // Replies that arrive after the pop-up has closed are dropped.
      const whileShown = useCallback((promise, onReply, onFailure) => {
        promise.then(
          (reply) => shown.current && onReply(reply),
          (error) => shown.current && onFailure(error),
        );
      }, []);

      // For when the button that has focus is about to go away.
      const focusList = useCallback(() => list.current.focus({ preventScroll: true }), []);

      // Called before the tree is moved or hidden. Afterwards is too late: once the content is shorter, the browser may
      // have scrolled the list by itself. When two changes are drawn together, the place before the first one counts.
      const rememberTreePlace = useCallback((starChanges) => {
        if (treeSection.current) {
          treePlace.current ??= { scrollTop: list.current.scrollTop, offset: treeSection.current.offsetTop };
        }
        if (treePlace.current && starChanges) treePlace.current.starChanged = true;
      }, []);

      const loadSubfolders = useCallback((id) => {
        const show = (state) => setSubfolders((all) => ({ ...all, [id]: state }));
        requestedIds.current.add(id);
        show(LOADING);
        whileShown(api.subfolders(id), (folders) => show(readyTree(folders)), () => {
          requestedIds.current.delete(id);
          show(FAILED);
        });
      }, []);

      const toggle = useCallback(({ id }, open) => {
        setOpenIds((ids) => new Set(open ? [...ids, id] : [...ids].filter((other) => other !== id)));
        if (open && !requestedIds.current.has(id)) loadSubfolders(id);
      }, []);

      const loadTop = useCallback(() => {
        setTop(LOADING);
        whileShown(api.topFolders(), (folders) => {
          setTop(readyTree(folders));
          if (folders.length === 1 && folders[0].hasChildren) toggle(folders[0], true);
        }, () => setTop(FAILED));
      }, []);

      const openParents = useCallback(() => {
        whileShown(api.parentIds(currentIds), (ids) => {
          if (!goingToCurrent.current) return;
          ids.forEach((id) => toggle({ id }, true));
          setParentIds(ids);
        }, stayHere); // for example because the folder is gone; the pop-up then opens as without a filter
      }, []);

      const lookUpFavorites = useCallback((paths) => {
        whileShown(api.findByPaths(paths), (found) => {
          setFavoriteIds((ids) => new Map([...ids, ...paths.map((path) => [path, found.get(path)?.id ?? null])]));
          setFavoritesStatus(null);
        }, () => setFavoritesStatus("failed"));
      }, []);

      const loadFavorites = useCallback(() => {
        setFavoritesStatus(null);
        whileShown(api.loadFavorites(), (paths) => {
          setSavedPaths(paths);
          setTreeShown(true);
          lookUpFavorites(paths);
        }, () => {
          setFavoritesStatus("failed");
          setTreeShown(true);
        });
      }, []);

      const star = useCallback(({ id, path }, on) => {
        const change = { path, on };
        const settle = () => setUnsaved((changes) => changes.filter((other) => other !== change));
        rememberTreePlace(true);
        setSaveError(null);
        setUnsaved((changes) => [...changes, change]);
        if (on) setFavoriteIds((ids) => new Map(ids).set(path, id));
        whileShown(api.setFavorite(path, on), () => {
          settle();
          // Only this change, not the whole list from the reply, so the order of replies does not matter.
          setSavedPaths((paths) => [...paths.filter((other) => other !== path), ...(on ? [path] : [])]);
        }, (error) => {
          rememberTreePlace(true);
          settle();
          setSaveError(error.message);
        });
      }, []);

      const starInFavorites = useCallback((folder, on) => {
        focusList();
        star(folder, on);
      }, []);

      useEffect(() => {
        shown.current = true;
        // On a touch screen, the keyboard for the search box would cover the folders.
        if (window.matchMedia?.("(pointer: coarse)").matches) focusList();
        else searchBox.current.focus({ preventScroll: true });
        loadTop();
        loadFavorites();
        if (goingToCurrent.current) openParents();
        return () => {
          shown.current = false;
        };
      }, []);

      useEffect(() => {
        if (!query) {
          setResults(LOADING);
          return undefined;
        }
        let latest = true;
        // Earlier results stay until the new ones arrive, so the list does not flicker.
        setResults(({ folders }) => ({ status: "loading", folders }));
        const timer = setTimeout(() => {
          api.searchFolders(query).then(
            (found) => latest && setResults({ status: "ready", ...found }),
            () => latest && setResults(FAILED),
          );
        }, SEARCH_DELAY);
        return () => {
          latest = false;
          clearTimeout(timer);
        };
      }, [query, searchAttempt]);

      // New results start at the top.
      useLayoutEffect(() => {
        if (query) list.current.scrollTop = 0;
      }, [!query, results.folders]);

      const favoritePaths = useMemo(() => {
        if (!savedPaths) return null;
        const paths = new Set(savedPaths);
        for (const { path, on } of unsaved) {
          if (on) paths.add(path);
          else paths.delete(path);
        }
        return paths;
      }, [savedPaths, unsaved]);

      // Named by their path, so names and order are the same before and after the look-up.
      const favoriteFolders = useMemo(() => [...(favoritePaths ?? [])]
        .map((path) => ({ id: favoriteIds.get(path), path, ...splitPath(path) }))
        .sort(byName), [favoritePaths, favoriteIds]);

      // The tree comes back from a search where it was. When a star adds or removes a favorite above the tree, the list
      // scrolls along, as far as it can, so that the clicked folder stays under the pointer.
      useLayoutEffect(() => {
        if (!treePlace.current || !treeSection.current) return;
        const { scrollTop, offset, starChanged } = treePlace.current;
        list.current.scrollTop = scrollTop + (starChanged ? treeSection.current.offsetTop - offset : 0);
        treePlace.current = null;
      });

      // Waits for all folders on the way, because each one that arrives later could move the current folder.
      useLayoutEffect(() => {
        if (!goingToCurrent.current || !parentIds || !treeSection.current) return;
        if ([top, ...parentIds.map((id) => subfolders[id])].some(({ status }) => status === "loading")) return;
        goingToCurrent.current = false;
        const current = treeSection.current.querySelector("[aria-current]")?.closest(".sff-row");
        if (!current) return;
        const { clientHeight, offsetTop } = list.current;
        const place = current.offsetTop - offsetTop;
        // If it can be seen without scrolling, the favorites stay in view too.
        if (place + current.offsetHeight <= clientHeight) return;
        list.current.scrollTop = place - (clientHeight - current.offsetHeight) / 2;
      });

      function row(folder, extra) {
        return h(Row, {
          folder,
          current: currentIds.includes(folder.id),
          starred: favoritePaths?.has(folder.path),
          onChoose,
          onStar: star,
          ...extra,
        });
      }

      const retry = (load) => () => {
        focusList();
        load();
      };

      function favorites() {
        if (!favoritePaths) {
          return favoritesStatus === "failed" ? failedMessage(retry(loadFavorites)) : loadingMessage();
        }
        if (!favoritePaths.size) return h(Message, null, "Star a folder to keep it here.");

        const isShared = ({ name }) => favoriteFolders.filter((other) => other.name === name).length > 1;
        return h(React.Fragment, null,
          h("ul", null, favoriteFolders.map((folder) => h("li", { key: folder.path }, row(folder, {
            parent: isShared(folder) ? folder.parent : undefined,
            onStar: starInFavorites,
          })))),
          favoritesStatus === "loading" && loadingMessage(),
          favoritesStatus === "failed" && failedMessage(retry(() => {
            setFavoritesStatus("loading");
            lookUpFavorites([...favoritePaths]);
          })));
      }

      function branch({ status, folders }, level, onRetry) {
        if (status === "loading") return loadingMessage(level);
        if (status === "failed") return failedMessage(retry(onRetry), level);
        return h("ul", null, folders.map((folder) => {
          const { id, hasChildren } = folder;
          const open = hasChildren ? openIds.has(id) : undefined;
          return h("li", { key: id },
            row(folder, { level, open, onToggle: toggle }),
            open && branch(subfolders[id], level + 1, () => loadSubfolders(id)));
        }));
      }

      function tree() {
        return top.status === "ready" && !top.folders.length
          ? h(Message, null, "Stash has no folders yet. Scan your library first.")
          : branch(top, 0, loadTop);
      }

      function favoritesAndTree() {
        if (!treeShown) return loadingMessage();
        return h(React.Fragment, null,
          h("section", null, h("h6", { className: "text-muted" }, "Favorites"), favorites()),
          h("section", { ref: treeSection, className: "sff-tree" },
            h("h6", { className: "text-muted" }, "All folders"), tree()));
      }

      function searchResults() {
        const { status, folders, more } = results;
        if (status === "failed") return failedMessage(retry(() => setSearchAttempt((attempt) => attempt + 1)));
        if (!folders.length) return status === "loading" ? loadingMessage() : h(Message, null, "No folders found.");
        const loading = status === "loading";
        return h("div", { className: loading ? "sff-loading" : undefined, "aria-busy": loading },
          h("ul", null, folders.map((folder) =>
            h("li", { key: folder.id }, row(folder, { parent: splitPath(folder.path).parent })))),
          more && h(Message, null, "Showing the first 100. Type more to narrow it down."));
      }

      function changeText({ target }) {
        stayHere();
        if (!query) rememberTreePlace();
        setText(target.value);
        onSearching(Boolean(target.value.trim()));
      }

      return h("div", { className: "sff-picker" },
        h("input", {
          ref: searchBox,
          type: "text",
          className: "form-control text-input",
          placeholder: "Find a folder...",
          "aria-label": "Find a folder",
          autoComplete: "off",
          value: text,
          onChange: changeText,
        }),
        h("div", {
          ref: list,
          className: "sff-list",
          tabIndex: -1,
          onKeyDown: stayHere,
          onPointerDown: stayHere,
          onWheel: stayHere,
        },
          query ? searchResults() : favoritesAndTree()),
        // Below the list, so that it does not push the folders away from the pointer.
        saveError !== null && h("div", { className: "sff-error bg-danger text-white rounded", role: "alert" },
          `Could not save the favorite: ${saveError}`));
    };
  }

  let Content;

  // PluginApi is first used here, so this file also loads where parts of it are missing.
  function Picker(props) {
    const { React } = window.PluginApi;
    Content ??= createPicker(React);
    return React.createElement(Content, props);
  }

  if (typeof window !== "undefined") {
    window.SceneFolderFilter = Object.assign(window.SceneFolderFilter || {}, { Picker, Icon, splitPath });
  }
  if (typeof module !== "undefined") {
    module.exports = Picker;
  }
})();
