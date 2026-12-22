# Yomitan for Zotero

Look up words while reading PDFs, EPUBs and HTML snapshots in Zotero, using your own Yomitan dictionaries. This unofficial plugin brings the [Yomitan](https://github.com/yomidevs/yomitan) popup dictionary to Zotero's built-in reader.

**Version 0.2.0 is in development. There are no GitHub Releases or release downloads yet.** To try the current code, build an XPI using [DEVELOPMENT.md](DEVELOPMENT.md).

![Yomitan popup showing a synthetic demonstration dictionary in Zotero's reader](docs/images/popup.png)

Actual Zotero screenshot using a synthetic demonstration dictionary.

## Features

- Look up words with Shift+hover or look up selected text from the reader.
- Import Yomitan-format dictionary ZIP files and search locally.
- Read dictionary definitions, structured entries and dictionary media in the popup.
- Play pronunciation audio from configured sources.
- Configure AnkiConnect to create flashcards with customizable field templates and media.
- Manage dictionaries and settings in a Zotero tab. Inspect a diagnostic report when troubleshooting.

## Install

You need a supported Zotero version (see [Compatibility](#compatibility)), a built `zotero-yomitan.xpi`, and a Yomitan-format dictionary ZIP that you are entitled to use. Dictionaries are supplied separately.

1. Open Zotero's **Tools → Plugins** window.
2. In its gear menu, choose **Install Plugin From File…** and select the XPI.
3. Confirm installation. Check that **Tools → Yomitan — Settings & Dictionaries…** appears. If Zotero requests a restart, restart it before continuing.

To disable or remove the plugin, return to the Plugins window. Removal is not a data-erasure procedure. See [Privacy](PRIVACY.md) for storage details.

## First lookup

1. Open **Tools → Yomitan — Settings & Dictionaries…**. In the Dictionaries section, choose **Configure installed and enabled dictionaries…**, then **Import** to select a dictionary ZIP. Wait for it to appear in the installed dictionary list and ensure it is enabled for the active profile.
2. Open a PDF, EPUB or HTML snapshot containing selectable text in the dictionary's language. Hold **Shift** and hover over a word. A popup should show matching entries.
3. To look up a selection, select text and choose **Tools → Yomitan — Look Up Selected Text**. The reader's **Yomitan** selection button and **Look up in Yomitan** context-menu item provide the same action. Keyboard shortcuts are **Alt+Y** and **Ctrl/Cmd+Shift+Y**.
4. Try an unmatched word. An empty result is expected. If known words also produce no results, check that the dictionary is imported and enabled, and that the document has a text layer.

![Yomitan settings tab with a synthetic demonstration dictionary in Zotero](docs/images/settings.png)

Actual Zotero settings screenshot using a synthetic demonstration dictionary.

## Anki

Install [AnkiConnect](https://ankiweb.net/shared/info/2055492159) in Anki and keep Anki running. Enable Anki integration in Yomitan settings, configure the AnkiConnect server and API key if required, then select a deck, note type and field mappings. Use the popup's add-note action to create a card and check it in Anki.

The default local AnkiConnect endpoint is `http://127.0.0.1:8765`. Your chosen fields and templates determine which text and media are sent. See [Privacy](PRIVACY.md) before enabling screenshots or clipboard fields. Automated integration tests use an AnkiConnect mock. A live Anki workflow has not yet been confirmed for this port.

## Compatibility

The [manifest](addon/manifest.json) targets Zotero 7–11. The [Linux test matrix](.github/workflows/verify.yml) covers **7.0.32, 8.0.4, 9.0.6, 10.0.11 and 11.0** with synthetic reader documents. Zotero 11 also has a lookup test in a second main window. Windows testing is still pending.

## Limitations and troubleshooting

If no dictionaries are enabled, choose **Open Dictionaries** in the lookup hint. On a PDF page with no selectable text, run OCR on the document and reopen it. The popup uses bundled Noto Sans JP as a fallback for missing Japanese glyphs. Dictionary content and available languages depend on the dictionaries you import. Browser-extension-only features are hidden in the port's settings.

If lookup fails, check the document text layer, active profile and enabled dictionaries first. Open **Help → Yomitan — Diagnostics…** for environment, storage, reader and integration checks. Copy or save the report, review it, and attach it to a [bug report](https://github.com/ilyankin/zotero-yomitan/issues) with reproduction steps. Detailed errors and logs are excluded by default. Review the report before sharing any optional details. Reports are not submitted automatically. Developer check commands are in [DEVELOPMENT.md](DEVELOPMENT.md).

If Zotero reports that settings were restored from a backup, check your active profile and Anki settings. The most recent edits may be missing. If saving fails, check disk space and profile permissions before retrying.

Read [PRIVACY.md](PRIVACY.md) for data storage and network access, [SECURITY.md](SECURITY.md) for security reporting, and [CHANGELOG.md](CHANGELOG.md) for development changes.

## Credits and license

Maintained in [ilyankin/zotero-yomitan](https://github.com/ilyankin/zotero-yomitan) by Yomitan for Zotero contributors. This independent project is not affiliated with or endorsed by either the Zotero team or the Yomitan team.

Licensed under **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`). See [LICENSE](LICENSE). Based on Yomitan (Copyright (C) 2023–2026 Yomitan Authors) and Yomichan (Copyright (C) 2016–2022 Yomichan Authors). Dependency notices are included as `legal.html` and `legal-npm.html` inside the built XPI. Source notices are collected in [licenses/](licenses/).
