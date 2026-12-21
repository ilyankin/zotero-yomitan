/**
 * @typedef {{
 *   exists(path: string): Promise<boolean>,
 *   readJSON(path: string): Promise<unknown>,
 *   writeJSON(path: string, data: unknown): Promise<unknown>,
 * }} StorageIO
 */

/**
 * @param {{io?: StorageIO | null, logError?: (error: unknown) => void}} [options]
 * @returns {import("../../types/runtime.js").StorageManager}
 */
export function createStorageManager({
  io = typeof IOUtils !== "undefined" ? IOUtils : null,
  logError = (error) => {
    if (typeof Zotero !== "undefined") Zotero.logError(error);
  },
} = {}) {
  /** @type {string | null} */
  let storagePath = null;
  /** @type {import("../../types/runtime.js").StorageRecord | null} */
  let localCache = null;
  /** @type {Promise<import("../../types/runtime.js").StorageRecord> | null} */
  let loadPromise = null;
  let writeChain = Promise.resolve();
  /** @type {import("../../types/runtime.js").StorageRecord} */
  let sessionCache = {};

  /** @returns {Promise<import("../../types/runtime.js").StorageRecord>} */
  function loadLocal() {
    if (localCache !== null) return Promise.resolve({...localCache});
    if (!loadPromise) {
      const targetPath = storagePath;
      loadPromise = (async () => {
        /** @type {import("../../types/runtime.js").StorageRecord} */
        let loaded = {};
        try {
          if (targetPath && io && (await io.exists(targetPath))) {
            const data = await io.readJSON(targetPath);
            if (data && typeof data === "object" && !Array.isArray(data)) {
              loaded = /** @type {import("../../types/runtime.js").StorageRecord} */ (data);
            }
          }
        } catch (error) {
          logError(error);
        }
        if (localCache === null && storagePath === targetPath) {
          localCache = loaded;
        }
        loadPromise = null;
        return {...(localCache ?? loaded)};
      })();
    }
    return loadPromise;
  }

  async function flushLocal() {
    const targetPath = storagePath;
    if (!targetPath || localCache === null || !io) return;
    const snapshot = {...localCache};
    writeChain = writeChain
      .then(async () => {
        await io.writeJSON(targetPath, snapshot);
      })
      .catch((error) => logError(error));
    await writeChain;
  }

  /** @type {import("../../types/runtime.js").StorageLocalArea} */
  const storageLocal = {
    getAll: () => loadLocal(),
    set: async (items) => {
      await loadLocal();
      localCache ??= {};
      Object.assign(localCache, items);
      await flushLocal();
    },
    remove: async (keys) => {
      await loadLocal();
      localCache ??= {};
      for (const key of keys) delete localCache[key];
      await flushLocal();
    },
    clear: async () => {
      localCache = {};
      loadPromise = null;
      await flushLocal();
    },
  };

  /** @type {import("../../types/runtime.js").StorageSessionArea} */
  const storageSession = {
    getAll: () => ({...sessionCache}),
    set: (items) => {
      Object.assign(sessionCache, items);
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
      storagePath = path;
      localCache = null;
      loadPromise = null;
    },
    getPath() {
      return storagePath;
    },
    storageLocal,
    storageSession,
  };
}
