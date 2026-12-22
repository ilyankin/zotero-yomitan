import assert from "node:assert/strict";
import {it} from "node:test";
import {JSDOM} from "jsdom";
import {hasEmptyPdfPage, LookupHints} from "../../src/host/lookup-hints.js";
import {withJapaneseFallback} from "../../src/core/popup-font.js";

function fixture(items = []) {
  const {window: win} = new JSDOM("<!doctype html><html><body></body></html>");
  let calls = 0;
  const pageWin = {
    closed: false,
    document: {},
    PDFViewerApplication: {
      pdfDocument: {
        async getPage(n) {
          calls++;
          assert.equal(n, 1);
          return {getTextContent: async () => ({items})};
        },
      },
    },
  };
  const reader = {
    type: "pdf",
    _iframeWindow: pageWin,
    _state: {primaryViewStats: {pageIndex: 0}},
  };
  let options = {dictionaries: [{name: "Japanese", enabled: true}]};
  const opened = [];
  const toasts = [];
  const host = {
    getProfileOptionsSync: () => options,
    l10n: (key) => key,
    openSettings: (hash) => opened.push(hash),
    showToast: (text) => toasts.push(text),
  };
  const hints = new LookupHints(host);
  const context = {depth: 0, url: "zotero://pdf"};
  return {
    win,
    host,
    reader,
    pageWin,
    hints,
    context,
    opened,
    toasts,
    setOptions: (o) => (options = o),
    calls: () => calls,
  };
}

it("appends the packaged Japanese face after native defaults or the configured stack", () => {
  assert.equal(withJapaneseFallback(""), '"Helvetica Neue", Helvetica, Arial, sans-serif, "Zotero Yomitan Japanese"');
  assert.equal(withJapaneseFallback("  "), withJapaneseFallback(""));
  assert.equal(withJapaneseFallback('"Custom Font", serif'), '"Custom Font", serif, "Zotero Yomitan Japanese"');
});

it("suppresses dictionary and PDF hints when showLookupHints UI pref is disabled", async () => {
  const f = fixture([{str: ""}]);
  f.setOptions({dictionaries: []});
  f.host.getUiPref = (name) => name !== "showLookupHints";

  await f.hints.check(f.win, f.context, f.reader, {checkPdf: true});
  assert.equal(f.win.document.querySelectorAll("[data-yomitan-lookup-hint]").length, 0);
  assert.equal(f.toasts.length, 0);

  await f.hints.check(f.win, f.context, f.reader, {emptySelection: true});
  assert.equal(f.win.document.querySelectorAll("[data-yomitan-lookup-hint]").length, 0);
  assert.deepEqual(f.toasts, ["yomitan-toast-no-selection"]);
});

it("requires successful current-page text extraction and handles unavailable APIs conservatively", async () => {
  const f = fixture([{str: "  "}, {type: "beginMarkedContent"}]);
  assert.equal(await hasEmptyPdfPage(f.reader), true);
  assert.equal(await hasEmptyPdfPage(fixture([{str: "日本語"}]).reader), false);
  assert.equal(await hasEmptyPdfPage(null), false);
  assert.equal(await hasEmptyPdfPage({...f.reader, type: "epub"}), false);
  assert.equal(await hasEmptyPdfPage({...f.reader, _state: {}}), false);
  assert.equal(await hasEmptyPdfPage({...f.reader, _iframeWindow: null}), false);
  f.pageWin.PDFViewerApplication = {};
  assert.equal(await hasEmptyPdfPage(f.reader), false);
  f.pageWin.PDFViewerApplication = {
    pdfDocument: {
      getPage: async () => {
        throw new Error("not ready");
      },
    },
  };
  assert.equal(await hasEmptyPdfPage(f.reader), false);
  f.pageWin.PDFViewerApplication = {
    pdfDocument: {
      getPage: async () => ({
        getTextContent: async () => {
          f.reader._state.primaryViewStats.pageIndex++;
          return {items: []};
        },
      }),
    },
  };
  assert.equal(await hasEmptyPdfPage(f.reader), false);
});

