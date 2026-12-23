import {DisplayAnki} from "yomitan/js/display/display-anki.js";
import {DisplayAudio} from "yomitan/js/display/display-audio.js";
import {DisplayProfileSelection} from "yomitan/js/display/display-profile-selection.js";
import {DisplayResizer} from "yomitan/js/display/display-resizer.js";
import {Display} from "yomitan/js/display/display.js";
import {DocumentFocusController} from "yomitan/js/dom/document-focus-controller.js";
import {HotkeyHandler} from "yomitan/js/input/hotkey-handler.js";
import {withJapaneseFallback} from "./core/popup-font.js";
import {createHybridApplication, resolveHost} from "./chrome-shim.js";
import {useHostMenuForSelects} from "./panel-select.js";

function getDefaultOptionsContext() {
  return {depth: 0, url: "zotero://reader"};
}

async function init() {
  const host = resolveHost(window);
  const previewTabId =
    window.parent !== window && typeof window.parent?.__yomitanPopupPreviewTabId === "number"
      ? window.parent.__yomitanPopupPreviewTabId
      : null;
  const isEmbeddedPreview = previewTabId !== null;
  const tabId = isEmbeddedPreview ? previewTabId : host.allocateTabId();
  let currentSize = {width: 440, height: 340};
  let lastQuery = "";
  let isVisible = false;
  /** @type {number | null} */
  let cursorExitTimer = null;
  /** @type {Display | null} */
  let display = null;

  // The settings preview is an ordinary tab frame, where native lists open in the right place.
  if (!isEmbeddedPreview) useHostMenuForSelects((...args) => host.openPanelSelectMenu(window, ...args));

  function clearCursorExitTimer() {
    if (cursorExitTimer !== null) {
      window.clearTimeout(cursorExitTimer);
      cursorExitTimer = null;
    }
  }

  const {application, api} = await createHybridApplication(host, {
    role: "popup",
    tabId,
    frameId: 1,
    win: window,
    onCrossFrameInvoke(action, params) {
      if (action === "frontendClosePopup") {
        if (!isEmbeddedPreview) host.hidePopup(window);
        return;
      }
      if (action === "popupFactoryGetFrameSize" || action === "popupGetSize") {
        return {...currentSize, valid: true};
      }
      if (
        (action === "popupFactorySetFrameSize" || action === "popupSetSize") &&
        params &&
        typeof params.width === "number" &&
        typeof params.height === "number"
      ) {
        currentSize = {
          width: Math.max(260, Math.round(params.width)),
          height: Math.max(180, Math.round(params.height)),
        };
        if (!isEmbeddedPreview) host.resizePopup(window, currentSize.width, currentSize.height);
        return true;
      }
      if (action === "frontendGetPopupSelectionText") {
        return host.getActiveSelectionText?.(window) || lastQuery || "";
      }
      if (action === "frontendCopySelection") {
        const text = host.getActiveSelectionText?.(window) || lastQuery || "";
        if (text) display?._copyText?.(text);
        return;
      }
      if (action === "popupSetVisibleOverride" || action === "popupClearVisibleOverride") {
        return null;
      }
      return undefined;
    },
  });

  const documentFocusController = new DocumentFocusController();
  documentFocusController.prepare();

  const hotkeyHandler = new HotkeyHandler();
  hotkeyHandler.prepare(application.crossFrame);

  display = new Display(application, "popup", documentFocusController, hotkeyHandler);
  // Upstream reapplies the configured font whenever the profile changes.
  const setFontOptions = display.setFontOptions.bind(display);
  display.setFontOptions = (fontFamily, fontSize, lineHeight) => {
    setFontOptions(withJapaneseFallback(fontFamily), fontSize, lineHeight);
  };
  await display.prepare();
  const fallbackCopyText = display._copyText?.bind(display);
  display._copyText = (/** @type {string} */ text) => {
    if (!host.copyTextToClipboard?.(text)) {
      fallbackCopyText?.(text);
    }
  };

  const displayAudio = new DisplayAudio(display);
  displayAudio.prepare();

  const displayAnki = new DisplayAnki(display, displayAudio);
  displayAnki.prepare();

  const displayProfileSelection = new DisplayProfileSelection(display);
  void displayProfileSelection.prepare();

  const displayResizer = new DisplayResizer(display);
  if (isEmbeddedPreview) {
    displayResizer.prepare();
  } else {
    const resizerHandle = document.querySelector("#frame-resizer-handle");
    if (resizerHandle) {
      /** @type {number | null} */
      let activePointerId = null;
      let startScreenX = 0;
      let startScreenY = 0;
      let startWidth = 440;
      let startHeight = 340;

      const stopResize = () => {
        if (activePointerId === null) return;
        const pointerId = activePointerId;
        activePointerId = null;
        delete document.documentElement.dataset.isResizing;
        try {
          if (resizerHandle.hasPointerCapture?.(pointerId)) {
            resizerHandle.releasePointerCapture(pointerId);
          }
        } catch {}
      };

      resizerHandle.addEventListener(
        "pointerdown",
        (/** @type {Event} */ rawEvent) => {
          const event = /** @type {PointerEvent} */ (rawEvent);
          if (event.button !== 0 || activePointerId !== null) return;
          event.preventDefault();
          event.stopPropagation();
          activePointerId = event.pointerId;
          startScreenX = event.screenX;
          startScreenY = event.screenY;
          startWidth = currentSize.width;
          startHeight = currentSize.height;
          document.documentElement.dataset.isResizing = "true";
          try {
            resizerHandle.setPointerCapture(event.pointerId);
          } catch {}
        },
        true,
      );

      resizerHandle.addEventListener("pointermove", (/** @type {Event} */ rawEvent) => {
        const event = /** @type {PointerEvent} */ (rawEvent);
        if (activePointerId !== event.pointerId) return;
        const width = Math.max(260, Math.round(startWidth + (event.screenX - startScreenX)));
        const height = Math.max(180, Math.round(startHeight + (event.screenY - startScreenY)));
        currentSize = {width, height};
        host.resizePopup(window, width, height);
      });

      resizerHandle.addEventListener("pointerup", (/** @type {Event} */ rawEvent) => {
        const event = /** @type {PointerEvent} */ (rawEvent);
        if (activePointerId === event.pointerId) stopResize();
      });
      resizerHandle.addEventListener("pointercancel", (/** @type {Event} */ rawEvent) => {
        const event = /** @type {PointerEvent} */ (rawEvent);
        if (activePointerId === event.pointerId) stopResize();
      });
      resizerHandle.addEventListener("lostpointercapture", stopResize);
    }
  }

  await display._onMessageConfigure({
    depth: 0,
    parentPopupId: "zotero-popup",
    parentFrameId: 0,
    childrenSupported: false,
    scale: 1,
    optionsContext: getDefaultOptionsContext(),
  });
  display.initializeState();
  application.ready();

  // Keep popup in sync when dictionaries or settings change.
  application.on("optionsUpdated", () => {
    void display.updateOptions();
  });
  application.on("databaseUpdated", async () => {
    display._dictionaryInfo = await api.getDictionaryInfo();
    await display.updateOptions();
  });

  // Route settings and external links inside popup to Zotero tabs or the system browser.
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link) return;
    const href = (link.getAttribute("href") || "").trim();
    if (href.includes("settings.html")) {
      event.preventDefault();
      const hashIndex = href.indexOf("#");
      host.openSettings(hashIndex >= 0 ? href.slice(hashIndex) : "");
      host.hidePopup(window);
      return;
    }
    if (/^https?:\/\//i.test(href)) {
      event.preventDefault();
      host.openExternalUrl(href);
      host.hidePopup(window);
    }
  });

  window.__yomitanOpenMedia = (blobUrl, mediaType) => {
    host.openMediaDialog(window, blobUrl, mediaType);
  };

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      host.hidePopup(window);
    }
  });

  document.documentElement.addEventListener("pointerenter", () => {
    clearCursorExitTimer();
  });
  document.documentElement.addEventListener("pointerleave", () => {
    if (!isVisible) return;
    const scanning = display.getOptions()?.scanning;
    if (!scanning?.hidePopupOnCursorExit) return;
    clearCursorExitTimer();
    const delay = Math.max(0, Number(scanning.hidePopupOnCursorExitDelay) || 0);
    cursorExitTimer = window.setTimeout(() => {
      cursorExitTimer = null;
      host.hidePopup(window);
    }, delay);
  });

  function applyPopupLayout() {
    const general = display?.getOptions()?.general || {};
    const scale =
      typeof general.popupScalingFactor === "number" && general.popupScalingFactor > 0 ? general.popupScalingFactor : 1;
    display?._setContentScale(scale);
    currentSize = {
      width: Math.max(260, Math.round((general.popupWidth || 440) * scale)),
      height: Math.max(180, Math.round((general.popupHeight || 340) * scale)),
    };
    host.resizePopup(window, currentSize.width, currentSize.height);
    return {
      displayMode: general.popupDisplayMode || "default",
      fullWidthPosition: general.popupFullWidthPosition || "bottom",
      horizontalTextPosition: general.popupHorizontalTextPosition || "below",
      verticalTextPosition: general.popupVerticalTextPosition || "default",
      horizontalOffset: general.popupHorizontalOffset ?? 0,
      verticalOffset: general.popupVerticalOffset ?? 10,
      horizontalOffset2: general.popupHorizontalOffset2 ?? 10,
      verticalOffset2: general.popupVerticalOffset2 ?? 0,
      scale,
    };
  }

  /** @type {import("../types/runtime.js").PopupController} */
  const controller = {
    display,
    api,
    onVisibilityChange(visible) {
      isVisible = Boolean(visible);
      clearCursorExitTimer();
      display?._onMessageVisibilityChanged({value: isVisible});
    },
    async showContent(details) {
      if (details?.state?.optionsContext) {
        await display?.setOptionsContext(details.state.optionsContext);
      } else {
        await display?.setOptionsContext(getDefaultOptionsContext());
      }
      lastQuery = details?.params?.query || "";
      display?.setContent(details);
      return applyPopupLayout();
    },
    async lookupText(rawText, extra = {}) {
      const text = String(rawText ?? "").trim();
      if (!text) return applyPopupLayout();
      const optionsContext = extra.optionsContext || getDefaultOptionsContext();
      await display?.setOptionsContext(optionsContext);
      const {dictionaryEntries, originalTextLength} = await api.termsFind(text, {}, optionsContext);
      let type = "terms";
      let entries = dictionaryEntries;
      let query = originalTextLength > 0 ? [...text].slice(0, originalTextLength).join("") : text;
      if (entries.length === 0) {
        const kanjiEntries = await api.kanjiFind(text, optionsContext);
        if (kanjiEntries.length > 0) {
          type = "kanji";
          entries = kanjiEntries;
          query = text;
        }
      }
      /** @type {import("../types/runtime.js").PopupContentDetails} */
      const details = {
        focus: false,
        historyMode: "clear",
        params: {type, query, wildcards: "off"},
        state: {
          focusEntry: 0,
          optionsContext,
          url: optionsContext.url || "zotero://reader",
          ...(extra.pageTheme ? {pageTheme: extra.pageTheme} : {}),
          sentence: extra.sentence || {text, offset: 0},
          documentTitle: extra.documentTitle || "",
        },
        content: {
          contentOrigin: {tabId, frameId: 0},
          dictionaryEntries: entries,
        },
      };
      return await controller.showContent(details);
    },
    clear() {
      display?.setContent({
        focus: false,
        historyMode: "clear",
        params: {type: "clear", query: ""},
        state: {focusEntry: 0, optionsContext: getDefaultOptionsContext()},
        content: {contentOrigin: {tabId, frameId: 0}},
      });
    },
  };

  window.__yomitanPopup = controller;
  document.documentElement.dataset.loaded = "true";
  if (!isEmbeddedPreview) host.registerPopupController(window, controller);
  return controller;
}

window.__yomitanPopupReady = init().catch((error) => {
  console.error("[Yomitan] Popup init failed:", error);
  document.documentElement.dataset.error = String(error) + "\n" + (error?.stack || "");
  throw error;
});
