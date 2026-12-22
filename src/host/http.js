import {
  ALLOWED_HTTP_METHODS,
  DEFAULT_MAX_HTTP_RESPONSE_BYTES,
  getRedirectBlockReason,
  parseResponseHeaders,
  sanitizeRequestHeaders,
} from "../core/http-policy.js";

/**
 * @param {string} method
 * @param {string} url
 * @param {import("../../types/runtime.js").HttpRequestOptions} options
 * @param {{resolveUserAgent: (mode: string, targetUrl: string) => string | null, logError?: (error: unknown) => void}} deps
 * @returns {Promise<import("../../types/runtime.js").HttpResponse>}
 */
export async function performHttpRequest(
  method,
  url,
  options = {},
  {
    resolveUserAgent,
    logError = (error) => {
      if (typeof Zotero !== "undefined") Zotero.logError(error);
    },
  },
) {
  const normalizedMethod = String(method || "GET")
    .trim()
    .toUpperCase();
  if (!ALLOWED_HTTP_METHODS.has(normalizedMethod)) {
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

  const {headers: cleanHeaders, customOrigin} = sanitizeRequestHeaders(options.headers, options.origin);

  /** @type {string | Uint8Array | undefined} */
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
      normalizedBody = new Uint8Array(/** @type {ArrayBuffer} */ (options.body)).slice();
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
  const initialUserAgent = resolveUserAgent(userAgentMode, parsedUrl.href);
  if (initialUserAgent) {
    cleanHeaders["User-Agent"] = initialUserAgent;
  }
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  /** @type {(() => void) | null} */
  let cancelFn = null;
  /** @type {Error | null} */
  let sizeExceededError = null;
  /** @type {Error | null} */
  let redirectBlockedError = null;
  let inactivityTimedOut = false;
  /** @type {nsITimer | null} */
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

  /** @type {Record<string, unknown>} */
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
    /** @param {XMLHttpRequest & {channel?: nsIChannel}} xmlhttp */
    requestObserver: (xmlhttp) => {
      try {
        if (anon && xmlhttp.channel) {
          xmlhttp.channel.loadFlags |= Components.interfaces.nsIRequest.LOAD_ANONYMOUS ?? 16384;
        }
        if (customOrigin && xmlhttp.channel) {
          const httpChannel = xmlhttp.channel.QueryInterface?.(Components.interfaces.nsIHttpChannel);
          httpChannel?.setRequestHeader("Origin", customOrigin, false);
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
            Components.interfaces.nsITimer.TYPE_ONE_SHOT ?? 0,
          );
        };
        resetInactivityTimer();
        xmlhttp.addEventListener("loadend", clearInactivityTimer, {once: true});
        /** @param {number} observedBytes */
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
        logError(err);
      }
    },
    /** @param {() => void} cancel */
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
      /**
       * @param {nsIChannel} oldChannel
       * @param {nsIChannel} newChannel
       * @param {number} _flags
       * @param {{onRedirectVerifyCallback(result: number): void}} callback
       */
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
            newChannel.loadFlags |= Components.interfaces.nsIRequest.LOAD_ANONYMOUS ?? 16384;
          }
          if (newChannel && newSpec) {
            const httpChannel = newChannel.QueryInterface?.(Components.interfaces.nsIHttpChannel);
            if (httpChannel && customOrigin) {
              const targetOrigin = new URL(newSpec).origin;
              httpChannel.setRequestHeader("Origin", targetOrigin, false);
            }
            const redirectUa = resolveUserAgent(userAgentMode, newSpec);
            if (httpChannel && redirectUa) {
              httpChannel.setRequestHeader("User-Agent", redirectUa, false);
            }
          }
        } catch {}
        callback.onRedirectVerifyCallback(Components.results.NS_OK);
      },
    };
  }

  /** @type {XMLHttpRequest & {channel?: nsIChannel | null}} */
  let xhr;
  try {
    xhr = await Zotero.HTTP.request(normalizedMethod, parsedUrl.href, /** @type {any} */ (requestOptions));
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
      const errMessage =
        err && typeof err === "object" && "message" in err && typeof err.message === "string" ? err.message : "";
      const message = errMessage || `Request timed out after ${timeout} ms`;
      const timeoutErr = new Error(message);
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }
    const errMessage =
      err && typeof err === "object" && "message" in err && typeof err.message === "string" ? err.message : "";
    throw err instanceof Error ? err : new Error(errMessage || String(err));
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

  /** @type {Array<[string, string]>} */
  let responseHeaders = [];
  if (typeof xhr.getAllResponseHeaders === "function") {
    responseHeaders = parseResponseHeaders(xhr.getAllResponseHeaders());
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

  /** @type {import("../../types/runtime.js").HttpResponse} */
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
