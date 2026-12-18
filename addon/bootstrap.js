const PLUGIN_ID = "yomitan@zotero.local";
const CHROME_PACKAGE = "yomitan";
const CHROME_BASE = `chrome://${CHROME_PACKAGE}/content/`;
const FTL_FILE = "yomitan.ftl";
const MENU_SETTINGS_ID = "yomitan-settings-menu";
const MENU_LOOKUP_ID = "yomitan-lookup-menu";
const BG_FRAME_ID = "yomitan-background-frame";
const POPUP_PANEL_ID = "yomitan-popup-panel";
const SETTINGS_TAB_ID = "yomitan-settings-tab";
const LEGAL_TAB_ID = "yomitan-legal-tab";

const L10N_FALLBACKS = {
  "yomitan-menu-settings": "Yomitan — Settings & Dictionaries…",
  "yomitan-menu-lookup": "Yomitan — Look Up Selected Text",
  "yomitan-reader-lookup": "Look up in Yomitan",
  "yomitan-reader-lookup-button": "Yomitan",
  "yomitan-reader-lookup-tooltip": "Look up selected text in Yomitan",
  "yomitan-reader-toolbar-tooltip": "Yomitan — Settings & Dictionaries",
  "yomitan-tab-settings": "Yomitan — Settings",
  "yomitan-tab-legal": "Yomitan — Legal & Licenses",
  "yomitan-toast-title": "Yomitan",
  "yomitan-toast-no-selection": "Select text in a reader to look it up in Yomitan.",
};

let chromeHandle = null;
let host = null;
const readerEventHandlers = [];
let notifierID = null;
let prefPaneID = null;
const registeredMenuIDs = [];
let useMenuManager = false;

const FORBIDDEN_REQUEST_HEADERS = new Set([
  "cookie",
  "host",
  "referer",
  "user-agent",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "te",
  "proxy-connection",
  "proxy-authorization",
  "content-length",
]);

const DEFAULT_MAX_HTTP_RESPONSE_BYTES = 25 * 1024 * 1024;
const WIKIMEDIA_USER_AGENT_HOST_RE = /(^|\.)(wikimedia|wiktionary|wikipedia|lingualibre)\.org$/i;
const DEFAULT_HOMEPAGE_URL = "https://github.com/yomidevs/yomitan";

function isLoopbackHost(hostname) {
  const h = String(hostname || "")
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "::1" ||
    h === "0:0:0:0:0:0:0:1" ||
    h === "0.0.0.0" ||
    h === "::" ||
    /^127(?:\.\d{1,3}){3}$/.test(h) ||
    /^::ffff:127(?:\.\d{1,3}){3}$/.test(h)
  );
}

function getRedirectBlockReason(oldUrl, newUrl) {
  let oldParsed;
  let newParsed;
  try {
    oldParsed = new URL(String(oldUrl));
    newParsed = new URL(String(newUrl));
  } catch {
    return "Blocked redirect with invalid URL";
  }
  if (newParsed.protocol !== "http:" && newParsed.protocol !== "https:") {
    return `Blocked redirect to non-HTTP(S) scheme: ${newParsed.protocol}`;
  }
  if (!isLoopbackHost(oldParsed.hostname) && isLoopbackHost(newParsed.hostname)) {
    return `Blocked redirect from external host to loopback: ${newParsed.hostname}`;
  }
  if (oldParsed.protocol === "https:" && newParsed.protocol === "http:" && !isLoopbackHost(newParsed.hostname)) {
    return `Blocked HTTPS downgrade redirect to ${newParsed.origin}`;
  }
  return null;
}

const CLIPBOARD_IMAGE_FLAVORS = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const CLIPBOARD_TEXT_FLAVORS = ["text/unicode", "text/plain"];

function uint8ArrayToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function readInputStreamBytes(stream, maxBytes = DEFAULT_MAX_HTTP_RESPONSE_BYTES) {
  const bis = Components.classes["@mozilla.org/binaryinputstream;1"].createInstance(
    Components.interfaces.nsIBinaryInputStream,
  );
  bis.setInputStream(stream);
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const avail = bis.available();
      if (avail <= 0) break;
      const chunk = bis.readByteArray(Math.min(avail, 65536));
      if (!chunk || chunk.length === 0) break;
      total += chunk.length;
      if (total > maxBytes) {
        throw new Error(`Clipboard image exceeded maximum size limit (${total} > ${maxBytes} bytes)`);
      }
      chunks.push(chunk);
    }
  } finally {
    try {
      bis.close();
    } catch {}
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function extractTextFromTransferable(trans) {
  const flavorObj = {};
  const dataObj = {};
  try {
    trans.getAnyTransferData(flavorObj, dataObj);
  } catch {
    return "";
  }
  if (!dataObj.value) return "";
  try {
    return String(dataObj.value.QueryInterface(Components.interfaces.nsISupportsString).data || "");
  } catch {
    try {
      return String(dataObj.value.QueryInterface(Components.interfaces.nsISupportsCString).data || "");
    } catch {
      return "";
    }
  }
}

function extractImageDataUrlFromTransferable(trans) {
  const flavorObj = {};
  const dataObj = {};
  try {
    trans.getAnyTransferData(flavorObj, dataObj);
  } catch {
    return null;
  }
  const mime = String(flavorObj.value || "image/png");
  const raw = dataObj.value;
  if (!raw) return null;

  let stream;
  let effectiveMime = mime;
  try {
    stream = raw.QueryInterface(Components.interfaces.nsIInputStream);
  } catch {
    try {
      const img = raw.QueryInterface(Components.interfaces.imgIContainer);
      const imgTools = Components.classes["@mozilla.org/image/tools;1"].getService(Components.interfaces.imgITools);
      stream = imgTools.encodeImage(img, "image/png");
      effectiveMime = "image/png";
    } catch {
      return null;
    }
  }
  if (!stream) return null;
  const bytes = readInputStreamBytes(stream);
  if (bytes.byteLength === 0) return null;
  return `data:${effectiveMime};base64,${uint8ArrayToBase64(bytes)}`;
}

function install() {}
function uninstall() {}

function isDeadObject(obj) {
  if (!obj) return true;
  try {
    return Boolean(Components.utils?.isDeadWrapper?.(obj));
  } catch {
    return true;
  }
}

function isWindowAlive(win) {
  if (!win || isDeadObject(win)) return false;
  try {
    return !win.closed;
  } catch {
    return false;
  }
}

function getTopChromeWindow(docOrWin) {
  try {
    const win = docOrWin?.defaultView || docOrWin;
    if (isWindowAlive(win)) {
      const top = win.browsingContext?.topChromeWindow;
      if (isWindowAlive(top)) return top;
      if (win.Zotero_Tabs || win.document?.documentElement?.localName === "window") {
        return win;
      }
    }
  } catch {}
  const main = Zotero.getMainWindow?.();
  return isWindowAlive(main) ? main : null;
}

function normalizeLookupText(rawText) {
  let text = String(rawText ?? "");
  // Strip control characters (except CR/LF/TAB), soft hyphens, and zero-width characters.
  // eslint-disable-next-line no-control-regex
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200D\uFEFF]/g, "");
  // Rejoin Latin words hyphenated across PDF line breaks.
  text = text.replace(/([A-Za-z\u00C0-\u024F])-\s*\r?\n\s*(?=[A-Za-z\u00C0-\u024F])/g, "$1");
  // Remove line breaks inserted between CJK characters in wrapped PDF/EPUB lines.
  text = text.replace(
    /([\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF])\s*\r?\n\s*(?=[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF])/g,
    "$1",
  );
  text = text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  try {
    text = text.normalize("NFKC");
  } catch {}
  return text;
}

function detectPlatformInfo() {
  let os = "mac";
  let arch = "x86-64";
  try {
    const rawOs = String(Services.appinfo?.OS || "");
    if (/Darwin/i.test(rawOs)) os = "mac";
    else if (/WINNT/i.test(rawOs)) os = "win";
    else if (/Linux/i.test(rawOs)) os = "linux";

    const abi = String(Services.appinfo?.XPCOMABI || "");
    if (/aarch64|arm64/i.test(abi)) arch = "arm64";
    else if (/x86_64|amd64/i.test(abi)) arch = "x86-64";
    else if (/x86|i[3-6]86/i.test(abi)) arch = "x86-32";
    else if (/arm/i.test(abi)) arch = "arm";
  } catch {}
  return {os, arch};
}

