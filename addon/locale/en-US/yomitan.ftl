yomitan-menu-root =
    .label = Yomitan
yomitan-menu-settings =
    .label = Settings & Dictionaries…
yomitan-menu-lookup =
    .label = Look Up Selected Text
yomitan-menu-search =
    .label = Search…
yomitan-menu-info =
    .label = Info…
yomitan-menu-tools-diagnostics =
    .label = Diagnostics…
yomitan-menu-diagnostics =
    .label = Yomitan — Diagnostics…
yomitan-reader-lookup = Look up in Yomitan
yomitan-reader-lookup-button = Yomitan
yomitan-reader-lookup-tooltip = Look up selected text in Yomitan
yomitan-reader-toolbar-tooltip = Yomitan — Settings & Dictionaries
yomitan-tab-settings = Yomitan — Settings
yomitan-tab-legal = Yomitan — Legal & Licenses
yomitan-tab-diagnostics = Yomitan — Diagnostics
yomitan-tab-search = Yomitan — Search
yomitan-tab-info = Yomitan — Info

yomitan-prefs-header = Yomitan for Zotero
yomitan-prefs-description = Popup dictionary for Zotero PDF, EPUB, and snapshot readers. Use Shift + Hover or select text to look up terms.
yomitan-prefs-status-label = Status
yomitan-prefs-status-loading = Checking Yomitan status…
yomitan-prefs-status-summary =
    { $enabled ->
        [true] Enabled — { $count } { $count ->
            [one] dictionary
           *[other] dictionaries
        } installed
       *[false] Disabled — { $count } { $count ->
            [one] dictionary
           *[other] dictionaries
        } installed
    }
yomitan-prefs-open-settings =
    .label = Open Yomitan Settings…
yomitan-prefs-open-dictionaries =
    .label = Manage Dictionaries…
yomitan-prefs-open-diagnostics =
    .label = Diagnostics…
yomitan-prefs-open-legal =
    .label = Legal & Licenses
yomitan-prefs-ui-label = Zotero Reader & UI Integration
yomitan-prefs-show-toolbar =
    .label = Show Yomitan icon in reader toolbar
yomitan-prefs-show-selection =
    .label = Show Yomitan button in text selection popup
yomitan-prefs-show-context-menu =
    .label = Show "Look up in Yomitan" in reader context menus
yomitan-prefs-show-hints =
    .label = Show helpful hints (missing dictionaries or PDF without OCR text)
yomitan-prefs-show-search-menu =
    .label = Show "Search…" in Tools → Yomitan menu
yomitan-prefs-about-label = About
yomitan-prefs-version-loading = Yomitan for Zotero
yomitan-prefs-version-value = Yomitan for Zotero { $version }
yomitan-prefs-github = GitHub
yomitan-prefs-report-issue = Report Issue

yomitan-toast-title = Yomitan
yomitan-toast-no-selection = Select text in a reader to look it up in Yomitan.

yomitan-diag-title = Yomitan for Zotero — Diagnostics
yomitan-diag-subtitle = Review this report before publishing. Detailed errors and logs are excluded by default.
yomitan-diag-refresh = Refresh
yomitan-diag-copy = Copy Markdown Report
yomitan-diag-save = Save Report…
yomitan-diag-report-bug = Report Bug…
yomitan-diag-open-settings = Open Settings
yomitan-diag-section-env = Environment
yomitan-diag-section-backend = Backend & Storage
yomitan-diag-section-dicts = Dictionaries
yomitan-diag-section-readers = Open Readers
yomitan-diag-section-anki = AnkiConnect
yomitan-diag-section-audio-css = Audio & CSS
yomitan-diag-section-apis = Zotero API Self-Check
yomitan-diag-section-extensions = Other Active Extensions
yomitan-diag-section-errors = Recent Errors
yomitan-diag-section-markdown = Markdown Report
yomitan-diag-copy-success = Diagnostics report copied to clipboard.
yomitan-diag-copy-failed = Failed to copy diagnostics report.
yomitan-diag-save-success = Diagnostics report saved to file.

yomitan-diag-details = Include detailed errors and logs in report (may contain private data; review before sharing)

yomitan-storage-read-failed = Settings could not be read. Existing files have been preserved. Check access permissions and try again.
yomitan-storage-write-failed = Settings could not be saved. Your changes were not saved. Check disk space and access permissions, then try again.
yomitan-storage-recovered = Settings were recovered from the backup. Recent changes may be missing.

yomitan-hint-no-dictionaries = No dictionaries are enabled for this profile. Import or enable a dictionary to look up words.
yomitan-hint-pdf-no-text = This PDF page has no selectable text. Run OCR on the PDF, then reopen it to look up words.
yomitan-hint-open-dictionaries = Open Dictionaries
yomitan-hint-dismiss = Dismiss
