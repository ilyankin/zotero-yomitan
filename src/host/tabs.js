import {isWindowAlive} from "./platform.js";

/**
 * @typedef {{
 *   getMainWindow?: () => Window | null,
 *   getMainWindows?: () => Window[],
 * }} ZoteroWindowsDeps
 */

/** @returns {ZoteroWindowsDeps | null} */
function defaultZotero() {
  return typeof Zotero !== "undefined" ? /** @type {ZoteroWindowsDeps} */ (/** @type {unknown} */ (Zotero)) : null;
}

/**
 * Check whether a tab with the given ID exists in a Zotero window's tab strip.
 * Prefers Zotero 10's public `getTabInfo` and falls back to `_tabs` on Zotero 7-9.
 *
 * @param {NonNullable<Window["Zotero_Tabs"]> | null | undefined} tabs
 * @param {string} tabId
 * @returns {boolean}
 */
export function hasPluginTab(tabs, tabId) {
  if (!tabs || !tabId) return false;
  try {
    if (typeof tabs.getTabInfo === "function") {
      const info = /** @type {{id?: string} | null | undefined} */ (tabs.getTabInfo(tabId));
      return Boolean(info && info.id === tabId);
    }
  } catch {}
  try {
    return Boolean(tabs._tabs?.some?.((t) => t.id === tabId));
  } catch {
    return false;
  }
}

/**
 * Find the main window currently hosting a plugin tab across all open Zotero main windows.
 *
 * @param {string} tabId
 * @param {ZoteroWindowsDeps | null} [zotero]
 * @returns {Window | null}
 */
export function findWindowWithTab(tabId, zotero = defaultZotero()) {
  for (const win of zotero?.getMainWindows?.() || []) {
    if (isWindowAlive(win) && hasPluginTab(win.Zotero_Tabs, tabId)) {
      return win;
    }
  }
  const primary = zotero?.getMainWindow?.();
  if (isWindowAlive(primary) && hasPluginTab(primary.Zotero_Tabs, tabId)) {
    return primary;
  }
  return null;
}

/**
 * Open a plugin tab in Zotero (or select and focus it if already open in any main window),
 * falling back to `openDialog` when `Zotero_Tabs.add` is unavailable.
 *
 * @param {{
 *   tabId: string,
 *   tabType: string,
 *   iframeId: string,
 *   title: string,
 *   url: string,
 *   hash?: string,
 *   dialogName: string,
 *   dialogFeatures: string,
 *   zotero?: ZoteroWindowsDeps | null,
 * }} options
 * @returns {boolean}
 */
export function openOrSelectPluginTab({
  tabId,
  tabType,
  iframeId,
  title,
  url,
  hash = "",
  dialogName,
  dialogFeatures,
  zotero = defaultZotero(),
}) {
  const existingWin = findWindowWithTab(tabId, zotero);
  if (existingWin?.Zotero_Tabs && typeof existingWin.Zotero_Tabs.select === "function") {
    existingWin.Zotero_Tabs.select(tabId);
    try {
      existingWin.focus?.();
    } catch {}
    if (hash) {
      const frame = /** @type {XULIFrameElement | null} */ (existingWin.document.getElementById(iframeId));
      if (frame?.contentWindow) {
        try {
          if (frame.contentWindow.location.hash === hash) {
            frame.contentWindow.__yomitanSettings?.openModalForHash?.(hash);
          } else {
            frame.contentWindow.location.hash = hash;
          }
        } catch {}
      }
    }
    return true;
  }

  const mainWindow = zotero?.getMainWindow?.();
  if (!isWindowAlive(mainWindow)) return false;
  const fullUrl = url + (hash || "");
  const tabs = mainWindow.Zotero_Tabs;

  if (tabs && typeof tabs.add === "function") {
    const added = tabs.add({
      id: tabId,
      type: tabType,
      title,
      data: {},
      select: true,
    });
    const container = added?.container;
    if (container) {
      const frame = mainWindow.document.createXULElement("iframe");
      frame.id = iframeId;
      frame.setAttribute("flex", "1");
      frame.style.cssText = "width:100%;height:100%;border:none;display:block;";
      frame.setAttribute("src", fullUrl);
      container.replaceChildren(frame);
      return true;
    }
  }

  mainWindow.openDialog?.(fullUrl, dialogName, dialogFeatures);
  return true;
}

/**
 * Close all listed plugin tabs across every open Zotero main window.
 *
 * @param {string[]} tabIds
 * @param {ZoteroWindowsDeps | null} [zotero]
 */
export function closePluginTabsInAllWindows(tabIds, zotero = defaultZotero()) {
  for (const win of zotero?.getMainWindows?.() || []) {
    if (!isWindowAlive(win)) continue;
    const tabs = win.Zotero_Tabs;
    if (!tabs || typeof tabs.close !== "function") continue;
    for (const tabId of tabIds) {
      if (hasPluginTab(tabs, tabId)) {
        try {
          tabs.close(tabId);
        } catch {}
      }
    }
  }
}