class YomitanHost {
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
    this._popupByWindow = new WeakMap();
    this._popupWindows = new Set();
    this._popupHostWindowByFrameWin = new WeakMap();
    this._popupControllerByFrameWin = new WeakMap();
    this._lastActiveWindow = null;
    this._activeHighlightClearer = null;
    this._attachedReaders = new WeakMap();
    this._attachedReaderRecords = new Set();
    this._attachedReaderWindows = new WeakSet();
    this._attachedReaderDocuments = new WeakSet();
    this._watchedParentWindows = new WeakSet();
    this._readerHandleByWin = new WeakMap();
    this._storagePath = null;
    this._storageLocalCache = null;
    this._storageWriteChain = Promise.resolve();
    this._storageSessionCache = {};

    this.storageLocal = {
      getAll: () => this._loadStorageLocal(),
      set: (items) => this._setStorageLocal(items),
      remove: (keys) => this._removeStorageLocal(keys),
      clear: () => this._clearStorageLocal(),
    };
    this.storageSession = {
      getAll: () => ({...this._storageSessionCache}),
      set: (items) => {
        Object.assign(this._storageSessionCache, items);
      },
      remove: (keys) => {
        for (const k of keys) delete this._storageSessionCache[k];
      },
      clear: () => {
        this._storageSessionCache = {};
      },
    };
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
    for (const reader of Zotero.Reader?._readers || []) {
      if (isDeadObject(reader)) continue;
      const hostWin = getTopChromeWindow(reader._window || reader._iframeWindow);
      if (win && hostWin !== win) continue;
      if (!isWindowAlive(reader._iframeWindow)) continue;
      for (const subWin of this._collectAllSubWindows(reader._iframeWindow)) {
        try {
          this.getReaderHandle(subWin)?.resetTransientState?.();
        } catch {}
      }
    }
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
    this._storagePath = PathUtils.join(Zotero.Profile.dir, "yomitan-storage.json");
  }

  async _loadStorageLocal() {
    if (this._storageLocalCache !== null) return {...this._storageLocalCache};
    try {
      if (this._storagePath && (await IOUtils.exists(this._storagePath))) {
        const data = await IOUtils.readJSON(this._storagePath);
        if (data && typeof data === "object" && !Array.isArray(data)) {
          this._storageLocalCache = data;
          return {...data};
        }
      }
    } catch (error) {
      Zotero.logError(error);
    }
    this._storageLocalCache = {};
    return {};
  }

  async _flushStorageLocal() {
    if (!this._storagePath || this._storageLocalCache === null) return;
    const snapshot = {...this._storageLocalCache};
    this._storageWriteChain = this._storageWriteChain
      .then(async () => {
        await IOUtils.writeJSON(this._storagePath, snapshot);
      })
      .catch((error) => Zotero.logError(error));
    await this._storageWriteChain;
  }

  async _setStorageLocal(items) {
    await this._loadStorageLocal();
    Object.assign(this._storageLocalCache, items);
    await this._flushStorageLocal();
  }

  async _removeStorageLocal(keys) {
    await this._loadStorageLocal();
    for (const key of keys) delete this._storageLocalCache[key];
    await this._flushStorageLocal();
  }

  async _clearStorageLocal() {
    this._storageLocalCache = {};
    await this._flushStorageLocal();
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

  _removePopupForWindow(win) {
    if (!win) return;
    const entry = this._popupByWindow.get(win);
    if (entry) {
      try {
        entry.frame?.contentWindow?.__yomitanPopup?.clear?.();
      } catch {}
      try {
        if (entry.panel?.state && entry.panel.state !== "closed") {
          entry.panel.hidePopup();
        }
      } catch {}
      try {
        entry.panel?.remove?.();
      } catch {}
      this._popupByWindow.delete(win);
    }
    this._popupWindows.delete(win);
    if (this._lastActiveWindow === win) {
      this._lastActiveWindow = null;
    }
  }

  onHostWindowUnload(win) {
    this._removePopupForWindow(win);
    if (this._bgHostWindow === win) {
      try {
        if (this._backend?._dictionaryDatabase?.isPrepared?.()) {
          void this._backend._dictionaryDatabase.close();
        }
      } catch {}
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
    this._popupControllerByFrameWin.set(frameWin, controller);
  }

  async _ensurePopup(hostWindow) {
    let entry = this._popupByWindow.get(hostWindow);
    if (entry && entry.panel.isConnected) {
      await entry.readyPromise;
      return entry;
    }

    const doc = hostWindow.document;
    doc.getElementById(POPUP_PANEL_ID)?.remove();

    const panel = doc.createXULElement("panel");
    panel.id = POPUP_PANEL_ID;
    panel.setAttribute("noautohide", "true");
    panel.setAttribute("noautofocus", "true");
    panel.setAttribute("level", "floating");
    panel.style.cssText = [
      "padding: 0",
      "margin: 0",
      "border: 1px solid var(--material-border, rgba(128, 128, 128, 0.35))",
      "border-radius: 8px",
      "overflow: hidden",
      "box-shadow: 0 8px 28px rgba(0, 0, 0, 0.25)",
      "background: transparent",
      "color-scheme: light dark",
    ].join(";");

    const frame = doc.createXULElement("iframe");
    frame.style.cssText = "width: 440px; height: 340px; border: none; display: block;";
    frame.setAttribute("src", CHROME_BASE + "popup.html");
    panel.append(frame);
    doc.documentElement.append(panel);

    panel.addEventListener("popuphidden", () => {
      try {
        frame.contentWindow?.__yomitanPopup?.onVisibilityChange?.(false);
      } catch {}
      this.clearActiveHighlight();
    });

    const readyPromise = new Promise((resolve, reject) => {
      const deadline = Date.now() + 15000;
      const poll = () => {
        if (!isWindowAlive(hostWindow) || isDeadObject(frame)) {
          reject(new Error("Host window closed while loading Yomitan popup"));
          return;
        }
        const fw = frame.contentWindow;
        if (fw?.__yomitanPopup) {
          this._popupHostWindowByFrameWin.set(fw, hostWindow);
          resolve(fw.__yomitanPopup);
          return;
        }
        if (fw?.document?.documentElement?.dataset?.error) {
          reject(new Error(fw.document.documentElement.dataset.error));
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error("Timed out waiting for Yomitan popup"));
          return;
        }
        hostWindow.setTimeout(poll, 30);
      };
      poll();
    });

    entry = {panel, frame, readyPromise, width: 440, height: 340};
    this._popupByWindow.set(hostWindow, entry);
    this._popupWindows.add(hostWindow);
    // Clean up automatically if hostWindow is a detached reader window.
    hostWindow.addEventListener("unload", () => this._removePopupForWindow(hostWindow), {once: true});
    await readyPromise;
    return entry;
  }

  _positionPopup(hostWindow, entry, anchorRect, layout = {}) {
    const {panel, frame} = entry;
    const screenLeft = hostWindow.screenX ?? 0;
    const screenTop = hostWindow.screenY ?? 0;
    const winWidth = hostWindow.outerWidth || 1200;
    const winHeight = hostWindow.outerHeight || 800;
    const winRight = screenLeft + winWidth;
    const winBottom = screenTop + winHeight;
    const margin = 12;

    let width = entry.width;
    const height = entry.height;
    let x;
    let y;

    if (layout.displayMode === "full-width") {
      width = Math.max(320, winWidth - margin * 2);
      frame.style.width = `${width}px`;
      x = screenLeft + margin;
      const pos = layout.fullWidthPosition || "bottom";
      if (pos === "top") {
        y = screenTop + 48;
      } else if (pos === "above-cursor") {
        y = Math.round(anchorRect.top - height - 8);
        if (y < screenTop + margin) {
          y = Math.round(anchorRect.bottom + 8);
        }
      } else {
        y = winBottom - height - margin;
      }
    } else {
      frame.style.width = `${width}px`;
      const scale = typeof layout.scale === "number" && layout.scale > 0 ? layout.scale : 1;
      const writingMode = layout.writingMode || "horizontal-tb";
      const isVertical = writingMode === "vertical-rl" || writingMode === "vertical-lr";
      const verticalPos = layout.verticalTextPosition || "default";

      if (isVertical && verticalPos !== "default") {
        const ox = Math.round((layout.horizontalOffset2 ?? 10) * scale);
        const oy = Math.round((layout.verticalOffset2 ?? 0) * scale);
        let side = verticalPos;
        if (side === "before") side = writingMode === "vertical-rl" ? "right" : "left";
        if (side === "after") side = writingMode === "vertical-rl" ? "left" : "right";

        if (side === "left") {
          x = Math.round(anchorRect.left - ox - width);
          if (x < screenLeft + margin && anchorRect.right + ox + width <= winRight - margin) {
            x = Math.round(anchorRect.right + ox);
          }
        } else {
          x = Math.round(anchorRect.right + ox);
          if (x + width > winRight - margin && anchorRect.left - ox - width >= screenLeft + margin) {
            x = Math.round(anchorRect.left - ox - width);
          }
        }
        y = Math.round(anchorRect.top + oy);
      } else {
        const ox = Math.round((layout.horizontalOffset ?? 0) * scale);
        const oy = Math.round((layout.verticalOffset ?? 10) * scale);
        x = Math.round(anchorRect.left + ox);
        if (layout.horizontalTextPosition === "above") {
          y = Math.round(anchorRect.top - oy - height);
          if (y < screenTop + margin && anchorRect.bottom + oy + height <= winBottom - margin) {
            y = Math.round(anchorRect.bottom + oy);
          }
        } else {
          y = Math.round(anchorRect.bottom + oy);
          if (y + height > winBottom - margin && anchorRect.top - oy - height >= screenTop + margin) {
            y = Math.round(anchorRect.top - oy - height);
          }
        }
      }
    }

    if (x + width > winRight - margin) {
      x = Math.max(screenLeft + margin, Math.round(winRight - width - margin));
    }
    if (y + height > winBottom - margin) {
      y = Math.max(screenTop + margin, Math.round(winBottom - height - margin));
    }
    if (x < screenLeft + margin) x = screenLeft + margin;
    if (y < screenTop + margin) y = screenTop + margin;

    if (panel.state === "open") {
      panel.moveTo(x, y);
    } else {
      panel.openPopupAtScreen(x, y, false);
    }
  }

  async showPopupContent(hostWindow, details, anchorRect, onHideClearHighlight = null, meta = {}) {
    if (!isWindowAlive(hostWindow)) return;
    if (this._activeHighlightClearer && this._activeHighlightClearer !== onHideClearHighlight) {
      try {
        this._activeHighlightClearer();
      } catch {}
    }
    this._activeHighlightClearer = onHideClearHighlight;
    this._lastActiveWindow = hostWindow;

    const entry = await this._ensurePopup(hostWindow);
    const controller = await entry.readyPromise;
    if (details?.state && !details.state.pageTheme) {
      details.state.pageTheme = this.getEffectiveTheme(hostWindow);
    }
    const layout = await controller.showContent(details);
    this._positionPopup(hostWindow, entry, anchorRect, {...layout, writingMode: meta.writingMode});
    controller.onVisibilityChange?.(true);
  }

  async lookupTextInPopup(hostWindow, text, anchorRect, extra = {}) {
    if (!isWindowAlive(hostWindow)) return;
    const normalized = normalizeLookupText(text);
    if (!normalized) return;
    this._lastActiveWindow = hostWindow;
    const entry = await this._ensurePopup(hostWindow);
    const controller = await entry.readyPromise;
    const layout = await controller.lookupText(normalized, {
      ...extra,
      pageTheme: extra.pageTheme || this.getEffectiveTheme(hostWindow),
    });
    this._positionPopup(hostWindow, entry, anchorRect, {...layout, writingMode: extra.writingMode});
    controller.onVisibilityChange?.(true);
  }

  hidePopupForWindow(hostWindow) {
    if (isWindowAlive(hostWindow)) {
      const entry = this._popupByWindow.get(hostWindow);
      if (entry?.panel && !isDeadObject(entry.panel) && entry.panel.state !== "closed") {
        entry.panel.hidePopup();
      }
    }
    this.clearActiveHighlight();
  }

  _resolveHostWindowForPopupFrame(frameWin) {
    if (!frameWin || isDeadObject(frameWin)) return null;
    const mapped = this._popupHostWindowByFrameWin.get(frameWin);
    if (isWindowAlive(mapped)) return mapped;
    for (const win of this._popupWindows) {
      if (!isWindowAlive(win)) continue;
      const entry = this._popupByWindow.get(win);
      if (entry && !isDeadObject(entry.frame) && entry.frame.contentWindow === frameWin) {
        this._popupHostWindowByFrameWin.set(frameWin, win);
        return win;
      }
    }
    for (const win of Zotero.getMainWindows()) {
      if (!isWindowAlive(win)) continue;
      const entry = this._popupByWindow.get(win);
      if (entry && !isDeadObject(entry.frame) && entry.frame.contentWindow === frameWin) {
        this._popupHostWindowByFrameWin.set(frameWin, win);
        return win;
      }
    }
    return null;
  }

  hidePopup(frameWin) {
    const win = this._resolveHostWindowForPopupFrame(frameWin);
    if (win) this.hidePopupForWindow(win);
  }

  resizePopup(frameWin, width, height) {
    const win = this._resolveHostWindowForPopupFrame(frameWin);
    if (!win) return;
    const entry = this._popupByWindow.get(win);
    if (!entry) return;
    entry.width = width;
    entry.height = height;
    entry.frame.style.width = `${width}px`;
    entry.frame.style.height = `${height}px`;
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
    // Avoid the literal "Zotero/" substring so Zotero.VersionHeader's
    // http-on-modify-request hook does not splice "Firefox/<ver> " mid-token.
    const zoteroVer = typeof Zotero !== "undefined" && Zotero.version ? `Zotero ${Zotero.version}` : "Zotero";
    const infoParts = [];
    if (this.homepageUrl && /^https?:\/\//i.test(this.homepageUrl)) {
      infoParts.push(`+${this.homepageUrl}`);
    }
    infoParts.push(zoteroVer);
    return `ZoteroYomitan/${this.pluginVersion} (${infoParts.join("; ")})`;
  }

  resolveHttpUserAgent(mode, url) {
    if (mode === "app") return this.getAppUserAgent();
    if (mode === "auto") {
      try {
        const hostname = new URL(String(url)).hostname;
        if (WIKIMEDIA_USER_AGENT_HOST_RE.test(hostname)) {
          return this.getAppUserAgent();
        }
      } catch {}
    }
    return null;
  }

  async httpRequest(method, url, options = {}) {
    const allowedMethods = new Set(["GET", "POST", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]);
    const normalizedMethod = String(method || "GET")
      .trim()
      .toUpperCase();
    if (!allowedMethods.has(normalizedMethod)) {
      throw new Error(`Unsupported HTTP method: ${normalizedMethod}`);
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(String(url));
    } catch {
      throw new Error("Invalid HTTP request URL");
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error(`Blocked non-HTTP(S) URL scheme: ${parsedUrl.protocol}`);
    }

    const cleanHeaders = {};
    let customOrigin = null;
    if (options.origin) {
      const originStr = String(options.origin).trim();
      if (!/[\r\n]/.test(originStr)) {
        customOrigin = originStr;
      }
    }

    const rawHeaders = options.headers;
    if (rawHeaders) {
      const entries =
        typeof rawHeaders.entries === "function"
          ? [...rawHeaders.entries()]
          : Array.isArray(rawHeaders)
            ? rawHeaders
            : Object.entries(rawHeaders);
      for (const [k, v] of entries) {
        const key = String(k ?? "").trim();
        const val = String(v ?? "");
        if (!key || /[\r\n:]/.test(key) || /[\r\n]/.test(val)) continue;
        const lower = key.toLowerCase();
        if (lower === "origin") {
          customOrigin = val.trim();
          continue;
        }
        if (FORBIDDEN_REQUEST_HEADERS.has(lower)) continue;
        cleanHeaders[key] = val;
      }
    }

    let normalizedBody;
    if (options.body !== null && typeof options.body !== "undefined") {
      const bodyTag = Object.prototype.toString.call(options.body);
      if (typeof options.body === "string") {
        normalizedBody = options.body;
      } else if (bodyTag === "[object URLSearchParams]") {
        normalizedBody = options.body.toString();
        if (!Object.keys(cleanHeaders).some((k) => k.toLowerCase() === "content-type")) {
          cleanHeaders["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
        }
      } else if (bodyTag === "[object ArrayBuffer]") {
        normalizedBody = new Uint8Array(options.body).slice();
      } else if (ArrayBuffer.isView(options.body)) {
        normalizedBody = new Uint8Array(options.body.buffer, options.body.byteOffset, options.body.byteLength).slice();
      } else {
        normalizedBody = String(options.body);
      }
    }

    const signal = options.signal || null;
    if (signal?.aborted) {
      const abortErr = new Error("Request aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    const anon = options.anon !== false;
    const followRedirects = options.followRedirects !== false;
    const wantArrayBuffer = options.responseType === "arraybuffer";
    const timeout =
      typeof options.timeout === "number" && Number.isFinite(options.timeout) && options.timeout >= 0
        ? options.timeout
        : 30000;
    const inactivityTimeout =
      typeof options.inactivityTimeout === "number" &&
      Number.isFinite(options.inactivityTimeout) &&
      options.inactivityTimeout > 0
        ? options.inactivityTimeout
        : 0;
    const maxResponseBytes =
      typeof options.maxResponseBytes === "number" &&
      Number.isFinite(options.maxResponseBytes) &&
      options.maxResponseBytes > 0
        ? options.maxResponseBytes
        : DEFAULT_MAX_HTTP_RESPONSE_BYTES;
    const userAgentMode = typeof options.userAgent === "string" ? options.userAgent : "default";
    const initialUserAgent = this.resolveHttpUserAgent(userAgentMode, parsedUrl.href);
    if (initialUserAgent) {
      cleanHeaders["User-Agent"] = initialUserAgent;
    }
    const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

    let cancelFn = null;
    let sizeExceededError = null;
    let redirectBlockedError = null;
    let inactivityTimedOut = false;
    let inactivityTimer = null;
    const clearInactivityTimer = () => {
      if (inactivityTimer !== null) {
        try {
          inactivityTimer.cancel();
        } catch {}
        inactivityTimer = null;
      }
    };
    const onAbort = () => {
      clearInactivityTimer();
      try {
        cancelFn?.();
      } catch {}
    };
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onAbort, {once: true});
    }

    const requestOptions = {
      headers: cleanHeaders,
      body: normalizedBody,
      responseType: wantArrayBuffer ? "arraybuffer" : "text",
      timeout,
      noCache: Boolean(options.noCache),
      followRedirects,
      foreground: false,
      anon,
      logBodyLength: 0,
      debug: false,
      successCodes: false,
      errorDelayMax: 0,
      noRetryOnThrottle: true,
      requestObserver: (xmlhttp) => {
        try {
          if (anon && xmlhttp.channel) {
            xmlhttp.channel.loadFlags |= Components.interfaces.nsIRequest.LOAD_ANONYMOUS;
          }
          if (customOrigin && xmlhttp.channel) {
            const httpChannel = xmlhttp.channel.QueryInterface(Components.interfaces.nsIHttpChannel);
            httpChannel.setRequestHeader("Origin", customOrigin, false);
          }
          const resetInactivityTimer = () => {
            if (!inactivityTimeout) return;
            clearInactivityTimer();
            const timer = Components.classes["@mozilla.org/timer;1"].createInstance(Components.interfaces.nsITimer);
            inactivityTimer = timer;
            timer.initWithCallback(
              () => {
                if (inactivityTimer !== timer) return;
                inactivityTimer = null;
                inactivityTimedOut = true;
                try {
                  xmlhttp.abort();
                } catch {}
              },
              inactivityTimeout,
              Components.interfaces.nsITimer.TYPE_ONE_SHOT,
            );
          };
          resetInactivityTimer();
          xmlhttp.addEventListener("loadend", clearInactivityTimer, {once: true});
          const abortForSize = (observedBytes) => {
            if (sizeExceededError) return;
            sizeExceededError = new Error(
              `HTTP response exceeded maximum size limit (${observedBytes} > ${maxResponseBytes} bytes)`,
            );
            clearInactivityTimer();
            try {
              xmlhttp.abort();
            } catch {}
          };
          xmlhttp.addEventListener("readystatechange", () => {
            resetInactivityTimer();
            if (xmlhttp.readyState === 2) {
              try {
                const cl = Number.parseInt(xmlhttp.getResponseHeader("Content-Length") || "", 10);
                if (Number.isFinite(cl) && cl > maxResponseBytes) {
                  abortForSize(cl);
                }
              } catch {}
            }
          });
          xmlhttp.addEventListener("progress", (evt) => {
            resetInactivityTimer();
            const loaded = Number(evt?.loaded || 0);
            const total = Number(evt?.total || 0);
            const observed = Math.max(loaded, total);
            if (observed > maxResponseBytes) {
              abortForSize(observed);
              return;
            }
            if (onProgress) {
              try {
                onProgress(loaded, total, Boolean(evt?.lengthComputable));
              } catch {}
            }
          });
        } catch (err) {
          Zotero.logError(err);
        }
      },
      cancellerReceiver: (cancel) => {
        cancelFn = cancel;
        if (signal?.aborted) {
          try {
            cancel();
          } catch {}
        }
      },
    };

    if (followRedirects) {
      requestOptions.notificationCallbacks = {
        asyncOnChannelRedirect: (oldChannel, newChannel, _flags, callback) => {
          const newSpec = newChannel?.URI?.spec;
          const reason = getRedirectBlockReason(oldChannel?.URI?.spec, newSpec);
          if (reason) {
            redirectBlockedError = new Error(reason);
            try {
              oldChannel.cancel(Components.results.NS_BINDING_ABORTED);
            } catch {}
            callback.onRedirectVerifyCallback(Components.results.NS_BINDING_ABORTED);
            return;
          }
          try {
            if (anon && newChannel) {
              newChannel.loadFlags |= Components.interfaces.nsIRequest.LOAD_ANONYMOUS;
            }
            if (newChannel && newSpec) {
              const httpChannel = newChannel.QueryInterface(Components.interfaces.nsIHttpChannel);
              if (customOrigin) {
                const targetOrigin = new URL(newSpec).origin;
                httpChannel.setRequestHeader("Origin", targetOrigin, false);
              }
              const redirectUa = this.resolveHttpUserAgent(userAgentMode, newSpec);
              if (redirectUa) {
                httpChannel.setRequestHeader("User-Agent", redirectUa, false);
              }
            }
          } catch {}
          callback.onRedirectVerifyCallback(Components.results.NS_OK);
        },
      };
    }

    let xhr;
    try {
      xhr = await Zotero.HTTP.request(normalizedMethod, parsedUrl.href, requestOptions);
    } catch (err) {
      if (redirectBlockedError) throw redirectBlockedError;
      if (sizeExceededError) throw sizeExceededError;
      if (inactivityTimedOut) {
        const timeoutErr = new Error(`Request timed out after ${inactivityTimeout} ms of inactivity`);
        timeoutErr.name = "TimeoutError";
        throw timeoutErr;
      }
      if (Zotero.HTTP.CancelledException && err instanceof Zotero.HTTP.CancelledException) {
        const abortErr = new Error("Request aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      if (Zotero.HTTP.TimeoutException && err instanceof Zotero.HTTP.TimeoutException) {
        const timeoutErr = new Error(err.message || `Request timed out after ${timeout} ms`);
        timeoutErr.name = "TimeoutError";
        throw timeoutErr;
      }
      throw err instanceof Error ? err : new Error(String(err));
    } finally {
      clearInactivityTimer();
      if (signal && typeof signal.removeEventListener === "function") {
        try {
          signal.removeEventListener("abort", onAbort);
        } catch {}
      }
    }

    if (redirectBlockedError) throw redirectBlockedError;
    if (sizeExceededError) throw sizeExceededError;
    if (inactivityTimedOut) {
      const timeoutErr = new Error(`Request timed out after ${inactivityTimeout} ms of inactivity`);
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }

    const status = Number(xhr?.status || 0);
    if (status === 0) {
      try {
        Zotero.HTTP.checkSecurity?.(xhr?.channel);
      } catch (secErr) {
        throw secErr instanceof Error ? secErr : new Error(String(secErr));
      }
      throw new Error(`Network request failed for ${parsedUrl.origin}${parsedUrl.pathname}`);
    }

    const responseHeaders = [];
    if (typeof xhr.getAllResponseHeaders === "function") {
      const raw = xhr.getAllResponseHeaders() || "";
      for (const line of raw.split(/\r?\n/)) {
        const idx = line.indexOf(":");
        if (idx <= 0) continue;
        const name = line.slice(0, idx).trim();
        const value = line.slice(idx + 1).trim();
        if (name) responseHeaders.push([name, value]);
      }
    } else if (typeof xhr.getResponseHeader === "function") {
      for (const name of ["location", "content-type"]) {
        try {
          const val = xhr.getResponseHeader(name);
          if (val !== null && typeof val !== "undefined") {
            responseHeaders.push([name, String(val)]);
          }
        } catch {}
      }
    }

    const result = {
      status,
      statusText: typeof xhr.statusText === "string" ? xhr.statusText : "",
      url: typeof xhr.responseURL === "string" && xhr.responseURL ? xhr.responseURL : parsedUrl.href,
      headers: responseHeaders,
    };

    if (wantArrayBuffer) {
      if (xhr.response && typeof xhr.response.byteLength === "number") {
        if (xhr.response.byteLength > maxResponseBytes) {
          throw new Error(
            `HTTP response exceeded maximum size limit (${xhr.response.byteLength} > ${maxResponseBytes} bytes)`,
          );
        }
        result.bytes = new Uint8Array(xhr.response).slice();
      } else {
        result.bytes = new Uint8Array(0);
      }
    } else {
      const text = typeof xhr.responseText === "string" ? xhr.responseText : "";
      if (text.length > maxResponseBytes) {
        throw new Error(`HTTP response exceeded maximum size limit (${text.length} > ${maxResponseBytes} bytes)`);
      }
      result.text = text;
    }
    return result;
  }

  validateHttpRedirect(oldUrl, newUrl) {
    return getRedirectBlockReason(oldUrl, newUrl);
  }

  readClipboardText() {
    if (typeof this._clipboardTextOverride === "string") {
      return this._clipboardTextOverride;
    }
    try {
      const trans = Components.classes["@mozilla.org/widget/transferable;1"].createInstance(
        Components.interfaces.nsITransferable,
      );
      trans.init(null);
      for (const flavor of CLIPBOARD_TEXT_FLAVORS) trans.addDataFlavor(flavor);
      Services.clipboard.getData(trans, Services.clipboard.kGlobalClipboard);
      return extractTextFromTransferable(trans);
    } catch {
      return "";
    }
  }

  readClipboardImage() {
    try {
      const trans = Components.classes["@mozilla.org/widget/transferable;1"].createInstance(
        Components.interfaces.nsITransferable,
      );
      trans.init(null);
      for (const flavor of CLIPBOARD_IMAGE_FLAVORS) trans.addDataFlavor(flavor);
      Services.clipboard.getData(trans, Services.clipboard.kGlobalClipboard);
      return extractImageDataUrlFromTransferable(trans);
    } catch {
      return null;
    }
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
    const readerType = reader?.type || fallbackType || "reader";
    let item = null;
    try {
      if (reader?.itemID && Zotero.Items?.get) {
        item = Zotero.Items.get(reader.itemID);
      }
    } catch {}

    let parentItem = null;
    try {
      parentItem = item?.parentItem || null;
    } catch {}

    let documentTitle;
    try {
      documentTitle = parentItem?.getField?.("title") || item?.getField?.("title") || fallbackTitle || "";
    } catch {
      documentTitle = fallbackTitle || "";
    }

    let url = `zotero://${readerType}`;
    try {
      if (item?.key) {
        let libPrefix = "library";
        if (item.libraryID && item.libraryID !== Zotero.Libraries?.userLibraryID) {
          const groupID = Zotero.Groups?.getGroupIDFromLibraryID?.(item.libraryID);
          if (groupID) libPrefix = `groups/${groupID}`;
        }
        if (readerType === "pdf") {
          const pageIndex =
            reader?._internalReader?._state?.primaryViewStats?.pageIndex ?? reader?._state?.primaryViewStats?.pageIndex;
          const pageQuery =
            typeof pageIndex === "number" && Number.isFinite(pageIndex) && pageIndex >= 0
              ? `?page=${pageIndex + 1}`
              : "";
          url = `zotero://open-pdf/${libPrefix}/items/${item.key}${pageQuery}`;
        } else {
          url = `zotero://select/${libPrefix}/items/${item.key}`;
        }
      }
    } catch {}

    return {
      url,
      documentTitle,
      itemKey: item?.key || null,
      readerType,
    };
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

    let reader = null;
    if (hostWin.Zotero_Tabs?.selectedID) {
      reader = Zotero.Reader?.getByTabID?.(hostWin.Zotero_Tabs.selectedID) || null;
    }
    if (!reader) {
      reader =
        (Zotero.Reader?._readers || []).find(
          (r) =>
            !isDeadObject(r) &&
            (r._window === hostWin || getTopChromeWindow(r._iframeWindow) === hostWin) &&
            isWindowAlive(r._iframeWindow),
        ) || null;
    }
    return {hostWin, reader};
  }

  getActiveSelectionText(sourceWin = null) {
    const {reader} = this._resolveActiveReader(sourceWin);
    const rootWin = reader?._iframeWindow;
    if (!isWindowAlive(rootWin)) return "";
    for (const subWin of this._collectAllSubWindows(rootWin)) {
      try {
        const text = subWin.getSelection?.()?.toString?.() || "";
        if (text) return text;
      } catch {}
    }
    return "";
  }

  lookupSelectionInWindow(win = null) {
    const {reader} = this._resolveActiveReader(win);
    if (isWindowAlive(reader?._iframeWindow)) {
      const wins = this._collectAllSubWindows(reader._iframeWindow) || [];
      for (const w of wins) {
        if (this.getReaderHandle(w)?.lookupCurrentSelection?.()) return true;
      }
    }
    return false;
  }

  getActiveSelectionSentence(reader = null) {
    const rootWin = reader?._iframeWindow;
    if (!isWindowAlive(rootWin)) return null;
    for (const subWin of this._collectAllSubWindows(rootWin)) {
      try {
        const sel = subWin.getSelection?.();
        if (sel && sel.rangeCount > 0 && sel.toString().trim()) {
          const sentence = this.getReaderHandle(subWin)?.extractSelectionSentence?.();
          if (sentence && typeof sentence.text === "string" && sentence.text.trim()) {
            return sentence;
          }
        }
      } catch {}
    }
    return null;
  }

  async captureScreenshot(format = "png", quality = 92, sourceWin = null) {
    const {hostWin, reader} = this._resolveActiveReader(sourceWin);
    const fallbackWin = isWindowAlive(hostWin) ? hostWin : Zotero.getMainWindow();
    if (!isWindowAlive(fallbackWin)) throw new Error("No Zotero window available for screenshot");

    const targetWin = isWindowAlive(reader?._iframeWindow) ? reader._iframeWindow : fallbackWin;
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
    if (!reader || isDeadObject(reader) || this._attachedReaders.has(reader)) return;
    const record = {observers: [], cleanups: [], disposed: false};
    this._attachedReaders.set(reader, record);
    this._attachedReaderRecords.add(record);

    const attachTargets = () => {
      if (record.disposed || isDeadObject(reader)) return false;
      const iframeWin = reader._iframeWindow;
      if (!isWindowAlive(iframeWin)) return false;
      const hostWindow = getTopChromeWindow(reader._window || iframeWin);
      if (!isWindowAlive(hostWindow)) return false;
      const readerType = reader.type || "reader";

      const candidateWins = [iframeWin];
      try {
        const primaryWin = !isDeadObject(reader._internalReader)
          ? reader._internalReader?._primaryView?._iframeWindow
          : null;
        if (isWindowAlive(primaryWin) && !candidateWins.includes(primaryWin)) {
          candidateWins.push(primaryWin);
        }
      } catch {}
      try {
        const lastViewWin = !isDeadObject(reader._lastView) ? reader._lastView?._iframeWindow : null;
        if (isWindowAlive(lastViewWin) && !candidateWins.includes(lastViewWin)) {
          candidateWins.push(lastViewWin);
        }
      } catch {}

      for (const targetWin of candidateWins) {
        this._attachToDocumentWindow(targetWin, hostWindow, reader, readerType, record);
        this._watchNestedIframes(targetWin, hostWindow, reader, readerType, record);
      }
      return true;
    };

    const attachedNow = attachTargets();

    // Multi-stage deterministic readiness (reader._initPromise -> _lastView.initializedPromise -> PDFViewerApplication).
    const awaitStages = async () => {
      try {
        if (!isDeadObject(reader) && reader._initPromise) {
          await reader._initPromise;
        }
        if (record.disposed || isDeadObject(reader)) return;
        attachTargets();

        const lastView = !isDeadObject(reader._lastView) ? reader._lastView : null;
        if (lastView?.initializedPromise) {
          await lastView.initializedPromise;
        }
        if (record.disposed || isDeadObject(reader)) return;
        attachTargets();

        if (reader.type === "pdf") {
          const pdfWin = !isDeadObject(reader._lastView) ? reader._lastView?._iframeWindow : null;
          if (isWindowAlive(pdfWin) && pdfWin.PDFViewerApplication?.initializedPromise) {
            await pdfWin.PDFViewerApplication.initializedPromise;
          }
          if (record.disposed || isDeadObject(reader)) return;
          attachTargets();
        }
      } catch {}
    };
    void awaitStages();

    // Short fallback retry only when _iframeWindow is not yet mounted at call time.
    if (!attachedNow) {
      const timerWin = getTopChromeWindow(reader._window);
      if (isWindowAlive(timerWin)) {
        let attempts = 0;
        const timer = timerWin.setInterval(() => {
          attempts++;
          if (record.disposed || isDeadObject(reader) || !isWindowAlive(timerWin) || attachTargets() || attempts > 40) {
            try {
              timerWin.clearInterval(timer);
            } catch {}
          }
        }, 150);
        record.cleanups.push(() => {
          try {
            if (isWindowAlive(timerWin)) timerWin.clearInterval(timer);
          } catch {}
        });
      }
    }
  }

  registerReaderHandle(win, handle) {
    this._readerHandleByWin.set(win, handle);
  }

  getReaderHandle(win) {
    return this._readerHandleByWin.get(win) || win?.__yomitanReaderAttached || null;
  }

  _collectAllSubWindows(rootWin, out = []) {
    if (!isWindowAlive(rootWin)) return out;
    out.push(rootWin);
    const doc = rootWin.document;
    if (!doc || isDeadObject(doc)) return out;
    const visitRoot = (root) => {
      if (!root || isDeadObject(root)) return;
      for (const el of root.querySelectorAll("*")) {
        if (el.tagName === "IFRAME" || el.localName === "iframe") {
          try {
            if (isWindowAlive(el.contentWindow)) {
              this._collectAllSubWindows(el.contentWindow, out);
            }
          } catch {}
        }
        if (el.shadowRoot) {
          visitRoot(el.shadowRoot);
        }
      }
    };
    visitRoot(doc);
    return out;
  }

  _attachToDocumentWindow(targetWin, hostWindow, reader, readerType, record) {
    if (!isWindowAlive(targetWin) || this._attachedReaderWindows.has(targetWin)) return;
    const doc = targetWin.document;
    if (!doc || isDeadObject(doc)) return;
    if (this._attachedReaderDocuments.has(doc)) return;

    const inject = () => {
      if (record.disposed || !isWindowAlive(targetWin) || this._attachedReaderWindows.has(targetWin)) return;
      const curDoc = targetWin.document;
      if (!curDoc || isDeadObject(curDoc) || this._attachedReaderDocuments.has(curDoc)) return;
      if (curDoc.documentElement?.dataset?.yomitanAttached === "1") return;
      const href = String(targetWin.location?.href || "");
      if (href === "about:blank" && (!curDoc?.body || curDoc.body.childNodes.length === 0)) return;
      this._attachedReaderWindows.add(targetWin);
      this._attachedReaderDocuments.add(curDoc);
      if (curDoc.documentElement?.dataset) {
        curDoc.documentElement.dataset.yomitanAttached = "1";
      }
      try {
        const sandbox = Components.utils.Sandbox(Services.scriptSecurityManager.getSystemPrincipal(), {
          sandboxPrototype: targetWin,
          wantXrays: false,
        });
        let nuked = false;
        const nuke = () => {
          if (nuked) return;
          nuked = true;
          try {
            this._readerHandleByWin.get(targetWin)?.cleanup?.();
          } catch {}
          try {
            if (!isDeadObject(curDoc) && curDoc.documentElement?.dataset) {
              delete curDoc.documentElement.dataset.yomitanAttached;
            }
          } catch {}
          try {
            Components.utils.nukeSandbox(sandbox);
          } catch {}
        };
        record.cleanups.push(nuke);
        targetWin.addEventListener("unload", nuke, {once: true});
        Services.scriptloader.loadSubScript(CHROME_BASE + "reader-scanner.js", sandbox);
        if (typeof sandbox.__yomitanAttachReader === "function") {
          void sandbox.__yomitanAttachReader({
            host: this,
            mainWindow: hostWindow,
            reader,
            readerType,
          });
        }
      } catch (error) {
        Zotero.logError(error);
      }
    };

    if (doc.readyState === "complete" || doc.readyState === "interactive") {
      inject();
    }
    const onLoad = () => inject();
    targetWin.addEventListener("load", onLoad);
    record.cleanups.push(() => {
      try {
        if (isWindowAlive(targetWin)) targetWin.removeEventListener("load", onLoad);
      } catch {}
    });
  }

  _watchNestedIframes(parentWin, hostWindow, reader, readerType, record) {
    if (!isWindowAlive(parentWin) || this._watchedParentWindows.has(parentWin)) return;
    const doc = parentWin.document;
    if (!doc || isDeadObject(doc) || !doc.documentElement) return;
    this._watchedParentWindows.add(parentWin);
    const observedIframes = new WeakSet();
    const observedRoots = new WeakSet();

    const hookIframe = (iframe) => {
      if (!iframe || isDeadObject(iframe) || observedIframes.has(iframe)) return;
      observedIframes.add(iframe);

      const attachChild = () => {
        try {
          if (record.disposed || isDeadObject(iframe)) return;
          const cw = iframe.contentWindow;
          if (!isWindowAlive(cw)) return;
          this._attachToDocumentWindow(cw, hostWindow, reader, readerType, record);
          this._watchNestedIframes(cw, hostWindow, reader, readerType, record);
        } catch {}
      };

      attachChild();
      iframe.addEventListener("load", attachChild);
      record.cleanups.push(() => {
        try {
          if (!isDeadObject(iframe)) iframe.removeEventListener("load", attachChild);
        } catch {}
      });
    };

    const observeRoot = (root) => {
      if (!root || isDeadObject(root) || observedRoots.has(root)) return;
      observedRoots.add(root);

      const scanRoot = (node) => {
        if (!node || isDeadObject(node)) return;
        if (node.tagName === "IFRAME" || node.localName === "iframe") {
          hookIframe(node);
        }
        if (node.shadowRoot) {
          observeRoot(node.shadowRoot);
        }
        if (typeof node.querySelectorAll === "function") {
          for (const el of node.querySelectorAll("*")) {
            if (el.tagName === "IFRAME" || el.localName === "iframe") {
              hookIframe(el);
            }
            if (el.shadowRoot) {
              observeRoot(el.shadowRoot);
            }
          }
        }
      };

      scanRoot(root);
      const observer = new parentWin.MutationObserver((mutations) => {
        if (record.disposed || !isWindowAlive(parentWin)) return;
        const customCandidates = [];
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) {
              scanRoot(node);
              if (node.localName?.includes("-") && !node.shadowRoot) {
                customCandidates.push(node);
              }
            }
          }
        }
        // Custom elements inserted later (e.g., new EPUB chapters) may attach shadowRoot asynchronously.
        if (customCandidates.length > 0 && isWindowAlive(parentWin) && isWindowAlive(hostWindow)) {
          hostWindow.setTimeout(() => {
            if (record.disposed || !isWindowAlive(parentWin)) return;
            for (const el of customCandidates) {
              if (!isDeadObject(el) && el.isConnected && el.shadowRoot && !observedRoots.has(el.shadowRoot)) {
                observeRoot(el.shadowRoot);
              }
            }
          }, 250);
        }
      });
      observer.observe(root, {childList: true, subtree: true});
      record.observers.push(observer);
    };

    observeRoot(doc.documentElement);

    // Custom elements (e.g. EPUB paginator) may attach their shadowRoot after insertion; re-scan briefly.
    if (isWindowAlive(hostWindow)) {
      let ticks = 0;
      const interval = hostWindow.setInterval(() => {
        ticks++;
        if (record.disposed || !isWindowAlive(parentWin) || !isWindowAlive(hostWindow) || ticks > 25) {
          try {
            if (isWindowAlive(hostWindow)) hostWindow.clearInterval(interval);
          } catch {}
          return;
        }
        try {
          for (const el of doc.querySelectorAll("*")) {
            if (el.shadowRoot && !observedRoots.has(el.shadowRoot)) {
              observeRoot(el.shadowRoot);
            }
            if ((el.tagName === "IFRAME" || el.localName === "iframe") && !observedIframes.has(el)) {
              hookIframe(el);
            }
          }
        } catch {}
      }, 250);
      record.cleanups.push(() => {
        try {
          if (isWindowAlive(hostWindow)) hostWindow.clearInterval(interval);
        } catch {}
      });
    }
  }

  scanAllOpenReaders() {
    const readers = Zotero.Reader?._readers || [];
    for (const reader of readers) {
      this.attachToReader(reader);
    }
  }

  closeDatabase() {
    try {
      if (this._backend?._dictionaryDatabase?.isPrepared?.()) {
        void this._backend._dictionaryDatabase.close();
      }
    } catch {}
  }

  cleanupAll() {
    for (const record of this._attachedReaderRecords) {
      record.disposed = true;
      for (const observer of record.observers) {
        try {
          observer.disconnect();
        } catch {}
      }
      for (const cleanup of record.cleanups) {
        try {
          cleanup();
        } catch {}
      }
    }
    this._attachedReaderRecords.clear();
    this.closeDatabase();

    for (const win of [...this._popupWindows]) {
      this._removePopupForWindow(win);
    }
    for (const win of Zotero.getMainWindows?.() || []) {
      this._removePopupForWindow(win);
      win.document.getElementById(POPUP_PANEL_ID)?.remove();
      win.document.getElementById(BG_FRAME_ID)?.remove();
    }
    this._bgHostWindow = null;
    this._bgFrame = null;
    this._backendReady = false;
    this._backend = null;
    this._contexts.clear();
  }
}

