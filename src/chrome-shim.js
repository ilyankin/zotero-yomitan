import {Application} from "yomitan/js/application.js";
import {API} from "yomitan/js/comm/api.js";
import {base64ToArrayBuffer} from "yomitan/js/data/array-buffer-util.js";
import {WebExtension} from "yomitan/js/extension/web-extension.js";

const CHROME_BASE = "chrome://yomitan/content/";

function createNoopEvent() {
  const listeners = new Set();
  return {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
  };
}

function detectPlatformOs() {
  const ua = typeof navigator !== "undefined" && navigator.userAgent ? navigator.userAgent : "";
  if (/Mac/i.test(ua)) return "mac";
  if (/Win/i.test(ua)) return "win";
  if (/Linux/i.test(ua)) return "linux";
  return "mac";
}

export function resolveHost(win = globalThis) {
  if (win.__yomitanHost) return win.__yomitanHost;
  try {
    if (win.parent?.__yomitanHost) return win.parent.__yomitanHost;
  } catch {}
  try {
    if (win.top?.__yomitanHost) return win.top.__yomitanHost;
  } catch {}
  try {
    if (win.top?.Zotero?.Yomitan) return win.top.Zotero.Yomitan;
  } catch {}
  try {
    if (win.parent?.Zotero?.Yomitan) return win.parent.Zotero.Yomitan;
  } catch {}
  try {
    if (win.opener?.Zotero?.Yomitan) return win.opener.Zotero.Yomitan;
  } catch {}
  try {
    const services = globalThis.Services;
    if (services?.wm) {
      const mainWin = services.wm.getMostRecentWindow("navigator:browser");
      if (mainWin?.Zotero?.Yomitan) return mainWin.Zotero.Yomitan;
    }
  } catch {}
  throw new Error("Yomitan host not found in Zotero window hierarchy");
}

function filterStorageKeys(store, keys) {
  if (keys === null || typeof keys === "undefined") {
    return {...store};
  }
  if (typeof keys === "string") {
    const out = {};
    if (Object.prototype.hasOwnProperty.call(store, keys)) out[keys] = store[keys];
    return out;
  }
  if (Array.isArray(keys)) {
    const out = {};
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
    }
    return out;
  }
  if (typeof keys === "object") {
    const out = {};
    for (const [k, def] of Object.entries(keys)) {
      out[k] = Object.prototype.hasOwnProperty.call(store, k) ? store[k] : def;
    }
    return out;
  }
  return {};
}

function reportStorageCallbackError(error) {
  console.error("[Yomitan] Storage callback failed", error);
}

function createStorageArea(area) {
  return {
    get(keys, cb) {
      const promise = Promise.resolve(area.getAll()).then(
        (store) => filterStorageKeys(store, keys),
        () => ({}),
      );
      if (typeof cb === "function") {
        promise.then((res) => cb(res)).catch(reportStorageCallbackError);
      }
      return promise;
    },
    set(items, cb) {
      const promise = Promise.resolve(area.set(items)).then(
        () => undefined,
        () => undefined,
      );
      if (typeof cb === "function") {
        promise.then(() => cb()).catch(reportStorageCallbackError);
      }
      return promise;
    },
    remove(keys, cb) {
      const list = Array.isArray(keys) ? keys : [keys];
      const promise = Promise.resolve(area.remove(list)).then(
        () => undefined,
        () => undefined,
      );
      if (typeof cb === "function") {
        promise.then(() => cb()).catch(reportStorageCallbackError);
      }
      return promise;
    },
    clear(cb) {
      const promise = Promise.resolve(area.clear()).then(
        () => undefined,
        () => undefined,
      );
      if (typeof cb === "function") {
        promise.then(() => cb()).catch(reportStorageCallbackError);
      }
      return promise;
    },
  };
}

