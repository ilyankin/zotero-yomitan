# Yomitan for Zotero

Unofficial Zotero 7–10 plugin porting the [Yomitan](https://github.com/yomidevs/yomitan) popup dictionary into Zotero's built-in PDF and EPUB readers. This project is independent and not affiliated with or endorsed by the Yomitan team.

## Build and test

Run these commands from the plugin root. Last tested on 2026-12-22 with Node 26.14.0 and Zotero 10.0.11 on macOS.

Check `node --version` against [package.json](package.json). Install Git and the `zip` CLI. The first build downloads Yomitan and its locked dependencies. For integration tests, install Zotero and set `ZOTERO_BIN` if the executable is outside the default macOS location and your PATH.

1. Run `npm ci --ignore-scripts` to install the locked development tools.
2. Run `npm run check`. It checks formatting, JS and CSS lint, types in `scripts/`, the manifest, localizations, preferences, unit tests and the [reviewed patch](patches/yomitan.patch). The last line identifies the verified Yomitan commit. Run `npm run test:coverage` to verify unit test coverage thresholds for extracted pure modules, the reader adapter, storage, and package verification.
3. Run `npm run build`. It checks the patched modules in the esbuild outputs, validates local resources and compares the archive with the build output before writing `dist/zotero-yomitan.xpi`.
4. Run `npm run verify:xpi` to compare an existing XPI with a fresh build without replacing it. A mismatch names the first missing, changed or extra file.
5. Run `npm test` for two headless Zotero launches in a temporary profile. Look for `ALL MVP CHECKS PASSED`. Use `npm run check:all` to run the checks and integration tests together.

Before publishing, run `npm run verify:release`. The development update URL under `.invalid` intentionally fails this check. Set the real HTTPS update URL in [the manifest](addon/manifest.json), rebuild and verify again.

## Review the Yomitan patch

The [registry](scripts/yomitan.json) pins the upstream commit and lists required bundles and assets. Each file in the [Git patch](patches/yomitan.patch) carries the full original and resulting blob IDs. Verification applies it to a temporary Git index. Keep `.build/yomitan` clean. If a local change blocks the build, move the checkout aside to preserve your edits and rerun `npm run verify:patches`.

1. Run `npm run upstream:compare`. It prints the pinned and remote HEAD commits and writes the upstream changes to patched files in `.build/yomitan-targets.diff`. A changed target fails verification even when every hunk still applies. Changes elsewhere need separate review via the printed comparison link. This command leaves the pin unchanged and never executes the candidate revision.
2. Inspect the port in a disposable clone of the pinned source. Run the following as one shell session. The final command lists each changed file.

   ```sh
   review=$(mktemp -d .build/yomitan-review-XXXXXX)
   git clone -q --no-hardlinks .build/yomitan "$review"
   git -C "$review" apply "$PWD/patches/yomitan.patch"
   git -C "$review" diff --stat
   ```

3. To edit the port, work in `$review`. For an upstream upgrade, start a fresh clone at the candidate commit, apply the patch there and resolve any rejected hunks before continuing. Inspect `git -C "$review" diff` and run `git -C "$review" diff --check`. A clean result prints nothing.
4. Generate the candidate patch with `git -C "$review" diff --full-index --src-prefix=a/ --dst-prefix=b/ -- ext > "$review/regenerated.patch"`. For an unchanged port, `cmp patches/yomitan.patch "$review/regenerated.patch"` exits silently. For intentional changes, review the diff, copy the file to `patches/yomitan.patch` and update the registry if the commit, targets or required bundles changed.
5. Run `npm run check:all`. An original blob mismatch means the patch was generated against a different file. A result mismatch means the replacement changed after generation. Regenerate from the reviewed clone in either case.

## Modifications from Upstream Yomitan

The port adapts the [pinned Yomitan source](scripts/yomitan.json) for Zotero’s Gecko/XUL runtime.

- Added modular Zotero bootstrap host (`src/bootstrap.js`, `src/host/`, `src/core/`, `src/reader/reader-adapter.js`, bundled into `bootstrap.js`), XUL floating popup panel, settings tab integration, and `chrome.storage.local` persistence (`yomitan-storage.json`).
- Added an in-process `chrome.*` / `Application` / `API` bridge (`src/chrome-shim.js`) and reader scanner (`src/reader-scanner.js`) for PDF and EPUB documents (including Shadow DOM chapters).
- Applied [the reviewed patch](patches/yomitan.patch) for `chrome://yomitan/content/` asset paths, classic Web Worker loading, direct 2D canvas media rendering, native file export / external URL handling, and `TemplateRendererProxy` iframe bridging.
- Hid browser-extension-only settings sections in `addon/zotero-settings.css`.

## License

This project is licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`). See [LICENSE](LICENSE) for the full license text.

Based on Yomitan (Copyright (C) 2023-2026 Yomitan Authors; Copyright (C) 2016-2022 Yomichan Authors), licensed under `GPL-3.0-or-later`. Third-party JavaScript dependency licenses bundled into the `.xpi` are included in `legal.html` and `legal-npm.html` inside the built package.
