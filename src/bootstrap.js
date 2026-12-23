import {normalizeLookupText} from "./core/text-normalization.js";
import {
  BG_FRAME_ID,
  CHROME_BASE,
  CHROME_PACKAGE,
  FTL_FILE,
  L10N_FALLBACKS,
  MENU_DIAGNOSTICS_ID,
  MENU_HELP_SEP_ID,
  MENU_INFO_ID,
  MENU_LOOKUP_ID,
  MENU_ROOT_ID,
  MENU_SEARCH_ID,
  MENU_SETTINGS_ID,
  MENU_TOOLS_SEP_ID,
  PLUGIN_ID,
  POPUP_PANEL_ID,
  UI_PREFS,
} from "./host/constants.js";
import {YomitanHost} from "./host/host.js";
import {getTopChromeWindow, isDeadObject, isWindowAlive} from "./host/platform.js";
import {
  clearReaderButtons,
  getOpenReaders,
  restoreReaderToolbar,
  getReaderHostWindow,
  getReaderRootWindow,
  getSelectionAnchorRect,
  registerReaderEventListener,
  unregisterReaderEventListener,
} from "./reader/reader-adapter.js";

/** @type {ReturnType<amIAddonManagerStartup["registerChrome"]> | null} */
let chromeHandle = null;
/** @type {YomitanHost | null} */
let host = null;
/** @type {Array<{type: string, handler: (event: any) => void}>} */
const readerEventHandlers = [];
/** @type {string | null} */
let notifierID = null;
/** @type {string | null} */
let prefPaneID = null;
/** @type {string[]} */
const registeredMenuIDs = [];
let useMenuManager = false;

export function install() {}

/**
 * Clear Zotero UI integration preferences on add-on uninstall while preserving user dictionaries and profile storage.
 * @param {unknown} _data
 * @param {number} [reason]
 */
export function uninstall(_data, reason) {
  if (typeof ADDON_UNINSTALL !== "undefined" && reason !== undefined && reason !== ADDON_UNINSTALL) {
    return;
  }
  for (const key of Object.values(UI_PREFS)) {
    try {
      Zotero.Prefs?.clear?.(key, true);
    } catch {}
  }
}

/**
 * @param {import("../types/runtime.js").ZoteroReaderLike | null | undefined} reader
 * @param {Document | null | undefined} doc
 * @param {string} text
 */
function lookupReaderText(reader, doc, text) {
  if (!host) return;
  const normalized = normalizeLookupText(text);
  if (!normalized) return;
  const hostWindow = getReaderHostWindow(reader, doc);
  if (!isWindowAlive(hostWindow)) return;
  const anchor = getSelectionAnchorRect(reader, doc);
  const meta = host.getReaderMetadata(reader, reader?.type || "reader", doc?.title || "");
  const sentence = host.getActiveSelectionSentence(reader);
  void host.lookupTextInPopup(hostWindow, normalized, anchor, {
    optionsContext: {depth: 0, url: meta.url},
    documentTitle: meta.documentTitle,
    ...(sentence ? {sentence} : {}),
  });
}

