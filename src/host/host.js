import {sanitizeAnkiServerUrl, sanitizeDiagnosticText} from "../core/diagnostics.js";
import {
  DEFAULT_HOMEPAGE_URL,
  buildAppUserAgent,
  getRedirectBlockReason,
  resolveHttpUserAgent,
} from "../core/http-policy.js";
import {normalizeLookupText} from "../core/text-normalization.js";
import {
  buildReaderMetadata,
  collectAllSubWindows,
  findActiveReaderInWindow,
  getOpenReaders,
  getReaderHostWindow,
  getReaderRootWindow,
} from "../reader/reader-adapter.js";
import {ActionPopupManager} from "./action-popup.js";
import {
  extractImageDataUrlFromTransferable,
  extractTextFromTransferable,
  readSystemClipboardImage,
  readSystemClipboardText,
} from "./clipboard.js";
import {
  BG_FRAME_ID,
  CHROME_BASE,
  DIAGNOSTICS_TAB_ID,
  FTL_FILE,
  INFO_TAB_ID,
  L10N_FALLBACKS,
  LEGAL_TAB_ID,
  PLUGIN_ID,
  SEARCH_TAB_ID,
  SETTINGS_TAB_ID,
  UI_PREFS,
} from "./constants.js";
import {performHttpRequest} from "./http.js";
import {detectPlatformInfo, getTopChromeWindow, isDeadObject, isWindowAlive} from "./platform.js";
import {PopupManager} from "./popup.js";
import {ReaderBridge} from "./reader-bridge.js";
import {openSelectMenu} from "./select-menu.js";
import {createStorageManager} from "./storage.js";
import {closePluginTabsInAllWindows, openOrSelectPluginTab} from "./tabs.js";

/** @param {unknown} error */
function getErrorMessage(error) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && error.message) {
    return error.message;
  }
  return String(error);
}

export class YomitanHost {
  /**
   * @param {{
   *   pluginId?: string,
   *   pluginVersion?: string,
   *   rootURI?: string,
   *   homepageUrl?: string,
   * }} [options]
   */
  constructor({pluginId = PLUGIN_ID, pluginVersion = "0.2.0", rootURI = "", homepageUrl = DEFAULT_HOMEPAGE_URL} = {}) {
    this.pluginId = pluginId;
    this.pluginVersion = pluginVersion;
    this.rootURI = rootURI;
    this.homepageUrl = homepageUrl || DEFAULT_HOMEPAGE_URL;
    this.platformInfo = detectPlatformInfo();
    this.uiLocale = (typeof Zotero !== "undefined" && Zotero.locale) || "en-US";
    /** @type {string | null} */
    this.prefPaneID = null;
    /** @type {(() => void) | null} */
    this.syncReaderToolbars = null;
    this.menuMode = "XUL fallback";
    /** @type {string[]} */
    this._recentErrors = [];
    /** @type {string | undefined} */
    this._clipboardTextOverride = undefined;

    /** @type {Localization | null} */
    this._l10n = null;
    try {
      if (typeof Localization === "function") {
        this._l10n = new Localization([FTL_FILE], true);
      }
    } catch {}

    /** @type {Set<import("../../types/runtime.js").RuntimeContextEntry>} */
    this._contexts = new Set();
    this._nextTabId = 1;
    this._backendReady = false;
    /** @type {import("../../types/runtime.js").YomitanBackendLike | null} */
    this._backend = null;
    /** @type {Array<(backend: import("../../types/runtime.js").YomitanBackendLike | null) => void>} */
    this._backendReadyResolvers = [];
    /** @type {Array<(error: unknown) => void>} */
    this._backendReadyRejecters = [];
    /** @type {Window | null} */
    this._bgHostWindow = null;
    /** @type {XULIFrameElement | null} */
    this._bgFrame = null;
    /** @type {Window | null} */
    this._lastActiveWindow = null;
    /** @type {(() => void) | null} */
    this._activeHighlightClearer = null;

    this._storage = createStorageManager({
      logError: (error) => this.logError("storage", error),
      onError: (operation) => this.showToast(this.l10n(`yomitan-storage-${operation}-failed`), {closeTime: 8000}),
      onRecovery: () => this.showToast(this.l10n("yomitan-storage-recovered"), {closeTime: 8000}),
    });
    this.storageLocal = this._storage.storageLocal;
    this.storageSession = this._storage.storageSession;

    this._popupManager = new PopupManager({
      getEffectiveTheme: (win) => this.getEffectiveTheme(win),
      clearActiveHighlight: () => this.clearActiveHighlight(),
      setActiveHighlight: (clearer) => {
        if (this._activeHighlightClearer && this._activeHighlightClearer !== clearer) {
          try {
            this._activeHighlightClearer();
          } catch {}
        }
        this._activeHighlightClearer = clearer;
      },
      onActiveWindow: (win) => {
        this._lastActiveWindow = win;
      },
    });

    this._actionPopupManager = new ActionPopupManager({
      getEffectiveTheme: (win) => this.getEffectiveTheme(win),
    });

    this._readerBridge = new ReaderBridge(this);
  }

  /** @param {unknown} rawText */
  normalizeLookupText(rawText) {
    return normalizeLookupText(rawText);
  }

  /** @param {Window | null} [win] */
  getEffectiveTheme(win = null) {
    const target = isWindowAlive(win) ? win : Zotero.getMainWindow?.();
    try {
      if (isWindowAlive(target) && target.matchMedia?.("(prefers-color-scheme: dark)")?.matches) {
        return "dark";
      }
    } catch {}
    return "light";
  }

  /** @param {unknown} message @param {{title?: string, closeTime?: number}} [options] */
  showToast(message, {title = this.l10n("yomitan-toast-title"), closeTime = 2800} = {}) {
    try {
      if (typeof Zotero.ProgressWindow !== "function") return null;
      const pw = new Zotero.ProgressWindow({closeOnClick: true});
      pw.changeHeadline(title, CHROME_BASE + "images/icon48.png");
      pw.addDescription(String(message || ""));
      pw.show();
      pw.startCloseTimer(closeTime);
      return pw;
    } catch (error) {
      this.logError("toast", error);
      return null;
    }
  }

