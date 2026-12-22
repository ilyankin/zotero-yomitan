import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {runInNewContext} from "node:vm";
import {createStorageManager} from "../../src/host/storage.js";

const path = "/profile/yomitan-storage.json";
function fixture(initial = {}) {
  const files = new Map(Object.entries(initial));
  const reads = [];
  const writes = [];
  const errors = [];
  const notices = [];
  const io = {
    exists: async (name) => files.has(name),
    readJSON: async (name) => {
      reads.push(name);
      const value = files.get(name);
      if (value instanceof Error) throw value;
      return structuredClone(value);
    },
    writeJSON: async (name, data, options) => {
      writes.push({name, data: structuredClone(data), options});
      if (files.has(name)) files.set(options.backupFile, files.get(name));
      files.set(name, structuredClone(data));
    },
  };
  const manager = createStorageManager({
    io,
    logError: (error) => errors.push(error),
    onError: (operation) => notices.push(operation),
    onRecovery: () => notices.push("recovered"),
  });
  manager.setPath(path);
  return {manager, local: manager.storageLocal, io, files, reads, writes, errors, notices};
}

describe("durable local storage", () => {
  it("coalesces reads, isolates nested input/output, and serializes set/remove/clear", async () => {
    const f = fixture({[path]: {existing: {value: 1}}});
    assert.equal(f.manager.getPath(), path);
    const [first, second] = await Promise.all([f.local.getAll(), f.local.getAll()]);
    first.existing.value = 99;
    assert.deepEqual(second, {existing: {value: 1}});
    assert.deepEqual(await f.local.getAll(), second);
    assert.deepEqual(f.reads, [path]);
    const input = {added: {value: 2}};
    const set = f.local.set(input);
    input.added.value = 99;
    const remove = f.local.remove(["existing"]);
    await Promise.all([set, remove]);
    assert.deepEqual(await f.local.getAll(), {added: {value: 2}});
    assert.deepEqual(f.files.get(`${path}.bak`), {existing: {value: 1}, added: {value: 2}});
    await f.local.clear();
    assert.deepEqual(await f.local.getAll(), {});
    assert.deepEqual(
      f.writes.map((write) => write.data),
      [{existing: {value: 1}, added: {value: 2}}, {added: {value: 2}}, {}],
    );
    for (const write of f.writes) {
      assert.equal(write.name, path);
      assert.deepEqual(write.options, {tmpPath: `${path}.tmp`, backupFile: `${path}.bak`, flush: true});
    }
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.notices, []);
  });

  it("starts with defaults only when both primary and backup are absent", async () => {
    const f = fixture();
    assert.deepEqual(await f.local.getAll(), {});
    assert.deepEqual(f.reads, []);
    await f.local.set({first: true});
    assert.deepEqual(f.files.get(path), {first: true});
  });

  it("rejects missing IO without pretending settings were saved", async () => {
    const manager = createStorageManager({io: null, logError: () => {}});
    assert.equal(manager.getPath(), null);
    await manager.storageLocal.set({memory: true});
    assert.deepEqual(await manager.storageLocal.getAll(), {memory: true});
    manager.setPath(path);
    await assert.rejects(manager.storageLocal.getAll(), /IO is unavailable/);
    await assert.rejects(manager.storageLocal.set({lost: true}), /IO is unavailable/);
    const defaults = createStorageManager();
    assert.deepEqual(await defaults.storageLocal.getAll(), {});
  });

  it("preserves cache and propagates failed writes; queued retries use committed values", async () => {
    const f = fixture({[path]: {saved: 1}});
    const write = f.io.writeJSON;
    let rejectWrite;
    f.io.writeJSON = () =>
      new Promise((_, reject) => {
        rejectWrite = reject;
      });
    const pending = f.local.set({lost: true});
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    const next = f.local.set({kept: true});
    f.io.writeJSON = write;
    rejectWrite(new Error("disk full"));
    await assert.rejects(pending, /disk full/);
    await next;
    assert.deepEqual(await f.local.getAll(), {saved: 1, kept: true});
    assert.deepEqual(f.files.get(path), {saved: 1, kept: true});
    assert.equal(f.errors[0].message, "disk full");
    assert.deepEqual(f.notices, ["write"]);
  });

  it("does not overwrite corrupt payloads without a usable backup, including clear", async () => {
    for (const corrupt of [new SyntaxError("invalid JSON"), null, [], 42, "text", false]) {
      const f = fixture({[path]: corrupt});
      await assert.rejects(f.local.getAll(), /corrupt/);
      await assert.rejects(f.local.set({lost: 1}), /corrupt/);
      await assert.rejects(f.local.remove(["existing"]), /corrupt/);
      await assert.rejects(f.local.clear(), /corrupt/);
      assert.equal(f.files.get(path), corrupt);
      assert.deepEqual(f.writes, []);
      assert.deepEqual(f.notices, ["read", "write", "write", "write"]);
      f.files.set(path, {repaired: true});
      assert.deepEqual(await f.local.getAll(), {repaired: true});
    }
  });

  it("recovers missing or corrupt primary from backup and preserves both original files on save", async () => {
    for (const initial of [{}, {[path]: new SyntaxError("invalid JSON")}, {[path]: []}]) {
      const f = fixture({...initial, [`${path}.bak`]: {saved: 1}});
      assert.deepEqual(await f.local.getAll(), {saved: 1});
      assert.deepEqual(f.notices, ["recovered"]);
      assert.equal(f.writes.length, 0);
      await f.local.set({new: 2});
      assert.deepEqual(f.files.get(`${path}.bak`), {saved: 1});
      assert.equal(f.files.get(`${path}.corrupt`), initial[path]);
      assert.deepEqual(f.files.get(path), {saved: 1, new: 2});
      assert.equal(f.writes[0].options.backupFile, `${path}.corrupt`);
      await f.local.set({next: 3});
      assert.equal(f.writes[1].options.backupFile, `${path}.bak`);
    }
  });

  it("recognizes cross-realm Gecko parse errors without relying on instanceof", async () => {
    const error = runInNewContext('new SyntaxError("invalid JSON")');
    assert.equal(error instanceof Error, false);
    const f = fixture({[path]: {}, [`${path}.bak`]: {saved: true}});
    const read = f.io.readJSON;
    f.io.readJSON = async (name) => {
      if (name === path) throw error;
      return read(name);
    };
    assert.deepEqual(await f.local.getAll(), {saved: true});
    assert.deepEqual(f.notices, ["recovered"]);
    assert.equal(f.errors[0], error);
  });

  it("propagates unreadable primary/backup and retries without caching defaults", async () => {
    for (const failureAt of [path, `${path}.bak`]) {
      const f = fixture({[path]: new SyntaxError("bad"), [`${path}.bak`]: {saved: true}});
      f.files.set(failureAt, new Error("permission denied"));
      await assert.rejects(f.local.getAll(), /permission denied/);
      await assert.rejects(f.local.clear(), /permission denied/);
      assert.deepEqual(f.writes, []);
      f.files.set(failureAt, {saved: true});
      assert.deepEqual(await f.local.getAll(), {saved: true});
      assert.deepEqual(f.notices, failureAt === path ? ["read", "write"] : ["read", "write", "recovered"]);
    }
    const f = fixture({[path]: new SyntaxError("bad"), [`${path}.bak`]: []});
    await assert.rejects(f.local.getAll(), /must contain an object/);
    assert.deepEqual(f.writes, []);
  });

  it("propagates exists failures and retries after filesystem access returns", async () => {
    const f = fixture({[path]: {saved: true}});
    const exists = f.io.exists;
    f.io.exists = async () => {
      throw new Error("device unavailable");
    };
    await assert.rejects(f.local.getAll(), /device unavailable/);
    assert.deepEqual(f.reads, []);
    f.io.exists = exists;
    assert.deepEqual(await f.local.getAll(), {saved: true});
  });

  it("keeps pending operations bound to their original path even after an A/B/A switch", async () => {
    const other = "/profile/other.json";
    const f = fixture({[path]: {old: 1}, [other]: {fresh: 2}});
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const read = f.io.readJSON;
    f.io.readJSON = async (name) => {
      await gate;
      return read(name);
    };
    const old = f.local.getAll();
    const oldWrite = f.local.set({oldWrite: true});
    f.manager.setPath(other);
    const fresh = f.local.getAll();
    const freshWrite = f.local.set({freshWrite: true});
    f.manager.setPath(path);
    const again = f.local.getAll();
    release();
    assert.deepEqual(await old, {old: 1});
    await oldWrite;
    assert.deepEqual(await fresh, {fresh: 2});
    await freshWrite;
    assert.deepEqual(await again, {old: 1, oldWrite: true});
    assert.deepEqual(f.files.get(other), {fresh: 2, freshWrite: true});
    assert.deepEqual(await f.local.getAll(), {old: 1, oldWrite: true});
  });

  it("orders clear after in-flight load/set and makes reads await persistence", async () => {
    const f = fixture({[path]: {old: 1}});
    const set = f.local.set({added: true});
    const clear = f.local.clear();
    const read = f.local.getAll();
    await Promise.all([set, clear]);
    assert.deepEqual(await read, {});
    assert.deepEqual(f.files.get(path), {});
  });

  it("isolates nested session values and supports remove and clear", () => {
    const session = fixture().manager.storageSession;
    const input = {one: {value: 1}, two: true};
    session.set(input);
    input.one.value = 99;
    const copy = session.getAll();
    copy.one.value = 88;
    assert.deepEqual(session.getAll(), {one: {value: 1}, two: true});
    session.remove(["one"]);
    assert.deepEqual(session.getAll(), {two: true});
    session.clear();
    assert.deepEqual(session.getAll(), {});
  });
});
