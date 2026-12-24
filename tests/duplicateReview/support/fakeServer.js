// The fake Stash's data: scenes in memory, a server that answers for them, and the real
// Apollo Client on top of it. No network.
const { ORIGIN } = require("./browser.js");
const { ApolloClient, ApolloLink, InMemoryCache, Observable, gql } = require("@apollo/client");

const API_KEY = "secret-api-key"; // in every direct stream address; it must never be shown or logged

// --- Test data ---

function makeScene(id, overrides = {}) {
  const file = {
    id: `f${id}`,
    path: `/data/test/${id}.mp4`,
    size: 1000,
    duration: 30,
    width: 1920,
    height: 1080,
    bit_rate: 5000000,
    video_codec: "h264",
  };
  return {
    id,
    title: `Scene ${id}`,
    files: [file],
    paths: {
      sprite: `${ORIGIN}/scene/${id}_sprite.jpg`,
      screenshot: `${ORIGIN}/scene/${id}/screenshot`,
      stream: `${ORIGIN}/scene/${id}/stream?apikey=${API_KEY}`,
    },
    tags: [],
    performers: [],
    groups: [],
    galleries: [],
    scene_markers: [],
    organized: false,
    sceneStreams: [{ url: `${ORIGIN}/scene/${id}/stream`, mime_type: "video/mp4", label: "Direct stream" }],
    ...overrides,
  };
}

// --- Stash's queries, with the fields that makeScene has, and its mutations ---

const SCENE_FIELDS = `
  id
  title
  organized
  files { id path size duration width height bit_rate video_codec }
  paths { sprite screenshot stream }
  tags { id name }
  performers { id name disambiguation }
  groups { group { id name } scene_index }
  galleries { id title files { path } folder { path } }
  scene_markers { id title seconds primary_tag { id name } }
  o_counter
`;

const GQL = {
  FindScenesDocument: gql`
    query FindScenes($scene_filter: SceneFilterType) {
      findScenes(scene_filter: $scene_filter) { count }
    }
  `,
  FindDuplicateScenesDocument: gql`
    query FindDuplicateScenes($distance: Int, $duration_diff: Float) {
      findDuplicateScenes(distance: $distance, duration_diff: $duration_diff) { ${SCENE_FIELDS} }
    }
  `,
  FindSceneDocument: gql`
    query FindScene($id: ID!, $checksum: String) {
      findScene(id: $id, checksum: $checksum) {
        ${SCENE_FIELDS}
        sceneStreams { url mime_type label }
      }
    }
  `,
};

const MUTATIONS = {
  SceneMerge: gql`
    mutation SceneMerge($destination: ID!, $source: [ID!]!) {
      sceneMerge(input: { destination: $destination, source: $source }) { id }
    }
  `,
  ScenesDestroy: gql`
    mutation ScenesDestroy($ids: [ID!]!, $delete_file: Boolean) {
      scenesDestroy(input: { ids: $ids, delete_file: $delete_file })
    }
  `,
};

// --- The server ---