  clearActiveHighlight() {
    if (this._activeHighlightClearer) {
      try {
        this._activeHighlightClearer();
      } catch {}
      this._activeHighlightClearer = null;
    }
  }

  /** @param {Window | null | undefined} win */
  onWindowFocusLost(win) {
    this.clearActiveHighlight();
    this._readerBridge.onWindowFocusLost(win);
  }

  /** @param {string} id */
  l10n(id) {
    try {
      const value = this._l10n?.formatValueSync?.(id);
      if (value) return value;
      const msg = this._l10n?.formatMessagesSync?.([{id}])?.[0];
      const attrLabel = msg?.attributes?.find?.((a) => a.name === "label")?.value;
      if (attrLabel) return attrLabel;
    } catch {}
    return L10N_FALLBACKS[id] || id;
  }

  initStoragePath() {
    this._storage.setPath(PathUtils.join(Zotero.Profile.dir, "yomitan-storage.json"));
  }

  allocateTabId() {
    return this._nextTabId++;
  }

  /** @param {import("../../types/runtime.js").RuntimeContextEntry} ctx */
  registerContext(ctx) {
    this._contexts.add(ctx);
    return () => {
      this._contexts.delete(ctx);
    };
  }

  /** @returns {import("../../types/runtime.js").VirtualTab[]} */
  getVirtualTabs() {
    /** @type {Set<number>} */
    const seen = new Set();
    /** @type {import("../../types/runtime.js").VirtualTab[]} */
    const tabs = [];
    for (const ctx of this._contexts) {
      if (ctx.role === "background" || seen.has(ctx.tabId)) continue;
      seen.add(ctx.tabId);
      tabs.push({id: ctx.tabId, url: ctx.url || CHROME_BASE, active: true});
    }
    return tabs;
  }

  /** @returns {boolean} */
  isBackendReady() {
    return Boolean(this._backendReady && isWindowAlive(this._bgHostWindow));
  }

  /** @returns {Promise<import("../../types/runtime.js").YomitanBackendLike | null>} */
  waitForBackendReady() {
    if (this.isBackendReady()) {
      return Promise.resolve(this._backend);
    }
    return new Promise((resolve, reject) => {
      this._backendReadyResolvers.push(resolve);
      this._backendReadyRejecters.push(reject);
    });
  }

  /** @param {import("../../types/runtime.js").YomitanBackendLike} backend */
  markBackendReady(backend) {
    this._backend = backend;
    this._backendReady = true;
    this.debugLog("backend ready");
    for (const resolve of this._backendReadyResolvers.splice(0)) resolve(backend);
    this._backendReadyRejecters.length = 0;
  }

  /** @param {unknown} error */
  markBackendFailed(error) {
    this.logError("backend", error);
    for (const reject of this._backendReadyRejecters.splice(0)) reject(error);
    this._backendReadyResolvers.length = 0;
  }

  /**
   * @param {import("../../types/runtime.js").RuntimeContextEntry[]} targets
   * @param {import("../../types/runtime.js").RuntimeSenderInfo} senderInfo
   * @param {unknown} message
   * @returns {Promise<unknown>}
   */
  _dispatchToListeners(targets, senderInfo, message) {
    return new Promise((resolve) => {
      let responded = false;
      let pendingAsync = 0;
      /** @param {unknown} value */
      const done = (value) => {
        if (responded) return;
        responded = true;
        resolve(value);
      };

      const isBroadcast = targets.length > 1;
      for (const ctx of targets) {
        for (const listener of [...ctx.listeners]) {
          try {
            let syncCallbackCalled = false;
            const res = listener(message, senderInfo, (reply) => {
              syncCallbackCalled = true;
              done(reply);
            });
            if (res === true && !syncCallbackCalled) {
              pendingAsync++;
            } else if (res && typeof (/** @type {PromiseLike<unknown>} */ (res).then) === "function") {
              pendingAsync++;
              Promise.resolve(res)
                .then((reply) => {
                  if (typeof reply !== "undefined") done(reply);
                })
                .catch(() => {});
            }
          } catch (error) {
            this.logError("runtime", error);
          }
          if (responded && !isBroadcast) return;
        }
      }
      if (pendingAsync === 0 && !responded) {
        done(undefined);
      }
    });
  }

  /**
   * @param {string} senderRole
   * @param {import("../../types/runtime.js").RuntimeSenderInfo} senderInfo
   * @param {unknown} message
   */
  sendMessage(senderRole, senderInfo, message) {
    /** @type {import("../../types/runtime.js").RuntimeContextEntry[]} */
    const targets = [];
    for (const ctx of this._contexts) {
      if (senderRole === "background") {
        if (ctx.role !== "background") targets.push(ctx);
      } else if (ctx.role === "background") {
        targets.push(ctx);
      }
    }
    return this._dispatchToListeners(targets, senderInfo, message);
  }

  /**
   * @param {number} targetTabId
   * @param {number | undefined} targetFrameId
   * @param {import("../../types/runtime.js").RuntimeSenderInfo} senderInfo
   * @param {unknown} message
   */
  sendToTab(targetTabId, targetFrameId, senderInfo, message) {
    /** @type {import("../../types/runtime.js").RuntimeContextEntry[]} */
    const targets = [];
    for (const ctx of this._contexts) {
      if (ctx.tabId !== targetTabId) continue;
      if (typeof targetFrameId === "number" && ctx.frameId !== targetFrameId) continue;
      targets.push(ctx);
    }
    return this._dispatchToListeners(targets, senderInfo, message);
  }

  /**
   * @param {number} targetTabId
   * @param {number} targetFrameId
   * @param {string} action
   * @param {unknown} params
   * @returns {Promise<unknown>}
   */
  async invokeCrossFrame(targetTabId, targetFrameId, action, params) {
    for (const ctx of this._contexts) {
      if (ctx.tabId !== targetTabId || ctx.frameId !== targetFrameId) continue;
      const handler = ctx.crossFrameHandlers?.get(action);
      if (typeof handler === "function") {
        return await handler(params);
      }
    }
    return undefined;
  }

