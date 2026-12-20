import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
  awaitReaderReadiness,
  buildReaderMetadata,
  collectAllSubWindows,
  findActiveReaderInWindow,
  getOpenReaders,
  getReaderCandidateWindows,
  getReaderPageIndex,
  getSelectionAnchorRect,
  registerReaderEventListener,
  unregisterReaderEventListener,
} from "../../src/reader/reader-adapter.js";

function makeFakeWin(extra = {}) {
  return {
    closed: false,
    document: {
      querySelectorAll: () => [],
    },
    ...extra,
  };
}

describe("reader-adapter", () => {
  it("extracts deduplicated candidate windows across internal Zotero reader views", () => {
    const rootWin = makeFakeWin({name: "root"});
    const primaryWin = makeFakeWin({name: "primary"});
    const lastViewWin = makeFakeWin({name: "last"});
    const closedWin = makeFakeWin({name: "closed", closed: true});

    const reader = {
      _iframeWindow: rootWin,
      _internalReader: {_primaryView: {_iframeWindow: primaryWin}},
      _lastView: {_iframeWindow: lastViewWin},
    };
    assert.deepEqual(getReaderCandidateWindows(reader), [rootWin, primaryWin, lastViewWin]);

    const dedupReader = {
      _iframeWindow: rootWin,
      _internalReader: {_primaryView: {_iframeWindow: rootWin}},
      _lastView: {_iframeWindow: closedWin},
    };
    assert.deepEqual(getReaderCandidateWindows(dedupReader), [rootWin]);
    assert.deepEqual(getReaderCandidateWindows(null), []);
  });

  it("reads PDF page index from internal reader or direct reader state", () => {
    assert.equal(getReaderPageIndex({_internalReader: {_state: {primaryViewStats: {pageIndex: 4}}}}), 4);
    assert.equal(getReaderPageIndex({_state: {primaryViewStats: {pageIndex: 0}}}), 0);
    assert.equal(getReaderPageIndex({_state: {primaryViewStats: {pageIndex: -1}}}), null);
    assert.equal(getReaderPageIndex(null), null);
  });

  it("collects nested sub-windows across regular iframes and shadow DOM roots", () => {
    const chapterWin = makeFakeWin({name: "chapter"});
    const nestedWin = makeFakeWin({name: "nested"});
    const rootWin = makeFakeWin({
      name: "root",
      document: {
        querySelectorAll: () => [
          {tagName: "IFRAME", contentWindow: nestedWin},
          {
            tagName: "DIV",
            shadowRoot: {
              querySelectorAll: () => [{localName: "iframe", contentWindow: chapterWin}],
            },
          },
        ],
      },
    });
    assert.deepEqual(collectAllSubWindows(rootWin), [rootWin, nestedWin, chapterWin]);
    assert.deepEqual(collectAllSubWindows(null), []);
  });

  it("builds Zotero deep links and titles for personal and group PDF/EPUB items", () => {
    const fakeZotero = {
      Libraries: {userLibraryID: 1},
      Groups: {getGroupIDFromLibraryID: (libId) => (libId === 7 ? 999 : null)},
      Items: {
        get: (id) => {
          if (id === 10) {
            return {
              key: "PDFKEY01",
              libraryID: 1,
              parentItem: {getField: () => "Parent Paper"},
              getField: () => "Attachment.pdf",
            };
          }
          if (id === 20) {
            return {
              key: "EPUBKEY2",
              libraryID: 7,
              parentItem: null,
              getField: () => "Japanese Novel",
            };
          }
          return null;
        },
      },
    };

    const pdfMeta = buildReaderMetadata(
      {type: "pdf", itemID: 10, _internalReader: {_state: {primaryViewStats: {pageIndex: 2}}}},
      "reader",
      "Fallback",
      fakeZotero,
    );
    assert.deepEqual(pdfMeta, {
      url: "zotero://open-pdf/library/items/PDFKEY01?page=3",
      documentTitle: "Parent Paper",
      itemKey: "PDFKEY01",
      readerType: "pdf",
    });

    const epubMeta = buildReaderMetadata({type: "epub", itemID: 20}, "reader", "Fallback", fakeZotero);
    assert.deepEqual(epubMeta, {
      url: "zotero://select/groups/999/items/EPUBKEY2",
      documentTitle: "Japanese Novel",
      itemKey: "EPUBKEY2",
      readerType: "epub",
    });

    const fallbackMeta = buildReaderMetadata(null, "snapshot", "Snapshot Title", fakeZotero);
    assert.deepEqual(fallbackMeta, {
      url: "zotero://snapshot",
      documentTitle: "Snapshot Title",
      itemKey: null,
      readerType: "snapshot",
    });
  });

  it("resolves active reader by selected tab ID or host window match", () => {
    const hostWin = makeFakeWin({Zotero_Tabs: {selectedID: "tab-2"}});
    const reader1 = {_window: hostWin, _iframeWindow: makeFakeWin()};
    const reader2 = {_window: hostWin, _iframeWindow: makeFakeWin()};
    const fakeZotero = {
      Reader: {
        _readers: [reader1, reader2],
        getByTabID: (id) => (id === "tab-2" ? reader2 : null),
      },
    };
    assert.equal(getOpenReaders(fakeZotero).length, 2);
    assert.equal(findActiveReaderInWindow(hostWin, fakeZotero), reader2);

    const noTabWin = makeFakeWin();
    const reader3 = {_window: noTabWin, _iframeWindow: makeFakeWin()};
    const fallbackZotero = {Reader: {_readers: [reader3]}};
    assert.equal(findActiveReaderInWindow(noTabWin, fallbackZotero), reader3);
  });

  it("computes selection anchor screen coordinates through nested frames and falls back cleanly", () => {
    const hostWin = makeFakeWin({
      mozInnerScreenX: 100,
      mozInnerScreenY: 50,
      screenX: 100,
      screenY: 50,
      Zotero_Tabs: {},
    });
    const childWin = makeFakeWin({
      parent: hostWin,
      frameElement: {getBoundingClientRect: () => ({left: 20, top: 30})},
      getSelection: () => ({
        rangeCount: 1,
        toString: () => "日本語",
        getRangeAt: () => ({
          getBoundingClientRect: () => ({left: 10, top: 15, right: 50, bottom: 35, width: 40, height: 20}),
        }),
      }),
    });
    const rootWin = makeFakeWin({
      document: {querySelectorAll: () => [{tagName: "IFRAME", contentWindow: childWin}]},
    });
    const reader = {_window: hostWin, _iframeWindow: rootWin};

    assert.deepEqual(getSelectionAnchorRect(reader, null), {
      left: 130,
      top: 95,
      right: 170,
      bottom: 115,
    });

    const emptyReader = {_window: hostWin, _iframeWindow: makeFakeWin()};
    assert.deepEqual(getSelectionAnchorRect(emptyReader, null), {
      left: 260,
      top: 210,
      right: 320,
      bottom: 240,
    });
  });

  it("invokes readiness stages in order and stops when disposed", async () => {
    const stages = [];
    const pdfWin = makeFakeWin({PDFViewerApplication: {initializedPromise: Promise.resolve()}});
    const reader = {
      type: "pdf",
      _initPromise: Promise.resolve(),
      _lastView: {initializedPromise: Promise.resolve(), _iframeWindow: pdfWin},
    };
    await awaitReaderReadiness(reader, {
      isDisposed: () => false,
      onStage: () => stages.push(stages.length + 1),
    });
    assert.deepEqual(stages, [1, 2, 3]);

    const disposedStages = [];
    await awaitReaderReadiness(reader, {
      isDisposed: () => true,
      onStage: () => disposedStages.push(1),
    });
    assert.deepEqual(disposedStages, []);
  });

  it("registers and unregisters Zotero Reader event listeners safely", () => {
    const calls = [];
    const fakeZotero = {
      Reader: {
        registerEventListener: (type, handler, pluginId) => calls.push(["reg", type, pluginId, typeof handler]),
        unregisterEventListener: (type, handler) => calls.push(["unreg", type, typeof handler]),
      },
    };
    const fn = () => {};
    assert.equal(registerReaderEventListener("renderToolbar", fn, "yomitan@zotero.local", fakeZotero), true);
    unregisterReaderEventListener("renderToolbar", fn, fakeZotero);
    assert.deepEqual(calls, [
      ["reg", "renderToolbar", "yomitan@zotero.local", "function"],
      ["unreg", "renderToolbar", "function"],
    ]);
    assert.equal(registerReaderEventListener("renderToolbar", fn, "id", {}), false);
  });
});

