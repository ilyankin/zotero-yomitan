import {TextSourceGenerator} from "yomitan/js/dom/text-source-generator.js";
import {TextSourceRange} from "yomitan/js/dom/text-source-range.js";
import {TextScanner} from "yomitan/js/language/text-scanner.js";
import {createHybridApplication, createHybridApplicationSync} from "./chrome-shim.js";

const HIGHLIGHT_CONTAINER_ID = "yomitan-zotero-highlight-layer";

/**
 * @param {Window} win
 * @param {Window | null | undefined} mainWindow
 * @param {import("../types/runtime.js").ClientBoxRect[]} rects
 * @returns {import("../types/runtime.js").AnchorRect}
 */
function getScreenAnchorRect(win, mainWindow, rects) {
  if (!rects || rects.length === 0) {
    return {
      left: (mainWindow?.mozInnerScreenX || 0) + 120,
      top: (mainWindow?.mozInnerScreenY || 0) + 120,
      right: (mainWindow?.mozInnerScreenX || 0) + 160,
      bottom: (mainWindow?.mozInnerScreenY || 0) + 140,
    };
  }
  let minLeft = Infinity;
  let minTop = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;
  for (const r of rects) {
    if (r.width === 0 && r.height === 0) continue;
    if (r.left < minLeft) minLeft = r.left;
    if (r.top < minTop) minTop = r.top;
    if (r.right > maxRight) maxRight = r.right;
    if (r.bottom > maxBottom) maxBottom = r.bottom;
  }
  if (!Number.isFinite(minLeft)) {
    const first = rects[0];
    minLeft = first.left;
    minTop = first.top;
    maxRight = first.right;
    maxBottom = first.bottom;
  }

  let offsetX = 0;
  let offsetY = 0;
  let cur = win;
  while (cur && cur !== mainWindow) {
    let frameEl;
    try {
      frameEl = cur.frameElement;
    } catch {
      break;
    }
    if (!frameEl) break;
    const frameRect = frameEl.getBoundingClientRect();
    offsetX += frameRect.left;
    offsetY += frameRect.top;
    cur = cur.parent;
  }

  const screenBaseX = typeof mainWindow?.mozInnerScreenX === "number" ? mainWindow.mozInnerScreenX : 0;
  const screenBaseY = typeof mainWindow?.mozInnerScreenY === "number" ? mainWindow.mozInnerScreenY : 0;

  return {
    left: screenBaseX + offsetX + minLeft,
    top: screenBaseY + offsetY + minTop,
    right: screenBaseX + offsetX + maxRight,
    bottom: screenBaseY + offsetY + maxBottom,
  };
}

/**
 * @param {Document} doc
 * @returns {import("../types/runtime.js").ReaderHighlightOverlay}
 */
function createHighlightOverlay(doc) {
  /** @type {HTMLElement | null} */
  let layer = null;

  function ensureLayer() {
    if (layer && layer.isConnected) return layer;
    layer = doc.getElementById(HIGHLIGHT_CONTAINER_ID);
    if (!layer) {
      layer = doc.createElement("div");
      layer.id = HIGHLIGHT_CONTAINER_ID;
      layer.style.cssText = [
        "position: fixed",
        "inset: 0",
        "pointer-events: none",
        "z-index: 2147483640",
        "overflow: visible",
      ].join(";");
      (doc.body || doc.documentElement)?.appendChild(layer);
    }
    return layer;
  }

  /** @param {import("../types/runtime.js").ClientBoxRect[]} rects */
  function show(rects) {
    clear();
    if (!rects || rects.length === 0) return;
    const container = ensureLayer();
    if (!container) return;
    for (const r of rects) {
      if (r.width <= 0 || r.height <= 0) continue;
      const box = doc.createElement("div");
      box.className = "yomitan-zotero-highlight-box";
      box.style.cssText = [
        "position: fixed",
        `left: ${r.left}px`,
        `top: ${r.top}px`,
        `width: ${r.width}px`,
        `height: ${r.height}px`,
        "background: rgba(255, 213, 79, 0.36)",
        "border-bottom: 2px solid rgba(245, 158, 11, 0.9)",
        "border-radius: 2px",
        "box-sizing: border-box",
        "pointer-events: none",
      ].join(";");
      container.appendChild(box);
    }
  }

  function clear() {
    if (layer && layer.isConnected) {
      layer.replaceChildren();
    }
  }

  function destroy() {
    if (layer && layer.isConnected) {
      layer.remove();
    }
    layer = null;
  }

  return {show, clear, destroy};
}