export function installChromeShim(host, context) {
  const {role, tabId = 0, frameId = 0, win = globalThis} = context;
  let lastError = null;
  const localListeners = new Set();

  const pluginId = host.pluginId || "yomitan@zotero.local";
  const pluginVersion = host.pluginVersion || "0.2.0";

  const senderInfo = {
    id: pluginId,
    tab: {id: tabId, url: typeof location !== "undefined" ? location.href : CHROME_BASE},
    frameId,
    url: typeof location !== "undefined" ? location.href : CHROME_BASE,
  };

  const unregister = host.registerContext({
    role,
    tabId,
    frameId,
    listeners: localListeners,
    url: senderInfo.url,
  });

  if (typeof win.addEventListener === "function") {
    win.addEventListener("unload", () => unregister(), {once: true});
  }

  const manifest = {
    manifest_version: 2,
    name: "Yomitan for Zotero",
    version: pluginVersion,
    action: {default_title: "Yomitan for Zotero"},
    browser_action: {default_title: "Yomitan for Zotero"},
  };

  const chromeShim = {
    runtime: {
      id: pluginId,
      get lastError() {
        return lastError;
      },
      getURL(path) {
        return CHROME_BASE + String(path ?? "").replace(/^\/+/, "");
      },
      getManifest() {
        return manifest;
      },
      getPlatformInfo(cb) {
        const info = host.platformInfo || {os: detectPlatformOs(), arch: "x86-64"};
        cb?.({os: info.os || detectPlatformOs(), arch: info.arch || "x86-64"});
      },
      onMessage: {
        addListener(fn) {
          localListeners.add(fn);
        },
        removeListener(fn) {
          localListeners.delete(fn);
        },
        hasListener(fn) {
          return localListeners.has(fn);
        },
      },
      sendMessage(message, callback) {
        host.sendMessage(role, senderInfo, message).then(
          (response) => {
            lastError = null;
            if (typeof callback === "function") callback(response);
          },
          (error) => {
            lastError = error instanceof Error ? error : new Error(String(error));
            try {
              if (typeof callback === "function") callback(undefined);
            } finally {
              lastError = null;
            }
          },
        );
      },
      onConnect: createNoopEvent(),
      onInstalled: createNoopEvent(),
      openOptionsPage(cb) {
        host.openSettings();
        cb?.();
      },
      connectNative() {
        throw new Error("Native messaging is not supported in Zotero");
      },
    },
    storage: {
      local: createStorageArea(host.storageLocal),
      session: createStorageArea(host.storageSession),
    },
    permissions: {
      getAll(cb) {
        cb?.({permissions: [], origins: ["<all_urls>"]});
      },
      contains(_perms, cb) {
        cb?.(true);
      },
      request(_perms, cb) {
        cb?.(true);
      },
      remove(_perms, cb) {
        cb?.(false);
      },
      onAdded: createNoopEvent(),
      onRemoved: createNoopEvent(),
    },
    tabs: {
      query(_queryInfo, cb) {
        cb?.(host.getVirtualTabs());
      },
      getCurrent(cb) {
        cb?.({id: tabId, url: senderInfo.url});
      },
      get(id, cb) {
        cb?.({id, url: senderInfo.url});
      },
      getZoom(_id, cb) {
        cb?.(1);
      },
      captureVisibleTab(_windowId, optionsOrCb, maybeCb) {
        const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb;
        const opts = typeof optionsOrCb === "object" && optionsOrCb !== null ? optionsOrCb : {};
        const promise = host.captureScreenshot(opts.format || "png", opts.quality ?? 92, win);
        if (typeof cb === "function") {
          promise.then(
            (dataUrl) => {
              lastError = null;
              cb(dataUrl);
            },
            (error) => {
              lastError = error instanceof Error ? error : new Error(String(error));
              try {
                cb(undefined);
              } finally {
                lastError = null;
              }
            },
          );
          return undefined;
        }
        return promise;
      },
      sendMessage(targetTabId, message, optionsOrCb, maybeCb) {
        const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb;
        const options = typeof optionsOrCb === "object" && optionsOrCb !== null ? optionsOrCb : {};
        if (message?.action === "frontendSetAllVisibleOverride") {
          lastError = null;
          if (typeof cb === "function") cb({result: "zotero-visible-override"});
          return;
        }
        if (message?.action === "frontendClearAllVisibleOverride") {
          lastError = null;
          if (typeof cb === "function") cb({result: true});
          return;
        }
        host.sendToTab(targetTabId, options.frameId, senderInfo, message).then(
          (response) => {
            lastError = null;
            if (typeof cb === "function") cb(response);
          },
          () => {
            lastError = null;
            if (typeof cb === "function") cb(undefined);
          },
        );
      },
      create(props, cb) {
        const url = props?.url ?? "";
        if (url.includes("settings.html")) {
          const hashIndex = url.indexOf("#");
          host.openSettings(hashIndex >= 0 ? url.slice(hashIndex) : "");
        } else if (/^https?:\/\//i.test(url)) {
          host.openExternalUrl(url);
        }
        // Intentionally ignore welcome.html / search popup tabs during background startup.
        cb?.({id: 0, url});
      },
      update(_id, _props, cb) {
        cb?.({});
      },
      remove(_id, cb) {
        cb?.();
      },
      onZoomChange: createNoopEvent(),
    },
    windows: {
      get(_id, _opts, cb) {
        const fn = typeof _opts === "function" ? _opts : cb;
        fn?.({id: 1, focused: true});
      },
      create(_props, cb) {
        cb?.({id: 1});
      },
      update(_id, _props, cb) {
        cb?.({id: 1});
      },
    },
    commands: {
      getAll(cb) {
        cb?.([]);
      },
      onCommand: createNoopEvent(),
    },
    action: {
      setTitle(_d, cb) {
        cb?.();
      },
      setBadgeText(_d, cb) {
        cb?.();
      },
      setBadgeBackgroundColor(_d, cb) {
        cb?.();
      },
    },
    browserAction: {
      setTitle(_d, cb) {
        cb?.();
      },
      setBadgeText(_d, cb) {
        cb?.();
      },
      setBadgeBackgroundColor(_d, cb) {
        cb?.();
      },
    },
    contextMenus: {
      create(_props, cb) {
        cb?.();
      },
      remove(_id, cb) {
        cb?.();
      },
      onClicked: createNoopEvent(),
    },
    declarativeNetRequest: {
      getDynamicRules(cb) {
        cb?.([]);
      },
      getSessionRules(cb) {
        cb?.([]);
      },
      updateDynamicRules(_opts, cb) {
        cb?.();
      },
      updateSessionRules(_opts, cb) {
        cb?.();
      },
      HeaderOperation: {REMOVE: "remove", SET: "set", APPEND: "append"},
      RuleActionType: {MODIFY_HEADERS: "modifyHeaders"},
      ResourceType: {XMLHTTPREQUEST: "xmlhttprequest"},
    },
    i18n: {
      getUILanguage() {
        return host.uiLocale || (typeof navigator !== "undefined" && navigator.language) || "en-US";
      },
    },
    extension: {
      isAllowedIncognitoAccess(cb) {
        cb?.(true);
      },
      isAllowedFileSchemeAccess(cb) {
        cb?.(true);
      },
    },
  };

  win.chrome = chromeShim;
  win.browser = chromeShim;
  if (typeof host.httpRequest === "function") {
    win.__yomitanFetch = async (url, init = {}, extra = {}) => {
      const reqInit = init || {};
      const method = reqInit.method || "GET";
      const cacheMode = reqInit.cache || "";
      const noCache =
        typeof extra.noCache === "boolean"
          ? extra.noCache
          : cacheMode === "no-store" || cacheMode === "no-cache" || cacheMode === "reload";
      const followRedirects =
        typeof extra.followRedirects === "boolean" ? extra.followRedirects : reqInit.redirect !== "manual";

      const res = await host.httpRequest(method, url, {
        headers: reqInit.headers,
        body: reqInit.body,
        signal: reqInit.signal,
        responseType: "arraybuffer",
        anon: extra.anon !== false,
        origin: extra.origin,
        noCache,
        followRedirects,
        timeout: extra.timeout,
        inactivityTimeout: extra.inactivityTimeout,
        maxResponseBytes: extra.maxResponseBytes,
        userAgent: extra.userAgent,
        onProgress: extra.onProgress,
      });

      const headers = new Headers();
      for (const [name, value] of res.headers || []) {
        try {
          headers.append(name, value);
        } catch {}
      }
      const isNullBody = res.status === 204 || res.status === 205 || res.status === 304;
      const body = isNullBody ? null : new Uint8Array(res.bytes || 0);
      const response = new Response(body, {
        status: res.status,
        statusText: res.statusText || "",
        headers,
      });
      if (res.url) {
        try {
          Object.defineProperty(response, "url", {value: res.url, configurable: true});
        } catch {}
      }
      return response;
    };
  }
  if (typeof host.readClipboardText === "function") {
    win.__yomitanReadClipboardText = () => host.readClipboardText();
  }
  if (typeof host.readClipboardImage === "function") {
    win.__yomitanReadClipboardImage = () => host.readClipboardImage();
  }
  return {chrome: chromeShim, unregister};
}

