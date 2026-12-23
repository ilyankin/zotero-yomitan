# Yomitan for Zotero

[![Release](https://img.shields.io/github/v/release/ilyankin/zotero-yomitan?include_prereleases)](https://github.com/ilyankin/zotero-yomitan/releases)
[![Zotero 7–11](https://img.shields.io/badge/Zotero-7%E2%80%9311-CC2936?logo=zotero&logoColor=white)](#compatibility)
[![CI](https://github.com/ilyankin/zotero-yomitan/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/ilyankin/zotero-yomitan/actions/workflows/verify.yml)
[![License: GPL v3+](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](LICENSE)

Look up words while reading PDFs, EPUBs and HTML snapshots in Zotero, using your own Yomitan dictionaries. This unofficial plugin brings the [Yomitan](https://github.com/yomidevs/yomitan) popup dictionary to Zotero's built-in reader.

![Yomitan popup over an English PDF page in Zotero's reader](docs/images/reader-popup.png)

**[Download the XPI](https://github.com/ilyankin/zotero-yomitan/releases)** · The plugin is in beta.

## Features

- Look up words with Shift+hover, or look up selected text.
- Import Yomitan-format dictionaries and search them locally.
- Read structured entries and dictionary media in the popup.
- Play pronunciation audio from configured sources.
- Create Anki cards through AnkiConnect with your own field templates and media.
- Search dictionaries in a separate Zotero tab.
- Follow Zotero's light or dark appearance with the Zotero popup themes.

![Yomitan popup with a Japanese entry from a demonstration dictionary](docs/images/popup.png)

## Install

You need Zotero 7–11 and a Yomitan-format dictionary ZIP. Dictionaries are not included. The Yomitan wiki [lists some](https://yomitan.wiki/dictionaries/).

1. Download `zotero-yomitan.xpi` from the [latest release](https://github.com/ilyankin/zotero-yomitan/releases). In Firefox, right-click the file and choose **Save Link As…**, otherwise Firefox tries to install it itself.
2. In Zotero, open **Tools → Plugins**.
3. In the gear menu, choose **Install Plugin From File…** and select the XPI.
4. Check that the **Tools → Yomitan** submenu appears. If Zotero asks for a restart, restart it first.

Zotero updates the plugin from this repository's releases. A beta installation receives newer betas and stable releases.

## Quick start

1. Open **Tools → Yomitan → Settings & Dictionaries…**. Choose **Configure installed and enabled dictionaries…**, then **Import**, and select a dictionary ZIP. Wait until it appears in the list and is enabled.
2. In **General**, set **Language** to the language you are reading.
3. Open a PDF, EPUB or HTML snapshot with selectable text. Hold **Shift** and hover over a word. A popup shows the matching entries.

To look up selected text instead, press **Alt+Y** or **Ctrl/Cmd+Shift+Y**, use the **Yomitan** button in the selection popup, or choose **Look up in Yomitan** in the context menu.

![Yomitan settings tab in Zotero with a demonstration dictionary](docs/images/settings.png)

Integration with the reader toolbar, selection popup, context menu and Tools menu is configured in Zotero's **Settings → Yomitan**.

![Yomitan pane in Zotero's Settings window](docs/images/preferences.png)

## Anki

1. Install [AnkiConnect](https://ankiweb.net/shared/info/2055492159) in Anki and keep Anki running.
2. In Yomitan settings, enable Anki integration. Set the server (default `http://127.0.0.1:8765`) and the API key if you use one.
3. Select a deck, a note type and field mappings.
4. Use the add-note button in the popup, then check the card in Anki.

Your templates decide which text, screenshots and clipboard content are sent. Read [Privacy](PRIVACY.md) before enabling screenshot or clipboard fields. Integration tests use an AnkiConnect mock. This port has not been confirmed against a live Anki.

## Compatibility

The plugin targets Zotero 7–11. CI runs the integration tests on Linux with Zotero **7.0.32, 8.0.4, 9.0.6, 10.0.11 and 11.0**, using synthetic documents. Windows has not been tested.

## Troubleshooting

| Symptom                                   | What to do                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| No popup or no results                    | Check that a dictionary is enabled in the active profile and matches the selected language. |
| Nothing happens on a scanned PDF          | The page has no text layer. Run OCR on the document and reopen it.                          |
| "Settings were recovered from the backup" | Check your profile and Anki settings. The latest edits may be missing.                      |
| Settings are not saved                    | Check free disk space and profile permissions, then try again.                              |

For anything else, open **Tools → Yomitan → Diagnostics…**, copy the report and attach it to a [bug report](https://github.com/ilyankin/zotero-yomitan/issues) with the steps to reproduce. Review the report first. Nothing is submitted automatically.

## Privacy and security

Lookups run locally. See [Privacy](PRIVACY.md) for what is stored and which services can receive data, and [Security](SECURITY.md) to report a vulnerability. Removing the plugin does not guarantee that its settings and dictionaries are deleted.

## Development

Build and test instructions are in [DEVELOPMENT.md](DEVELOPMENT.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Credits and license

Maintained in [ilyankin/zotero-yomitan](https://github.com/ilyankin/zotero-yomitan) by Yomitan for Zotero contributors. This independent project is not affiliated with or endorsed by either the Zotero team or the Yomitan team.

Licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`), see [LICENSE](LICENSE). Based on Yomitan (Copyright (C) 2023–2026 Yomitan Authors) and Yomichan (Copyright (C) 2016–2022 Yomichan Authors). Dependency notices are included as `legal.html` and `legal-npm.html` inside the XPI. Source notices are in [licenses/](licenses/).