function createServer(groups, missingPhashes) {
  const scenes = new Map(groups.flat().map((scene) => [scene.id, structuredClone(scene)]));
  const sets = groups.map((group) => group.map((scene) => scene.id));
  const log = [];
  const deletedFiles = [];
  const failures = new Map();
  const lostReplies = new Map();
  const gates = new Map();
  const disk = { missing: new Set(), transcodes: new Map(), ignoresRange: false, replies: [] };

  const queries = {
    FindDuplicateScenes: () => ({
      findDuplicateScenes: sets
        .map((ids) => ids.filter((id) => scenes.has(id)).map((id) => scenes.get(id)))
        .filter((set) => set.length > 1)
        .map((set) => set.map(({ sceneStreams, ...slim }) => slim)),
    }),
    FindScenes: () => ({ findScenes: { count: missingPhashes } }),
    FindScene: ({ id }) => ({
      findScene: scenes.has(id) ? { sceneStreams: [], ...scenes.get(id) } : null,
    }),
  };

  // Files move over, the destination's primary file stays first, and the source scenes
  // go. No file is deleted.
  function mergeScenes(destinationId, sourceIds) {
    if (sourceIds.includes(destinationId)) throw new Error("destination scene cannot be in source list");
    for (const id of [destinationId, ...sourceIds]) {
      if (!scenes.has(id)) throw new Error(`scene with id ${id} not found`);
    }
    for (const id of sourceIds) {
      scenes.get(destinationId).files.push(...scenes.get(id).files);
      scenes.delete(id);
    }
  }

  function destroyScenes({ ids, delete_file: deleteFile }) {
    for (const id of ids) {
      if (!scenes.has(id)) throw new Error(`scene with id ${id} not found`);
      if (deleteFile) deletedFiles.push(...scenes.get(id).files.map((file) => file.id));
      scenes.delete(id);
    }
  }

  // The reply is decided when the request arrives; a hold only delays it, so a held reply
  // can be out of date by the time it is seen.
  async function request(kind, name, variables, options, answer) {
    log.push({ kind, name, variables: structuredClone(variables), ...options });
    const gate = gates.get(name);
    let reply;
    let error = failures.get(name);
    try {
      if (!error) reply = structuredClone(answer());
    } catch (cause) {
      error = cause;
    }
    error ??= lostReplies.get(name);
    await gate?.promise;
    if (error) throw error;
    return reply;
  }

  // Stash's direct stream: a generated transcode instead of the main file if there is one,
  // even when the file itself is gone.
  function readStream(id) {
    const file = scenes.get(id)?.files[0];
    if (!file) return { status: 404 };
    const total = disk.transcodes.get(id);
    if (total !== undefined) return { status: 206, total };
    if (disk.missing.has(file.id) || deletedFiles.includes(file.id)) return { status: 404 };
    return disk.ignoresRange ? { status: 200 } : { status: 206, total: file.size };
  }

  // window.fetch, for direct streams only. Like the browser's, it can put the address in an error.
  async function fetchStream(address, { headers, cache, signal }) {
    const [, id] = new URL(address).pathname.match(/^\/scene\/(\d+)\/stream$/);
    const record = { isEnded: false, isRead: false };
    disk.replies.push(record);
    const ended = new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => {
        record.isEnded = true;
        reject(new Error(`The request to ${address} was ended`));
      });
    });
    ended.catch(() => {});
    const options = structuredClone({ headers, cache });
    const answer = request("query", "Stream", { id }, options, () => readStream(id));
    const { status, total } = await Promise.race([answer, ended]);
    const pull = (controller) => {
      record.isRead = true;
      controller.enqueue(new Uint8Array(1));
    };
    return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }), {
      status,
      headers: status === 206 ? { "Content-Range": `bytes 0-0/${total}` } : {},
    });
  }

  return {
    scenes,
    deletedFiles,
    disk,
    fetchStream,
    log,
    // Of Apollo's context, only this is logged. It also holds the whole cache, and printing that
    // in a failed test takes minutes.
    query: (name, variables = {}, { queryDeduplication } = {}) =>
      request("query", name, variables, { context: { queryDeduplication } }, () => queries[name](variables)),
    sceneMerge: (destination, source) =>
      request("mutation", "SceneMerge", { destination, source }, {}, () => {
        mergeScenes(destination, source);
        return { sceneMerge: { id: destination } };
      }),
    scenesDestroy: (input) =>
      request("mutation", "ScenesDestroy", input, {}, () => {
        destroyScenes(input);
        return { scenesDestroy: true };
      }),
    fail(name, message = `${name} failed`) {
      failures.set(name, new Error(message));
    },
    recover: (name) => failures.delete(name),
    // The server does its work, but the answer is an error, as when a connection drops.
    loseReply: (name, message = "connection lost") => lostReplies.set(name, new Error(message)),
    // Returns a function that lets go of only what this hold has caught, for replies that
    // must arrive out of order.
    hold(name) {
      const gate = Promise.withResolvers();
      gates.set(name, gate);
      return gate.resolve;
    },
    release(name) {
      gates.get(name).resolve();
      gates.delete(name);
    },
    mergeScenes,
  };
}

// Stash's client, except that its last link asks the fake server instead of the network.
function createClient(server) {
  const ask = ({ operationName, variables, getContext }) => {
    if (operationName === "SceneMerge") return server.sceneMerge(variables.destination, variables.source);
    if (operationName === "ScenesDestroy") return server.scenesDestroy(variables);
    return server.query(operationName, variables, getContext());
  };
  const link = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        ask(operation).then(
          (data) => {
            observer.next({ data });
            observer.complete();
          },
          (error) => observer.error(error)
        );
      })
  );
  // The suggestion to install the developer tools would keep the process alive for 10 seconds.
  return new ApolloClient({ link, cache: new InMemoryCache(), devtools: { enabled: false } });
}

module.exports = { API_KEY, GQL, MUTATIONS, createClient, createServer, makeScene };
