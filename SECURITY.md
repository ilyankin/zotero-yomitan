# Security

This project is preparing version 0.2.0 and has no published release history or established support window. Use the current source when investigating an issue. Report the commit and Zotero version you tested.

## Reporting a vulnerability

Check the repository's [Security page](https://github.com/ilyankin/zotero-yomitan/security) for an available private reporting option before disclosing details. A private reporting option may not be available.

If no private route is available, open a [minimal issue](https://github.com/ilyankin/zotero-yomitan/issues) asking the maintainer to arrange one. Omit exploit details, private documents, credentials and sensitive diagnostic logs from that public request. Share reproduction details only after a suitable channel is agreed.

Include the affected commit, Zotero version, operating system, expected behavior and observed impact. Use synthetic documents and dictionary fixtures wherever possible. Do not attach your Zotero profile or settings export.

## Scope and precautions

The plugin runs inside Zotero with access to reader content, local storage, clipboard and network features. Install XPIs and dictionaries from sources you trust, and review custom templates and external integration settings. Keep Zotero and AnkiConnect current.

For data handling and the limits of diagnostic redaction, read [PRIVACY.md](PRIVACY.md). Ordinary bugs and feature requests belong in [Issues](https://github.com/ilyankin/zotero-yomitan/issues).
