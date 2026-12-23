import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {YomitanHost} from "../../src/host/host.js";
import {PopupManager} from "../../src/host/popup.js";
import {
  closePluginTabsInAllWindows,
  findWindowWithTab,
  hasPluginTab,
  openOrSelectPluginTab,
} from "../../src/host/tabs.js";

function makeWindowWithTabs({tabIds = [], useGetTabInfo = false, supportsAdd = true} = {}) {
  const selected = [];
  const closed = [];
  const added = [];
  const dialogs = [];
  let focused = 0;
  const framesById = new Map();
  const tabsList = tabIds.map((id) => ({id}));
  const tabs = {
    _tabs: tabsList,
    // Mirror Zotero 10's Object.assign({}, tab) which returns {} when tabId is absent.
    ...(useGetTabInfo
      ? {
          getTabInfo: (id) =>
            Object.assign(
              {},
              tabsList.find((t) => t.id === id),
            ),
        }
      : {}),
    select(id) {
      selected.push(id);
    },
    close(id) {
      closed.push(id);
      const idx = tabsList.findIndex((t) => t.id === id);
      if (idx >= 0) tabsList.splice(idx, 1);
    },
    ...(supportsAdd
      ? {
          add(spec) {
            added.push(spec);
            tabsList.push({id: spec.id});
            const container = {
              children: [],
              replaceChildren(el) {
                this.children = [el];
                framesById.set(el.id, el);
              },
            };
            return {id: spec.id, container};
          },
        }
      : {}),
  };

  return {
    closed: false,
    Zotero_Tabs: tabs,
    selected,
    closedTabs: closed,
    added,
    dialogs,
    get focused() {
      return focused;
    },
    focus() {
      focused++;
    },
    openDialog(...args) {
      dialogs.push(args);
      return null;
    },
    document: {
      getElementById(id) {
        return framesById.get(id) || null;
      },
      createXULElement(tag) {
        const attrs = new Map();
        return {
          tagName: tag,
          id: "",
          style: {cssText: ""},
          contentWindow: {location: {hash: ""}},
          setAttribute(k, v) {
            attrs.set(k, v);
          },
          getAttribute(k) {
            return attrs.get(k);
          },
        };
      },
    },
  };
}

describe("host/tabs", () => {
  it("detects tabs via Zotero 10 getTabInfo and Zotero 7-9 _tabs fallback", () => {
    const win10 = makeWindowWithTabs({tabIds: ["yomitan-settings-tab"], useGetTabInfo: true});
    const win7 = makeWindowWithTabs({tabIds: ["yomitan-legal-tab"], useGetTabInfo: false});

    assert.equal(hasPluginTab(win10.Zotero_Tabs, "yomitan-settings-tab"), true);
    assert.equal(hasPluginTab(win10.Zotero_Tabs, "missing"), false);
    assert.equal(hasPluginTab(win7.Zotero_Tabs, "yomitan-legal-tab"), true);
    assert.equal(hasPluginTab(null, "yomitan-legal-tab"), false);
    assert.equal(hasPluginTab(win7.Zotero_Tabs, ""), false);
  });

  it("reuses and focuses an existing tab across multiple main windows, updates hash, and falls back to openDialog", () => {
    const winA = makeWindowWithTabs({tabIds: [], useGetTabInfo: true});
    const winB = makeWindowWithTabs({tabIds: [], useGetTabInfo: false});
    const fakeZotero = {
      getMainWindow: () => winA,
      getMainWindows: () => [winA, winB],
    };

    assert.equal(
      openOrSelectPluginTab({
        tabId: "yomitan-settings-tab",
        tabType: "yomitan-settings",
        iframeId: "yomitan-settings-iframe",
        title: "Settings",
        url: "chrome://yomitan/content/settings.html",
        hash: "#dictionaries",
        dialogName: "yomitan-settings",
        dialogFeatures: "chrome",
        zotero: fakeZotero,
      }),
      true,
    );
    assert.equal(winA.added.length, 1);
    assert.equal(findWindowWithTab("yomitan-settings-tab", fakeZotero), winA);

    // Even when winB is now the active mainWindow, opening Settings reuses and focuses winA's tab.
    fakeZotero.getMainWindow = () => winB;
    assert.equal(
      openOrSelectPluginTab({
        tabId: "yomitan-settings-tab",
        tabType: "yomitan-settings",
        iframeId: "yomitan-settings-iframe",
        title: "Settings",
        url: "chrome://yomitan/content/settings.html",
        hash: "#anki",
        dialogName: "yomitan-settings",
        dialogFeatures: "chrome",
        zotero: fakeZotero,
      }),
      true,
    );
    assert.deepEqual(winA.selected, ["yomitan-settings-tab"]);
    assert.equal(winA.focused, 1);
    assert.equal(winA.document.getElementById("yomitan-settings-iframe").contentWindow.location.hash, "#anki");
    assert.equal(winB.added.length, 0);

    // Re-opening with the same hash calls openModalForHash directly.
    const modalHashes = [];
    winA.document.getElementById("yomitan-settings-iframe").contentWindow.__yomitanSettings = {
      openModalForHash: (h) => modalHashes.push(h),
    };
    openOrSelectPluginTab({
      tabId: "yomitan-settings-tab",
      tabType: "yomitan-settings",
      iframeId: "yomitan-settings-iframe",
      title: "Settings",
      url: "chrome://yomitan/content/settings.html",
      hash: "#anki",
      dialogName: "yomitan-settings",
      dialogFeatures: "chrome",
      zotero: fakeZotero,
    });
    assert.deepEqual(modalHashes, ["#anki"]);

    // Closes plugin tabs across all main windows.
    closePluginTabsInAllWindows(["yomitan-settings-tab", "yomitan-legal-tab"], fakeZotero);
    assert.deepEqual(winA.closedTabs, ["yomitan-settings-tab"]);
    assert.equal(findWindowWithTab("yomitan-settings-tab", fakeZotero), null);

    // Falls back to openDialog when Zotero_Tabs.add is unavailable.
    const noAddWin = makeWindowWithTabs({supportsAdd: false});
    openOrSelectPluginTab({
      tabId: "yomitan-legal-tab",
      tabType: "yomitan-legal",
      iframeId: "yomitan-legal-iframe",
      title: "Legal",
      url: "chrome://yomitan/content/legal.html",
      dialogName: "yomitan-legal",
      dialogFeatures: "chrome,resizable=yes",
      zotero: {getMainWindow: () => noAddWin, getMainWindows: () => [noAddWin]},
    });
    assert.equal(noAddWin.dialogs.length, 1);
    assert.equal(noAddWin.dialogs[0][0], "chrome://yomitan/content/legal.html");
  });
});