function getSelectionAnchorFromReader(reader, doc) {
  const hostWindow = getTopChromeWindow(reader?._window || doc || reader?._iframeWindow);
  const rootWin = reader?._iframeWindow || doc?.defaultView;
  let win = doc?.defaultView || rootWin;
  let rect = null;

  // Prefer the actual non-empty Selection inside any nested reader iframe (e.g. EPUB chapter in Shadow DOM).
  if (rootWin && host?._collectAllSubWindows) {
    const subWindows = host._collectAllSubWindows(rootWin);
    for (const subWin of subWindows) {
      try {
        const sel = subWin.getSelection?.();
        if (sel && sel.rangeCount > 0 && sel.toString().trim()) {
          const candidate = sel.getRangeAt(0).getBoundingClientRect();
          if (candidate && (candidate.width > 0 || candidate.height > 0)) {
            win = subWin;
            rect = candidate;
            break;
          }
        }
      } catch {}
    }
  }

  if (!rect && doc) {
    try {
      const popupEl = doc.querySelector(".selection-popup, .popup");
      if (popupEl) {
        const candidate = popupEl.getBoundingClientRect();
        if (candidate && (candidate.width > 0 || candidate.height > 0)) {
          win = doc.defaultView || rootWin;
          rect = candidate;
        }
      }
    } catch {}
  }

  if (win && rect) {
    let offsetX = 0;
    let offsetY = 0;
    let cur = win;
    while (cur && cur !== hostWindow) {
      let frameEl;
      try {
        frameEl = cur.frameElement;
      } catch {
        break;
      }
      if (!frameEl) break;
      const fr = frameEl.getBoundingClientRect();
      offsetX += fr.left;
      offsetY += fr.top;
      cur = cur.parent;
    }
    const bx = hostWindow.mozInnerScreenX || 0;
    const by = hostWindow.mozInnerScreenY || 0;
    return {
      left: bx + offsetX + rect.left,
      top: by + offsetY + rect.top,
      right: bx + offsetX + rect.right,
      bottom: by + offsetY + rect.bottom,
    };
  }
  return {
    left: (hostWindow?.screenX || 0) + 160,
    top: (hostWindow?.screenY || 0) + 160,
    right: (hostWindow?.screenX || 0) + 220,
    bottom: (hostWindow?.screenY || 0) + 190,
  };
}

