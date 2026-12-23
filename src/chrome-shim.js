import {Application} from "yomitan/js/application.js";
import {API} from "yomitan/js/comm/api.js";
import {base64ToArrayBuffer} from "yomitan/js/data/array-buffer-util.js";
import {WebExtension} from "yomitan/js/extension/web-extension.js";

const CHROME_BASE = "chrome://yomitan/content/";

/** @returns {import("../types/runtime.js").ChromeEvent} */
function createNoopEvent() {
  /** @type {Set<(...args: unknown[]) => unknown>} */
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

/**
 * @param {Window} [win]
 * @returns {import("./host/host.js").YomitanHost}
 */
export function resolveHost(win = window) {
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
    const services = window.Services;
    if (services?.wm) {
      const mainWin = services.wm.getMostRecentWindow("navigator:browser");
      if (mainWin?.Zotero?.Yomitan) return mainWin.Zotero.Yomitan;
    }
  } catch {}
  throw new Error("Yomitan host not found in Zotero window hierarchy");
}

/**
 * @param {import("../types/runtime.js").StorageRecord} store
 * @param {string | string[] | Record<string, unknown> | null | undefined} keys
 * @returns {import("../types/runtime.js").StorageRecord}
 */
function filterStorageKeys(store, keys) {
  if (keys === null || typeof keys === "undefined") {
    return {...store};
  }
  if (typeof keys === "string") {
    /** @type {import("../types/runtime.js").StorageRecord} */
    const out = {};
    if (Object.prototype.hasOwnProperty.call(store, keys)) out[keys] = store[keys];
    return out;
  }
  if (Array.isArray(keys)) {
    /** @type {import("../types/runtime.js").StorageRecord} */
    const out = {};
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k];
    }
    return out;
  }
  if (typeof keys === "object") {
    /** @type {import("../types/runtime.js").StorageRecord} */
    const out = {};
    for (const [k, def] of Object.entries(keys)) {
      out[k] = Object.prototype.hasOwnProperty.call(store, k) ? store[k] : def;
    }
    return out;
  }
  return {};
}

/** @param {unknown} error */
function reportStorageCallbackError(error) {
  console.error("[Yomitan] Storage callback failed", error);
}

/**
 * @param {import("../types/runtime.js").StorageLocalArea | import("../types/runtime.js").StorageSessionArea} area
 * @param {(error: Error | null) => void} setLastError
 * @returns {import("../types/runtime.js").ChromeStorageArea}
 */
function createStorageArea(area, setLastError) {
  /**
   * @template T
   * @param {Promise<T>} promise
   * @param {((value: T) => void) | undefined} cb
   * @param {T} failureValue
   */
  function finish(promise, cb, failureValue) {
    if (typeof cb === "function") {
      promise
        .then(
          (value) => {
            setLastError(null);
            cb(value);
          },
          (error) => {
            setLastError(error instanceof Error ? error : new Error(String(error)));
            try {
              cb(failureValue);
            } finally {
              setLastError(null);
            }
          },
        )
        .catch(reportStorageCallbackError);
    }
    return promise;
  }
  return {
    get(keys, cb) {
      return finish(
        Promise.resolve()
          .then(() => area.getAll())
          .then((store) => filterStorageKeys(store, keys)),
        cb,
        {},
      );
    },
    set(items, cb) {
      return finish(
        Promise.resolve().then(() => area.set(items)),
        cb,
        undefined,
      );
    },
    remove(keys, cb) {
      const list = Array.isArray(keys) ? keys : [keys];
      return finish(
        Promise.resolve().then(() => area.remove(list)),
        cb,
        undefined,
      );
    },
    clear(cb) {
      return finish(
        Promise.resolve().then(() => area.clear()),
        cb,
        undefined,
      );
    },
  };
}

/**
 * Forward uncaught window errors and unhandled rejections into the host's
 * sanitized diagnostics error ring buffer.
 *
 * @param {import("./host/host.js").YomitanHost} host
 * @param {Window} win
 * @param {string} source
 */