describe("PopupManager.hideAllPopups", () => {
  it("hides every open popup panel and clears active highlight", () => {
    let highlightCleared = 0;
    const manager = new PopupManager({
      getEffectiveTheme: () => "light",
      clearActiveHighlight: () => {
        highlightCleared++;
      },
      setActiveHighlight: () => {},
      onActiveWindow: () => {},
    });
    let hidden1 = 0;
    let hidden2 = 0;
    const win1 = {closed: false};
    const win2 = {closed: false};
    manager._popupWindows.add(win1);
    manager._popupWindows.add(win2);
    manager._popupByWindow.set(win1, {
      panel: {
        state: "open",
        hidePopup() {
          hidden1++;
          this.state = "closed";
        },
      },
    });
    manager._popupByWindow.set(win2, {
      panel: {
        state: "closed",
        hidePopup() {
          hidden2++;
        },
      },
    });

    manager.hideAllPopups();
    assert.equal(hidden1, 1);
    assert.equal(hidden2, 0);
    assert.ok(highlightCleared >= 1);
  });
});

describe("YomitanHost.openMediaDialog", () => {
  it("rejects non-blob or non-image inputs and renders blob images inside an isolated <img>", () => {
    const host = new YomitanHost();
    const opened = [];
    let replacedChildren = [];
    const previewWin = {
      closed: false,
      document: {
        readyState: "complete",
        title: "",
        documentElement: {style: {cssText: ""}},
        body: {
          style: {cssText: ""},
          replaceChildren(...nodes) {
            replacedChildren = nodes;
          },
        },
        createElement(tag) {
          return {tagName: tag.toUpperCase(), alt: "", src: "", style: {cssText: ""}};
        },
      },
      addEventListener() {},
    };
    const sourceWin = {
      closed: false,
      openDialog(url, name, features) {
        opened.push({url, name, features});
        return previewWin;
      },
    };

    host.openMediaDialog(sourceWin, "chrome://zotero/content/zoteroPane.xhtml", "image/png");
    host.openMediaDialog(sourceWin, "https://example.com/a.png", "image/png");
    host.openMediaDialog(sourceWin, "blob:chrome://yomitan/1234", "text/html");
    assert.equal(opened.length, 0);

    host.openMediaDialog(sourceWin, "blob:chrome://yomitan/5678", "image/svg+xml");
    assert.equal(opened.length, 1);
    assert.equal(opened[0].url, "about:blank");
    assert.equal(replacedChildren.length, 1);
    assert.equal(replacedChildren[0].tagName, "IMG");
    assert.equal(replacedChildren[0].src, "blob:chrome://yomitan/5678");
  });
});