  /** @param {Window | null | undefined} win */
  ensureBackground(win) {
    if (!isWindowAlive(win)) return;
    if (
      this._bgFrame &&
      !isDeadObject(this._bgFrame) &&
      this._bgFrame.isConnected &&
      isWindowAlive(this._bgHostWindow)
    ) {
      return;
    }
    const doc = win.document;
    if (!doc?.documentElement) return;
    doc.getElementById(BG_FRAME_ID)?.remove();
    const frame = doc.createXULElement("iframe");
    frame.id = BG_FRAME_ID;
    frame.setAttribute("type", "content");
    frame.style.cssText = "position:fixed;width:0;height:0;border:none;visibility:hidden;pointer-events:none;";
    frame.setAttribute("src", CHROME_BASE + "background.html");
    doc.documentElement.append(frame);
    this._bgHostWindow = win;
    this._bgFrame = frame;
  }

  /** @param {Window} win */
  onHostWindowUnload(win) {
    this._popupManager.removePopupForWindow(win);
    this._actionPopupManager.removeForWindow(win);
    if (this._lastActiveWindow === win) {
      this._lastActiveWindow = null;
    }
    if (this._bgHostWindow === win) {
      this.closeDatabase();
      try {
        this._bgFrame?.remove?.();
      } catch {}
      this._bgHostWindow = null;
      this._bgFrame = null;
      this._backendReady = false;
      this._backend = null;
      for (const ctx of [...this._contexts]) {
        if (ctx.role === "background") this._contexts.delete(ctx);
      }
      // Re-home the background backend if another main window is still open.
      const fallback = (Zotero.getMainWindows?.() || []).find((w) => w !== win && isWindowAlive(w));
      if (fallback) {
        this.ensureBackground(fallback);
      }
    }
  }

  /**
   * @param {Window} frameWin
   * @param {import("../../types/runtime.js").PopupController} controller
   */
  registerPopupController(frameWin, controller) {
    this._popupManager.registerPopupController(frameWin, controller);
  }

  /**
   * @param {Window} hostWindow
   * @param {import("../../types/runtime.js").PopupContentDetails} details
   * @param {import("../../types/runtime.js").AnchorRect} anchorRect
   * @param {(() => void) | null} [onHideClearHighlight]
   * @param {{writingMode?: string}} [meta]
   */
  showPopupContent(hostWindow, details, anchorRect, onHideClearHighlight = null, meta = {}) {
    return this._popupManager.showPopupContent(hostWindow, details, anchorRect, onHideClearHighlight, meta);
  }

  /**
   * @param {Window} hostWindow
   * @param {unknown} text
   * @param {import("../../types/runtime.js").AnchorRect} anchorRect
   * @param {import("../../types/runtime.js").PopupLookupExtra} [extra]
   */
  lookupTextInPopup(hostWindow, text, anchorRect, extra = {}) {
    if (normalizeLookupText(text)) {
      void this.checkLookupHint(hostWindow, extra.optionsContext || {depth: 0, url: "zotero://reader"}, null);
    }
    return this._popupManager.lookupTextInPopup(hostWindow, text, anchorRect, extra);
  }

  /**
   * @param {Window} win
   * @param {import("../../types/runtime.js").OptionsContext} context
   * @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader
   * @param {{emptySelection?: boolean, checkPdf?: boolean}} [options]
   */
  checkLookupHint(win, context, reader, options = {}) {
    return this._readerBridge.lookupHints.check(win, context, reader, options);
  }

  /** @param {Window | null | undefined} hostWindow */
  hidePopupForWindow(hostWindow) {
    this._popupManager.hidePopupForWindow(hostWindow);
  }

  hideAllPopups() {
    this._popupManager.hideAllPopups();
    this._actionPopupManager.hideAll();
  }

  /** @param {Element | null | undefined} anchorEl */
  toggleActionPopup(anchorEl) {
    return this._actionPopupManager.toggle(anchorEl);
  }

  /** @param {Window | null | undefined} frameWin */
  hideActionPopup(frameWin) {
    this._actionPopupManager.hideByFrame(frameWin);
  }

  /**
   * @param {Window} frameWin
   * @param {HTMLElement} anchorEl
   * @param {string[]} labels
   * @param {number} selected
   * @param {(index: number) => void} onPick
   */
  openPanelSelectMenu(frameWin, anchorEl, labels, selected, onPick) {
    const panel = this._actionPopupManager.getPanelForFrame(frameWin) || this._popupManager.getPanelForFrame(frameWin);
    if (panel) openSelectMenu(panel, frameWin, anchorEl, labels, selected, onPick);
  }

  /** @param {Window | null | undefined} hostWindow */
  hideActionPopupForWindow(hostWindow) {
    this._actionPopupManager.hideForWindow(hostWindow);
  }

  /** @param {Window | null | undefined} frameWin */
  _resolveHostWindowForPopupFrame(frameWin) {
    return this._popupManager.resolveHostWindowForPopupFrame(frameWin);
  }

  /** @param {Window | null | undefined} frameWin */
  hidePopup(frameWin) {
    this._popupManager.hidePopup(frameWin);
  }

  /** @param {Window | null | undefined} frameWin @param {number} width @param {number} height */
  resizePopup(frameWin, width, height) {
    this._popupManager.resizePopup(frameWin, width, height);
  }

  openSettings(hash = "") {
    openOrSelectPluginTab({
      tabId: SETTINGS_TAB_ID,
      tabType: "yomitan-settings",
      iframeId: "yomitan-settings-iframe",
      title: this.l10n("yomitan-tab-settings"),
      url: CHROME_BASE + "settings.html",
      hash,
      dialogName: "yomitan-settings",
      dialogFeatures: "chrome,resizable=yes,centerscreen,width=1020,height=740",
    });
  }

  openLegal() {
    openOrSelectPluginTab({
      tabId: LEGAL_TAB_ID,
      tabType: "yomitan-legal",
      iframeId: "yomitan-legal-iframe",
      title: this.l10n("yomitan-tab-legal"),
      url: CHROME_BASE + "legal.html",
      dialogName: "yomitan-legal",
      dialogFeatures: "chrome,resizable=yes,centerscreen,width=820,height=640",
    });
  }

