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
  getReaderRootWindow,
} from "../reader/reader-adapter.js";
import {
  extractImageDataUrlFromTransferable,
  extractTextFromTransferable,
  readSystemClipboardImage,
  readSystemClipboardText,
} from "./clipboard.js";
import {
  BG_FRAME_ID,
  CHROME_BASE,
  FTL_FILE,
  L10N_FALLBACKS,
  LEGAL_TAB_ID,
  PLUGIN_ID,
  SETTINGS_TAB_ID,
} from "./constants.js";
import {performHttpRequest} from "./http.js";
import {detectPlatformInfo, getTopChromeWindow, isDeadObject, isWindowAlive} from "./platform.js";
import {PopupManager} from "./popup.js";
import {ReaderBridge} from "./reader-bridge.js";
import {createStorageManager} from "./storage.js";

export class YomitanHost {
  constructor({pluginId = PLUGIN_ID, pluginVersion = "0.2.0", rootURI = "", homepageUrl = DEFAULT_HOMEPAGE_URL} = {}) {
    this.pluginId = pluginId;
    this.pluginVersion = pluginVersion;
    this.rootURI = rootURI;
    this.homepageUrl = homepageUrl || DEFAULT_HOMEPAGE_URL;
    this.platformInfo = detectPlatformInfo();
    this.uiLocale = (typeof Zotero !== "undefined" && Zotero.locale) || "en-US";

    this._l10n = null;
    try {
      if (typeof Localization === "function") {
        this._l10n = new Localization([FTL_FILE], true);
      }
    } catch {}

    this._contexts = new Set();
    this._nextTabId = 1;
    this._backendReady = false;
    this._backend = null;
    this._backendReadyResolvers = [];
    this._backendReadyRejecters = [];
    this._bgHostWindow = null;
    this._bgFrame = null;
    this._lastActiveWindow = null;
    this._activeHighlightClearer = null;

    this._storage = createStorageManager();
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

    this._readerBridge = new ReaderBridge(this);
  }

  normalizeLookupText(rawText) {
    return normalizeLookupText(rawText);
  }

  getEffectiveTheme(win = null) {
    const target = isWindowAlive(win) ? win : Zotero.getMainWindow?.();
    try {
      if (isWindowAlive(target) && target.matchMedia?.("(prefers-color-scheme: dark)")?.matches) {
        return "dark";
      }
    } catch {}
    return "light";
  }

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
      Zotero.logError(error);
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

  onWindowFocusLost(win) {
    this.clearActiveHighlight();
    this._readerBridge.onWindowFocusLost(win);
  }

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

  registerContext(ctx) {
    this._contexts.add(ctx);
    return () => {
      this._contexts.delete(ctx);
    };
  }

  getVirtualTabs() {
    const seen = new Set();
    const tabs = [];
    for (const ctx of this._contexts) {
      if (ctx.role === "background" || seen.has(ctx.tabId)) continue;
      seen.add(ctx.tabId);
      tabs.push({id: ctx.tabId, url: ctx.url || CHROME_BASE, active: true});
    }
    return tabs;
  }

  waitForBackendReady() {
    if (this._backendReady && isWindowAlive(this._bgHostWindow)) {
      return Promise.resolve(this._backend);
    }
    return new Promise((resolve, reject) => {
      this._backendReadyResolvers.push(resolve);
      this._backendReadyRejecters.push(reject);
    });
  }

  markBackendReady(backend) {
    this._backend = backend;
    this._backendReady = true;
    for (const resolve of this._backendReadyResolvers.splice(0)) resolve(backend);
    this._backendReadyRejecters.length = 0;
  }

  markBackendFailed(error) {
    for (const reject of this._backendReadyRejecters.splice(0)) reject(error);
    this._backendReadyResolvers.length = 0;
  }