function lookupReaderText(reader, doc, text) {
  if (!host) return;
  const normalized = normalizeLookupText(text);
  if (!normalized) return;
  const hostWindow = getTopChromeWindow(reader?._window || doc || reader?._iframeWindow);
  if (!isWindowAlive(hostWindow)) return;
  const anchor = getSelectionAnchorFromReader(reader, doc);
  const meta = host.getReaderMetadata(reader, reader?.type || "reader", doc?.title || "");
  const sentence = host.getActiveSelectionSentence(reader);
  void host.lookupTextInPopup(hostWindow, normalized, anchor, {
    optionsContext: {depth: 0, url: meta.url},
    documentTitle: meta.documentTitle,
    ...(sentence ? {sentence} : {}),
  });
}

function registerReaderHooks() {
  if (readerEventHandlers.length > 0 || !Zotero.Reader?.registerEventListener) return;

  const addListener = (type, fn) => {
    const handler = (event) => {
      if (!host) return;
      fn(event);
    };
    Zotero.Reader.registerEventListener(type, handler, PLUGIN_ID);
    readerEventHandlers.push({type, handler});
  };

  // 1. Add a native "Yomitan" lookup button to PDF/EPUB/snapshot text selection popup.
  addListener("renderTextSelectionPopup", (event) => {
    const {reader, doc, params, append} = event;
    host.attachToReader(reader);
    const selectedText = (params?.annotation?.text || params?.text || "").trim();
    if (!selectedText) return;

    const btn = doc.createElement("button");
    btn.className = "toolbar-button yomitan-selection-lookup-button";
    btn.type = "button";
    btn.title = host.l10n("yomitan-reader-lookup-tooltip");
    btn.textContent = host.l10n("yomitan-reader-lookup-button");
    btn.style.cssText = "padding: 2px 8px; font-size: 12px; font-weight: 600; cursor: pointer;";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      lookupReaderText(reader, doc, selectedText);
    });
    append(btn);
  });

  // 2. Add "Look up in Yomitan" to reader context menu when text is selected and enabled in settings.
  addListener("createViewContextMenu", (event) => {
    const {reader, params, append} = event;
    host.attachToReader(reader);
    if (!host.isContextMenuEnabled(reader?.type || "reader")) return;
    const selectedText = (params?.annotation?.text || params?.text || "").trim();
    if (!selectedText) return;
    append({
      label: host.l10n("yomitan-reader-lookup"),
      onCommand: () => lookupReaderText(reader, reader?._iframeWindow?.document, selectedText),
    });
  });

  // 3. Add "Look up in Yomitan" to right-click menu on existing annotations (viewer & sidebar).
  addListener("createAnnotationContextMenu", (event) => {
    const {reader, params, append} = event;
    host.attachToReader(reader);
    if (!host.isContextMenuEnabled(reader?.type || "reader")) return;
    let annotationText = (params?.annotation?.text || params?.text || "").trim();
    if (!annotationText && Array.isArray(params?.ids) && params.ids.length > 0) {
      try {
        const annItem = Zotero.Items?.get?.(params.ids[0]);
        annotationText = (annItem?.annotationText || "").trim();
      } catch {}
    }
    if (!annotationText) return;
    append({
      label: host.l10n("yomitan-reader-lookup"),
      onCommand: () => lookupReaderText(reader, reader?._iframeWindow?.document, annotationText),
    });
  });

  // 4. Add a compact icon button in reader toolbar and attach scanner as soon as a reader renders.
  addListener("renderToolbar", (event) => {
    const {reader, doc, append} = event;
    host.attachToReader(reader);
    const btn = doc.createElement("button");
    btn.className = "toolbar-button yomitan-toolbar-button";
    btn.type = "button";
    btn.title = host.l10n("yomitan-reader-toolbar-tooltip");
    btn.style.cssText =
      "display: inline-flex; align-items: center; justify-content: center; min-width: 28px; cursor: pointer;";
    const img = doc.createElement("img");
    img.src = CHROME_BASE + "images/yomitan-icon.svg";
    img.alt = "Yomitan";
    img.style.cssText = "width: 16px; height: 16px; display: block; pointer-events: none;";
    btn.append(img);
    btn.addEventListener("click", () => host?.openSettings());
    append(btn);
  });
}