function registerReaderHooks() {
  if (readerEventHandlers.length > 0) return;

  /**
   * @param {string} type
   * @param {(event: any) => void} fn
   */
  const addListener = (type, fn) => {
    /** @param {any} event */
    const handler = (event) => {
      if (!host) return;
      fn(event);
    };
    if (registerReaderEventListener(type, handler, PLUGIN_ID)) {
      readerEventHandlers.push({type, handler});
    }
  };

  // 1. Add a native "Yomitan" lookup button to PDF/EPUB/snapshot text selection popup.
  addListener("renderTextSelectionPopup", (event) => {
    if (!host) return;
    const {reader, doc, params, append} = event;
    host.attachToReader(reader);
    if (!host.getUiPref("showSelectionButton")) return;
    const selectedText = (params?.annotation?.text || params?.text || "").trim();
    if (!selectedText) return;

    const btn = doc.createElement("button");
    btn.className = "toolbar-button yomitan-selection-lookup-button";
    btn.type = "button";
    btn.title = host.l10n("yomitan-reader-lookup-button");
    btn.setAttribute("aria-label", host.l10n("yomitan-reader-lookup-tooltip"));
    btn.style.cssText =
      "display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; cursor: pointer; flex-shrink: 0;";
    btn.append(createYomitanIconElement(doc));
    btn.addEventListener("click", (/** @type {MouseEvent} */ e) => {
      e.preventDefault();
      e.stopPropagation();
      lookupReaderText(reader, doc, selectedText);
    });
    append(btn);
  });

  // 2. Add "Look up in Yomitan" to reader context menu when text is selected and enabled in settings.
  addListener("createViewContextMenu", (event) => {
    if (!host) return;
    const {reader, append} = event;
    host.attachToReader(reader);
    if (!host.getUiPref("showContextMenu") || !host.isContextMenuEnabled(reader?.type || "reader")) return;
    // Zotero passes only the click position and overlay here, so read the selection from the reader.
    const selectedText = host.getActiveSelectionText(reader).trim();
    if (!selectedText) return;
    append({
      label: host.l10n("yomitan-reader-lookup"),
      onCommand: () => lookupReaderText(reader, getReaderRootWindow(reader)?.document, selectedText),
    });
  });

  // 3. Add "Look up in Yomitan" to right-click menu on existing annotations (viewer & sidebar).
  addListener("createAnnotationContextMenu", (event) => {
    if (!host) return;
    const {reader, params, append} = event;
    host.attachToReader(reader);
    if (!host.getUiPref("showContextMenu") || !host.isContextMenuEnabled(reader?.type || "reader")) return;
    // params.ids holds annotation keys, which are unique only within the attachment's library.
    let annotationText = "";
    try {
      const attachment = Zotero.Items.get(reader?.itemID);
      const annotation = attachment && Zotero.Items.getByLibraryAndKey(attachment.libraryID, params?.ids?.[0]);
      annotationText = (annotation && annotation.annotationText?.trim()) || "";
    } catch (error) {
      host.logError("annotation-menu", error);
    }
    if (!annotationText) return;
    append({
      label: host.l10n("yomitan-reader-lookup"),
      onCommand: () => lookupReaderText(reader, getReaderRootWindow(reader)?.document, annotationText),
    });
  });

  // 4. Add a compact icon button in reader toolbar and attach scanner as soon as a reader renders.
  addListener("renderToolbar", (event) => {
    if (!host) return;
    const {reader, doc, append} = event;
    host.attachToReader(reader);
    if (!host.getUiPref("showToolbarButton")) return;
    append(createToolbarButton(doc));
  });
  syncReaderToolbars();
}

function syncReaderToolbars() {
  const show = host?.getUiPref("showToolbarButton") !== false;
  for (const reader of getOpenReaders()) {
    if (show) {
      restoreReaderToolbar(reader, createToolbarButton);
    } else {
      const doc = getReaderRootWindow(reader)?.document;
      for (const btn of doc?.querySelectorAll(".yomitan-toolbar-button") || []) {
        btn.remove();
      }
    }
  }
}