  _dispatchToListeners(targets, senderInfo, message) {
    return new Promise((resolve) => {
      let responded = false;
      let pendingAsync = 0;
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
            } else if (res && typeof res.then === "function") {
              pendingAsync++;
              res
                .then((reply) => {
                  if (typeof reply !== "undefined") done(reply);
                })
                .catch(() => {});
            }
          } catch (error) {
            Zotero.logError(error);
          }
          if (responded && !isBroadcast) return;
        }
      }
      if (pendingAsync === 0 && !responded) {
        done(undefined);
      }
    });
  }

  sendMessage(senderRole, senderInfo, message) {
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

  sendToTab(targetTabId, targetFrameId, senderInfo, message) {
    const targets = [];
    for (const ctx of this._contexts) {
      if (ctx.tabId !== targetTabId) continue;
      if (typeof targetFrameId === "number" && ctx.frameId !== targetFrameId) continue;
      targets.push(ctx);
    }
    return this._dispatchToListeners(targets, senderInfo, message);
  }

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

  onHostWindowUnload(win) {
    this._popupManager.removePopupForWindow(win);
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

  registerPopupController(frameWin, controller) {
    this._popupManager.registerPopupController(frameWin, controller);
  }

  showPopupContent(hostWindow, details, anchorRect, onHideClearHighlight = null, meta = {}) {
    return this._popupManager.showPopupContent(hostWindow, details, anchorRect, onHideClearHighlight, meta);
  }

  lookupTextInPopup(hostWindow, text, anchorRect, extra = {}) {
    return this._popupManager.lookupTextInPopup(hostWindow, text, anchorRect, extra);
  }

  hidePopupForWindow(hostWindow) {
    this._popupManager.hidePopupForWindow(hostWindow);
  }

  _resolveHostWindowForPopupFrame(frameWin) {
    return this._popupManager.resolveHostWindowForPopupFrame(frameWin);
  }

  hidePopup(frameWin) {
    this._popupManager.hidePopup(frameWin);
  }

  resizePopup(frameWin, width, height) {
    this._popupManager.resizePopup(frameWin, width, height);
  }

  openSettings(hash = "") {
    const mainWindow = Zotero.getMainWindow();
    if (!mainWindow) return;
    const url = CHROME_BASE + "settings.html" + (hash || "");
    const tabs = mainWindow.Zotero_Tabs;

    if (tabs && typeof tabs.add === "function") {
      const existing = tabs._tabs?.find?.((t) => t.id === SETTINGS_TAB_ID);
      if (existing) {
        tabs.select(SETTINGS_TAB_ID);
        const frame = mainWindow.document.getElementById("yomitan-settings-iframe");
        if (frame && hash) {
          try {
            frame.contentWindow.location.hash = hash;
          } catch {}
        }
        return;
      }

      const added = tabs.add({
        id: SETTINGS_TAB_ID,
        type: "yomitan-settings",
        title: this.l10n("yomitan-tab-settings"),
        data: {},
        select: true,
      });
      const container = added?.container;
      if (container) {
        const frame = mainWindow.document.createXULElement("iframe");
        frame.id = "yomitan-settings-iframe";
        frame.setAttribute("flex", "1");
        frame.style.cssText = "width:100%;height:100%;border:none;display:block;";
        frame.setAttribute("src", url);
        container.replaceChildren(frame);
        return;
      }
    }

    mainWindow.openDialog(url, "yomitan-settings", "chrome,resizable=yes,centerscreen,width=1020,height=740");
  }

  openLegal() {
    const mainWindow = Zotero.getMainWindow();
    if (!mainWindow) return;
    const url = CHROME_BASE + "legal.html";
    const tabs = mainWindow.Zotero_Tabs;

    if (tabs && typeof tabs.add === "function") {
      const existing = tabs._tabs?.find?.((t) => t.id === LEGAL_TAB_ID);
      if (existing) {
        tabs.select(LEGAL_TAB_ID);
        return;
      }
      const added = tabs.add({
        id: LEGAL_TAB_ID,
        type: "yomitan-legal",
        title: this.l10n("yomitan-tab-legal"),
        data: {},
        select: true,
      });
      const container = added?.container;
      if (container) {
        const frame = mainWindow.document.createXULElement("iframe");
        frame.id = "yomitan-legal-iframe";
        frame.setAttribute("flex", "1");
        frame.style.cssText = "width:100%;height:100%;border:none;display:block;";
        frame.setAttribute("src", url);
        container.replaceChildren(frame);
        return;
      }
    }
    mainWindow.openDialog(url, "yomitan-legal", "chrome,resizable=yes,centerscreen,width=820,height=640");
  }

  closePluginTabs() {
    for (const win of Zotero.getMainWindows?.() || []) {
      const tabs = win.Zotero_Tabs;
      if (!tabs || typeof tabs.close !== "function") continue;
      for (const tabId of [SETTINGS_TAB_ID, LEGAL_TAB_ID]) {
        if (tabs._tabs?.some?.((t) => t.id === tabId)) {
          try {
            tabs.close(tabId);
          } catch {}
        }
      }
    }
  }

  openExternalUrl(url) {
    try {
      Zotero.launchURL(url);
    } catch (error) {
      Zotero.logError(error);
    }
  }

  getAppUserAgent() {
    return buildAppUserAgent({
      pluginVersion: this.pluginVersion,
      homepageUrl: this.homepageUrl,
      zoteroVersion: typeof Zotero !== "undefined" ? Zotero.version || "" : "",
    });
  }

  resolveHttpUserAgent(mode, url) {
    return resolveHttpUserAgent(mode, url, this.getAppUserAgent());
  }

  httpRequest(method, url, options = {}) {
    return performHttpRequest(method, url, options, {
      resolveUserAgent: (mode, targetUrl) => this.resolveHttpUserAgent(mode, targetUrl),
    });
  }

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

  _extractClipboardTextFromTransferable(trans) {
    return extractTextFromTransferable(trans);
  }

  _extractClipboardImageFromTransferable(trans) {
    return extractImageDataUrlFromTransferable(trans);
  }

  async saveBlobToFile(sourceWin, blob, fileName) {
    try {
      const mainWindow = Zotero.getMainWindow() || sourceWin;
      const fp = Components.classes["@mozilla.org/filepicker;1"].createInstance(Components.interfaces.nsIFilePicker);
      fp.init(mainWindow.browsingContext || mainWindow, "Save file", fp.modeSave);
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
      Zotero.logError(error);
      return false;
    }
  }

  openMediaDialog(sourceWin, blobUrl) {
    try {
      const mainWindow = Zotero.getMainWindow() || sourceWin;
      mainWindow.openDialog(blobUrl, "yomitan-media-preview", "chrome,resizable=yes,centerscreen,width=720,height=540");
    } catch (error) {
      Zotero.logError(error);
    }
  }

  getReaderMetadata(reader, fallbackType = "reader", fallbackTitle = "") {
    return buildReaderMetadata(reader, fallbackType, fallbackTitle);
  }

  getProfileOptionsSync(readerType = "reader") {
    try {
      return this._backend?._getProfileOptions?.({depth: 0, url: `zotero://${readerType}`}, false) || null;
    } catch {
      return null;
    }
  }

  isContextMenuEnabled(readerType = "reader") {
    const opts = this.getProfileOptionsSync(readerType);
    if (!opts?.general) return true;
    return opts.general.enable !== false && opts.general.enableContextMenuScanSelected !== false;
  }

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

  getActiveSelectionText(sourceWin = null) {
    const {reader} = this._resolveActiveReader(sourceWin);
    return this._readerBridge.getActiveSelectionText(reader);
  }

  lookupSelectionInWindow(win = null) {
    const {reader} = this._resolveActiveReader(win);
    return this._readerBridge.lookupSelectionInReader(reader);
  }

  getActiveSelectionSentence(reader = null) {
    return this._readerBridge.getActiveSelectionSentence(reader);
  }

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
        await new Promise((resolve) => {
          fallbackWin.requestAnimationFrame(() => resolve());
        });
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

  attachToReader(reader) {
    this._readerBridge.attachToReader(reader);
  }

  registerReaderHandle(win, handle) {
    this._readerBridge.registerReaderHandle(win, handle);
  }

  getReaderHandle(win) {
    return this._readerBridge.getReaderHandle(win);
  }

  _collectAllSubWindows(rootWin, out = []) {
    return collectAllSubWindows(rootWin, out);
  }

  scanAllOpenReaders() {
    this._readerBridge.scanAllOpenReaders();
  }

  closeDatabase() {
    try {
      if (this._backend?._dictionaryDatabase?.isPrepared?.()) {
        void this._backend._dictionaryDatabase.close();
      }
    } catch {}
  }

  cleanupAll() {
    this._readerBridge.cleanupAll();
    this.closeDatabase();
    this._popupManager.cleanupAll();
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