/** @param {import("../types/runtime.js").YomitanProfileOptions} options */
function normalizeScanningOptions(options) {
  const scanning = options.scanning || {};
  return {
    inputs: scanning.inputs,
    deepContentScan: scanning.deepDomScan,
    normalizeCssZoom: false,
    // Keep visual highlighting in our non-destructive overlay so Shift+Hover never triggers Zotero's annotation popup.
    selectText: false,
    delay: scanning.delay,
    touchInputEnabled: scanning.touchInputEnabled,
    pointerEventsEnabled: scanning.pointerEventsEnabled,
    scanLength: scanning.length,
    layoutAwareScan: scanning.layoutAwareScan,
    preventMiddleMouseOnPage: Boolean(scanning.preventMiddleMouse?.onWebPages),
    preventMiddleMouseOnTextHover: Boolean(scanning.preventMiddleMouse?.onTextHover),
    preventBackForwardOnPage: false,
    preventBackForwardOnTextHover: false,
    matchTypePrefix: Boolean(scanning.matchTypePrefix),
    sentenceParsingOptions: options.sentenceParsing,
    scanWithoutMousemove: scanning.scanWithoutMousemove,
    scanOnDoubleClick: Boolean(scanning.scanOnDoubleClick),
    scanResolution: scanning.scanResolution,
  };
}

