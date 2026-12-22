import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {it} from "node:test";
import vm from "node:vm";
import {JSDOM} from "jsdom";
import {UI_PREFS} from "../../src/host/constants.js";
import {uninstall} from "../../src/bootstrap.js";
import {YomitanHost} from "../../src/host/host.js";

it("initializes and reads UI prefs with true defaults", () => {
  const store = new Map([[UI_PREFS.showContextMenu, false]]);
  const prevZotero = globalThis.Zotero;
  globalThis.Zotero = {
    Prefs: {
      get: (key) => store.get(key),
      set: (key, value) => store.set(key, value),
    },
  };
  try {
    const host = Object.create(YomitanHost.prototype);
    assert.equal(host.getUiPref("showToolbarButton"), true);
    assert.equal(host.getUiPref("showContextMenu"), false);

    host.initUiPrefs();
    assert.equal(store.get(UI_PREFS.showToolbarButton), true);
    assert.equal(store.get(UI_PREFS.showSelectionButton), true);
    assert.equal(store.get(UI_PREFS.showContextMenu), false);
    assert.equal(store.get(UI_PREFS.showLookupHints), true);
  } finally {
    globalThis.Zotero = prevZotero;
  }
});

it("binds preference pane buttons, links, toolbar sync, and status/version l10n", async () => {
  const xhtml = readFileSync("addon/preferences.xhtml", "utf8");
  const dom = new JSDOM(
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:html="http://www.w3.org/1999/xhtml">${xhtml}</html>`,
    {url: "chrome://zotero/content/preferences/preferences.xhtml"},
  );
  const {window} = dom;
  const {document} = window;

  const l10nCalls = [];
  document.l10n = {
    setAttributes(el, id, args) {
      l10nCalls.push({id: el.id, key: id, args});
    },
  };

  const opened = [];
  const launchedUrls = [];
  let toolbarSyncCalls = 0;
  const zoteroMock = {
    launchURL: (url) => launchedUrls.push(url),
    logError: (err) => {
      throw err;
    },
    Yomitan: {
      pluginVersion: "0.9.0",
      openSettings: (hash) => opened.push(["settings", hash]),
      openDiagnostics: () => opened.push(["diagnostics"]),
      openLegal: () => opened.push(["legal"]),
      syncReaderToolbars: () => {
        toolbarSyncCalls += 1;
      },
      waitForBackendReady: async () => ({
        _dictionaryDatabase: {getDictionaryInfo: async () => [{title: "JMdict"}]},
      }),
      getProfileOptionsSync: () => ({general: {enable: true}}),
    },
  };

  const context = vm.createContext({
    window,
    document,
    Element: window.Element,
    Zotero: zoteroMock,
    setTimeout,
  });
  vm.runInContext(readFileSync("addon/preferences.js", "utf8"), context);

  // Wait for async refreshStatus()
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });

  assert.deepEqual(JSON.parse(JSON.stringify(l10nCalls)), [
    {id: "yomitan-prefs-version", key: "yomitan-prefs-version-value", args: {version: "0.9.0"}},
    {id: "yomitan-prefs-status", key: "yomitan-prefs-status-summary", args: {enabled: "true", count: 1}},
  ]);

  document.getElementById("yomitan-prefs-open-settings-btn").dispatchEvent(new window.Event("command"));
  document.getElementById("yomitan-prefs-open-dicts-btn").dispatchEvent(new window.Event("command"));
  document.getElementById("yomitan-prefs-open-diagnostics-btn").dispatchEvent(new window.Event("command"));
  document.getElementById("yomitan-prefs-open-legal-btn").dispatchEvent(new window.Event("command"));
  assert.deepEqual(opened, [["settings", ""], ["settings", "#dictionaries"], ["diagnostics"], ["legal"]]);

  document.getElementById("yomitan-prefs-show-toolbar-btn").dispatchEvent(new window.Event("command"));
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  assert.equal(toolbarSyncCalls, 1);

  const githubEvent = new window.MouseEvent("click", {cancelable: true});
  document.getElementById("yomitan-prefs-github-link").dispatchEvent(githubEvent);
  assert.equal(githubEvent.defaultPrevented, true);
  assert.deepEqual(launchedUrls, ["https://github.com/ilyankin/zotero-yomitan"]);

  window.close();
});

it("clears Zotero UI prefs on uninstall only for ADDON_UNINSTALL", () => {
  const cleared = [];
  const prevZotero = globalThis.Zotero;
  const prevUninstall = globalThis.ADDON_UNINSTALL;

  globalThis.ADDON_UNINSTALL = 6;
  globalThis.Zotero = {
    Prefs: {clear: (key, global) => cleared.push([key, global])},
  };

  try {
    uninstall({}, 7);
    assert.deepEqual(cleared, []);

    uninstall({}, 6);
    assert.deepEqual(
      cleared,
      Object.values(UI_PREFS).map((key) => [key, true]),
    );
  } finally {
    globalThis.Zotero = prevZotero;
    globalThis.ADDON_UNINSTALL = prevUninstall;
  }
});