/** @param {Document} doc */
function createYomitanIconElement(doc) {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "width: 16px; height: 16px; display: block; pointer-events: none; flex-shrink: 0;";

  const defs = doc.createElementNS(SVG_NS, "defs");
  const grad = doc.createElementNS(SVG_NS, "linearGradient");
  grad.setAttribute("id", "yomitan-icon-grad");
  grad.setAttribute("x1", "11.876");
  grad.setAttribute("x2", "4.014");
  grad.setAttribute("y1", "4.073");
  grad.setAttribute("y2", "11.935");
  grad.setAttribute("gradientUnits", "userSpaceOnUse");

  const stop1 = doc.createElementNS(SVG_NS, "stop");
  stop1.setAttribute("offset", "0");
  stop1.setAttribute("stop-color", "#bc00ff");
  const stop2 = doc.createElementNS(SVG_NS, "stop");
  stop2.setAttribute("offset", "1");
  stop2.setAttribute("stop-color", "#00b9fe");
  grad.append(stop1, stop2);
  defs.append(grad);

  const rect = doc.createElementNS(SVG_NS, "rect");
  rect.setAttribute("width", "16");
  rect.setAttribute("height", "16");
  rect.setAttribute("rx", "1.625");
  rect.setAttribute("ry", "1.625");
  rect.setAttribute("fill", "url(#yomitan-icon-grad)");

  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M2 2v2h3v3H2v2h3v3H2v2h5V2Zm7 0v2h5V2Zm0 5v2h5V7Zm0 5v2h5v-2z");
  path.setAttribute("shape-rendering", "crispEdges");
  path.setAttribute("fill", "#fff");

  svg.append(defs, rect, path);
  return svg;
}

/** @param {Document} doc */
function createToolbarButton(doc) {
  const btn = doc.createElement("button");
  btn.className = "toolbar-button yomitan-toolbar-button";
  btn.type = "button";
  const label = host?.l10n("yomitan-reader-toolbar-tooltip") || L10N_FALLBACKS["yomitan-reader-toolbar-tooltip"];
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.style.cssText =
    "display: inline-flex; align-items: center; justify-content: center; width: 28px; min-width: 28px; padding: 0; cursor: pointer; flex-shrink: 0;";
  btn.append(createYomitanIconElement(doc));
  btn.addEventListener("click", () => {
    void host?.toggleActionPopup?.(btn);
  });
  return btn;
}

function registerMenus() {
  if (!Zotero.MenuManager?.registerMenu) return;
  const menuIcon = CHROME_BASE + "images/icon48.png";
  try {
    const toolsId = Zotero.MenuManager.registerMenu({
      menuID: "yomitan-tools-menu",
      pluginID: PLUGIN_ID,
      target: "main/menubar/tools",
      menus: [
        {menuType: "separator"},
        {
          menuType: "submenu",
          l10nID: "yomitan-menu-root",
          icon: menuIcon,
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
                const target = event?.target;
                const targetDoc =
                  target && typeof target === "object" && "ownerDocument" in target
                    ? /** @type {{ownerDocument?: Document | null}} */ (target).ownerDocument
                    : null;
                const win = getTopChromeWindow(targetDoc?.defaultView ?? null);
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
            {
              menuType: "menuitem",
              l10nID: "yomitan-menu-search",
              onShowing: (_event, context) => context.setVisible(host?.getUiPref("showSearchMenu") !== false),
              onCommand: () => host?.openSearch?.(),
            },
            {menuType: "separator"},
            {
              menuType: "menuitem",
              l10nID: "yomitan-menu-info",
              onCommand: () => host?.openInfo?.(),
            },
            {
              menuType: "menuitem",
              l10nID: "yomitan-menu-tools-diagnostics",
              onCommand: () => host?.openDiagnostics(),
            },
          ],
        },
      ],
    });
    const helpId = Zotero.MenuManager.registerMenu({
      menuID: "yomitan-help-menu",
      pluginID: PLUGIN_ID,
      target: "main/menubar/help",
      menus: [
        {menuType: "separator"},
        {
          menuType: "menuitem",
          l10nID: "yomitan-menu-diagnostics",
          icon: menuIcon,
          onCommand: () => host?.openDiagnostics(),
        },
      ],
    });
    if (toolsId) registeredMenuIDs.push(toolsId);
    if (helpId) registeredMenuIDs.push(helpId);
    if (toolsId && helpId) {
      useMenuManager = true;
      if (host) host.menuMode = "MenuManager";
    } else if (registeredMenuIDs.length > 0 && Zotero.MenuManager?.unregisterMenu) {
      for (const id of registeredMenuIDs.splice(0)) {
        try {
          Zotero.MenuManager.unregisterMenu(id);
        } catch {}
      }
      useMenuManager = false;
    }
  } catch (error) {
    if (host) {
      host.logError("menu", error);
    } else {
      Zotero.logError(error);
    }
    useMenuManager = false;
  }
}