function registerToolsMenu() {
  if (!Zotero.MenuManager?.registerMenu) return;
  try {
    const id = Zotero.MenuManager.registerMenu({
      menuID: "yomitan-tools-menu",
      pluginID: PLUGIN_ID,
      target: "main/menubar/tools",
      menus: [
        {
          menuType: "menuitem",
          l10nID: "yomitan-menu-settings",
          onCommand: () => host?.openSettings(),
        },
        {
          menuType: "menuitem",
          l10nID: "yomitan-menu-lookup",
          onCommand: (event) => {
            const win = getTopChromeWindow(event?.target?.ownerDocument?.defaultView);
            if (!host?.lookupSelectionInWindow(win)) {
              const {reader} = host?._resolveActiveReader?.(win) || {};
              if (reader) {
                host?.showToast?.(host.l10n("yomitan-toast-no-selection"));
              } else {
                host?.openSettings("#dictionaries");
              }
            }
          },
        },
      ],
    });
    if (id) {
      registeredMenuIDs.push(id);
      useMenuManager = true;
    }
  } catch (error) {
    Zotero.logError(error);
    useMenuManager = false;
  }
}

function startup({id, version, rootURI}) {
  const registrar = Components.classes["@mozilla.org/addons/addon-manager-startup;1"].getService(
    Components.interfaces.amIAddonManagerStartup,
  );
  chromeHandle = registrar.registerChrome(Services.io.newURI(rootURI + "manifest.json"), [
    ["content", CHROME_PACKAGE, rootURI],
  ]);

  host = new YomitanHost({
    pluginId: id || PLUGIN_ID,
    pluginVersion: version || "0.2.0",
    rootURI,
  });
  host.initStoragePath();
  Zotero.Yomitan = host;

  // Insert Fluent localization into already-open windows before registering MenuManager items.
  for (const window of Zotero.getMainWindows?.() || []) {
    try {
      window.MozXULElement?.insertFTLIfNeeded?.(FTL_FILE);
    } catch {}
  }

  registerToolsMenu();
  registerReaderHooks();

  if (Zotero.PreferencePanes?.register) {
    try {
      const reg = Zotero.PreferencePanes.register({
        pluginID: PLUGIN_ID,
        src: "preferences.xhtml",
        scripts: ["preferences.js"],
        label: "Yomitan",
        image: "images/icon48.png",
      });
      Promise.resolve(reg)
        .then((paneId) => {
          if (paneId) {
            prefPaneID = paneId;
            if (host) host.prefPaneID = paneId;
          }
        })
        .catch((error) => Zotero.logError(error));
    } catch (error) {
      Zotero.logError(error);
    }
  }

  if (Zotero.Notifier?.registerObserver) {
    notifierID = Zotero.Notifier.registerObserver(
      {
        notify(event, type) {
          if (type === "tab" && (event === "add" || event === "select")) {
            host?.scanAllOpenReaders();
          }
        },
      },
      ["tab"],
    );
  }

  for (const window of Zotero.getMainWindows?.() || []) onMainWindowLoad({window});
  host.scanAllOpenReaders();
  if (Zotero.uiReadyPromise) {
    Promise.resolve(Zotero.uiReadyPromise)
      .then(() => {
        host?.scanAllOpenReaders();
      })
      .catch(() => {});
  }
}