it("offers the existing dictionary manager only once, and removes notices on dismiss, unload and shutdown", async () => {
  const f = fixture();
  f.setOptions({dictionaries: []});
  await f.hints.check(f.win, f.context, f.reader);
  assert.match(f.win.document.body.parentElement.textContent, /no-dictionaries/);
  f.win.document.querySelector("button").click();
  assert.deepEqual(f.opened, ["#dictionaries"]);
  assert.equal(f.win.document.querySelector('[role="status"]'), null);
  await f.hints.check(f.win, f.context, f.reader);
  assert.equal(f.win.document.querySelector('[role="status"]'), null);
  const g = fixture();
  g.setOptions({dictionaries: [{enabled: false}]});
  await g.hints.check(g.win, g.context, null);
  g.win.document.querySelector("button:last-child").click();
  assert.equal(g.hints._notices.size, 0);
  const h = fixture();
  h.setOptions({dictionaries: []});
  await h.hints.check(h.win, h.context, null);
  h.win.dispatchEvent(new h.win.Event("unload"));
  assert.equal(h.hints._notices.size, 0);
  const j = fixture();
  j.setOptions({dictionaries: []});
  await j.hints.check(j.win, j.context, null);
  j.hints.cleanup();
  assert.equal(j.win.document.querySelector('[role="status"]'), null);
});

it("does not diagnose missing dictionaries from disabled or unavailable options", async () => {
  for (const options of [null, {}, {general: {enable: false}, dictionaries: []}, {dictionaries: [{enabled: true}]}]) {
    const f = fixture();
    f.setOptions(options);
    await f.hints.check(f.win, f.context, f.reader);
    assert.equal(f.win.document.querySelector('[role="status"]'), null);
    assert.equal(f.calls(), 0);
  }
});

it("only checks a PDF after an attempted lookup, deduplicates concurrent work and shows its notice once", async () => {
  const f = fixture();
  await f.hints.check(f.win, f.context, f.reader);
  assert.equal(f.calls(), 0);
  await Promise.all([
    f.hints.check(f.win, f.context, f.reader, {checkPdf: true}),
    f.hints.check(f.win, f.context, f.reader, {checkPdf: true}),
  ]);
  assert.equal(f.calls(), 1);
  assert.match(f.win.document.querySelector('[role="status"]').textContent, /pdf-no-text/);
  assert.equal(f.win.document.querySelectorAll("button").length, 1);
  await f.hints.check(f.win, f.context, f.reader, {checkPdf: true});
  assert.equal(f.calls(), 1);
});

it("falls back to selection guidance for text PDFs and throttles repeated hover misses", async () => {
  const f = fixture([{str: "text"}]);
  await f.hints.check(f.win, f.context, f.reader, {emptySelection: true});
  assert.deepEqual(f.toasts, ["yomitan-toast-no-selection"]);
  await f.hints.check(f.win, f.context, f.reader, {checkPdf: true});
  assert.equal(f.calls(), 1);
  assert.equal(f.win.document.querySelector('[role="status"]'), null);
});

it("does not resurrect a notice after disabling while extraction is pending", async () => {
  const f = fixture();
  let finish;
  f.pageWin.PDFViewerApplication.pdfDocument.getPage = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const check = f.hints.check(f.win, f.context, f.reader, {emptySelection: true});
  f.hints.cleanup();
  finish({getTextContent: async () => ({items: []})});
  await check;
  assert.equal(f.win.document.querySelector('[role="status"]'), null);
  assert.deepEqual(f.toasts, []);
});

it("checks every reader frame for selection before offering PDF guidance", async () => {
  const {ReaderBridge} = await import("../../src/host/reader-bridge.js");
  const f = fixture();
  const selectedFrame = {closed: false, document: {querySelectorAll: () => []}};
  f.pageWin.document.querySelectorAll = () => [{tagName: "IFRAME", contentWindow: selectedFrame}];
  f.pageWin.browsingContext = {topChromeWindow: f.win};
  f.reader._window = f.win;
  f.win.Zotero_Tabs = {};
  const bridge = new ReaderBridge({getReaderMetadata: () => ({url: "zotero://pdf"})});
  let emptyHints = 0;
  bridge.lookupHints.check = async () => {
    emptyHints++;
  };
  const visited = [];
  bridge.getReaderHandle = (win) => ({
    lookupCurrentSelection: () => {
      visited.push(win);
      return win === selectedFrame;
    },
  });
  assert.equal(bridge.lookupSelectionInReader(f.reader), true);
  assert.deepEqual(visited, [f.pageWin, selectedFrame]);
  assert.equal(emptyHints, 0);
  bridge.getReaderHandle = () => ({lookupCurrentSelection: () => false});
  assert.equal(bridge.lookupSelectionInReader(f.reader), true);
  assert.equal(emptyHints, 1);
  assert.equal(bridge.lookupSelectionInReader({...f.reader, type: "epub"}), false);
});

it("does not display a completed PDF hint in another active reader", async () => {
  const f = fixture();
  f.host._resolveActiveReader = () => ({reader: {type: "pdf"}});
  await f.hints.check(f.win, f.context, f.reader, {checkPdf: true});
  assert.equal(f.calls(), 1);
  assert.equal(f.win.document.querySelector("[data-yomitan-lookup-hint]"), null);
});
