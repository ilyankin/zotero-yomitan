/**
 * @typedef {{
 *   exists(path: string): Promise<boolean>,
 *   readJSON(path: string): Promise<unknown>,
 *   writeJSON(path: string, data: unknown, options?: {tmpPath: string, backupFile: string, flush: boolean}): Promise<unknown>,
 * }} StorageIO
 */

/**
 * Settings use the existing JSON format; clone without depending on window-only globals.
 * @template T
 * @param {T} value
 * @returns {T}
 */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * @param {{io?: StorageIO | null, logError?: (error: unknown) => void,
 *   onError?: (operation: "read" | "write") => void, onRecovery?: () => void}} [options]
 * @returns {import("../../types/runtime.js").StorageManager}
 */
export function createStorageManager({
  io = typeof IOUtils !== "undefined" ? IOUtils : null,
  logError = (error) => {
    if (typeof Zotero !== "undefined") Zotero.logError(error);
  },
  onError = () => {},
  onRecovery = () => {},
} = {}) {
  /** @typedef {{path: string | null, cache: import("../../types/runtime.js").StorageRecord | null, recovered: boolean}} State */
  /** @type {State} */
  let state = {path: null, cache: null, recovered: false};
  let chain = Promise.resolve();
  /** @type {import("../../types/runtime.js").StorageRecord} */
  let sessionCache = {};

  /** @param {string} path */
  async function readRecord(path) {
    const data = await /** @type {StorageIO} */ (io).readJSON(path);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new SyntaxError("Storage JSON must contain an object");
    }
    return /** @type {import("../../types/runtime.js").StorageRecord} */ (data);
  }

  /** @param {State} target */
  async function load(target) {
    if (target.cache !== null) return target.cache;
    if (!target.path) return (target.cache = {});
    if (!io) throw new Error("Storage IO is unavailable");
    let corrupt = false;
    try {
      if (await io.exists(target.path)) {
        target.cache = await readRecord(target.path);
        return target.cache;
      }
    } catch (error) {
      // Access failures must remain retryable; never replace unreadable settings with defaults.
      if (!(error && typeof error === "object" && "name" in error && error.name === "SyntaxError")) {
        throw error;
      }
      corrupt = true;
      logError(error);
    }
    const backupPath = `${target.path}.bak`;
    if (await io.exists(backupPath)) {
      const restored = await readRecord(backupPath);
      target.cache = restored;
      target.recovered = true;
      onRecovery();
      return restored;
    }
    if (corrupt) throw new Error("Storage is corrupt and no usable backup is available");
    return (target.cache = {});
  }

  /**
   * @template T
   * @param {"read" | "write"} operation
   * @param {(target: State) => Promise<T>} action
   */
  function enqueue(operation, action) {
    const target = state;
    const result = chain
      .then(() => action(target))
      .catch((error) => {
        logError(error);
        onError(operation);
        throw error;
      });
    // A rejected operation is visible to its caller and cannot poison later retries.
    chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /** @param {(record: import("../../types/runtime.js").StorageRecord) => void} change */
  function mutate(change) {
    return enqueue("write", async (target) => {
      const snapshot = clone(await load(target));
      change(snapshot);
      if (target.path) {
        await /** @type {StorageIO} */ (io).writeJSON(target.path, snapshot, {
          tmpPath: `${target.path}.tmp`,
          // Preserve the known good backup when replacing a corrupt primary file.
          backupFile: `${target.path}.${target.recovered ? "corrupt" : "bak"}`,
          flush: true,
        });
      }
      target.cache = snapshot;
      target.recovered = false;
    });
  }

  /** @type {import("../../types/runtime.js").StorageLocalArea} */
  const storageLocal = {
    getAll: () => enqueue("read", async (target) => clone(await load(target))),
    set: (items) => {
      const copy = clone(items);
      return mutate((record) => Object.assign(record, copy));
    },
    remove: (keys) => {
      const copy = [...keys];
      return mutate((record) => {
        for (const key of copy) delete record[key];
      });
    },
    clear: () =>
      mutate((record) => {
        for (const key of Object.keys(record)) delete record[key];
      }),
  };

  /** @type {import("../../types/runtime.js").StorageSessionArea} */
  const storageSession = {
    getAll: () => clone(sessionCache),
    set: (items) => {
      Object.assign(sessionCache, clone(items));
    },
    remove: (keys) => {
      for (const k of keys) delete sessionCache[k];
    },
    clear: () => {
      sessionCache = {};
    },
  };

  return {
    setPath(path) {
      state = {path, cache: null, recovered: false};
    },
    getPath() {
      return state.path;
    },
    storageLocal,
    storageSession,
  };
}
