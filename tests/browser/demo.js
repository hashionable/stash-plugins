// A page that looks like Stash's Scenes page, with made-up folders and scenes. There is no Stash behind it.
(function () {
  "use strict";

  const { React, ReactDOM, ReactRouterDOM, ReactBootstrap } = window;
  const { createElement: h, useState } = React;

  const FOLDERS = [
    "/media",
    "/media/50% & more",
    "/media/Cooking",
    "/media/Cooking/Baking",
    "/media/Cooking/Soups",
    "/media/Garden",
    "/media/Garden/2024",
    "/media/Garden/2024/Spring",
    "/media/Garden/2024/Spring/April",
    "/media/Garden/2024/Spring/April/Week 2",
    "/media/Garden/2024/Spring/April/Week 2/Greenhouse",
    "/media/Garden/2024/Spring/April/Week 2/Greenhouse/Seedlings",
    "/media/Garden/2024/Spring/April/Week 2/Greenhouse/Seedlings/Tomatoes and peppers",
    "/media/Garden/2024/Spring/April/Week 2/Greenhouse/Seedlings/Tomatoes and peppers/" +
      "Notes on watering, light and temperature, from the first leaves to the last harvest",
    "/media/Holidays",
    "/media/Holidays/2023",
    "/media/Holidays/2023/Lake",
    "/media/Holidays/2024",
    "/media/Holidays/2024/Beach",
    "/media/Holidays/2024/Mountains",
    "/media/Talks and lectures of the community college, spring to autumn",
    "/media/Time-lapse",
    ...Array.from({ length: 500 }, (_, index) => `/media/Time-lapse/Day ${String(index + 1).padStart(3, "0")}`),
    "/media/Workshop (old)",
  ];

  const SCENES = [
    ["Waves in the morning", "/media/Holidays/2024/Beach"],
    ["Bread, step by step", "/media/Cooking/Baking"],
    ["Building a shelf", "/media/Workshop (old)"],
    ["Walk along the shore", "/media/Holidays/2024/Beach"],
    ["Clouds over the valley", "/media/Holidays/2024/Mountains"],
    ["Pumpkin soup", "/media/Cooking/Soups"],
    ["Planting tomatoes", "/media/Garden/2024/Spring"],
    ["Sunset at the pier", "/media/Holidays/2024/Beach"],
    ["Rowing across the lake", "/media/Holidays/2023/Lake"],
    ["Sharpening tools", "/media/Workshop (old)"],
    ["The city wakes up", "/media/Time-lapse/Day 001"],
    ["Apple pie", "/media/Cooking/Baking"],
    ["Building a sandcastle", "/media/Holidays/2024/Beach"],
    ["Trail to the summit", "/media/Holidays/2024/Mountains"],
    ["How maps are made", "/media/Talks and lectures of the community college, spring to autumn"],
    ["Snow is falling", "/media/Time-lapse/Day 214"],
  ];

  const patches = [];
  window.PluginApi = {
    React,
    ReactDOM,
    GQL: { FindRootFoldersForSelectDocument: {} },
    libraries: { ReactRouterDOM, Bootstrap: ReactBootstrap },
    patch: { after: (name, patch) => patches.push(patch) },
  };

  const idOf = (path) => (FOLDERS.includes(path) ? String(FOLDERS.indexOf(path) + 1) : null);

  // For trying things in the browser's console, such as stash.failNext("The disk is full").
  window.stash = window.fakeStash({
    folders: FOLDERS.map((path) => ({ id: idOf(path), path, parent: idOf(path.slice(0, path.lastIndexOf("/"))) })),
    settings: { favorites: ["/media/Holidays/2024/Beach", "/media/Cooking", "/media/Workshop (old)"] },
  });

  const GLYPHS = {
    saved: "M4 2h8v12l-4-3-4 3z",
    filter: "M1.5 2.5h13L10 8.5V14l-4-2.5v-3z",
    down: "M3 6h10l-5 6z",
    play: "M4 2l10 6-10 6z",
    more: "M1 6.5h3v3H1zM6.5 6.5h3v3h-3zM12 6.5h3v3h-3z",
    grid: "M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z",
    list: "M2 3h12v2H2zM2 7h12v2H2zM2 11h12v2H2z",
    sliders: "M1 4h8V2h2v2h4v1.5h-4v2H9v-2H1zM1 11h3V9h2v2h9v1.5H6v2H4v-2H1z",
  };

  const glyph = (name) => h("svg", { className: "glyph", viewBox: "0 0 16 16", "aria-hidden": true }, h("path", { d: GLYPHS[name] }));

  const button = (label, content, className = "") =>
    h("button", { type: "button", className: `btn btn-secondary ${className}`, title: label, "aria-label": label }, content);

  const group = (...buttons) => h("div", { className: "btn-group" }, ...buttons);

  const searchBox = () => h("div", { className: "search-term-input" },
    h("input", { className: "form-control", placeholder: "Search…", "aria-label": "Search" }));

  function Toolbar({ filtered }) {
    return h("div", { className: "filtered-list-toolbar btn-toolbar" },
      searchBox(),
      group(
        button("Saved filters", glyph("saved")),
        button("Edit filter", [glyph("filter"), filtered && h("span", { className: "badge badge-pill badge-info" }, "1")])),
      group(button("Sort by", "Date"), button("Descending", glyph("down"))),
      h("select", { className: "form-control page-size", "aria-label": "Scenes per page" }, h("option", null, "40")),
      group(button("Play", glyph("play"), "play"), button("More", glyph("more"))),
      group(button("Grid", glyph("grid"), "active"), button("List", glyph("list"))));
  }

  function SceneList() {
    const [sidebar, setSidebar] = useState(false);
    const { search } = ReactRouterDOM.useLocation();
    const folders = window.SceneFolderFilter.filterUrl.readFolderFilter(search)?.folders ?? [];
    const scenes = SCENES.filter(([, path]) =>
      !folders.length || folders.some((folder) => `${path}/`.startsWith(`${folder.path}/`)));

    return h("div", { className: `item-list-container${sidebar ? " with-sidebar" : ""}` },
      sidebar && h("div", { className: "sidebar" }, searchBox(),
        ["Performers", "Studios", "Tags", "Folder", "Rating"].map((name) => h("p", { key: name }, name))),
      h("div", { className: "content" },
        h("button", {
          type: "button",
          className: "btn minimal sidebar-toggle",
          "aria-label": "Sidebar",
          onClick: () => setSidebar(!sidebar),
        }, glyph("sliders")),
        h(Toolbar, { filtered: folders.length > 0 }),
        folders.length > 0 && h("div", { className: "filter-tags" },
          h("span", { className: "badge" }, `Folder includes ${folders.map(({ path }) => path).join(", ")}`)),
        h("div", { className: "total text-muted" }, scenes.length ? `1-${scenes.length} of ${scenes.length}` : "0"),
        h("div", { className: "scenes" }, scenes.map(([title, path]) =>
          h("div", { key: title, className: "scene" },
            h("div", { className: "picture" }, glyph("play")),
            h("h5", null, title),
            h("p", null, path))))));
  }

  // Runs the patches as Stash does.
  function FilteredSceneList(props) {
    return patches.reduce((result, patch) => patch(props, result), h(SceneList, props));
  }

  document.addEventListener("DOMContentLoaded", () => {
    ReactDOM.createRoot(document.getElementById("root")).render(
      h(ReactRouterDOM.BrowserRouter, null,
        h("nav", { className: "bar" }, h("strong", null, "Demo"), h("span", null, "Scenes")),
        h(FilteredSceneList, { view: "scenes" })));
  });
})();
