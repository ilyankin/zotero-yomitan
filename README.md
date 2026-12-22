# Yomitan for Zotero

Unofficial Zotero 7–10 plugin porting the [Yomitan](https://github.com/yomidevs/yomitan) popup dictionary into Zotero's built-in PDF and EPUB readers. This project is independent and not affiliated with or endorsed by the Yomitan team.

## Build and test

Run these commands from the plugin root. Last tested on 2026-12-22 with Node 26.14.0 and Zotero 10.0.11 on macOS.

Check `node --version` against [package.json](package.json). Install Git and the `zip` CLI. The first build downloads Yomitan and its locked dependencies. For integration tests, install Zotero and set `ZOTERO_BIN` if the executable is outside the default macOS location and your PATH.

1. Run `npm ci --ignore-scripts` to install the locked development tools.
2. Run `npm run check`. It checks formatting, JS, CSS, Markdown, workflows, module dependencies, types in `scripts/`, `src/` and `addon/`, private Reader API use, the manifest, translations, unit coverage and the [reviewed patch](patches/yomitan.patch). The last line identifies the verified Yomitan commit.
3. Run `npm run build` to write `dist/zotero-yomitan.xpi`. Run `npm run verify:xpi` to compare an existing XPI with a fresh build, including ZIP metadata. Use `npm run verify:reproducible` to do both in sequence.
4. Run `npm test` for two headless launches in an isolated profile with synthetic documents and a local AnkiConnect mock. Look for `ALL MVP CHECKS PASSED`. A failed run prints the path to the retained test profile.
5. Run `npm run check:all` before merging. It combines the static checks, reproducible build, Zotero tests and mutation tests. CI runs static checks, reproducible build, mutation tests and a headless Linux integration matrix across Zotero 7.0.32, 8.0.4, 9.0.6 and 10.0.11 (uploading the XPI, `test-results.json` and screenshots as artifacts).

Before publishing, run `npm run verify:release`. The development update URL under `.invalid` intentionally fails this check. Set the real HTTPS update URL in [the manifest](addon/manifest.json), rebuild and verify again.

### Investigate a failed check

- **Reader and settings** — Run `npm run verify:zotero-api` for the Zotero API registry and private Reader boundaries, and `npm run verify:locales` for Fluent and preference bindings. Keep version-specific access in [the Reader adapter](src/reader/reader-adapter.js). The integration test checks actual API availability and disables and re-enables the plugin with readers open, verifying post-re-enable scanning.
- **Styles and markup** — After building, run `npm run verify:css`, `npm run verify:selectors`, and `npm run verify:accessibility` individually on the XPI. `verify:selectors` prints a full PASS/FAIL Yomitan DOM compatibility report for settings, modals, popup, CSS overrides, and preferences. Review new Gecko warnings against [the existing exceptions](scripts/interface.mjs). Static axe checks cover page metadata, ARIA and tab order. The live test checks toolbar focus and custom styles.
- **Archive** — Run `npm run verify:bundle` or `npm run verify:licenses` on the current XPI. Compare size changes with [the bundle limits](scripts/package-quality.mjs) and package notices with the pinned Yomitan installation.
- **Zotero** — Run `verify:anki`, `verify:lifecycle`, `verify:upstream-parity`, `verify:performance` or `verify:storage` for focused checks (`node tests/zotero.mjs --only=<scope>`), or `npm test` for the full two-launch scenario (PDF, rotated/no-text PDF, horizontal and vertical-rl `<ruby>`/multi-`<span>` EPUB, HTML Snapshot, tab unload/reload reattachment, live disable/re-enable). [tests/parity.mjs](tests/parity.mjs) compares both the pinned upstream translator corpus and live Anki Handlebars template rendering against upstream Yomitan. Inspect `dist/test-results.json` for timings on the small fixture.
- **Visual changes** — Run `npm run test:visual` on macOS with Zotero 10.0.11. Compare [the dark-theme references](tests/visual/darwin-10.0.11) with the screenshots in `dist/`. A pixel difference above 0.1% writes expected, actual and difference images under `dist/visual/`. Review changes before replacing a reference. Other environments need their own references.
- **Test strength** — Run `npm run test:coverage` for the modules listed in [package.json](package.json). Run `npm run test:mutation` to inspect surviving mutations across text normalization, HTTP policy, popup geometry, storage and the Reader adapter at `dist/mutation/index.html`.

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
