(function () {
  "use strict";

  const ADDRESS_BRACKETS = { "{": "(", "}": ")" };
  const JSON_BRACKETS = { "(": "{", ")": "}" };

  // Matching each string whole keeps the brackets inside folder names as they are.
  function swapBrackets(text, replacements) {
    return text.replace(/"(?:[^"\\]|\\.)*"|[(){}]/g, (match) => replacements[match] ?? match);
  }

  // The parts stay raw text: decoding and encoding them again could change other filters.
  function splitSearch(search) {
    return search.replace(/^\?/, "").split("&").filter(Boolean);
  }

  function parseFolderCriterion(part) {
    if (!part.startsWith("c=")) return null;
    try {
      const json = swapBrackets(new URLSearchParams(part).get("c"), JSON_BRACKETS);
      const criterion = JSON.parse(json);
      return criterion?.type === "folder" ? criterion : null;
    } catch {
      return null;
    }
  }

  function partsWithoutFolderAndPage(search) {
    return splitSearch(search).filter((part) => !part.startsWith("p=") && !parseFolderCriterion(part));
  }

  function toFolders(items = []) {
    return items.map(({ id, label }) => ({ id, path: label }));
  }

  function readFolderFilter(search) {
    const criterion = splitSearch(search).map(parseFolderCriterion).find(Boolean);
    if (!criterion?.value) return null;
    try {
      const { items, excluded, depth = 0 } = criterion.value;
      return { folders: toFolders(items), excluded: toFolders(excluded), depth };
    } catch {
      return null;
    }
  }

  function withFolder(search, folder) {
    const criterion = {
      type: "folder",
      modifier: "INCLUDES",
      value: { items: [{ id: folder.id, label: folder.path }], excluded: [], depth: -1 },
    };
    const encoded = encodeURIComponent(swapBrackets(JSON.stringify(criterion), ADDRESS_BRACKETS));
    return [...partsWithoutFolderAndPage(search), `c=${encoded}`].join("&");
  }

  function withoutFolder(search) {
    // Stash loads the user's default filter when the address is empty.
    return partsWithoutFolderAndPage(search).join("&") || "p=1";
  }

  const filterUrl = { readFolderFilter, withFolder, withoutFolder };

  if (typeof window !== "undefined") {
    window.SceneFolderFilter = Object.assign(window.SceneFolderFilter || {}, { filterUrl });
  }
  if (typeof module !== "undefined") {
    module.exports = filterUrl;
  }
})();
