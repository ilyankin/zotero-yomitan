export const PLUGIN_ID = "yomitan@ilyankin.github.io";
export const CHROME_PACKAGE = "yomitan";
export const CHROME_BASE = `chrome://${CHROME_PACKAGE}/content/`;
export const FTL_FILE = "yomitan.ftl";
export const MENU_TOOLS_SEP_ID = "yomitan-tools-separator";
export const MENU_ROOT_ID = "yomitan-tools-menu";
export const MENU_SETTINGS_ID = "yomitan-settings-menu";
export const MENU_LOOKUP_ID = "yomitan-lookup-menu";
export const MENU_SEARCH_ID = "yomitan-search-menu";
export const MENU_INFO_ID = "yomitan-info-menu";
export const MENU_HELP_SEP_ID = "yomitan-help-separator";
export const MENU_DIAGNOSTICS_ID = "yomitan-diagnostics-menu";
export const BG_FRAME_ID = "yomitan-background-frame";
export const POPUP_PANEL_ID = "yomitan-popup-panel";
export const ACTION_POPUP_PANEL_ID = "yomitan-action-popup-panel";
export const SETTINGS_TAB_ID = "yomitan-settings-tab";
export const LEGAL_TAB_ID = "yomitan-legal-tab";
export const DIAGNOSTICS_TAB_ID = "yomitan-diagnostics-tab";
export const SEARCH_TAB_ID = "yomitan-search-tab";
export const INFO_TAB_ID = "yomitan-info-tab";

export const UI_PREFS = /** @type {const} */ ({
  showToolbarButton: "extensions.yomitan.showToolbarButton",
  showSelectionButton: "extensions.yomitan.showSelectionButton",
  showContextMenu: "extensions.yomitan.showContextMenu",
  showLookupHints: "extensions.yomitan.showLookupHints",
  showSearchMenu: "extensions.yomitan.showSearchMenu",
});

/** @type {Record<string, string>} */
export const L10N_FALLBACKS = {
  "yomitan-menu-root": "Yomitan",
  "yomitan-menu-settings": "Settings & Dictionaries…",
  "yomitan-menu-lookup": "Look Up Selected Text",
  "yomitan-menu-search": "Search…",
  "yomitan-menu-info": "Info…",
  "yomitan-menu-tools-diagnostics": "Diagnostics…",
  "yomitan-menu-diagnostics": "Yomitan — Diagnostics…",
  "yomitan-reader-lookup": "Look up in Yomitan",
  "yomitan-reader-lookup-button": "Yomitan",
  "yomitan-reader-lookup-tooltip": "Look up selected text in Yomitan",
  "yomitan-reader-toolbar-tooltip": "Yomitan — Settings & Dictionaries",
  "yomitan-tab-settings": "Yomitan — Settings",
  "yomitan-tab-legal": "Yomitan — Legal & Licenses",
  "yomitan-tab-diagnostics": "Yomitan — Diagnostics",
  "yomitan-tab-search": "Yomitan — Search",
  "yomitan-tab-info": "Yomitan — Info",
  "yomitan-toast-title": "Yomitan",
  "yomitan-toast-no-selection": "Select text in a reader to look it up in Yomitan.",
  "yomitan-diag-title": "Yomitan for Zotero — Diagnostics",
  "yomitan-diag-subtitle": "Review this report before publishing. Detailed errors and logs are excluded by default.",
  "yomitan-diag-details":
    "Include detailed errors and logs in report (may contain private data; review before sharing)",
  "yomitan-diag-refresh": "Refresh",
  "yomitan-diag-copy": "Copy Markdown Report",
  "yomitan-diag-save": "Save Report…",
  "yomitan-diag-report-bug": "Report Bug…",
  "yomitan-diag-open-settings": "Open Settings",
  "yomitan-diag-section-env": "Environment",
  "yomitan-diag-section-backend": "Backend & Storage",
  "yomitan-diag-section-dicts": "Dictionaries",
  "yomitan-diag-section-readers": "Open Readers",
  "yomitan-diag-section-anki": "AnkiConnect",
  "yomitan-diag-section-audio-css": "Audio & CSS",
  "yomitan-diag-section-apis": "Zotero API Self-Check",
  "yomitan-diag-section-extensions": "Other Active Extensions",
  "yomitan-diag-section-errors": "Recent Errors",
  "yomitan-diag-section-markdown": "Markdown Report",
  "yomitan-diag-copy-success": "Diagnostics report copied to clipboard.",
  "yomitan-diag-copy-failed": "Failed to copy diagnostics report.",
  "yomitan-diag-save-success": "Diagnostics report saved to file.",
  "yomitan-storage-read-failed":
    "Settings could not be read. Existing files have been preserved. Check access permissions and try again.",
  "yomitan-storage-write-failed":
    "Settings could not be saved. Your changes were not saved. Check disk space and access permissions, then try again.",
  "yomitan-storage-recovered": "Settings were recovered from the backup. Recent changes may be missing.",
  "yomitan-hint-no-dictionaries":
    "No dictionaries are enabled for this profile. Import or enable a dictionary to look up words.",
  "yomitan-hint-pdf-no-text":
    "This PDF page has no selectable text. Run OCR on the PDF, then reopen it to look up words.",
  "yomitan-hint-open-dictionaries": "Open Dictionaries",
  "yomitan-hint-dismiss": "Dismiss",
};