async function drawMediaDirectly(api, requests) {
  if (!Array.isArray(requests) || requests.length === 0) return;
  const mediaList = await api.getMedia(requests.map(({path, dictionary}) => ({path, dictionary})));
  for (let i = 0; i < requests.length; i++) {
    const req = requests[i];
    const media = mediaList[i];
    if (!media || !req.canvas) continue;
    try {
      const buffer = base64ToArrayBuffer(media.content);
      const blob = new Blob([buffer], {type: media.mediaType});
      const ctx = req.canvas.getContext("2d");
      if (!ctx) continue;
      if (media.mediaType === "image/svg+xml" && typeof Image !== "undefined") {
        const url = URL.createObjectURL(blob);
        try {
          const img = new Image();
          await new Promise((resolve, reject) => {
            img.onload = resolve;
            img.onerror = reject;
            img.src = url;
          });
          ctx.drawImage(img, 0, 0, req.canvas.width, req.canvas.height);
        } finally {
          URL.revokeObjectURL(url);
        }
      } else if (typeof createImageBitmap === "function") {
        const bitmap = await createImageBitmap(blob);
        try {
          ctx.drawImage(bitmap, 0, 0, req.canvas.width, req.canvas.height);
        } finally {
          bitmap.close();
        }
      }
    } catch (error) {
      console.error("[Yomitan] Failed to draw dictionary media:", req.path, error);
    }
  }
}