export function installWindowErrorCapture(host, win, source) {
  if (typeof win?.addEventListener !== "function" || typeof host?.recordError !== "function") {
    return () => {};
  }
  /** @param {ErrorEvent} event */
  const onError = (event) => {
    host.recordError(source, event.error || event.message || "Uncaught error");
  };
  /** @param {PromiseRejectionEvent} event */
  const onRejection = (event) => {
    host.recordError(source, event.reason || "Unhandled promise rejection");
  };
  win.addEventListener("error", onError);
  win.addEventListener("unhandledrejection", onRejection);
  const cleanup = () => {
    try {
      win.removeEventListener("error", onError);
      win.removeEventListener("unhandledrejection", onRejection);
    } catch {}
  };
  win.addEventListener("unload", cleanup, {once: true});
  return cleanup;
}

/**
 * @param {import("./host/host.js").YomitanHost} host
 * @param {import("../types/runtime.js").ChromeShimContext} context
 */
export function installChromeShim(host, context) {
  const {role, tabId = 0, frameId = 0, win = window} = context;
  /** @type {Error | null} */
  let lastError = null;
  /** @type {Set<import("../types/runtime.js").RuntimeMessageListener>} */
  const localListeners = new Set();

  const pluginId = host.pluginId || "yomitan@ilyankin.github.io";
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
    crossFrameHandlers: context.crossFrameHandlers,
    url: senderInfo.url,
  });

  const unregisterErrorCapture = installWindowErrorCapture(host, win, role);

  if (typeof win.addEventListener === "function") {
    win.addEventListener(
      "unload",
      () => {
        unregisterErrorCapture();
        unregister();
      },
      {once: true},
    );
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
      /** @param {unknown} path */
      getURL(path) {
        return CHROME_BASE + String(path ?? "").replace(/^\/+/, "");
      },
      getManifest() {
        return manifest;
      },
      /** @param {((info: {os: string, arch: string}) => void) | undefined} cb */
      getPlatformInfo(cb) {
        const info = host.platformInfo || {os: detectPlatformOs(), arch: "x86-64"};
        cb?.({os: info.os || detectPlatformOs(), arch: info.arch || "x86-64"});
      },
      onMessage: {
        /** @param {import("../types/runtime.js").RuntimeMessageListener} fn */
        addListener(fn) {
          localListeners.add(fn);
        },
        /** @param {import("../types/runtime.js").RuntimeMessageListener} fn */
        removeListener(fn) {
          localListeners.delete(fn);
        },
        /** @param {import("../types/runtime.js").RuntimeMessageListener} fn */
        hasListener(fn) {
          return localListeners.has(fn);
        },
      },
      /** @param {unknown} message @param {((response: unknown) => void) | undefined} [callback] */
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
      /** @param {(() => void) | undefined} [cb] */
      openOptionsPage(cb) {
        host.openSettings();
        cb?.();
      },
      connectNative() {
        throw new Error("Native messaging is not supported in Zotero");
      },
    },
    storage: {
      local: createStorageArea(host.storageLocal, (error) => {
        lastError = error;
      }),
      session: createStorageArea(host.storageSession, (error) => {
        lastError = error;
      }),
    },
    permissions: {
      /** @param {((perms: {permissions: string[], origins: string[]}) => void) | undefined} [cb] */
      getAll(cb) {
        cb?.({permissions: [], origins: ["<all_urls>"]});
      },
      /** @param {unknown} _perms @param {((granted: boolean) => void) | undefined} [cb] */
      contains(_perms, cb) {
        cb?.(true);
      },
      /** @param {unknown} _perms @param {((granted: boolean) => void) | undefined} [cb] */
      request(_perms, cb) {
        cb?.(true);
      },
      /** @param {unknown} _perms @param {((removed: boolean) => void) | undefined} [cb] */
      remove(_perms, cb) {
        cb?.(false);
      },
      onAdded: createNoopEvent(),
      onRemoved: createNoopEvent(),
    },
    tabs: {
      /** @param {unknown} _queryInfo @param {((tabs: import("../types/runtime.js").VirtualTab[]) => void) | undefined} [cb] */
      query(_queryInfo, cb) {
        cb?.(host.getVirtualTabs());
      },
      /** @param {((tab: {id: number, url: string}) => void) | undefined} [cb] */
      getCurrent(cb) {
        cb?.({id: tabId, url: senderInfo.url});
      },
      /** @param {number} id @param {((tab: {id: number, url: string}) => void) | undefined} [cb] */
      get(id, cb) {
        cb?.({id, url: senderInfo.url});
      },
      /** @param {number} _id @param {((zoom: number) => void) | undefined} [cb] */
      getZoom(_id, cb) {
        cb?.(1);
      },
      /**
       * @param {number | null | undefined} _windowId
       * @param {{format?: string, quality?: number} | ((dataUrl: string | undefined) => void) | undefined} [optionsOrCb]
       * @param {((dataUrl: string | undefined) => void) | undefined} [maybeCb]
       */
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
      /**
       * @param {number} targetTabId
       * @param {{action?: string, [key: string]: unknown}} message
       * @param {{frameId?: number} | ((response: unknown) => void) | undefined} [optionsOrCb]
       * @param {((response: unknown) => void) | undefined} [maybeCb]
       */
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
      /** @param {{url?: string} | null | undefined} props @param {((tab: {id: number, url: string}) => void) | undefined} [cb] */
      create(props, cb) {
        const url = props?.url ?? "";
        if (url.includes("settings.html")) {
          const hashIndex = url.indexOf("#");
          host.openSettings(hashIndex >= 0 ? url.slice(hashIndex) : "");
        } else if (url.includes("search.html")) {
          const qIndex = url.indexOf("?");
          const query = qIndex >= 0 ? new URLSearchParams(url.slice(qIndex)).get("query") || "" : "";
          host.openSearch?.(query);
        } else if (url.includes("info.html")) {
          host.openInfo?.();
        } else if (/^https?:\/\//i.test(url)) {
          host.openExternalUrl(url);
        }
        // Intentionally ignore welcome.html / search popup tabs during background startup.
        cb?.({id: 0, url});
      },
      /** @param {number} _id @param {unknown} _props @param {((tab: Record<string, unknown>) => void) | undefined} [cb] */
      update(_id, _props, cb) {
        cb?.({});
      },
      /** @param {number} _id @param {(() => void) | undefined} [cb] */
      remove(_id, cb) {
        cb?.();
      },
      onZoomChange: createNoopEvent(),
    },
    windows: {
      /**
       * @param {number} _id
       * @param {unknown} [_opts]
       * @param {((winInfo: {id: number, focused: boolean}) => void) | undefined} [cb]
       */
      get(_id, _opts, cb) {
        const fn = typeof _opts === "function" ? _opts : cb;
        fn?.({id: 1, focused: true});
      },
      /** @param {unknown} _props @param {((winInfo: {id: number}) => void) | undefined} [cb] */
      create(_props, cb) {
        cb?.({id: 1});
      },
      /** @param {number} _id @param {unknown} _props @param {((winInfo: {id: number}) => void) | undefined} [cb] */
      update(_id, _props, cb) {
        cb?.({id: 1});
      },
    },
    commands: {
      /** @param {((commands: unknown[]) => void) | undefined} [cb] */
      getAll(cb) {
        cb?.([]);
      },
      onCommand: createNoopEvent(),
    },
    action: {
      /** @param {unknown} _d @param {(() => void) | undefined} [cb] */
      setTitle(_d, cb) {
        cb?.();
      },
      /** @param {unknown} _d @param {(() => void) | undefined} [cb] */
      setBadgeText(_d, cb) {
        cb?.();
      },
      /** @param {unknown} _d @param {(() => void) | undefined} [cb] */
      setBadgeBackgroundColor(_d, cb) {
        cb?.();
      },
    },
    browserAction: {
      /** @param {unknown} _d @param {(() => void) | undefined} [cb] */
      setTitle(_d, cb) {
        cb?.();
      },
      /** @param {unknown} _d @param {(() => void) | undefined} [cb] */
      setBadgeText(_d, cb) {
        cb?.();
      },
      /** @param {unknown} _d @param {(() => void) | undefined} [cb] */
      setBadgeBackgroundColor(_d, cb) {
        cb?.();
      },
    },
    contextMenus: {
      /** @param {unknown} _props @param {(() => void) | undefined} [cb] */
      create(_props, cb) {
        cb?.();
      },
      /** @param {unknown} _id @param {(() => void) | undefined} [cb] */
      remove(_id, cb) {
        cb?.();
      },
      onClicked: createNoopEvent(),
    },
    declarativeNetRequest: {
      /** @param {((rules: unknown[]) => void) | undefined} [cb] */
      getDynamicRules(cb) {
        cb?.([]);
      },
      /** @param {((rules: unknown[]) => void) | undefined} [cb] */
      getSessionRules(cb) {
        cb?.([]);
      },
      /** @param {unknown} _opts @param {(() => void) | undefined} [cb] */
      updateDynamicRules(_opts, cb) {
        cb?.();
      },
      /** @param {unknown} _opts @param {(() => void) | undefined} [cb] */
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
      /** @param {((allowed: boolean) => void) | undefined} [cb] */
      isAllowedIncognitoAccess(cb) {
        cb?.(true);
      },
      /** @param {((allowed: boolean) => void) | undefined} [cb] */
      isAllowedFileSchemeAccess(cb) {
        cb?.(true);
      },
    },
  };

  const shimTarget =
    role === "reader" && typeof globalThis !== "undefined"
      ? /** @type {Window} */ (/** @type {unknown} */ (globalThis))
      : win;
  shimTarget.chrome = chromeShim;
  shimTarget.browser = chromeShim;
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
        headers: /** @type {import("../types/runtime.js").HttpHeadersInput} */ (reqInit.headers),
        body: /** @type {import("../types/runtime.js").HttpRequestOptions["body"]} */ (reqInit.body),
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
      const body = isNullBody ? null : res.bytes ? new Uint8Array(res.bytes) : new Uint8Array(0);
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

