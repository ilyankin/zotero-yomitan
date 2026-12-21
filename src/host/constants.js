export const PLUGIN_ID = "yomitan@zotero.local";
export const CHROME_PACKAGE = "yomitan";
export const CHROME_BASE = `chrome://${CHROME_PACKAGE}/content/`;
export const FTL_FILE = "yomitan.ftl";
export const MENU_SETTINGS_ID = "yomitan-settings-menu";
export const MENU_LOOKUP_ID = "yomitan-lookup-menu";
export const BG_FRAME_ID = "yomitan-background-frame";
export const POPUP_PANEL_ID = "yomitan-popup-panel";
export const SETTINGS_TAB_ID = "yomitan-settings-tab";
export const LEGAL_TAB_ID = "yomitan-legal-tab";

/** @type {Record<string, string>} */
export const L10N_FALLBACKS = {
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