  openDiagnostics() {
    openOrSelectPluginTab({
      tabId: DIAGNOSTICS_TAB_ID,
      tabType: "yomitan-diagnostics",
      iframeId: "yomitan-diagnostics-iframe",
      title: this.l10n("yomitan-tab-diagnostics"),
      url: CHROME_BASE + "diagnostics.html",
      dialogName: "yomitan-diagnostics",
      dialogFeatures: "chrome,resizable=yes,centerscreen,width=860,height=680",
    });
  }

  /** @param {string} [query] */
  openSearch(query = "") {
    const url = query ? `${CHROME_BASE}search.html?query=${encodeURIComponent(query)}` : `${CHROME_BASE}search.html`;
    openOrSelectPluginTab({
      tabId: SEARCH_TAB_ID,
      tabType: "yomitan-search",
      iframeId: "yomitan-search-iframe",
      title: this.l10n("yomitan-tab-search"),
      url,
      dialogName: "yomitan-search",
      dialogFeatures: "chrome,resizable=yes,centerscreen,width=920,height=700",
    });
  }

  openInfo() {
    openOrSelectPluginTab({
      tabId: INFO_TAB_ID,
      tabType: "yomitan-info",
      iframeId: "yomitan-info-iframe",
      title: this.l10n("yomitan-tab-info"),
      url: CHROME_BASE + "info.html",
      dialogName: "yomitan-info",
      dialogFeatures: "chrome,resizable=yes,centerscreen,width=860,height=680",
    });
  }

  /** @param {string} text */
  copyTextToClipboard(text) {
    try {
      const helper = Components.classes["@mozilla.org/widget/clipboardhelper;1"].getService(
        Components.interfaces.nsIClipboardHelper,
      );
      helper.copyString(String(text ?? ""));
      return true;
    } catch (error) {
      this.logError("clipboard", error);
      return false;
    }
  }

  /** @param {string} message */
  debugLog(message) {
    try {
      if (typeof Zotero !== "undefined" && typeof Zotero.debug === "function") {
        Zotero.debug(`[Yomitan] ${message}`);
      }
    } catch {}
  }

  /**
   * Record a sanitized recent plugin error in a bounded ring buffer for Diagnostics.
   *
   * @param {string} source
   * @param {unknown} error
   */
  recordError(source, error) {
    const clean = sanitizeDiagnosticText(`${source}: ${getErrorMessage(error)}`);
    if (!clean) return;
    this._recentErrors.push(`[${new Date().toISOString()}] ${clean}`);
    if (this._recentErrors.length > 20) {
      this._recentErrors.shift();
    }
  }

  /**
   * Log an error to Zotero's error console and record it in the diagnostics ring buffer.
   *
   * @param {string} source
   * @param {unknown} error
   */
  logError(source, error) {
    this.recordError(source, error);
    try {
      if (typeof Zotero !== "undefined" && typeof Zotero.logError === "function") {
        Zotero.logError(error instanceof Error ? error : new Error(`[Yomitan][${source}] ${getErrorMessage(error)}`));
      }
    } catch {}
  }