/**
 * @param {API} api
 * @param {import("yomitan/js/comm/api.js").MediaDrawRequest[]} requests
 */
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

/**
 * @param {import("./host/host.js").YomitanHost | null | undefined} host
 * @param {number} tabId
 * @param {number} frameId
 * @param {Map<string, (params: unknown) => unknown>} handlers
 * @param {import("../types/runtime.js").ChromeShimContext["onCrossFrameInvoke"]} onInvoke
 * @returns {import("../types/runtime.js").HybridCrossFrame}
 */
function createHybridCrossFrame(host, tabId, frameId, handlers, onInvoke) {
  return {
    tabId,
    frameId,
    prepare() {},
    registerHandlers(list) {
      for (const [name, fn] of list) handlers.set(name, fn);
    },
    async invoke(targetFrameId, action, params) {
      if (typeof onInvoke === "function") {
        const result = await onInvoke(action, params, {tabId, targetFrameId});
        if (result !== undefined) return result;
      }
      if (typeof host?.invokeCrossFrame === "function") {
        return await host.invokeCrossFrame(tabId, targetFrameId, action, params);
      }
      return undefined;
    },
    async invokeTab(targetTabId, targetFrameId, action, params) {
      if (typeof onInvoke === "function") {
        const result = await onInvoke(action, params, {tabId: targetTabId, targetFrameId});
        if (result !== undefined) return result;
      }
      if (typeof host?.invokeCrossFrame === "function") {
        return await host.invokeCrossFrame(targetTabId, targetFrameId, action, params);
      }
      return undefined;
    },
    _handlers: handlers,
  };
}