function createHybridCrossFrame(tabId, frameId, onInvoke) {
  const handlers = new Map();
  return {
    tabId,
    frameId,
    prepare() {},
    registerHandlers(list) {
      for (const [name, fn] of list) handlers.set(name, fn);
    },
    async invoke(targetFrameId, action, params) {
      if (typeof onInvoke === "function") {
        return await onInvoke(action, params, {tabId, targetFrameId});
      }
      return undefined;
    },
    async invokeTab(targetTabId, targetFrameId, action, params) {
      if (typeof onInvoke === "function") {
        return await onInvoke(action, params, {tabId: targetTabId, targetFrameId});
      }
      return undefined;
    },
    _handlers: handlers,
  };
}

export async function createHybridApplication(host, context) {
  const {tabId = 0, frameId = 0, onCrossFrameInvoke} = context;
  installChromeShim(host, context);
  await host.waitForBackendReady();

  const webExtension = new WebExtension();
  const api = new API(webExtension, null, null);
  api.drawMedia = (requests) => {
    void drawMediaDirectly(api, requests);
  };
  api.connectToDatabaseWorker = () => {};

  const crossFrame = createHybridCrossFrame(tabId, frameId, onCrossFrameInvoke);
  const application = new Application(api, crossFrame);
  application.prepare();
  return {application, api, crossFrame, webExtension};
}