/** @param {{id?: string, version?: string, rootURI: string}} data */
export function startup({id, version, rootURI}) {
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
  host.initUiPrefs();
  host.syncReaderToolbars = syncReaderToolbars;
  host.debugLog(`startup v${host.pluginVersion}`);
  Zotero.Yomitan = host;

  // Insert Fluent localization into already-open windows before registering MenuManager items.
  for (const window of Zotero.getMainWindows?.() || []) {
    try {
      window.MozXULElement?.insertFTLIfNeeded?.(FTL_FILE);
    } catch {}
  }

  registerMenus();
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
        .catch((error) => (host ? host.logError("prefpane", error) : Zotero.logError(error)));
    } catch (error) {
      host.logError("prefpane", error);
    }
  }

  if (Zotero.Notifier?.registerObserver) {
    notifierID = Zotero.Notifier.registerObserver(
      {
        notify(event, type) {
          if (type !== "tab") return;
          if (event === "select" || event === "close") {
            host?.hideAllPopups();
          }
          if (event === "add" || event === "select") {
            host?.scheduleScanAllOpenReaders();
          }
        },
      },
      ["tab"],
    );
  }

  for (const window of Zotero.getMainWindows?.() || []) onMainWindowLoad({window});
  host.scanAllOpenReaders();
  if (typeof Zotero.uiReadyPromise?.then === "function") {
    Promise.resolve(Zotero.uiReadyPromise)
      .then(() => {
        host?.scanAllOpenReaders();
      })
      .catch(() => {});
  }
}