/**
 * @param {import("./host/host.js").YomitanHost} host
 * @param {import("../types/runtime.js").ChromeShimContext} context
 */
function buildHybridApplication(host, context) {
  const {tabId = 0, frameId = 0, crossFrameHandlers = new Map(), onCrossFrameInvoke} = context;
  const webExtension = new WebExtension();
  const api = new API(webExtension, null, null);
  api.drawMedia = (requests) => {
    void drawMediaDirectly(api, requests);
  };
  api.connectToDatabaseWorker = () => {};

  const crossFrame = createHybridCrossFrame(host, tabId, frameId, crossFrameHandlers, onCrossFrameInvoke);
  const application = new Application(api, crossFrame);
  application.prepare();
  return {application, api, crossFrame, webExtension};
}

/**
 * Synchronous variant for reader sandboxes when the backend is already prepared,
 * avoiding cross-compartment Promise awaits during document load.
 *
 * @param {import("./host/host.js").YomitanHost} host
 * @param {import("../types/runtime.js").ChromeShimContext} context
 */
export function createHybridApplicationSync(host, context) {
  const crossFrameHandlers = context.crossFrameHandlers ?? new Map();
  const enrichedContext = {...context, crossFrameHandlers};
  installChromeShim(host, enrichedContext);
  return buildHybridApplication(host, enrichedContext);
}

/**
 * @param {import("./host/host.js").YomitanHost} host
 * @param {import("../types/runtime.js").ChromeShimContext} context
 */
export async function createHybridApplication(host, context) {
  const crossFrameHandlers = context.crossFrameHandlers ?? new Map();
  const enrichedContext = {...context, crossFrameHandlers};
  installChromeShim(host, enrichedContext);
  await host.waitForBackendReady();
  return buildHybridApplication(host, enrichedContext);
}