  /** @returns {Promise<import("../../types/runtime.js").DiagnosticsReport>} */
  async collectDiagnostics({includeDetails = false} = {}) {
    let backend = this._backend;
    if (!backend) {
      try {
        backend = await this.waitForBackendReady();
      } catch {}
    }

    const mainWin = Zotero.getMainWindow?.() || null;
    const mainWindows = (Zotero.getMainWindows?.() || []).length;
    const devicePixelRatio =
      isWindowAlive(mainWin) && typeof mainWin.devicePixelRatio === "number" && mainWin.devicePixelRatio > 0
        ? Math.round(mainWin.devicePixelRatio * 100) / 100
        : 1;
    const theme = this.getEffectiveTheme(mainWin);
    let geckoVersion = "";
    try {
      geckoVersion = String(
        /** @type {{platformVersion?: string}} */ (/** @type {unknown} */ (Services?.appinfo))?.platformVersion || "",
      );
    } catch {}

    const profileOpts = this.getProfileOptionsSync("reader");
    const enabled = profileOpts?.general?.enable !== false;
    const language = String(profileOpts?.general?.language || "ja");

    const storagePath = this._storage.getPath();
    let storageExists = false;
    /** @type {number | null} */
    let storageBytes = null;
    if (storagePath && typeof IOUtils !== "undefined") {
      try {
        storageExists = await IOUtils.exists(storagePath);
        if (storageExists && typeof IOUtils.stat === "function") {
          const info = await IOUtils.stat(storagePath);
          if (typeof info?.size === "number") storageBytes = info.size;
        }
      } catch {}
    }
    let storageKeyCount = 0;
    try {
      storageKeyCount = Object.keys(await this.storageLocal.getAll()).length;
    } catch {}

    /** @type {number | null} */
    let idbUsageBytes = null;
    /** @type {number | null} */
    let idbQuotaBytes = null;
    try {
      const estimate = await this._bgFrame?.contentWindow?.navigator?.storage?.estimate?.();
      if (typeof estimate?.usage === "number") idbUsageBytes = estimate.usage;
      if (typeof estimate?.quota === "number") idbQuotaBytes = estimate.quota;
    } catch {}

    const enabledDictMap = new Map();
    const profileDictStyles = new Map();
    for (const entry of profileOpts?.dictionaries || []) {
      if (entry?.name) {
        const name = String(entry.name);
        enabledDictMap.set(name, entry.enabled !== false);
        if (String(entry.styles || "").trim()) profileDictStyles.set(name, true);
      }
    }

    const dictionaryDbReady = Boolean(backend?._dictionaryDatabase?.isPrepared?.());

    /** @type {import("../../types/runtime.js").DiagnosticsDictionaryInfo[]} */
    const dictionaries = [];
    try {
      const rawDicts = (await backend?._dictionaryDatabase?.getDictionaryInfo?.()) || [];
      for (const d of rawDicts) {
        const title = String(d.title || "");
        dictionaries.push({
          title,
          revision: String(d.revision || ""),
          enabled: enabledDictMap.has(title) ? Boolean(enabledDictMap.get(title)) : true,
          hasStyles: Boolean(String(d.styles || "").trim() || profileDictStyles.get(title)),
        });
      }
    } catch {}

    const enabledDictCount = dictionaries.filter((d) => d.enabled).length;
    /** @type {import("../../types/runtime.js").DiagnosticsSearchPipelineStatus} */
    let searchPipeline = {status: "skipped", durationMs: null, error: null};
    if (
      this._backendReady &&
      dictionaryDbReady &&
      enabledDictCount > 0 &&
      typeof backend?._onApiTermsFind === "function"
    ) {
      const startMs = Date.now();
      try {
        await backend._onApiTermsFind({
          text: "a",
          details: {},
          optionsContext: {depth: 0, url: "https://zotero.local/reader"},
        });
        searchPipeline = {status: "ok", durationMs: Math.max(0, Date.now() - startMs), error: null};
      } catch (error) {
        this.recordError("diagnostics-search", error);
        searchPipeline = {
          status: "error",
          durationMs: Math.max(0, Date.now() - startMs),
          error: getErrorMessage(error),
        };
      }
    }

    const audioSourceTypes = [];
    const seenAudioTypes = new Set();
    for (const source of profileOpts?.audio?.sources || []) {
      const type = String(source?.type || "").trim();
      if (type && !seenAudioTypes.has(type)) {
        seenAudioTypes.add(type);
        audioSourceTypes.push(type);
      }
    }
    /** @type {import("../../types/runtime.js").DiagnosticsAudioStatus} */
    const audio = {
      enabled: profileOpts?.audio?.enabled !== false,
      autoPlay: Boolean(profileOpts?.audio?.autoPlay),
      enableDefaultSources: profileOpts?.audio?.enableDefaultAudioSources !== false,
      sourceTypes: audioSourceTypes,
    };

    const cssApi = this._bgFrame?.contentWindow?.CSS || mainWin?.CSS;
    /** @type {import("../../types/runtime.js").DiagnosticsCssStatus} */
    const css = {
      scopingMode:
        typeof cssApi?.supports === "function"
          ? cssApi.supports("selector(&)")
            ? "native-nesting"
            : "legacy-fallback"
          : "unknown",
      hasCustomPopupCss: Boolean(String(profileOpts?.general?.customPopupCss || "").trim()),
      hasCustomPopupOuterCss: Boolean(String(profileOpts?.general?.customPopupOuterCss || "").trim()),
      dictionariesWithStyles: dictionaries.filter((d) => d.enabled && d.hasStyles).length,
    };

    /** @type {import("../../types/runtime.js").DiagnosticsReaderInfo[]} */
    const readers = [];
    /** @type {string[]} */
    const collectedErrors = includeDetails ? [...this._recentErrors] : [];
    for (const reader of getOpenReaders()) {
      if (isDeadObject(reader)) continue;
      const rootWin = getReaderRootWindow(reader);
      const readerHostWin = getReaderHostWindow(reader);
      const subWins = rootWin ? collectAllSubWindows(rootWin) : [];
      let attachedHandles = 0;
      for (const sw of subWins) {
        const handle = this.getReaderHandle(sw);
        if (handle) {
          attachedHandles++;
          for (const err of (includeDetails ? handle.debugState?.errors : []) || []) {
            collectedErrors.push(`reader(${reader.type || "reader"}): ${err}`);
          }
        }
      }
      readers.push({
        type: String(reader.type || "reader"),
        subWindows: subWins.length,
        attachedHandles,
        windowMode: !mainWin || !readerHostWin || readerHostWin === mainWin ? "main" : "detached",
      });
    }

    try {
      const zoteroErrors = includeDetails ? Zotero.getErrors?.(true) || [] : [];
      for (const line of zoteroErrors) {
        const text = String(line || "");
        if (/yomitan/i.test(text)) {
          collectedErrors.push(`zotero: ${text}`);
        }
      }
    } catch {}

    /** @type {string[]} */
    const recentErrors = [];
    const seenErrors = new Set();
    for (const rawErr of collectedErrors) {
      const clean = sanitizeDiagnosticText(rawErr);
      if (clean && !seenErrors.has(clean)) {
        seenErrors.add(clean);
        recentErrors.push(clean);
      }
    }
    if (recentErrors.length > 20) {
      recentErrors.splice(0, recentErrors.length - 20);
    }

    /** @type {import("../../types/runtime.js").DiagnosticsSettingsSummary | null} */
    let settings = null;
    if (profileOpts) {
      const scanInputs = [];
      for (const input of profileOpts.scanning?.inputs || []) {
        const parts = [];
        if (input?.include) parts.push(String(input.include));
        if (input?.types?.mouse) parts.push("mouse");
        if (input?.types?.touch) parts.push("touch");
        if (input?.types?.pen) parts.push("pen");
        if (parts.length > 0) scanInputs.push(parts.join("+"));
      }
      const profiles = backend?._options?.profiles;
      settings = {
        scanInputs,
        deepDomScan: Boolean(profileOpts.scanning?.deepDomScan),
        layoutAwareScan: Boolean(profileOpts.scanning?.layoutAwareScan),
        scanOnDoubleClick: Boolean(profileOpts.scanning?.scanOnDoubleClick),
        selectText: profileOpts.scanning?.selectText !== false,
        popupDisplayMode: String(profileOpts.general?.popupDisplayMode || "default"),
        popupScalingFactor:
          typeof profileOpts.general?.popupScalingFactor === "number" ? profileOpts.general.popupScalingFactor : 1,
        resultOutputMode: String(profileOpts.general?.resultOutputMode || "group"),
        hasCustomPopupCss: Boolean(String(profileOpts.general?.customPopupCss || "").trim()),
        profileCount: Array.isArray(profiles) ? profiles.length : 1,
      };
    }

    /** @type {import("../../types/runtime.js").DiagnosticsExtensionInfo[]} */
    const extensions = [];
    try {
      const {AddonManager} =
        /** @type {{AddonManager: {getAddonsByTypes(types: string[]): Promise<Array<{id?: string, name?: string, version?: string, isActive?: boolean}>>}}} */ (
          ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs")
        );
      const addons = await AddonManager.getAddonsByTypes(["extension"]);
      for (const addon of addons || []) {
        if (!addon?.isActive || !addon.id || addon.id === this.pluginId) continue;
        extensions.push({
          id: String(addon.id),
          name: String(addon.name || addon.id),
          version: String(addon.version || ""),
        });
      }
      extensions.sort((a, b) => a.name.localeCompare(b.name));
    } catch {}

    const ankiEnabled = Boolean(profileOpts?.anki?.enable);
    const ankiServer = sanitizeAnkiServerUrl(profileOpts?.anki?.server || backend?._anki?.server || "");
    /** @type {import("../../types/runtime.js").DiagnosticsAnkiStatus} */
    let anki = {enabled: false, status: "disabled", server: ankiServer, version: null, error: null};
    if (ankiEnabled) {
      try {
        const version = await backend?._anki?.getVersion?.();
        anki = {
          enabled: true,
          status: "ok",
          server: ankiServer,
          version: typeof version === "number" ? version : null,
          error: null,
        };
      } catch (error) {
        this.recordError("anki", error);
        anki = {
          enabled: true,
          status: "error",
          server: ankiServer,
          version: null,
          error: getErrorMessage(error),
        };
      }
    }

    const debugLoggingEnabled = Boolean(typeof Zotero !== "undefined" && Zotero.Debug?.enabled);
    /** @type {string[]} */
    const debugLines = [];
    try {
      const consoleOutput =
        includeDetails && typeof Zotero !== "undefined" ? Zotero.Debug?.getConsoleViewerOutput?.() : null;
      if (Array.isArray(consoleOutput) && consoleOutput.length > 0) {
        const start = Math.max(0, consoleOutput.length - 5000);
        for (let i = consoleOutput.length - 1; i >= start && debugLines.length < 25; i--) {
          const line = String(consoleOutput[i] || "");
          if (/\[Yomitan\]/i.test(line)) {
            const clean = sanitizeDiagnosticText(line);
            if (clean) debugLines.push(clean);
          }
        }
        debugLines.reverse();
      }
    } catch {}

    /** @type {import("../../types/runtime.js").DiagnosticsApiCheck[]} */
    const apis = [
      {
        name: "Zotero.Reader.registerEventListener",
        available: typeof Zotero.Reader?.registerEventListener === "function",
      },
      {name: "Zotero.Reader.getByTabID", available: typeof Zotero.Reader?.getByTabID === "function"},
      {name: "Zotero.HTTP.request", available: typeof Zotero.HTTP?.request === "function"},
      {name: "Zotero.Notifier.registerObserver", available: typeof Zotero.Notifier?.registerObserver === "function"},
      {name: "Zotero.PreferencePanes.register", available: typeof Zotero.PreferencePanes?.register === "function"},
      {name: "Zotero.MenuManager.registerMenu", available: typeof Zotero.MenuManager?.registerMenu === "function"},
      {name: "Zotero.Items.get", available: typeof Zotero.Items?.get === "function"},
      {name: "Zotero.getMainWindows", available: typeof Zotero.getMainWindows === "function"},
    ];

    return {
      generatedAt: new Date().toISOString(),
      environment: {
        pluginId: this.pluginId,
        pluginVersion: this.pluginVersion,
        upstreamRevision: "",
        homepageUrl: this.homepageUrl,
        zoteroVersion: typeof Zotero !== "undefined" ? String(Zotero.version || "") : "",
        geckoVersion,
        platform: this.platformInfo,
        devicePixelRatio,
        theme,
        uiLocale: this.uiLocale,
        menuMode: this.menuMode,
        mainWindows,
        debugLoggingEnabled,
        enabled,
        language,
      },
      backend: {
        ready: this._backendReady,
        dictionaryDbReady,
        searchPipeline,
        templateRenderer: {status: "not-checked", error: null},
        storageConfigured: Boolean(storagePath),
        storageExists,
        storageBytes,
        storageKeyCount,
        idbUsageBytes,
        idbQuotaBytes,
        activeContexts: this._contexts.size,
        openPopups: this._popupManager._popupWindows.size,
      },
      audio,
      css,
      dictionaries,
      readers,
      settings,
      extensions,
      recentErrors,
      debugLines,
      anki,
      apis,
    };
  }