function onMainWindowLoad({window}) {
  if (!isWindowAlive(window)) return;
  const doc = window.document;
  try {
    window.MozXULElement?.insertFTLIfNeeded?.(FTL_FILE);
  } catch {}
  host?.ensureBackground(window);

  // Fallback for Zotero 7 where Zotero.MenuManager is unavailable.
  if (!useMenuManager) {
    const menu = doc.getElementById("menu_ToolsPopup");
    if (menu && !doc.getElementById(MENU_SETTINGS_ID)) {
      const settingsItem = doc.createXULElement("menuitem");
      settingsItem.id = MENU_SETTINGS_ID;
      settingsItem.setAttribute("data-l10n-id", "yomitan-menu-settings");
      settingsItem.setAttribute(
        "label",
        host?.l10n("yomitan-menu-settings") || L10N_FALLBACKS["yomitan-menu-settings"],
      );
      settingsItem.addEventListener("command", () => host?.openSettings());
      menu.append(settingsItem);

      const lookupItem = doc.createXULElement("menuitem");
      lookupItem.id = MENU_LOOKUP_ID;
      lookupItem.setAttribute("data-l10n-id", "yomitan-menu-lookup");
      lookupItem.setAttribute("label", host?.l10n("yomitan-menu-lookup") || L10N_FALLBACKS["yomitan-menu-lookup"]);
      lookupItem.addEventListener("command", () => {
        if (!host?.lookupSelectionInWindow(window)) {
          const {reader} = host?._resolveActiveReader?.(window) || {};
          if (reader) {
            host?.showToast?.(host.l10n("yomitan-toast-no-selection"));
          } else {
            host?.openSettings("#dictionaries");
          }
        }
      });
      menu.append(lookupItem);
    }
  }

  if (!window.__yomitanOnTabSelect && window.Zotero_Tabs?.addListener) {
    const onTabSelect = () => {
      host?.hidePopupForWindow(window);
      host?.scanAllOpenReaders();
    };
    window.__yomitanOnTabSelect = onTabSelect;
    window.Zotero_Tabs.addListener("select", onTabSelect);
  }

  if (!window.__yomitanOnDeactivate) {
    const onDeactivate = () => {
      host?.onWindowFocusLost(window);
    };
    window.__yomitanOnDeactivate = onDeactivate;
    window.addEventListener("deactivate", onDeactivate);
  }
}