/** @param {EventTarget | null} target */
function isEditableTarget(target) {
  if (!(target instanceof Element)) return false;
  const tag = String(target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(/** @type {HTMLElement} */ (target).isContentEditable);
}

/**
 * @param {PointerEvent} event
 * @param {import("../types/runtime.js").YomitanProfileOptions | null} options
 */
function isScanInputPointerDown(event, options) {
  const inputs = options?.scanning?.inputs;
  if (!Array.isArray(inputs) || inputs.length === 0) {
    return Boolean(event.shiftKey);
  }
  const mouseToken = `mouse${event.button}`;
  for (const input of inputs) {
    if (!input?.types?.mouse) continue;
    const include = String(input.include || "")
      .split(/[,;\s]+/)
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (include.length === 0) continue;
    for (const token of include) {
      if (token === mouseToken) return true;
      if (token === "shift" && event.shiftKey) return true;
      if (token === "alt" && event.altKey) return true;
      if (token === "ctrl" && event.ctrlKey) return true;
      if (token === "meta" && event.metaKey) return true;
    }
  }
  return false;
}

/**
 * @param {import("../types/runtime.js").ReaderAttachBridge} bridge
 * @returns {Promise<import("../types/runtime.js").ReaderHandle>}
 */
async function attachReaderWindow(bridge) {
  const {host, mainWindow, reader = null, readerType = "reader"} = bridge;
  if (window.__yomitanReaderAttached) return window.__yomitanReaderAttached;
  // Resolve dynamically so readers moved across Zotero 10 main windows target the current window.
  const resolveHostWindow = () => host.getReaderHostWindow?.(reader, window) || mainWindow;

  const tabId = host.allocateTabId();
  function getReaderContext() {
    const meta = host.getReaderMetadata?.(reader, readerType, document.title || "") || {
      url: `zotero://${readerType}`,
      documentTitle: document.title || "",
    };
    return {
      optionsContext: {depth: 0, url: meta.url},
      detail: {documentTitle: meta.documentTitle},
    };
  }
  if (document.documentElement?.dataset) document.documentElement.dataset.yomitanStage = "shim";
  const context = {
    role: "reader",
    tabId,
    frameId: 0,
    win: window,
  };
  const {application, api} = host.isBackendReady?.()
    ? createHybridApplicationSync(host, context)
    : await createHybridApplication(host, context);
  if (document.documentElement?.dataset) document.documentElement.dataset.yomitanStage = "app";

  const highlight = createHighlightOverlay(document);
  const clearHighlight = () => highlight.clear();
  const textSourceGenerator = new TextSourceGenerator();
  const textScanner = new TextScanner({
    api,
    node: window,
    getSearchContext: () => getReaderContext(),
    searchTerms: true,
    searchKanji: true,
    textSourceGenerator,
    browser: "firefox",
  });

  /** @type {import("../types/runtime.js").YomitanProfileOptions | null} */
  let currentOptions = null;
  /** @type {number | null} */
  let autoHideTimer = null;
  /** @type {{events: Array<Record<string, unknown>>, errors: string[]}} */
  const debugState = {events: [], errors: []};

  function cancelAutoHideTimer() {
    if (autoHideTimer !== null) {
      window.clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }
  }

  /** @param {import("../types/runtime.js").YomitanProfileOptions} opts */
  function applyResolvedOptions(opts) {
    currentOptions = opts;
    textScanner.language = opts.general?.language || "ja";
    textScanner.setOptions(normalizeScanningOptions(opts));
    textScanner.setEnabled(Boolean(opts.general?.enable));
  }

  async function applyOptions() {
    const {optionsContext} = getReaderContext();
    const opts = await api.optionsGet(optionsContext);
    applyResolvedOptions(opts);
  }

  textScanner.on(
    "searchSuccess",
    ({type, dictionaryEntries, sentence, textSource, optionsContext: ctx, detail, pageTheme}) => {
      cancelAutoHideTimer();
      debugState.events.push({event: "searchSuccess", type, count: dictionaryEntries.length, query: textSource.text()});
      const rects = textSource.getRects().map((r) => ({
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      }));

      if (!currentOptions || currentOptions.scanning?.selectText !== false) {
        highlight.show(rects);
      }

      const query = textSource.text();
      const activeHostWindow = resolveHostWindow();
      const anchorRect = getScreenAnchorRect(window, activeHostWindow, rects);
      let writingMode = "horizontal-tb";
      try {
        writingMode = textSource.getWritingMode?.() || "horizontal-tb";
      } catch {}
      const fallbackCtx = getReaderContext().optionsContext;
      const effectiveCtx = ctx || fallbackCtx;
      if (dictionaryEntries.length === 0) {
        void host.checkLookupHint(activeHostWindow, effectiveCtx, reader);
      }
      const effectivePageTheme =
        pageTheme === "dark" || pageTheme === "light"
          ? pageTheme
          : host.getEffectiveTheme?.(activeHostWindow) || "light";
      const details = {
        focus: false,
        historyMode: "clear",
        params: {type, query, wildcards: "off"},
        state: {
          focusEntry: 0,
          optionsContext: effectiveCtx,
          url: effectiveCtx.url,
          pageTheme: effectivePageTheme,
          ...(sentence !== null ? {sentence} : {}),
          ...(detail?.documentTitle ? {documentTitle: detail.documentTitle} : {}),
        },
        content: {
          contentOrigin: {tabId, frameId: 0},
          dictionaryEntries,
        },
      };
      host.showPopupContent(activeHostWindow, details, anchorRect, clearHighlight, {writingMode}).catch((err) => {
        debugState.errors.push("showPopupContent: " + String(err) + " " + (err?.stack || ""));
      });
    },
  );

  textScanner.on("searchEmpty", ({inputInfo}) => {
    const optionsContext = {
      ...getReaderContext().optionsContext,
      modifiers: inputInfo?.modifiers || [],
      modifierKeys: inputInfo?.modifierKeys || [],
      pointerType: inputInfo?.pointerType,
    };
    void host.checkLookupHint(resolveHostWindow(), optionsContext, reader, {
      checkPdf: pointerOnPdfPage,
    });
    debugState.events.push({event: "searchEmpty"});
    if (currentOptions?.scanning?.autoHideResults) {
      cancelAutoHideTimer();
      const delay = Math.max(0, Number(currentOptions.scanning.hideDelay) || 0);
      const hideNow = () => {
        autoHideTimer = null;
        highlight.clear();
        host.hidePopupForWindow(resolveHostWindow());
      };
      if (delay > 0) {
        autoHideTimer = window.setTimeout(hideNow, delay);
      } else {
        hideNow();
      }
    }
  });

  textScanner.on("searchError", ({error}) => {
    debugState.errors.push("searchError: " + String(error) + " " + (error instanceof Error ? error.stack || "" : ""));
  });

  textScanner.on("clear", () => {
    cancelAutoHideTimer();
    highlight.clear();
    host.hidePopupForWindow(resolveHostWindow());
  });

  textScanner.prepare();
  const syncOptions = host.getProfileOptionsSync?.(getReaderContext().optionsContext) || null;
  if (syncOptions) {
    applyResolvedOptions(syncOptions);
  } else {
    await applyOptions();
  }
  if (document.documentElement?.dataset) document.documentElement.dataset.yomitanStage = "options";
  application.ready();

  application.on("optionsUpdated", () => {
    void applyOptions();
  });
  application.on("databaseUpdated", () => {
    void applyOptions();
  });

  function extractSelectionSentence() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    try {
      const source = TextSourceRange.create(selection.getRangeAt(0).cloneRange());
      return textSourceGenerator.extractSentence(
        source,
        Boolean(textScanner._layoutAwareScan),
        textScanner._sentenceScanExtent ?? 200,
        Boolean(textScanner._sentenceTerminateAtNewlines),
        textScanner._sentenceTerminatorMap,
        textScanner._sentenceForwardQuoteMap,
        textScanner._sentenceBackwardQuoteMap,
      );
    } catch {
      return null;
    }
  }

  let pointerOnPdfPage = false;
  /** @param {PointerEvent} event */
  function onPointerMove(event) {
    pointerOnPdfPage =
      readerType === "pdf" && event.target instanceof Element && Boolean(event.target.closest(".page"));
  }

  function lookupCurrentSelection() {
    const selection = window.getSelection();
    if (!selection) return false;
    const rawText = selection.toString();
    const text = host.normalizeLookupText ? host.normalizeLookupText(rawText) : rawText.trim();
    if (!text) return false;
    /** @type {import("../types/runtime.js").ClientBoxRect[]} */
    const rects = [];
    if (selection && selection.rangeCount > 0) {
      for (const r of selection.getRangeAt(0).getClientRects() || []) {
        rects.push({left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height});
      }
    }
    const activeHostWindow = resolveHostWindow();
    const anchorRect = getScreenAnchorRect(window, activeHostWindow, rects);
    const {optionsContext, detail} = getReaderContext();
    const sentence = extractSelectionSentence();
    void host.lookupTextInPopup(activeHostWindow, text, anchorRect, {
      optionsContext,
      documentTitle: detail.documentTitle,
      pageTheme: host.getEffectiveTheme?.(activeHostWindow),
      ...(sentence ? {sentence} : {}),
    });
    return true;
  }

  function resetTransientState() {
    cancelAutoHideTimer();
    highlight.clear();
    try {
      textScanner._scanTimerClear?.();
    } catch {}
  }

  /** @param {PointerEvent} event */
  function onPointerDown(event) {
    if (!isScanInputPointerDown(event, currentOptions)) {
      highlight.clear();
      host.hidePopupForWindow(resolveHostWindow());
    }
  }

  /** @param {KeyboardEvent} event */
  function onKeyDown(event) {
    if (event.key === "Escape") {
      highlight.clear();
      host.hidePopupForWindow(resolveHostWindow());
      return;
    }
    if (isEditableTarget(event.target)) return;
    // Alt+Y or Ctrl/Cmd+Shift+Y triggers selected text lookup in PDF/EPUB/snapshot.
    if (
      (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyY") ||
      ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "KeyY")
    ) {
      if (lookupCurrentSelection() || (readerType === "pdf" && host.lookupSelectionInWindow(resolveHostWindow()))) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
  }

  function onScroll() {
    highlight.clear();
  }

  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onScroll, true);

  function cleanup() {
    window.removeEventListener("unload", cleanup);
    window.removeEventListener("pointermove", onPointerMove, true);
    cancelAutoHideTimer();
    textScanner.setEnabled(false);
    highlight.destroy();
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", onScroll, true);
    if (window.__yomitanReaderAttached === handle) {
      delete window.__yomitanReaderAttached;
    }
  }

  window.addEventListener("unload", cleanup, {once: true});

  /** @type {import("../types/runtime.js").ReaderHandle} */
  const handle = {
    textScanner,
    highlight,
    debugState,
    extractSelectionSentence,
    lookupCurrentSelection,
    resetTransientState,
    scanAt(clientX, clientY) {
      const event = new window.PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        shiftKey: true,
        pointerType: "mouse",
        isPrimary: true,
      });
      window.dispatchEvent(event);
    },
    cleanup,
  };
  window.__yomitanReaderAttached = handle;
  host.registerReaderHandle?.(window, handle);
  if (document.documentElement?.dataset) document.documentElement.dataset.yomitanStage = "ready";
  return handle;
}

/** @type {any} */ (globalThis).__yomitanAttachReader = attachReaderWindow;