  closePluginTabs() {
    closePluginTabsInAllWindows([SETTINGS_TAB_ID, LEGAL_TAB_ID, DIAGNOSTICS_TAB_ID, SEARCH_TAB_ID, INFO_TAB_ID]);
  }

  /** @param {string} url */
  openExternalUrl(url) {
    try {
      Zotero.launchURL(url);
    } catch (error) {
      this.logError("external-url", error);
    }
  }

  getAppUserAgent() {
    return buildAppUserAgent({
      pluginVersion: this.pluginVersion,
      homepageUrl: this.homepageUrl,
      zoteroVersion: typeof Zotero !== "undefined" ? Zotero.version || "" : "",
    });
  }

  /** @param {string} mode @param {string} url */
  resolveHttpUserAgent(mode, url) {
    return resolveHttpUserAgent(mode, url, this.getAppUserAgent());
  }

  /**
   * @param {string} method
   * @param {string} url
   * @param {import("../../types/runtime.js").HttpRequestOptions} [options]
   */
  httpRequest(method, url, options = {}) {
    return performHttpRequest(method, url, options, {
      resolveUserAgent: (mode, targetUrl) => this.resolveHttpUserAgent(mode, targetUrl),
      logError: (error) => this.logError("http", error),
    });
  }

  /** @param {string} oldUrl @param {string} newUrl */
  validateHttpRedirect(oldUrl, newUrl) {
    return getRedirectBlockReason(oldUrl, newUrl);
  }

  readClipboardText() {
    if (typeof this._clipboardTextOverride === "string") {
      return this._clipboardTextOverride;
    }
    return readSystemClipboardText();
  }

  readClipboardImage() {
    return readSystemClipboardImage();
  }

  /** @param {nsITransferable} trans */
  _extractClipboardTextFromTransferable(trans) {
    return extractTextFromTransferable(trans);
  }

  /** @param {nsITransferable} trans */
  _extractClipboardImageFromTransferable(trans) {
    return extractImageDataUrlFromTransferable(trans);
  }