/** @param {{window: Window}} params */
export function onMainWindowLoad({window}) {
  if (!isWindowAlive(window)) return;
  const doc = window.document;
  try {
    window.MozXULElement?.insertFTLIfNeeded?.(FTL_FILE);
  } catch {}
  host?.ensureBackground(window);

  // Fallback for Zotero 7 where Zotero.MenuManager is unavailable.
  if (!useMenuManager) {
    const toolsMenu = doc.getElementById("menu_ToolsPopup");
    if (toolsMenu && !doc.getElementById(MENU_ROOT_ID)) {
      const toolsSep = doc.createXULElement("menuseparator");
      toolsSep.id = MENU_TOOLS_SEP_ID;
      toolsMenu.append(toolsSep);

      const rootMenu = doc.createXULElement("menu");
      rootMenu.id = MENU_ROOT_ID;
      rootMenu.className = "menu-iconic";
      rootMenu.setAttribute("data-l10n-id", "yomitan-menu-root");
      rootMenu.setAttribute("label", host?.l10n("yomitan-menu-root") || L10N_FALLBACKS["yomitan-menu-root"]);
      rootMenu.setAttribute("image", CHROME_BASE + "images/icon48.png");

      const rootPopup = doc.createXULElement("menupopup");

      const settingsItem = doc.createXULElement("menuitem");
      settingsItem.id = MENU_SETTINGS_ID;
      settingsItem.setAttribute("data-l10n-id", "yomitan-menu-settings");
      settingsItem.setAttribute(
        "label",
        host?.l10n("yomitan-menu-settings") || L10N_FALLBACKS["yomitan-menu-settings"],
      );
      settingsItem.addEventListener("command", () => host?.openSettings());
      rootPopup.append(settingsItem);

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
      rootPopup.append(lookupItem);

      const searchItem = doc.createXULElement("menuitem");
      searchItem.id = MENU_SEARCH_ID;
      searchItem.setAttribute("data-l10n-id", "yomitan-menu-search");
      searchItem.setAttribute("label", host?.l10n("yomitan-menu-search") || L10N_FALLBACKS["yomitan-menu-search"]);
      searchItem.addEventListener("command", () => host?.openSearch?.());
      rootPopup.append(searchItem);
      rootPopup.addEventListener("popupshowing", () => {
        searchItem.hidden = host?.getUiPref("showSearchMenu") === false;
      });

      rootPopup.append(doc.createXULElement("menuseparator"));

      const infoItem = doc.createXULElement("menuitem");
      infoItem.id = MENU_INFO_ID;
      infoItem.setAttribute("data-l10n-id", "yomitan-menu-info");
      infoItem.setAttribute("label", host?.l10n("yomitan-menu-info") || L10N_FALLBACKS["yomitan-menu-info"]);
      infoItem.addEventListener("command", () => host?.openInfo?.());
      rootPopup.append(infoItem);

      const toolsDiagItem = doc.createXULElement("menuitem");
      toolsDiagItem.setAttribute("data-l10n-id", "yomitan-menu-tools-diagnostics");
      toolsDiagItem.setAttribute(
        "label",
        host?.l10n("yomitan-menu-tools-diagnostics") || L10N_FALLBACKS["yomitan-menu-tools-diagnostics"],
      );
      toolsDiagItem.addEventListener("command", () => host?.openDiagnostics());
      rootPopup.append(toolsDiagItem);

      rootMenu.append(rootPopup);
      toolsMenu.append(rootMenu);
    }

    const helpMenu = doc.getElementById("menu_HelpPopup");
    if (helpMenu && !doc.getElementById(MENU_DIAGNOSTICS_ID)) {
      const helpSep = doc.createXULElement("menuseparator");
      helpSep.id = MENU_HELP_SEP_ID;
      helpMenu.append(helpSep);

      const diagItem = doc.createXULElement("menuitem");
      diagItem.id = MENU_DIAGNOSTICS_ID;
      diagItem.setAttribute("data-l10n-id", "yomitan-menu-diagnostics");
      diagItem.setAttribute(
        "label",
        host?.l10n("yomitan-menu-diagnostics") || L10N_FALLBACKS["yomitan-menu-diagnostics"],
      );
      diagItem.addEventListener("command", () => host?.openDiagnostics());
      helpMenu.append(diagItem);
    }
  }

  if (!window.__yomitanOnDeactivate) {
    const onDeactivate = () => {
      host?.onWindowFocusLost(window);
    };
    window.__yomitanOnDeactivate = onDeactivate;
    window.addEventListener("deactivate", onDeactivate);
  }
}

/** @param {{window: Window}} params */
export function onMainWindowUnload({window}) {
  if (!window || isDeadObject(window)) return;
  const doc = window.document;
  host?.onHostWindowUnload(window);
  for (const id of [
    MENU_TOOLS_SEP_ID,
    MENU_ROOT_ID,
    MENU_SETTINGS_ID,
    MENU_LOOKUP_ID,
    MENU_HELP_SEP_ID,
    MENU_DIAGNOSTICS_ID,
    POPUP_PANEL_ID,
    BG_FRAME_ID,
  ]) {
    doc?.getElementById?.(id)?.remove();
  }
  doc?.querySelector?.(`link[href="${FTL_FILE}"]`)?.remove();
  if (window.__yomitanOnDeactivate) {
    try {
      window.removeEventListener("deactivate", window.__yomitanOnDeactivate);
    } catch {}
    delete window.__yomitanOnDeactivate;
  }
}

/** @param {unknown} _data @param {number} reason */
export function shutdown(_data, reason) {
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

  if (readerEventHandlers.length > 0) {
    for (const {type, handler} of readerEventHandlers.splice(0)) {
      try {
        unregisterReaderEventListener(type, handler);
      } catch {}
    }
  }

  for (const reader of getOpenReaders()) clearReaderButtons(reader);
  host?.debugLog("shutdown");
  host?.closePluginTabs();
  host?.cleanupAll();
  for (const window of Zotero.getMainWindows?.() || []) onMainWindowUnload({window});
  if (Zotero.Yomitan === host) delete Zotero.Yomitan;
  host = null;
  chromeHandle?.destruct();
  chromeHandle = null;
}
