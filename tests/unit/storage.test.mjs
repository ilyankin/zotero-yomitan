import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {createStorageManager} from "../../src/host/storage.js";

describe("createStorageManager", () => {
  it("loads existing JSON, caches reads, returns defensive copies, and serializes writes", async () => {
    const files = new Map([["/tmp/yomitan-storage.json", {existing: 1}]]);
    let readCount = 0;
    const writeLog = [];
    const fakeIo = {
      exists: async (path) => files.has(path),
      readJSON: async (path) => {
        readCount++;
        return {...files.get(path)};
      },
      writeJSON: async (path, data) => {
        writeLog.push({...data});
        files.set(path, {...data});
      },
    };

    const mgr = createStorageManager({io: fakeIo, logError: () => {}});
    mgr.setPath("/tmp/yomitan-storage.json");
    assert.equal(mgr.getPath(), "/tmp/yomitan-storage.json");

    // Concurrent reads coalesce into one disk read.
    const [first, second] = await Promise.all([mgr.storageLocal.getAll(), mgr.storageLocal.getAll()]);
    assert.deepEqual(first, {existing: 1});
    assert.deepEqual(second, {existing: 1});
    assert.equal(readCount, 1);

    // Mutating returned objects does not corrupt the internal cache.
    first.existing = 999;
    assert.deepEqual(await mgr.storageLocal.getAll(), {existing: 1});
    assert.equal(readCount, 1);

    await mgr.storageLocal.set({a: 2, b: 3});
    await mgr.storageLocal.remove(["existing"]);
    assert.deepEqual(await mgr.storageLocal.getAll(), {a: 2, b: 3});

    await mgr.storageLocal.clear();
    assert.deepEqual(await mgr.storageLocal.getAll(), {});
    assert.deepEqual(writeLog, [{existing: 1, a: 2, b: 3}, {a: 2, b: 3}, {}]);
  });

  it("ignores non-object JSON payloads and non-existent files without errors", async () => {
    for (const payload of [[1, 2, 3], null, "text", 42]) {
      const errors = [];
      const mgr = createStorageManager({
        io: {
          exists: async () => true,
          readJSON: async () => payload,
          writeJSON: async () => {},
        },
        logError: (err) => errors.push(err),
      });
      mgr.setPath("/tmp/non-object.json");
      assert.deepEqual(await mgr.storageLocal.getAll(), {});
      assert.equal(errors.length, 0);
    }

    let readCalled = false;
    const mgrMissing = createStorageManager({
      io: {
        exists: async () => false,
        readJSON: async () => {
          readCalled = true;
          return {unexpected: true};
        },
        writeJSON: async () => {},
      },
      logError: () => {},
    });
    mgrMissing.setPath("/tmp/missing.json");
    assert.deepEqual(await mgrMissing.storageLocal.getAll(), {});
    assert.equal(readCalled, false);
  });

  it("handles missing path, null IO, write failures, and path changes mid-load", async () => {
    let ioTouched = false;
    const noPathMgr = createStorageManager({
      io: {
        exists: async () => {
          ioTouched = true;
          return true;
        },
        readJSON: async () => ({}),
        writeJSON: async () => {
          ioTouched = true;
        },
      },
      logError: () => {},
    });
    assert.equal(noPathMgr.getPath(), null);
    assert.deepEqual(await noPathMgr.storageLocal.getAll(), {});
    await noPathMgr.storageLocal.set({inMemoryOnly: true});
    assert.deepEqual(await noPathMgr.storageLocal.getAll(), {inMemoryOnly: true});
    assert.equal(ioTouched, false);

    // Default options without global IOUtils / Zotero work cleanly.
    const defaultMgr = createStorageManager();
    defaultMgr.setPath("/tmp/no-io.json");
    await defaultMgr.storageLocal.set({x: 1});
    assert.deepEqual(await defaultMgr.storageLocal.getAll(), {x: 1});

    // Write errors are caught and forwarded to logError.
    const writeErrors = [];
    const failingWriteMgr = createStorageManager({
      io: {
        exists: async () => false,
        readJSON: async () => ({}),
        writeJSON: async () => {
          throw new Error("disk full");
        },
      },
      logError: (err) => writeErrors.push(err),
    });
    failingWriteMgr.setPath("/tmp/full.json");
    await failingWriteMgr.storageLocal.set({a: 1});
    assert.equal(writeErrors.length, 1);

    // Changing storage path mid-load discards stale disk result for the new path.
    let releaseRead;
    const readGate = new Promise((resolve) => {
      releaseRead = resolve;
    });
    const switchMgr = createStorageManager({
      io: {
        exists: async () => true,
        readJSON: async (path) => {
          if (path === "/tmp/old.json") {
            await readGate;
            return {stale: true};
          }
          return {fresh: true};
        },
        writeJSON: async () => {},
      },
      logError: () => {},
    });
    switchMgr.setPath("/tmp/old.json");
    const staleLoad = switchMgr.storageLocal.getAll();
    switchMgr.setPath("/tmp/new.json");
    releaseRead();
    assert.deepEqual(await staleLoad, {stale: true});
    assert.deepEqual(await switchMgr.storageLocal.getAll(), {fresh: true});
  });

  it("recovers gracefully from corrupt storage JSON and manages session storage", async () => {
    const errors = [];
    const fakeIo = {
      exists: async () => true,
      readJSON: async () => {
        throw new Error("corrupt JSON");
      },
      writeJSON: async () => {},
    };

    const mgr = createStorageManager({io: fakeIo, logError: (err) => errors.push(err)});
    mgr.setPath("/tmp/broken.json");
    assert.deepEqual(await mgr.storageLocal.getAll(), {});
    assert.equal(errors.length, 1);

    mgr.storageSession.set({k1: "v1", k2: "v2"});
    const sessionCopy = mgr.storageSession.getAll();
    assert.deepEqual(sessionCopy, {k1: "v1", k2: "v2"});
    sessionCopy.k1 = "mutated";
    assert.deepEqual(mgr.storageSession.getAll(), {k1: "v1", k2: "v2"});
    mgr.storageSession.remove(["k1"]);
    assert.deepEqual(mgr.storageSession.getAll(), {k2: "v2"});
    mgr.storageSession.clear();
    assert.deepEqual(mgr.storageSession.getAll(), {});
  });
});
