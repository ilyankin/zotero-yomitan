# Privacy

Yomitan for Zotero processes reader text locally to search imported dictionaries. Optional integrations can send text and media to services you configure. This document describes the plugin. Zotero, Anki and external providers have their own data handling policies.

## Local data

| Data                                  | Storage and use                                                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Imported dictionaries and their media | Yomitan's IndexedDB database in the Zotero profile, used for local lookup.                                                         |
| Settings and profiles                 | `yomitan-storage.json` in the Zotero profile, through the [storage bridge](src/host/storage.js).                                   |
| AnkiConnect server and API key        | Stored with Yomitan settings in that JSON file. The key is not stored in macOS Keychain or a dedicated encrypted credential store. |
| Current lookup and reader context     | Read from the active reader to resolve words and populate configured flashcard fields.                                             |

The [storage bridge](src/host/storage.js) writes settings through `yomitan-storage.json.tmp` and keeps the previous snapshot as `yomitan-storage.json.bak`. If the main file is missing or damaged, the plugin tries the backup. The next successful save preserves a damaged original as `yomitan-storage.json.corrupt`. These files can contain earlier API keys, including keys removed from the current settings. Protect them like the main file.

Protect your Zotero profile and its backups as private data. Settings exports may include integration credentials. Inspect them before sharing. Delete dictionaries through Yomitan's dictionary settings. Removing the plugin does not guarantee deletion of settings or IndexedDB data. Back up the profile before any manual cleanup.

## Network access

Dictionary lookup uses imported data locally. The port does not add an analytics or telemetry service, and diagnostic reports are not uploaded automatically.

| Destination                        | When data is sent                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Configured audio providers         | Audio lookup, playback, automatic playback if enabled, or card media retrieval can send the requested term and reading. Providers also receive normal connection metadata such as your IP address.                                                                                                                                                                                                                                 |
| Configured AnkiConnect server      | Enabling the integration allows connection checks and deck/model queries. When duplicate checking is enabled, displaying lookup results can automatically send terms and generated note fields before you add a card. Adding cards sends the note fields and requested media, potentially including reader text, screenshots or clipboard content selected by your templates. A remote server sends this data beyond your machine. |
| Dictionary download/update sources | Downloading or updating a dictionary contacts the selected source. Local ZIP import does not require uploading the dictionary.                                                                                                                                                                                                                                                                                                     |
| GitHub                             | Zotero can check the [manifest's update URL](addon/manifest.json). Opening project links or the bug-report page also contacts GitHub.                                                                                                                                                                                                                                                                                              |

Duplicate checks follow the [pinned Yomitan display logic](https://github.com/yomidevs/yomitan/blob/93f66dd291bf3ed82a8841ed3cc8bc12c7141f0b/ext/js/display/display-anki.js) and [Anki backend](https://github.com/yomidevs/yomitan/blob/93f66dd291bf3ed82a8841ed3cc8bc12c7141f0b/ext/js/background/backend.js). Network requests use the port's [HTTP bridge](src/host/http.js). External links open in the system browser. Anki's subsequent sync behavior is controlled by Anki, independently of this plugin.

## Screenshots and clipboard

The [host bridge](src/host/host.js) exposes screenshot capture and clipboard text/image reads to Yomitan for media and template features. Screenshot capture targets the active reader viewport, falling back to the Zotero window if no reader is available. It may include visible private document content. Clipboard fields can contain unrelated sensitive text or images. Review your field templates and resulting cards before using these features.

Copying a diagnostic report writes the report to the system clipboard. Saving one writes a Markdown file at the location you choose.

## Diagnostics and reports

Diagnostics include environment versions, backend and storage status, dictionary counts and health, reader capabilities, AnkiConnect status, audio configuration, API checks and active-extension information. Collecting diagnostics can make an AnkiConnect version request when that integration is enabled.

The shareable report is designed to exclude API keys, local profile paths and document titles. Dictionary and extension names are omitted, and the AnkiConnect address is reduced to its origin. Detailed error text and logs are excluded by default and require an explicit opt-in using the detailed-errors checkbox. This choice resets when diagnostics are reopened. Detailed errors and logs may contain private document text, URLs or other sensitive content despite redaction. Review the complete report before posting it publicly.

Runtime errors may also appear in Zotero's error console. The shareable report's redaction is not a promise that Zotero's own logs are free of sensitive data. See [SECURITY.md](SECURITY.md) when an issue involves private information.

Reviewed against the storage, host, HTTP and diagnostics implementation on 2026-12-22.
