# Changelog

## Unreleased — 0.2.0 in development

No GitHub release has been published yet. This section describes the current development version.

### Added

- Yomitan dictionary lookup in Zotero PDF, EPUB and HTML snapshot readers.
- Shift+hover scanning and selected-text lookup through reader actions and keyboard shortcuts.
- Dictionary import, persistent settings and a settings tab inside Zotero.
- Atomic settings writes, backup recovery and notifications for storage failures.
- First-lookup guidance for missing dictionaries and PDF pages without selectable text.
- Bundled Japanese font fallback in the popup and a Zotero 11 multi-window lookup test.
- Tag-based release automation with verified XPI downloads, SHA-256 checksums and update metadata.
- AnkiConnect integration with configurable note fields and media support.
- Diagnostics with copy/save actions and optional detailed errors and logs.
- Automated unit, packaging and isolated Zotero integration checks, including a Linux compatibility matrix.

### Adapted from Yomitan

- Gecko runtime bridge, floating popup, native file dialogs and external-link handling.
- Zotero-compatible asset loading, worker loading, media rendering and template renderer integration.
- Settings visibility for features available in the Zotero port.

See [DEVELOPMENT.md](DEVELOPMENT.md) for verification commands and upstream patch maintenance.
