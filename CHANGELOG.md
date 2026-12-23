# Changelog

## 0.10.0-beta.1

First beta release for Zotero 7–11.

### Added

- Yomitan dictionary lookup in Zotero PDF, EPUB and HTML snapshot readers.
- Shift+hover scanning and selected-text lookup through reader actions and keyboard shortcuts.
- Yomitan action popup on the reader toolbar button, and Search and Info tabs with `Tools → Yomitan` menu items. The Search menu item can be turned off.
- Native Zotero `Settings → Yomitan` preference pane with status, quick actions, Zotero reader/UI integration toggles, and About links.
- `Zotero (Light)` and `Zotero (Dark)` popup themes synchronized with Zotero's appearance, plus live popup preview in Settings.
- Diagnostics entry in `Tools → Yomitan` alongside `Help → Yomitan — Diagnostics…`, with copy/save actions, highlighted passing and failing statuses, and optional detailed errors and logs.
- Dictionary import, persistent settings and a settings tab inside Zotero.
- Atomic settings writes, backup recovery and notifications for storage failures.
- First-lookup guidance for missing dictionaries and PDF pages without selectable text.
- Bundled Japanese font fallback in the popup and a Zotero 11 multi-window lookup test.
- Clean uninstall handling for `Zotero.Prefs` while preserving user dictionaries and profile storage.
- Tag-based release automation with verified XPI downloads, SHA-256 checksums and update metadata, and a separate update feed for beta releases.
- AnkiConnect integration with configurable note fields and media support.
- Automated unit, packaging and isolated Zotero integration checks, including a Linux compatibility matrix.

### Adapted from Yomitan

- Gecko runtime bridge, floating popup, native file dialogs and external-link handling.
- Zotero-compatible asset loading, worker loading, media rendering and template renderer integration.
- Settings visibility for features available in the Zotero port.

See [DEVELOPMENT.md](DEVELOPMENT.md) for verification commands and upstream patch maintenance.
