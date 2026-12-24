// A stand-in for the Stash server. It also runs in a browser page that has the graphql package as window.graphql.
(function () {
  "use strict";

  const { buildSchema, executeSync, parse, validate } =
    typeof require === "function" ? require("graphql") : window.graphql;

  // Only what the plugin uses, so a request for anything else fails.
  const schema = buildSchema(`
    scalar Map
    scalar PluginConfigMap

    enum CriterionModifier { EQUALS INCLUDES IS_NULL }
    input StringCriterionInput { value: String!, modifier: CriterionModifier! }
    input MultiCriterionInput { value: [ID!], modifier: CriterionModifier! }
    input HierarchicalMultiCriterionInput { value: [ID!], modifier: CriterionModifier!, depth: Int }
    input FolderFilterType {
      path: StringCriterionInput
      basename: StringCriterionInput
      parent_folder: HierarchicalMultiCriterionInput
      zip_file: MultiCriterionInput
    }
    input FindFilterType { per_page: Int, sort: String }

    type BasicFile { id: ID! }
    type Folder {
      id: ID!
      path: String!
      basename: String!
      parent_folder: Folder
      parent_folders: [Folder!]!
      zip_file: BasicFile
      sub_folders: [Folder!]!
    }
    type FindFoldersResultType { folders: [Folder!]! }
    type ConfigResult { plugins(include: [ID!]): PluginConfigMap! }

    type Query {
      findFolders(folder_filter: FolderFilterType, filter: FindFilterType, ids: [ID!]): FindFoldersResultType!
      configuration: ConfigResult!
    }
    type Mutation { configurePlugin(plugin_id: ID!, input: Map!): Map! }
  `);

  const PLUGIN_ID = "sceneFolderFilter";
  const DEFAULT_PER_PAGE = 25;

  // As over a network, neither side can change the other's objects.
  const copy = (value) => JSON.parse(JSON.stringify(value));

  // Stash names a drive "\" and the root "/".
  function basename(path) {
    const windowsRoot = /^(?:[A-Za-z]:|\\\\[^\\]+\\[^\\]+)/;
    const separator = windowsRoot.test(path) ? "\\" : "/";
    return path.replace(windowsRoot, "").split(separator).filter(Boolean).pop() ?? separator;
  }

  // SQLite's LIKE: only A to Z match without regard to case.
  function like(text, pattern) {
    const lower = (value) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
    const source = lower(pattern)
      .replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")
      .replace(/%/g, ".*")
      .replace(/_/g, ".");
    return new RegExp(`^${source}$`, "su").test(lower(text));
  }

  function includes(text, search) {
    const trimmed = search.trim();
    const phrase = trimmed.replace(/^"+|"+$/g, "");
    const alternatives = phrase === trimmed ? trimmed.split(/\s+/) : [phrase];
    return alternatives.some((part) => like(text, `%${part}%`));
  }

  function unsupported(criterion) {
    throw new Error(`The fake Stash does not know this filter: ${JSON.stringify(criterion)}`);
  }

  function matchesText(text, criterion) {
    if (!criterion) return true;
    if (criterion.modifier === "EQUALS") return like(text, criterion.value);
    if (criterion.modifier === "INCLUDES") return includes(text, criterion.value);
    return unsupported(criterion);
  }

  function matchesParent({ parent }, criterion) {
    if (!criterion) return true;
    if (criterion.modifier === "IS_NULL") return parent == null;
    if (criterion.modifier === "INCLUDES" && !criterion.depth) return criterion.value.includes(String(parent));
    return unsupported(criterion);
  }

  function matchesZip({ zip }, criterion) {
    if (!criterion) return true;
    return criterion.modifier === "IS_NULL" ? !zip : unsupported(criterion);
  }

  function findFolders(folders, filter = {}, { per_page: perPage = DEFAULT_PER_PAGE, sort } = {}) {
    const found = folders.filter((folder) =>
      matchesText(folder.path, filter.path) &&
      matchesText(basename(folder.path), filter.basename) &&
      matchesParent(folder, filter.parent_folder) &&
      matchesZip(folder, filter.zip_file));
    if (sort === "path") found.sort((a, b) => (a.path < b.path ? -1 : 1));
    else if (sort) throw new Error(`The fake Stash cannot sort by ${sort}`);
    return perPage < 0 ? found : found.slice(0, perPage);
  }

  /**
   * Puts a fake Stash in window.PluginApi, in place of an earlier one.
   *
   * folders: [{ id, path, parent, zip }], where parent is a folder id, and zip is true for a folder inside a zip file.
   * settings: the plugin's saved settings.
   */
  function fakeStash({ folders = [], settings = {} } = {}) {
    const requests = [];
    const failures = { load: [], save: [] };
    const holds = new Set();

    const toFolder = (folder) => ({
      id: folder.id,
      path: folder.path,
      basename: basename(folder.path),
      parent_folder: () => folders.filter(({ id }) => String(id) === String(folder.parent)).map(toFolder)[0],
      parent_folders: () => parentsOf(folder).map(toFolder),
      zip_file: folder.zip ? { id: `zip-${folder.id}` } : null,
      sub_folders: () => folders.filter(({ parent }) => String(parent) === String(folder.id)).map(toFolder),
    });

    const byId = (id) => folders.find((folder) => String(folder.id) === String(id));

    // From the immediate parent to the top.
    const parentsOf = ({ parent }) => (parent == null ? [] : [byId(parent), ...parentsOf(byId(parent))]);

    function foldersByIds(ids) {
      return ids.map((id) => {
        const folder = byId(id);
        if (!folder) throw new Error(`folder with id ${id} not found`);
        return folder;
      });
    }

    const server = {
      findFolders: ({ folder_filter: folderFilter, filter, ids }) =>
        ({ folders: (ids ? foldersByIds(ids) : findFolders(folders, folderFilter, filter)).map(toFolder) }),
      configuration: {
        // Stash leaves out plugins without settings.
        plugins: ({ include }) =>
          (include.includes(PLUGIN_ID) && Object.keys(settings ?? {}).length ? { [PLUGIN_ID]: settings } : {}),
      },
      configurePlugin: ({ plugin_id: id, input }) => {
        if (id !== PLUGIN_ID) throw new Error(`Settings saved for another plugin: ${id}`);
        settings = input;
        return settings;
      },
    };

    function run(document, variableValues) {
      const errors = validate(schema, document);
      return errors.length ? { errors } : executeSync({ schema, document, variableValues, rootValue: server });
    }

    async function answer(kind, document, { variables = {}, fetchPolicy }) {
      if (fetchPolicy !== "no-cache") throw new Error("The plugin must not use Stash's own cache");
      const sent = copy(variables);
      requests.push({ name: document.definitions[0].name?.value, variables: sent });
      const failure = failures[kind].shift();
      const { data, errors } = failure ? { errors: [new Error(failure)] } : run(document, sent);
      const reply = errors ? null : copy(data);
      await [...holds].at(-1);
      if (errors) throw new Error(errors.map(({ message }) => message).join("\n"));
      return { data: reply };
    }

    const client = {
      query: ({ query, ...options }) => answer("load", query, options),
      mutate: ({ mutation, ...options }) => answer("save", mutation, options),
    };

    const pluginApi = (window.PluginApi ??= {});
    pluginApi.libraries ??= {};
    pluginApi.libraries.Apollo ??= {};
    pluginApi.libraries.Apollo.gql ??= (source) => parse(source);
    pluginApi.utils ??= {};
    pluginApi.utils.StashService ??= {};
    pluginApi.utils.StashService.getClient = () => client;

    return {
      /** The settings as they are now, also after a save replaced them. */
      get settings() {
        return settings;
      },
      /** Every request so far, as { name, variables }. */
      requests,
      /** Makes the next request that saves fail or, with kind "load", the next one that loads. */
      failNext(message, kind = "save") {
        failures[kind].push(message);
      },
      /**
       * Holds back the replies to requests made from now on, until the returned function is called.
       * After a second hold(), new requests wait for that one, so replies can be released in any order.
       */
      hold() {
        let release;
        const held = new Promise((resolve) => {
          release = resolve;
        });
        holds.add(held);
        return () => {
          holds.delete(held);
          release();
        };
      },
    };
  }

  if (typeof module !== "undefined") {
    module.exports = { fakeStash };
  } else {
    window.fakeStash = fakeStash;
  }
})();