function onMainWindowUnload({window}) {
  if (!window || isDeadObject(window)) return;
  const doc = window.document;
  host?.onHostWindowUnload(window);
  for (const id of [MENU_SETTINGS_ID, MENU_LOOKUP_ID, POPUP_PANEL_ID, BG_FRAME_ID]) {
    doc?.getElementById?.(id)?.remove();
  }
  doc?.querySelector?.(`link[href="${FTL_FILE}"]`)?.remove();
  if (window.__yomitanOnTabSelect && window.Zotero_Tabs?.removeListener) {
    try {
      window.Zotero_Tabs.removeListener("select", window.__yomitanOnTabSelect);
    } catch {}
    delete window.__yomitanOnTabSelect;
  }
  if (window.__yomitanOnDeactivate) {
    try {
      window.removeEventListener("deactivate", window.__yomitanOnDeactivate);
    } catch {}
    delete window.__yomitanOnDeactivate;
  }
}

function shutdown(_data, reason) {
  if (notifierID !== null && Zotero.Notifier?.unregisterObserver) {
    Zotero.Notifier.unregisterObserver(notifierID);
    notifierID = null;
  }

  const isAppShutdown = typeof APP_SHUTDOWN !== "undefined" && reason === APP_SHUTDOWN;
  if (isAppShutdown) {
    host?.closeDatabase();
    return;
  }

  if (registeredMenuIDs.length > 0 && Zotero.MenuManager?.unregisterMenu) {
    for (const id of registeredMenuIDs.splice(0)) {
      try {
        Zotero.MenuManager.unregisterMenu(id);
      } catch {}
    }
  }
  useMenuManager = false;

  if (prefPaneID && Zotero.PreferencePanes?.unregister) {
    try {
      Zotero.PreferencePanes.unregister(prefPaneID);
    } catch {}
    prefPaneID = null;
  }

  if (readerEventHandlers.length > 0 && Zotero.Reader?.unregisterEventListener) {
    for (const {type, handler} of readerEventHandlers.splice(0)) {
      try {
        Zotero.Reader.unregisterEventListener(type, handler);
      } catch {}
    }
  }

  host?.closePluginTabs();
  host?.cleanupAll();
  for (const window of Zotero.getMainWindows?.() || []) onMainWindowUnload({window});
  if (Zotero.Yomitan === host) delete Zotero.Yomitan;
  host = null;
  chromeHandle?.destruct();
  chromeHandle = null;
}
