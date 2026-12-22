import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {build} from "esbuild";
import {YomitanHost} from "../../src/host/host.js";

// Exercise the real installation path, substituting only unrelated upstream imports.
const bundled = await build({
  entryPoints: ["src/chrome-shim.js"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  plugins: [
    {
      name: "upstream-stubs",
      setup(builder) {
        builder.onResolve({filter: /^yomitan\//}, (args) => ({path: args.path, namespace: "stub"}));
        builder.onLoad({filter: /.*/, namespace: "stub"}, () => ({
          contents:
            "export class Application {} export class API {} export class WebExtension {} export function base64ToArrayBuffer() {}",
        }));
      },
    },
  ],
});
const {installChromeShim} = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
);

function install(area) {
  return installChromeShim(
    {registerContext: () => () => {}, storageLocal: area, storageSession: area},
    {role: "settings", win: {}},
  ).chrome;
}

describe("storage failure propagation through chrome shim", () => {
  it("rejects promises and exposes runtime.lastError only during the failure callback", async () => {
    for (const synchronous of [false, true]) {
      const fail = () => {
        if (synchronous) throw new Error("access denied");
        return Promise.reject(new Error("access denied"));
      };
      const chrome = install({getAll: fail, set: fail, remove: fail, clear: fail});
      for (const area of [chrome.storage.local, chrome.storage.session]) {
        for (const method of ["get", "set", "remove", "clear"]) {
          let called = 0;
          const args = method === "clear" ? [] : [method === "set" ? {} : "key"];
          const cb = (value) => {
            called++;
            assert.equal(chrome.runtime.lastError.message, "access denied");
            assert.deepEqual(value, method === "get" ? {} : undefined);
          };
          await assert.rejects(area[method](...args, cb), /access denied/);
          assert.equal(called, 1);
          assert.equal(chrome.runtime.lastError, null);
          await assert.rejects(area[method](...args), /access denied/);
        }
      }
    }
  });

  it("keeps success callbacks and all supported key selectors working", async () => {
    const calls = [];
    const chrome = install({
      getAll: () => ({one: 1, two: 2}),
      set: (items) => {
        calls.push(items);
      },
      remove: (keys) => {
        calls.push(keys);
      },
      clear: () => {
        calls.push("clear");
      },
    });
    const area = chrome.storage.local;
    assert.deepEqual(await area.get(), {one: 1, two: 2});
    assert.deepEqual(await area.get("one"), {one: 1});
    assert.deepEqual(await area.get(["two", "absent"]), {two: 2});
    assert.deepEqual(await area.get({one: 99, absent: 3}), {one: 1, absent: 3});
    let called = 0;
    const cb = () => {
      called++;
      assert.equal(chrome.runtime.lastError, null);
    };
    await area.get(null, cb);
    await area.set({one: 2}, cb);
    await area.remove("one", cb);
    await area.clear(cb);
    assert.equal(called, 4);
    assert.deepEqual(calls, [{one: 2}, ["one"], "clear"]);
  });
});

it("shows localized host notifications for read/write failure and backup recovery", async () => {
  const previous = globalThis.IOUtils;
  let broken = true;
  globalThis.IOUtils = {
    exists: async () => true,
    readJSON: async (path) => {
      if (path.endsWith(".bak")) return {saved: true};
      if (broken) throw new Error("access denied");
      throw new SyntaxError("bad JSON");
    },
    writeJSON: async () => {
      throw new Error("disk full");
    },
  };
  try {
    const host = new YomitanHost();
    const notices = [];
    host.logError = () => {};
    host.l10n = (id) => `localized:${id}`;
    host.showToast = (message, options) => {
      notices.push({message, options});
    };
    host._storage.setPath("/profile/settings.json");
    await assert.rejects(host.storageLocal.getAll(), /access denied/);
    broken = false;
    assert.deepEqual(await host.storageLocal.getAll(), {saved: true});
    await assert.rejects(host.storageLocal.set({lost: true}), /disk full/);
    assert.deepEqual(
      notices.map((item) => item.message),
      [
        "localized:yomitan-storage-read-failed",
        "localized:yomitan-storage-recovered",
        "localized:yomitan-storage-write-failed",
      ],
    );
    assert.ok(notices.every((item) => item.options.closeTime === 8000));
  } finally {
    if (previous === undefined) delete globalThis.IOUtils;
    else globalThis.IOUtils = previous;
  }
});
