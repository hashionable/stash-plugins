(function () {
  "use strict";

  const PLUGIN_ID = "sceneFolderFilter";
  const SEARCH_LIMIT = 100;
  const ALL = -1;
  const TIME_LIMIT = 15000;

  const FOLDERS = "folders { id path basename parent_folder { id } sub_folders { zip_file { id } } }";
  const FIND_FOLDERS = `
    query SceneFolderFilterFolders($folder_filter: FolderFilterType, $filter: FindFilterType) {
      findFolders(folder_filter: $folder_filter, filter: $filter) { ${FOLDERS} }
    }`;
  const FIND_PARENTS = `
    query SceneFolderFilterParents($ids: [ID!]) {
      findFolders(ids: $ids, filter: { per_page: ${ALL} }) { folders { id parent_folders { id } } }
    }`;
  const LOAD_SETTINGS = `
    query SceneFolderFilterSettings {
      configuration { plugins(include: ["${PLUGIN_ID}"]) }
    }`;
  const SAVE_SETTINGS = `
    mutation SceneFolderFilterSaveSettings($input: Map!) {
      configurePlugin(plugin_id: "${PLUGIN_ID}", input: $input)
    }`;

  // PluginApi is looked up for each request, so this file also loads where parts of it are missing.
  function stashClient() {
    return window.PluginApi.utils.StashService.getClient();
  }

  function toDocument(source) {
    return window.PluginApi.libraries.Apollo.gql(source);
  }

  // Without a limit, a save that never gets an answer would hold up all later reading and saving of the favorites.
  function withTimeLimit(request) {
    let timer;
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Stash did not answer in time.")), TIME_LIMIT);
    });
    return Promise.race([request, limit]).finally(() => clearTimeout(timer));
  }

  async function load(source, variables) {
    const { data } = await withTimeLimit(stashClient().query({
      query: toDocument(source),
      variables,
      fetchPolicy: "no-cache",
      // Otherwise trying again would only wait for the same request that got no answer.
      context: { queryDeduplication: false },
    }));
    return data;
  }

  function toFolder({ id, path, basename, parent_folder: parent, sub_folders: subfolders }) {
    // Stash gives a Windows drive the basename "\".
    const name = /^[\\/]?$/.test(basename) ? path : basename;
    return { id, path, name, isTop: !parent, hasChildren: subfolders.some((folder) => !folder.zip_file) };
  }

  async function findFolders(filter, perPage = ALL) {
    const { findFolders: found } = await load(FIND_FOLDERS, {
      folder_filter: { zip_file: { modifier: "IS_NULL" }, ...filter },
      filter: { per_page: perPage, sort: "path" },
    });
    return found.folders.map(toFolder);
  }

  async function topFolders() {
    return findFolders({ parent_folder: { modifier: "IS_NULL" } });
  }

  async function subfolders(id) {
    return findFolders({ parent_folder: { value: [id], modifier: "INCLUDES", depth: 0 } });
  }

  /** The ids of all folders that these folders are in, at any level. Fails if Stash does not know one of them. */
  async function parentIds(ids) {
    const { findFolders: found } = await load(FIND_PARENTS, { ids });
    return [...new Set(found.folders.flatMap((folder) => folder.parent_folders.map(({ id }) => id)))];
  }

  async function searchFolders(text) {
    // Stash itself ignores double quotes at either end of a search.
    const phrase = text.replace(/^[\s"]+|[\s"]+$/g, "");
    if (!phrase) return { folders: [], more: false };

    const filter = { basename: { value: `"${phrase}"`, modifier: "INCLUDES" } };
    // Stash reads _ and % as wildcards, so not every result has the text in its name.
    const hasPhrase = ({ name }) => name.toLowerCase().includes(phrase.toLowerCase());

    const found = await findFolders(filter, SEARCH_LIMIT + 1);
    let matches = found.filter(hasPhrase);
    if (found.length > SEARCH_LIMIT && matches.length <= SEARCH_LIMIT) {
      // Wildcard results took up places, so real matches may have been cut off.
      matches = (await findFolders(filter)).filter(hasPhrase);
    }
    return { folders: matches.slice(0, SEARCH_LIMIT), more: matches.length > SEARCH_LIMIT };
  }

  async function findByPaths(paths) {
    if (!paths.length) return new Map();

    const declarations = paths.map((_, index) => `$path${index}: String!`);
    const fields = paths.map((_, index) => `
      folder${index}: findFolders(
        folder_filter: { path: { value: $path${index}, modifier: EQUALS } }
        filter: { per_page: ${ALL} }
      ) { ${FOLDERS} }`);
    const data = await load(
      `query SceneFolderFilterPaths(${declarations.join(", ")}) {${fields.join("")}\n}`,
      Object.fromEntries(paths.map((path, index) => [`path${index}`, path])),
    );

    const folders = new Map();
    paths.forEach((path, index) => {
      // EQUALS also has wildcards and ignores case.
      const folder = data[`folder${index}`].folders.find((candidate) => candidate.path === path);
      if (folder) folders.set(path, toFolder(folder));
    });
    return folders;
  }

  let lastTurn = Promise.resolve();

  // Reading and saving the favorites happens one after another, so no change is based on an old list.
  function inTurn(task) {
    const result = lastTurn.then(task);
    lastTurn = result.catch(() => {});
    return result;
  }

  async function loadSettings() {
    const { configuration } = await load(LOAD_SETTINGS);
    const settings = configuration.plugins[PLUGIN_ID];
    const saved = Array.isArray(settings?.favorites) ? settings.favorites : [];
    return { ...settings, favorites: saved.filter((favorite) => typeof favorite === "string") };
  }

  function loadFavorites() {
    return inTurn(async () => (await loadSettings()).favorites);
  }

  function setFavorite(path, on) {
    return inTurn(async () => {
      const settings = await loadSettings();
      if (settings.favorites.includes(path) === on) return settings.favorites;

      const favorites = on
        ? [...settings.favorites, path]
        : settings.favorites.filter((favorite) => favorite !== path);
      // Stash replaces all of the plugin's settings, so the others are sent along.
      await withTimeLimit(stashClient().mutate({
        mutation: toDocument(SAVE_SETTINGS),
        variables: { input: { ...settings, favorites } },
        fetchPolicy: "no-cache",
      }));
      return favorites;
    });
  }

  const api = { topFolders, subfolders, parentIds, searchFolders, findByPaths, loadFavorites, setFavorite };

  if (typeof window !== "undefined") {
    window.SceneFolderFilter = Object.assign(window.SceneFolderFilter || {}, { api });
  }
  if (typeof module !== "undefined") {
    module.exports = api;
  }
})();
