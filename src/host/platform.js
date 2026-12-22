/**
 * Canonicalize a Gecko cross-compartment wrapper to its unwaived Xray view so
 * WeakMap/WeakSet keys and Xray expandos stay consistent whether a reference
 * came from DOM traversal or Zotero's wrappedJSObject reader internals.
 *
 * @template T
 * @param {T} obj
 * @returns {T}
 */
export function unwaiveXrays(obj) {
  if (!obj || (typeof obj !== "object" && typeof obj !== "function")) return obj;
  try {
    if (typeof Components !== "undefined" && typeof Components.utils?.unwaiveXrays === "function") {
      return /** @type {T} */ (Components.utils.unwaiveXrays(obj));
    }
  } catch {}
  return obj;
}

/** @param {unknown} obj */
export function isDeadObject(obj) {
  if (!obj) return true;
  try {
    return Boolean(typeof Components !== "undefined" && Components.utils?.isDeadWrapper?.(/** @type {object} */ (obj)));
  } catch {
    return true;
  }
}

/**
 * @param {unknown} win
 * @returns {win is Window}
 */
export function isWindowAlive(win) {
  if (!win || isDeadObject(win)) return false;
  try {
    return !(/** @type {Window} */ (win).closed);
  } catch {
    return false;
  }
}

/**
 * @param {Document | Window | null | undefined} docOrWin
 * @param {{getMainWindow?: () => Window | null} | null} [zotero]
 * @returns {Window | null}
 */
export function getTopChromeWindow(docOrWin, zotero = typeof Zotero !== "undefined" ? Zotero : null) {
  try {
    const win = docOrWin && "defaultView" in docOrWin ? docOrWin.defaultView : docOrWin;
    if (isWindowAlive(win)) {
      const top = win.browsingContext?.topChromeWindow;
      if (isWindowAlive(top)) return top;
      if (win.Zotero_Tabs || win.document?.documentElement?.localName === "window") {
        return win;
      }
    }
  } catch {}
  const main = zotero?.getMainWindow?.();
  return isWindowAlive(main) ? main : null;
}

/**
 * @param {{appinfo?: {OS?: string, XPCOMABI?: string}} | null} [services]
 * @returns {import("../../types/runtime.js").PlatformInfo}
 */
export function detectPlatformInfo(services = typeof Services !== "undefined" ? Services : null) {
  /** @type {import("../../types/runtime.js").PlatformInfo["os"]} */
  let os = "mac";
  /** @type {import("../../types/runtime.js").PlatformInfo["arch"]} */
  let arch = "x86-64";
  try {
    const rawOs = String(services?.appinfo?.OS || "");
    if (/Darwin/i.test(rawOs)) os = "mac";
    else if (/WINNT/i.test(rawOs)) os = "win";
    else if (/Linux/i.test(rawOs)) os = "linux";

    const abi = String(services?.appinfo?.XPCOMABI || "");
    if (/aarch64|arm64/i.test(abi)) arch = "arm64";
    else if (/x86_64|amd64/i.test(abi)) arch = "x86-64";
    else if (/x86|i[3-6]86/i.test(abi)) arch = "x86-32";
    else if (/arm/i.test(abi)) arch = "arm";
  } catch {}
  return {os, arch};
}
