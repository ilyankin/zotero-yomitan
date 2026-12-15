# Yomitan for Zotero

Unofficial Zotero 7–10 plugin porting the [Yomitan](https://github.com/yomidevs/yomitan) popup dictionary into Zotero's built-in PDF and EPUB readers. This project is independent and not affiliated with or endorsed by the Yomitan team.

## Build & Test

```bash
npm run build   # produces dist/zotero-yomitan.xpi
npm test        # runs headless Zotero integration tests
```

`scripts/build.mjs` fetches the pinned upstream Yomitan commit (`93f66dd291bf3ed82a8841ed3cc8bc12c7141f0b`) into `.build/yomitan`, applies Zotero-specific build patches, bundles the entry points, and packages `dist/zotero-yomitan.xpi`.

## Modifications from Upstream Yomitan

Modified in 2026 from upstream `yomidevs/yomitan` (`93f66dd291bf3ed82a8841ed3cc8bc12c7141f0b`) to run inside Zotero's Gecko/XUL runtime rather than a WebExtension browser context:

- Added Zotero bootstrap host (`addon/bootstrap.js`), XUL floating popup panel, settings tab integration, and `chrome.storage.local` persistence (`yomitan-storage.json`).
- Added an in-process `chrome.*` / `Application` / `API` bridge (`src/chrome-shim.js`) and reader scanner (`src/reader-scanner.js`) for PDF and EPUB documents (including Shadow DOM chapters).
- Applied build-time patches in `scripts/build.mjs` for `chrome://yomitan/content/` asset paths, classic Web Worker loading, direct 2D canvas media rendering, native file export / external URL handling, and `TemplateRendererProxy` iframe bridging.
- Hid browser-extension-only settings sections in `addon/zotero-settings.css`.

## License

This project is licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`). See [LICENSE](LICENSE) for the full license text.

Based on Yomitan (Copyright (C) 2023-2026 Yomitan Authors; Copyright (C) 2016-2022 Yomichan Authors), licensed under `GPL-3.0-or-later`. Third-party JavaScript dependency licenses bundled into the `.xpi` are included in `legal.html` and `legal-npm.html` inside the built package.