  /**
   * Initialize nsIFilePicker across Gecko 121+ (BrowsingContext) and Gecko 115 / Zotero 7 (Window).
   *
   * @param {nsIFilePicker} fp
   * @param {Window} win
   * @param {string} title
   * @param {number} mode
   */
  _initFilePicker(fp, win, title, mode) {
    if (win.browsingContext) {
      try {
        fp.init(/** @type {any} */ (win.browsingContext), title, mode);
        return;
      } catch {}
    }
    fp.init(/** @type {any} */ (win), title, mode);
  }

  /** @param {Window} sourceWin @param {string} text @param {string} fileName */
  async saveTextToFile(sourceWin, text, fileName) {
    try {
      const mainWindow = Zotero.getMainWindow() || sourceWin;
      const fp = Components.classes["@mozilla.org/filepicker;1"].createInstance(Components.interfaces.nsIFilePicker);
      this._initFilePicker(fp, mainWindow, "Save diagnostics report", fp.modeSave);
      if (fileName) fp.defaultString = fileName;
      const extMatch = /\.([a-z0-9]+)$/i.exec(fileName || "");
      if (extMatch) fp.defaultExtension = extMatch[1];
      fp.appendFilter("Markdown (*.md)", "*.md");
      fp.appendFilters(fp.filterAll);

      const rv = await new Promise((resolve) => {
        fp.open(resolve);
      });
      if (rv !== fp.returnOK && rv !== fp.returnReplace) return false;
      const bytes = new TextEncoder().encode(String(text ?? ""));
      await IOUtils.write(fp.file.path, bytes);
      return true;
    } catch (error) {
      this.logError("save-file", error);
      return false;
    }
  }

  /** @param {Window} sourceWin @param {Blob} blob @param {string} fileName */
  async saveBlobToFile(sourceWin, blob, fileName) {
    try {
      const mainWindow = Zotero.getMainWindow() || sourceWin;
      const fp = Components.classes["@mozilla.org/filepicker;1"].createInstance(Components.interfaces.nsIFilePicker);
      this._initFilePicker(fp, mainWindow, "Save file", fp.modeSave);
      if (fileName) fp.defaultString = fileName;
      const extMatch = /\.([a-z0-9]+)$/i.exec(fileName || "");
      if (extMatch) fp.defaultExtension = extMatch[1];
      fp.appendFilters(fp.filterAll);

      const rv = await new Promise((resolve) => {
        fp.open(resolve);
      });
      if (rv !== fp.returnOK && rv !== fp.returnReplace) return false;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await IOUtils.write(fp.file.path, bytes);
      return true;
    } catch (error) {
      this.logError("save-file", error);
      return false;
    }
  }

