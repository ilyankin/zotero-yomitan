import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {createStorageManager} from "../../src/host/storage.js";

describe("createStorageManager", () => {
  it("loads existing JSON, caches reads, and serializes writes", async () => {
    const files = new Map([["/tmp/yomitan-storage.json", {existing: 1}]]);
    const writeLog = [];
    const fakeIo = {
      exists: async (path) => files.has(path),
      readJSON: async (path) => ({...files.get(path)}),
      writeJSON: async (path, data) => {
        writeLog.push({...data});
        files.set(path, {...data});
      },
    };

    const mgr = createStorageManager({io: fakeIo, logError: () => {}});
    mgr.setPath("/tmp/yomitan-storage.json");
    assert.equal(mgr.getPath(), "/tmp/yomitan-storage.json");

    assert.deepEqual(await mgr.storageLocal.getAll(), {existing: 1});
    await mgr.storageLocal.set({a: 2, b: 3});
    await mgr.storageLocal.remove(["existing"]);
    assert.deepEqual(await mgr.storageLocal.getAll(), {a: 2, b: 3});

    await mgr.storageLocal.clear();
    assert.deepEqual(await mgr.storageLocal.getAll(), {});
    assert.deepEqual(writeLog, [{existing: 1, a: 2, b: 3}, {a: 2, b: 3}, {}]);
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
    assert.deepEqual(mgr.storageSession.getAll(), {k1: "v1", k2: "v2"});
    mgr.storageSession.remove(["k1"]);
    assert.deepEqual(mgr.storageSession.getAll(), {k2: "v2"});
    mgr.storageSession.clear();
    assert.deepEqual(mgr.storageSession.getAll(), {});
  });
});