describe("reader buttons after live enable", () => {
  it("restores once and leaves other plugin sections intact", async () => {
    const {JSDOM} = await import("jsdom");
    const {restoreReaderToolbar, clearReaderButtons} = await import("../../src/reader/reader-adapter.js");
    const {window} = new JSDOM(
      '<div><div class="custom-sections"><div class="section"><button id="other"></button></div></div><button id="appearance"></button></div>',
    );
    const reader = {_iframeWindow: window};
    const createButton = (doc) => {
      const button = doc.createElement("button");
      button.className = "yomitan-toolbar-button";
      return button;
    };
    restoreReaderToolbar(reader, createButton);
    restoreReaderToolbar(reader, createButton);
    assert.equal(window.document.querySelectorAll(".yomitan-toolbar-button").length, 1);
    clearReaderButtons(reader);
    assert.equal(window.document.querySelectorAll(".section").length, 1);
    assert(window.document.querySelector("#other"));
    assert.equal(window.document.querySelector(".yomitan-toolbar-button"), null);
    restoreReaderToolbar(null, createButton);
    clearReaderButtons(null);
    window.close();
  });
});

it("releases the popup unload listener when disabling in a live window", async () => {
  const {PopupManager} = await import("../../src/host/popup.js");
  const manager = new PopupManager({});
  const win = new EventTarget();
  let calls = 0;
  const onUnload = () => {
    calls++;
  };
  win.addEventListener("unload", onUnload, {once: true});
  manager._popupByWindow.set(win, {onUnload});
  manager.removePopupForWindow(win);
  win.dispatchEvent(new Event("unload"));
  assert.equal(calls, 0);
});
