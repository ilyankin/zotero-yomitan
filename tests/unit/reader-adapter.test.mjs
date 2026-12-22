import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
  awaitReaderReadiness,
  buildReaderMetadata,
  clearReaderButtons,
  collectAllSubWindows,
  findActiveReaderInWindow,
  getOpenReaders,
  getReaderCandidateWindows,
  getReaderHostWindow,
  getReaderPageIndex,
  getReaderRootWindow,
  getSelectionAnchorRect,
  registerReaderEventListener,
  restoreReaderToolbar,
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
  it("extracts deduplicated candidate windows and handles missing or throwing views", () => {
    const rootWin = makeFakeWin({name: "root"});
    const primaryWin = makeFakeWin({name: "primary"});
    const lastViewWin = makeFakeWin({name: "last"});
    const closedWin = makeFakeWin({name: "closed", closed: true});

    const reader = {
      _iframeWindow: rootWin,
      _internalReader: {_primaryView: {_iframeWindow: primaryWin}},
      _lastView: {_iframeWindow: lastViewWin},
    };
    assert.equal(getReaderRootWindow(reader), rootWin);
    assert.equal(getReaderRootWindow({_iframeWindow: closedWin}), null);
    assert.equal(getReaderRootWindow(null), null);
    assert.deepEqual(getReaderCandidateWindows(reader), [rootWin, primaryWin, lastViewWin]);

    const dedupReader = {
      _iframeWindow: rootWin,
      _internalReader: {_primaryView: {_iframeWindow: rootWin}},
      _lastView: {_iframeWindow: closedWin},
    };
    assert.deepEqual(getReaderCandidateWindows(dedupReader), [rootWin]);
    assert.deepEqual(getReaderCandidateWindows({_iframeWindow: rootWin, _internalReader: {}, _lastView: null}), [
      rootWin,
    ]);
    assert.deepEqual(getReaderCandidateWindows({_iframeWindow: closedWin}), []);
    assert.deepEqual(getReaderCandidateWindows(null), []);

    const throwingReader = {
      _iframeWindow: rootWin,
      get _internalReader() {
        throw new Error("dead internalReader");
      },
      get _lastView() {
        throw new Error("dead lastView");
      },
    };
    assert.deepEqual(getReaderCandidateWindows(throwingReader), [rootWin]);

    // Unwaives Xray wrappers from Zotero's wrappedJSObject reader internals so WeakMap keys match DOM traversal.
    const unwaivedRoot = makeFakeWin({name: "unwaived-root"});
    const unwaivedPrimary = makeFakeWin({name: "unwaived-primary"});
    const unwaivedLast = makeFakeWin({name: "unwaived-last"});
    const unwaivedNested = makeFakeWin({name: "unwaived-nested"});
    const waivedRoot = makeFakeWin({name: "waived-root"});
    const waivedPrimary = makeFakeWin({name: "waived-primary"});
    const waivedLast = makeFakeWin({name: "waived-last"});
    const waivedNested = makeFakeWin({name: "waived-nested"});
    unwaivedRoot.document = {
      querySelectorAll: () => [{tagName: "IFRAME", contentWindow: waivedNested}],
    };
    const unwrapMap = new Map([
      [waivedRoot, unwaivedRoot],
      [waivedPrimary, unwaivedPrimary],
      [waivedLast, unwaivedLast],
      [waivedNested, unwaivedNested],
    ]);
    const prevComponents = globalThis.Components;
    globalThis.Components = {
      utils: {
        isDeadWrapper: () => false,
        unwaiveXrays: (obj) => unwrapMap.get(obj) || obj,
      },
    };
    try {
      const wrappedReader = {
        _iframeWindow: waivedRoot,
        _internalReader: {_primaryView: {_iframeWindow: waivedPrimary}},
        _lastView: {_iframeWindow: waivedLast},
      };
      assert.equal(getReaderRootWindow(wrappedReader), unwaivedRoot);
      assert.deepEqual(getReaderCandidateWindows(wrappedReader), [unwaivedRoot, unwaivedPrimary, unwaivedLast]);
      assert.deepEqual(collectAllSubWindows(waivedRoot), [unwaivedRoot, unwaivedNested]);
    } finally {
      if (prevComponents === undefined) {
        delete globalThis.Components;
      } else {
        globalThis.Components = prevComponents;
      }
    }
  });

  it("resolves host window from reader, fallback document, or Zotero main window", () => {
    const mainWin = makeFakeWin({Zotero_Tabs: {}});
    const fakeZotero = {getMainWindow: () => mainWin};
    const readerWin = makeFakeWin({browsingContext: {topChromeWindow: mainWin}});

    assert.equal(getReaderHostWindow({_window: mainWin}, null, fakeZotero), mainWin);
    assert.equal(getReaderHostWindow({_iframeWindow: readerWin}, null, fakeZotero), mainWin);
    assert.equal(getReaderHostWindow(null, {defaultView: readerWin}, fakeZotero), mainWin);
    assert.equal(getReaderHostWindow(null, null, fakeZotero), null);
  });

  it("reads PDF page index from internal reader or direct reader state and rejects invalid values", () => {
    assert.equal(getReaderPageIndex({_internalReader: {_state: {primaryViewStats: {pageIndex: 4}}}}), 4);
    assert.equal(getReaderPageIndex({_internalReader: {_state: {}}, _state: {primaryViewStats: {pageIndex: 1}}}), 1);
    assert.equal(getReaderPageIndex({_state: {primaryViewStats: {pageIndex: 0}}}), 0);
    assert.equal(getReaderPageIndex({_state: {}}), null);
    assert.equal(getReaderPageIndex({_state: {primaryViewStats: {pageIndex: -1}}}), null);
    assert.equal(getReaderPageIndex({_state: {primaryViewStats: {pageIndex: NaN}}}), null);
    assert.equal(getReaderPageIndex({_state: {primaryViewStats: {pageIndex: Infinity}}}), null);
    assert.equal(getReaderPageIndex({_state: {primaryViewStats: {pageIndex: "2"}}}), null);
    assert.equal(
      getReaderPageIndex({
        get _internalReader() {
          throw new Error("dead");
        },
      }),
      null,
    );
    assert.equal(getReaderPageIndex(null), null);
  });

  it("collects nested sub-windows across iframes and shadow DOM roots while skipping non-iframes and broken frames", () => {
    const chapterWin = makeFakeWin({name: "chapter"});
    const nestedWin = makeFakeWin({name: "nested"});
    const closedWin = makeFakeWin({name: "closed", closed: true});
    const nonIframeContentWin = makeFakeWin({name: "not-an-iframe"});
    const rootWin = makeFakeWin({
      name: "root",
      document: {
        querySelectorAll: (sel) => {
          assert.equal(sel, "*");
          return [
            {tagName: "DIV", contentWindow: nonIframeContentWin},
            {tagName: "IFRAME", contentWindow: nestedWin},
            {tagName: "IFRAME", contentWindow: closedWin},
            {
              tagName: "IFRAME",
              get contentWindow() {
                throw new Error("cross-origin");
              },
            },
            {
              tagName: "DIV",
              shadowRoot: {
                querySelectorAll: (innerSel) => {
                  assert.equal(innerSel, "*");
                  return [{localName: "iframe", contentWindow: chapterWin}];
                },
              },
            },
          ];
        },
      },
    });
    assert.deepEqual(collectAllSubWindows(rootWin), [rootWin, nestedWin, chapterWin]);
    const doclessWin = {closed: false, document: null};
    assert.deepEqual(collectAllSubWindows(doclessWin), [doclessWin]);
    assert.deepEqual(collectAllSubWindows(null), []);
  });

  it("builds Zotero deep links and titles for personal, group, missing, and erroring items", () => {
    const fakeZotero = {
      Libraries: {userLibraryID: 1},
      Groups: {getGroupIDFromLibraryID: (libId) => (libId === 7 ? 999 : false)},
      Items: {
        get: (id) => {
          if (id === 10) {
            return {
              key: "PDFKEY01",
              libraryID: 1,
              parentItem: {getField: (f) => (f === "title" ? "Parent Paper" : "WRONG")},
              getField: (f) => (f === "title" ? "Attachment.pdf" : "WRONG"),
            };
          }
          if (id === 11) {
            return {
              key: "PDFNOPG1",
              libraryID: 8,
              parentItem: true,
              getField: (f) => (f === "title" ? "No Page PDF" : "WRONG"),
            };
          }
          if (id === 20) {
            return {
              key: "EPUBKEY2",
              libraryID: 7,
              parentItem: null,
              getField: (f) => (f === "title" ? "Japanese Novel" : "WRONG"),
            };
          }
          if (id === 25) {
            return true;
          }
          if (id === 30) {
            return {
              key: "ERRKEY03",
              libraryID: 1,
              get parentItem() {
                throw new Error("no parent");
              },
              getField: () => {
                throw new Error("no field");
              },
            };
          }
          if (id === 40) throw new Error("db closed");
          return false;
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

    const pdfNoPage = buildReaderMetadata({type: "pdf", itemID: 11}, "reader", "Fallback", fakeZotero);
    assert.deepEqual(pdfNoPage, {
      url: "zotero://open-pdf/library/items/PDFNOPG1",
      documentTitle: "No Page PDF",
      itemKey: "PDFNOPG1",
      readerType: "pdf",
    });

    const epubMeta = buildReaderMetadata({type: "epub", itemID: 20}, "reader", "Fallback", fakeZotero);
    assert.deepEqual(epubMeta, {
      url: "zotero://select/groups/999/items/EPUBKEY2",
      documentTitle: "Japanese Novel",
      itemKey: "EPUBKEY2",
      readerType: "epub",
    });

    const boolItemMeta = buildReaderMetadata({type: "epub", itemID: 25}, "reader", "Bool Fallback", fakeZotero);
    assert.deepEqual(boolItemMeta, {
      url: "zotero://epub",
      documentTitle: "Bool Fallback",
      itemKey: null,
      readerType: "epub",
    });

    const errFieldMeta = buildReaderMetadata({type: "epub", itemID: 30}, "reader", "Safe Fallback", fakeZotero);
    assert.deepEqual(errFieldMeta, {
      url: "zotero://select/library/items/ERRKEY03",
      documentTitle: "Safe Fallback",
      itemKey: "ERRKEY03",
      readerType: "epub",
    });

    const errFieldEmptyFallback = buildReaderMetadata({type: "epub", itemID: 30}, "reader", "", fakeZotero);
    assert.equal(errFieldEmptyFallback.documentTitle, "");

    const errItemMeta = buildReaderMetadata({type: "pdf", itemID: 40}, "reader", "DB Fallback", fakeZotero);
    assert.deepEqual(errItemMeta, {
      url: "zotero://pdf",
      documentTitle: "DB Fallback",
      itemKey: null,
      readerType: "pdf",
    });

    const missingItemMeta = buildReaderMetadata({itemID: 999}, undefined, undefined, fakeZotero);
    assert.deepEqual(missingItemMeta, {
      url: "zotero://reader",
      documentTitle: "",
      itemKey: null,
      readerType: "reader",
    });

    // Null zotero and missing Libraries/Groups
    assert.deepEqual(buildReaderMetadata({type: "pdf", itemID: 10}, "reader", "Title", null), {
      url: "zotero://pdf",
      documentTitle: "Title",
      itemKey: null,
      readerType: "pdf",
    });
    assert.deepEqual(
      buildReaderMetadata({type: "epub", itemID: 1}, "reader", "", {
        Items: {get: () => ({key: "K1", libraryID: 2, getField: () => "T"})},
      }),
      {url: "zotero://select/library/items/K1", documentTitle: "T", itemKey: "K1", readerType: "epub"},
    );

    const fallbackMeta = buildReaderMetadata(null, "snapshot", "Snapshot Title", fakeZotero);
    assert.deepEqual(fallbackMeta, {
      url: "zotero://snapshot",
      documentTitle: "Snapshot Title",
      itemKey: null,
      readerType: "snapshot",
    });
  });

  it("resolves open readers and active reader by selected tab ID or chrome window match", () => {
    assert.deepEqual(getOpenReaders({}), []);
    assert.deepEqual(getOpenReaders({Reader: {_readers: "bad"}}), []);
    assert.equal(findActiveReaderInWindow(null, {}), null);
    assert.equal(findActiveReaderInWindow(makeFakeWin({closed: true}), {}), null);

    const hostWin = makeFakeWin({Zotero_Tabs: {selectedID: "tab-2"}});
    const otherWin = makeFakeWin({Zotero_Tabs: {}});
    const reader1 = {_window: otherWin, _iframeWindow: makeFakeWin()};
    const reader2 = {_window: hostWin, _iframeWindow: makeFakeWin()};
    const fakeZotero = {
      Reader: {
        _readers: [reader1, reader2],
        getByTabID: (id) => (id === "tab-2" ? reader2 : null),
      },
    };
    assert.equal(getOpenReaders(fakeZotero).length, 2);
    assert.equal(findActiveReaderInWindow(hostWin, fakeZotero), reader2);

    // Does not match reader belonging to another host window
    const unmatchedHost = makeFakeWin({Zotero_Tabs: {selectedID: ""}});
    assert.equal(
      findActiveReaderInWindow(unmatchedHost, {
        Reader: {_readers: [null, {_window: otherWin, _iframeWindow: makeFakeWin()}]},
      }),
      null,
    );

    // Selected tab not found in getByTabID -> falls back to topChromeWindow match & skips closed iframe
    const chromeWin = makeFakeWin({Zotero_Tabs: {selectedID: "tab-missing"}});
    const closedReader = {_window: chromeWin, _iframeWindow: makeFakeWin({closed: true})};
    const chromeMatchedReader = {_iframeWindow: makeFakeWin({browsingContext: {topChromeWindow: chromeWin}})};
    const fallbackZotero = {
      Reader: {
        _readers: [closedReader, chromeMatchedReader],
        getByTabID: () => null,
      },
    };
    assert.equal(findActiveReaderInWindow(chromeWin, fallbackZotero), chromeMatchedReader);
  });

  it("computes selection anchor screen coordinates through nested frames, popup fallback, and edge rects", () => {
    const hostWin = makeFakeWin({
      mozInnerScreenX: 100,
      mozInnerScreenY: 50,
      screenX: 100,
      screenY: 50,
      Zotero_Tabs: {},
    });
    const midWin = makeFakeWin({
      parent: hostWin,
      frameElement: {getBoundingClientRect: () => ({left: 5, top: 10})},
    });
    const childWin = makeFakeWin({
      parent: midWin,
      frameElement: {getBoundingClientRect: () => ({left: 20, top: 30})},
      getSelection: () => ({
        rangeCount: 1,
        toString: () => "日本語",
        getRangeAt: () => ({
          getBoundingClientRect: () => ({left: 10, top: 15, right: 50, bottom: 35, width: 40, height: 20}),
        }),
      }),
    });
    const whitespaceSelWin = makeFakeWin({
      getSelection: () => ({
        rangeCount: 1,
        toString: () => "   ",
        getRangeAt: () => ({
          getBoundingClientRect: () => ({left: 999, top: 999, right: 1000, bottom: 1000, width: 1, height: 1}),
        }),
      }),
    });
    const zeroRangeSelWin = makeFakeWin({
      getSelection: () => ({
        rangeCount: 0,
        toString: () => "ignored",
        getRangeAt: () => {
          throw new Error("should not call getRangeAt when rangeCount is 0");
        },
      }),
    });
    const zeroAreaSelWin = makeFakeWin({
      getSelection: () => ({
        rangeCount: 1,
        toString: () => "zero",
        getRangeAt: () => ({
          getBoundingClientRect: () => ({left: 1, top: 1, right: 1, bottom: 1, width: 0, height: 0}),
        }),
      }),
    });
    const brokenSelWin = makeFakeWin({
      getSelection: () => {
        throw new Error("no selection");
      },
    });
    const rootWin = makeFakeWin({
      document: {
        querySelectorAll: () => [
          {tagName: "IFRAME", contentWindow: brokenSelWin},
          {tagName: "IFRAME", contentWindow: whitespaceSelWin},
          {tagName: "IFRAME", contentWindow: zeroRangeSelWin},
          {tagName: "IFRAME", contentWindow: zeroAreaSelWin},
          {tagName: "IFRAME", contentWindow: childWin},
        ],
      },
    });
    const reader = {_window: hostWin, _iframeWindow: rootWin};

    // Real selection wins over .selection-popup in doc
    const decoyDoc = {
      defaultView: hostWin,
      querySelector: () => ({
        getBoundingClientRect: () => ({left: 500, top: 500, right: 550, bottom: 550, width: 50, height: 50}),
      }),
    };
    assert.deepEqual(getSelectionAnchorRect(reader, decoyDoc), {
      left: 135,
      top: 105,
      right: 175,
      bottom: 125,
    });

    // Zero-width but positive-height selection rect is accepted
    const tallThinWin = makeFakeWin({
      parent: hostWin,
      frameElement: null,
      getSelection: () => ({
        rangeCount: 1,
        toString: () => "縦",
        getRangeAt: () => ({
          getBoundingClientRect: () => ({left: 10, top: 20, right: 10, bottom: 40, width: 0, height: 20}),
        }),
      }),
    });
    assert.deepEqual(getSelectionAnchorRect({_window: hostWin, _iframeWindow: tallThinWin}, null), {
      left: 110,
      top: 70,
      right: 110,
      bottom: 90,
    });

    // Positive-width, zero-height selection rect is accepted
    const wideFlatWin = makeFakeWin({
      parent: hostWin,
      frameElement: null,
      getSelection: () => ({
        rangeCount: 1,
        toString: () => "横",
        getRangeAt: () => ({
          getBoundingClientRect: () => ({left: 10, top: 20, right: 50, bottom: 20, width: 40, height: 0}),
        }),
      }),
    });
    assert.deepEqual(getSelectionAnchorRect({_window: hostWin, _iframeWindow: wideFlatWin}, null), {
      left: 110,
      top: 70,
      right: 150,
      bottom: 70,
    });

    // Falls back to .selection-popup rect in doc when no active selection exists; ignores zero-size popup
    const zeroPopupDoc = {
      defaultView: hostWin,
      querySelector: () => ({
        getBoundingClientRect: () => ({left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0}),
      }),
    };
    assert.deepEqual(getSelectionAnchorRect({_window: hostWin, _iframeWindow: makeFakeWin()}, zeroPopupDoc), {
      left: 260,
      top: 210,
      right: 320,
      bottom: 240,
    });

    const popupView = makeFakeWin({parent: hostWin});
    Object.defineProperty(popupView, "frameElement", {
      get() {
        throw new Error("restricted");
      },
    });
    const popupDoc = {
      defaultView: popupView,
      querySelector: (sel) =>
        sel === ".selection-popup, .popup"
          ? {getBoundingClientRect: () => ({left: 30, top: 40, right: 90, bottom: 40, width: 60, height: 0})}
          : null,
    };
    assert.deepEqual(getSelectionAnchorRect({_window: hostWin, _iframeWindow: makeFakeWin()}, popupDoc), {
      left: 130,
      top: 90,
      right: 190,
      bottom: 90,
    });

    // Popup with null defaultView falls back to rootWin frame offset
    const rootWithFrame = makeFakeWin({
      parent: hostWin,
      frameElement: {getBoundingClientRect: () => ({left: 10, top: 10})},
    });
    const noViewPopupDoc = {
      defaultView: null,
      querySelector: () => ({
        getBoundingClientRect: () => ({left: 5, top: 5, right: 5, bottom: 25, width: 0, height: 20}),
      }),
    };
    assert.deepEqual(getSelectionAnchorRect({_window: hostWin, _iframeWindow: rootWithFrame}, noViewPopupDoc), {
      left: 115,
      top: 65,
      right: 115,
      bottom: 85,
    });

    // Throwing doc.querySelector falls back cleanly
    const throwingPopupDoc = {
      defaultView: makeFakeWin({parent: hostWin}),
      querySelector: () => {
        throw new Error("bad doc");
      },
    };
    assert.deepEqual(getSelectionAnchorRect({_window: hostWin, _iframeWindow: makeFakeWin()}, throwingPopupDoc), {
      left: 260,
      top: 210,
      right: 320,
      bottom: 240,
    });

    // Completely missing reader/doc -> zero-origin fallback
    assert.deepEqual(getSelectionAnchorRect(null, null, {}), {
      left: 160,
      top: 160,
      right: 220,
      bottom: 190,
    });
  });

  it("awaits each readiness promise in order for PDF/EPUB and stops cleanly on dispose or rejection", async () => {
    const events = [];
    let resolveInit;
    let resolveLastView;
    let resolvePdf;
    const pdfWin = makeFakeWin({
      PDFViewerApplication: {
        initializedPromise: new Promise((resolve) => {
          resolvePdf = resolve;
        }),
      },
    });
    const pdfReader = {
      type: "pdf",
      _initPromise: new Promise((resolve) => {
        resolveInit = resolve;
      }),
      _lastView: {
        initializedPromise: new Promise((resolve) => {
          resolveLastView = resolve;
        }),
        _iframeWindow: pdfWin,
      },
    };
    let stageNum = 0;
    const readiness = awaitReaderReadiness(pdfReader, {
      isDisposed: () => false,
      onStage: () => {
        stageNum++;
        events.push(`stage-${stageNum}`);
      },
    });
    await Promise.resolve();
    assert.deepEqual(events, []);
    events.push("resolve-init");
    resolveInit();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(events, ["resolve-init", "stage-1"]);
    events.push("resolve-lastView");
    resolveLastView();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(events, ["resolve-init", "stage-1", "resolve-lastView", "stage-2"]);
    events.push("resolve-pdf");
    resolvePdf();
    await readiness;
    assert.deepEqual(events, ["resolve-init", "stage-1", "resolve-lastView", "stage-2", "resolve-pdf", "stage-3"]);

    // Non-PDF reader invokes stages 1 and 2 only
    const epubStages = [];
    await awaitReaderReadiness(
      {type: "epub"},
      {isDisposed: () => false, onStage: () => epubStages.push(epubStages.length + 1)},
    );
    assert.deepEqual(epubStages, [1, 2]);

    // PDF with closed pdfWin or missing PDFViewerApplication skips stage 3
    const closedPdfStages = [];
    await awaitReaderReadiness(
      {type: "pdf", _lastView: {_iframeWindow: makeFakeWin({closed: true})}},
      {isDisposed: () => false, onStage: () => closedPdfStages.push(closedPdfStages.length + 1)},
    );
    assert.deepEqual(closedPdfStages, [1, 2, 3]);

    // Disposed before stage 1, after stage 1, after stage 2
    const disposed1 = [];
    await awaitReaderReadiness(
      {type: "pdf", _initPromise: Promise.resolve()},
      {isDisposed: () => true, onStage: () => disposed1.push(1)},
    );
    assert.deepEqual(disposed1, []);

    let count = 0;
    const disposed2 = [];
    await awaitReaderReadiness(
      {type: "pdf", _initPromise: Promise.resolve(), _lastView: {initializedPromise: Promise.resolve()}},
      {
        isDisposed: () => count >= 1,
        onStage: () => {
          count++;
          disposed2.push(count);
        },
      },
    );
    assert.deepEqual(disposed2, [1]);

    let count2 = 0;
    const disposed3 = [];
    await awaitReaderReadiness(
      {
        type: "pdf",
        _initPromise: Promise.resolve(),
        _lastView: {
          initializedPromise: Promise.resolve(),
          _iframeWindow: makeFakeWin({PDFViewerApplication: {initializedPromise: Promise.resolve()}}),
        },
      },
      {
        isDisposed: () => count2 >= 2,
        onStage: () => {
          count2++;
          disposed3.push(count2);
        },
      },
    );
    assert.deepEqual(disposed3, [1, 2]);

    // Rejected promise is swallowed safely
    const rejectedStages = [];
    await awaitReaderReadiness(
      {_initPromise: Promise.reject(new Error("aborted"))},
      {isDisposed: () => false, onStage: () => rejectedStages.push(1)},
    );
    assert.deepEqual(rejectedStages, []);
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
    assert.equal(registerReaderEventListener("renderToolbar", fn, "yomitan@ilyankin.github.io", fakeZotero), true);
    unregisterReaderEventListener("renderToolbar", fn, fakeZotero);
    unregisterReaderEventListener("renderToolbar", fn, {});
    unregisterReaderEventListener("renderToolbar", fn, null);
    assert.deepEqual(calls, [
      ["reg", "renderToolbar", "yomitan@ilyankin.github.io", "function"],
      ["unreg", "renderToolbar", "function"],
    ]);
    assert.equal(registerReaderEventListener("renderToolbar", fn, "id", {}), false);
    assert.equal(registerReaderEventListener("renderToolbar", fn, "id", null), false);
  });
});

describe("reader buttons after live enable", () => {
  function makeMockToolbarDom({hasAppearance = true, hasSlot = true, fallbackSelector = null} = {}) {
    const sections = [];
    const otherSection = {
      className: "section",
      children: [{id: "other", className: ""}],
      removed: false,
      matches(sel) {
        return sel === ".custom-sections > .section:empty, .toolbar .section:empty" && this.children.length === 0;
      },
      remove() {
        this.removed = true;
      },
    };
    sections.push(otherSection);
    const selectionBtn = {
      className: "yomitan-selection-lookup-button",
      parentElement: null,
      removed: false,
      remove() {
        this.removed = true;
      },
    };
    const slot = {
      append(section) {
        sections.push(section);
      },
    };
    const findYomitanButton = () => {
      for (const s of sections) {
        for (const c of s.children) {
          if (c.className === "yomitan-toolbar-button") return c;
        }
      }
      return null;
    };
    const doc = {
      getElementById(id) {
        if (id !== "appearance" || !hasAppearance) return null;
        return {
          parentElement: hasSlot
            ? {
                querySelector(sel) {
                  return sel === ":scope > .custom-sections" ? slot : null;
                },
              }
            : null,
        };
      },
      querySelector(sel) {
        if (sel === ".yomitan-toolbar-button") return findYomitanButton();
        if (fallbackSelector && sel === fallbackSelector) return slot;
        return null;
      },
      createElement(tag) {
        if (tag === "div") {
          const sec = {
            className: "",
            children: [],
            removed: false,
            append(child) {
              child.parentElement = sec;
              this.children.push(child);
            },
            matches(sel) {
              return sel === ".custom-sections > .section:empty, .toolbar .section:empty" && this.children.length === 0;
            },
            remove() {
              this.removed = true;
              const idx = sections.indexOf(sec);
              if (idx >= 0) sections.splice(idx, 1);
            },
          };
          return sec;
        }
        const btn = {
          className: "",
          parentElement: null,
          removed: false,
          remove() {
            this.removed = true;
            if (this.parentElement) {
              const idx = this.parentElement.children.indexOf(btn);
              if (idx >= 0) this.parentElement.children.splice(idx, 1);
            }
          },
        };
        return btn;
      },
      querySelectorAll(sel) {
        if (sel !== ".yomitan-toolbar-button, .yomitan-selection-lookup-button") return [];
        const list = [];
        for (const s of sections) {
          for (const c of s.children) {
            if (c.className === "yomitan-toolbar-button") list.push(c);
          }
        }
        if (!selectionBtn.removed) list.push(selectionBtn);
        return list;
      },
    };
    return {doc, sections, otherSection, selectionBtn};
  }

  it("restores once with .section wrapper and removes toolbar/selection buttons without touching other plugins", () => {
    const {doc, sections, otherSection, selectionBtn} = makeMockToolbarDom();
    const reader = {_iframeWindow: {closed: false, document: doc}};
    const createButton = (d) => {
      const button = d.createElement("button");
      button.className = "yomitan-toolbar-button";
      return button;
    };
    restoreReaderToolbar(reader, createButton);
    restoreReaderToolbar(reader, createButton);
    assert.equal(sections.length, 2);
    assert.equal(sections[1].className, "section");
    assert.equal(sections[1].children.length, 1);

    clearReaderButtons(reader);
    assert.equal(sections.length, 1);
    assert.equal(otherSection.removed, false);
    assert.equal(selectionBtn.removed, true);

    // Fallback toolbar selectors for Zotero 7-9 readers without #appearance
    for (const fallbackSelector of [".toolbar .custom-sections", ".custom-sections", ".toolbar .end", ".toolbar"]) {
      const fb = makeMockToolbarDom({hasAppearance: false, fallbackSelector});
      restoreReaderToolbar({_iframeWindow: {closed: false, document: fb.doc}}, createButton);
      assert.equal(fb.sections.length, 2, `Expected restore via ${fallbackSelector}`);
      clearReaderButtons({_iframeWindow: {closed: false, document: fb.doc}});
      assert.equal(fb.sections.length, 1, `Expected cleanup via ${fallbackSelector}`);
    }

    // Missing #appearance, fallback slots, or reader -> no-op
    const noSlot1 = makeMockToolbarDom({hasAppearance: false});
    restoreReaderToolbar({_iframeWindow: {closed: false, document: noSlot1.doc}}, createButton);
    assert.equal(noSlot1.sections.length, 1);
    const noSlot2 = makeMockToolbarDom({hasSlot: false});
    restoreReaderToolbar({_iframeWindow: {closed: false, document: noSlot2.doc}}, createButton);
    assert.equal(noSlot2.sections.length, 1);
    restoreReaderToolbar(null, createButton);
    clearReaderButtons(null);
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
