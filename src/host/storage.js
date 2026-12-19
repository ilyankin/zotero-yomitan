export function createStorageManager({
  io = typeof IOUtils !== "undefined" ? IOUtils : null,
  logError = (error) => {
    if (typeof Zotero !== "undefined") Zotero.logError(error);
  },
} = {}) {
  let storagePath = null;
  let localCache = null;
  let loadPromise = null;
  let writeChain = Promise.resolve();
  let sessionCache = {};

  function loadLocal() {
    if (localCache !== null) return Promise.resolve({...localCache});
    if (!loadPromise) {
      const targetPath = storagePath;
      loadPromise = (async () => {
        let loaded = {};
        try {
          if (targetPath && io && (await io.exists(targetPath))) {
            const data = await io.readJSON(targetPath);
            if (data && typeof data === "object" && !Array.isArray(data)) {
              loaded = data;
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
    if (!storagePath || localCache === null || !io) return;
    const snapshot = {...localCache};
    writeChain = writeChain
      .then(async () => {
        await io.writeJSON(storagePath, snapshot);
      })
      .catch((error) => logError(error));
    await writeChain;
  }

  const storageLocal = {
    getAll: () => loadLocal(),
    set: async (items) => {
      await loadLocal();
      Object.assign(localCache, items);
      await flushLocal();
    },
    remove: async (keys) => {
      await loadLocal();
      for (const key of keys) delete localCache[key];
      await flushLocal();
    },
    clear: async () => {
      localCache = {};
      loadPromise = null;
      await flushLocal();
    },
  };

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
