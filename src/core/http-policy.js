export const ALLOWED_HTTP_METHODS = new Set(["GET", "POST", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]);

export const FORBIDDEN_REQUEST_HEADERS = new Set([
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

export const DEFAULT_MAX_HTTP_RESPONSE_BYTES = 25 * 1024 * 1024;
const WIKIMEDIA_USER_AGENT_HOST_RE = /(^|\.)(wikimedia|wiktionary|wikipedia|lingualibre)\.org$/i;
export const DEFAULT_HOMEPAGE_URL = "https://github.com/ilyankin/zotero-yomitan";

/** @param {unknown} hostname */
export function isLoopbackHost(hostname) {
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

/** @param {unknown} oldUrl @param {unknown} newUrl */
export function getRedirectBlockReason(oldUrl, newUrl) {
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

/**
 * @param {{pluginVersion?: string, homepageUrl?: string, zoteroVersion?: string}} [options]
 */
export function buildAppUserAgent({
  pluginVersion = "0.2.0",
  homepageUrl = DEFAULT_HOMEPAGE_URL,
  zoteroVersion = "",
} = {}) {
  // Avoid the literal "Zotero/" substring so Zotero.VersionHeader's
  // http-on-modify-request hook does not splice "Firefox/<ver> " mid-token.
  const zoteroVer = zoteroVersion ? `Zotero ${zoteroVersion}` : "Zotero";
  const infoParts = [];
  if (homepageUrl && /^https?:\/\//i.test(homepageUrl)) {
    infoParts.push(`+${homepageUrl}`);
  }
  infoParts.push(zoteroVer);
  return `ZoteroYomitan/${pluginVersion} (${infoParts.join("; ")})`;
}

/** @param {string} mode @param {unknown} url @param {string} appUserAgent */
export function resolveHttpUserAgent(mode, url, appUserAgent) {
  if (mode === "app") return appUserAgent;
  if (mode === "auto") {
    try {
      const hostname = new URL(String(url)).hostname;
      if (WIKIMEDIA_USER_AGENT_HOST_RE.test(hostname)) {
        return appUserAgent;
      }
    } catch {}
  }
  return null;
}

/**
 * @param {import("../../types/runtime.js").HttpHeadersInput} rawHeaders
 * @param {string | null} [initialOrigin]
 * @returns {{headers: Record<string, string>, customOrigin: string | null}}
 */
export function sanitizeRequestHeaders(rawHeaders, initialOrigin = null) {
  /** @type {Record<string, string>} */
  const headers = {};
  let customOrigin = null;
  if (initialOrigin) {
    const originStr = String(initialOrigin).trim();
    if (originStr && !/[\r\n]/.test(originStr)) {
      customOrigin = originStr;
    }
  }
  if (!rawHeaders) return {headers, customOrigin};

  const entries = Array.isArray(rawHeaders)
    ? rawHeaders
    : typeof rawHeaders.entries === "function"
      ? [...rawHeaders.entries()]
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
    headers[key] = val;
  }
  return {headers, customOrigin};
}

/**
 * @param {unknown} raw
 * @returns {Array<[string, string]>}
 */
export function parseResponseHeaders(raw) {
  /** @type {Array<[string, string]>} */
  const headers = [];
  for (const line of String(raw || "").split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (name) headers.push([name, value]);
  }
  return headers;
}