  /** @param {Window} sourceWin @param {string} blobUrl @param {string} [mediaType] */
  openMediaDialog(sourceWin, blobUrl, mediaType = "") {
    try {
      if (typeof blobUrl !== "string" || !blobUrl.startsWith("blob:")) return;
      if (mediaType && !/^image\//i.test(mediaType)) return;
      const mainWindow =
        this._resolveHostWindowForPopupFrame(sourceWin) ||
        (typeof Zotero !== "undefined" ? Zotero.getMainWindow?.() : null) ||
        sourceWin;
      const previewWin = mainWindow.openDialog?.(
        "about:blank",
        "yomitan-media-preview",
        "chrome,resizable=yes,centerscreen,width=720,height=540",
      );
      if (!isWindowAlive(previewWin)) return;
      const render = () => {
        if (!isWindowAlive(previewWin)) return;
        const doc = previewWin.document;
        if (!doc?.body) return;
        doc.title = "Yomitan Media";
        doc.documentElement.style.cssText = "height:100%;margin:0;background:#111;";
        doc.body.style.cssText =
          "height:100%;margin:0;display:flex;align-items:center;justify-content:center;overflow:auto;";
        // Render via <img> so SVG blobs remain isolated and cannot execute scripts in a chrome dialog.
        const img = doc.createElement("img");
        img.alt = "Dictionary media";
        img.style.cssText = "max-width:100%;max-height:100%;object-fit:contain;display:block;";
        img.src = blobUrl;
        doc.body.replaceChildren(img);
      };
      if (previewWin.document?.readyState === "complete" && previewWin.document.body) {
        render();
      } else {
        previewWin.addEventListener("load", render, {once: true});
      }
    } catch (error) {
      this.logError("media-dialog", error);
    }
  }

  /**
   * @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader
   * @param {Document | Window | null} [fallbackDocOrWin]
   */
  getReaderHostWindow(reader, fallbackDocOrWin = null) {
    return getReaderHostWindow(reader, fallbackDocOrWin);
  }

  /**
   * @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader
   * @param {string} [fallbackType]
   * @param {string} [fallbackTitle]
   */
  getReaderMetadata(reader, fallbackType = "reader", fallbackTitle = "") {
    return buildReaderMetadata(reader, fallbackType, fallbackTitle);
  }

  /** @param {string | {depth: number, url: string}} [readerTypeOrContext] */
  getProfileOptionsSync(readerTypeOrContext = "reader") {
    try {
      const context =
        typeof readerTypeOrContext === "object" && readerTypeOrContext !== null
          ? readerTypeOrContext
          : {depth: 0, url: `zotero://${readerTypeOrContext}`};
      return this._backend?._getProfileOptions?.(context, false) || null;
    } catch {
      return null;
    }
  }

  isContextMenuEnabled(readerType = "reader") {
    const opts = this.getProfileOptionsSync(readerType);
    if (!opts?.general) return true;
    return opts.general.enable !== false && opts.general.enableContextMenuScanSelected !== false;
  }

  /** @param {keyof typeof UI_PREFS} name */
  getUiPref(name) {
    const key = UI_PREFS[name];
    try {
      const value = Zotero.Prefs?.get?.(key, true);
      return value === undefined ? true : Boolean(value);
    } catch {
      return true;
    }
  }

  initUiPrefs() {
    for (const key of Object.values(UI_PREFS)) {
      try {
        if (Zotero.Prefs?.get?.(key, true) === undefined) {
          Zotero.Prefs?.set?.(key, true, true);
        }
      } catch {}
    }
  }

  /**
   * @param {Window | null} [sourceWin]
   * @returns {{hostWin: Window | null, reader: import("../../types/runtime.js").ZoteroReaderLike | null}}
   */
  _resolveActiveReader(sourceWin = null) {
    let hostWin = this._resolveHostWindowForPopupFrame(sourceWin);
    if (!hostWin && isWindowAlive(sourceWin)) {
      hostWin = getTopChromeWindow(sourceWin);
    }
    if (!hostWin && isWindowAlive(this._lastActiveWindow)) {
      hostWin = this._lastActiveWindow;
    }
    if (!hostWin) {
      try {
        hostWin = Services.wm.getMostRecentWindow("navigator:browser") || Zotero.getMainWindow();
      } catch {
        hostWin = Zotero.getMainWindow();
      }
    }
    if (!isWindowAlive(hostWin)) return {hostWin: null, reader: null};
    return {hostWin, reader: findActiveReaderInWindow(hostWin)};
  }

  /** @param {Window | null} [sourceWin] */
  getActiveSelectionText(sourceWin = null) {
    const {reader} = this._resolveActiveReader(sourceWin);
    return this._readerBridge.getActiveSelectionText(reader);
  }

  /** @param {Window | null} [win] */
  lookupSelectionInWindow(win = null) {
    const {reader} = this._resolveActiveReader(win);
    return this._readerBridge.lookupSelectionInReader(reader);
  }

  /** @param {import("../../types/runtime.js").ZoteroReaderLike | null} [reader] */
  getActiveSelectionSentence(reader = null) {
    return this._readerBridge.getActiveSelectionSentence(reader);
  }

  /** @param {string} [format] @param {number} [quality] @param {Window | null} [sourceWin] */
  async captureScreenshot(format = "png", quality = 92, sourceWin = null) {
    const {hostWin, reader} = this._resolveActiveReader(sourceWin);
    const fallbackWin = isWindowAlive(hostWin) ? hostWin : Zotero.getMainWindow();
    if (!isWindowAlive(fallbackWin)) throw new Error("No Zotero window available for screenshot");

    const readerRoot = getReaderRootWindow(reader);
    const targetWin = readerRoot || fallbackWin;
    const width = Math.max(1, Math.round(targetWin.innerWidth || fallbackWin.innerWidth || 1024));
    const height = Math.max(1, Math.round(targetWin.innerHeight || fallbackWin.innerHeight || 768));

    const winGlobal =
      targetWin.browsingContext?.currentWindowGlobal || fallbackWin.browsingContext?.currentWindowGlobal;
    if (!winGlobal || typeof winGlobal.drawSnapshot !== "function") {
      throw new Error("Screenshot capture is unavailable in this Zotero runtime");
    }

    // Temporarily hide Yomitan highlight overlays so captured Anki screenshots stay clean.
    /** @type {Array<{layer: HTMLElement, prevVisibility: string}>} */
    const hiddenLayers = [];
    try {
      for (const subWin of this._collectAllSubWindows(targetWin)) {
        try {
          const layer = subWin.document?.getElementById("yomitan-zotero-highlight-layer");
          if (layer && layer.style.visibility !== "hidden") {
            hiddenLayers.push({layer, prevVisibility: layer.style.visibility});
            layer.style.visibility = "hidden";
          }
        } catch {}
      }
      if (hiddenLayers.length > 0 && typeof fallbackWin.requestAnimationFrame === "function") {
        /** @type {Promise<void>} */
        const nextFrame = new Promise((resolve) => {
          fallbackWin.requestAnimationFrame(() => resolve());
        });
        await nextFrame;
      }

      const rect = new fallbackWin.DOMRect(0, 0, width, height);
      const bitmap = await winGlobal.drawSnapshot(rect, 1, "white");
      try {
        const canvas = fallbackWin.document.createElement("canvas");
        canvas.width = bitmap.width || width;
        canvas.height = bitmap.height || height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Failed to acquire 2D canvas context");
        ctx.drawImage(bitmap, 0, 0);
        const mime = format === "jpeg" ? "image/jpeg" : "image/png";
        const q = typeof quality === "number" ? Math.max(0, Math.min(1, quality / 100)) : 0.92;
        return mime === "image/jpeg" ? canvas.toDataURL(mime, q) : canvas.toDataURL(mime);
      } finally {
        try {
          bitmap.close?.();
        } catch {}
      }
    } finally {
      for (const {layer, prevVisibility} of hiddenLayers) {
        try {
          if (!isDeadObject(layer)) layer.style.visibility = prevVisibility;
        } catch {}
      }
    }
  }

  /** @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader */
  attachToReader(reader) {
    this._readerBridge.attachToReader(reader);
  }

  /**
   * @param {Window} win
   * @param {import("../../types/runtime.js").ReaderHandle} handle
   */
  registerReaderHandle(win, handle) {
    this._readerBridge.registerReaderHandle(win, handle);
  }

  /** @param {Window | null | undefined} win */
  getReaderHandle(win) {
    return this._readerBridge.getReaderHandle(win);
  }

  /** @param {Window | null | undefined} rootWin @param {Window[]} [out] */
  _collectAllSubWindows(rootWin, out = []) {
    return collectAllSubWindows(rootWin, out);
  }

  scanAllOpenReaders() {
    this._readerBridge.scanAllOpenReaders();
  }

  /** @param {Window | null | undefined} [preferredWin] */
  scheduleScanAllOpenReaders(preferredWin = null) {
    this._readerBridge.scheduleScanAllOpenReaders(preferredWin);
  }

  closeDatabase() {
    try {
      if (this._backend?._dictionaryDatabase?.isPrepared?.()) {
        void this._backend._dictionaryDatabase.close?.();
      }
    } catch {}
  }

  cleanupAll() {
    this._readerBridge.cleanupAll();
    this.closeDatabase();
    this._popupManager.cleanupAll();
    this._actionPopupManager.cleanupAll();
    for (const win of Zotero.getMainWindows?.() || []) {
      win.document.getElementById(BG_FRAME_ID)?.remove();
    }
    this._bgHostWindow = null;
    this._bgFrame = null;
    this._backendReady = false;
    this._backend = null;
    this._lastActiveWindow = null;
    this._contexts.clear();
  }
}
