# Development

Contributors run the commands below from the repository root. User setup is in [README.md](README.md).

## Build and test

Run these commands from the plugin root. Last tested on 2026-12-22 with Node 26.14.0 and Zotero 10.0.11 on macOS.

Check `node --version` against [package.json](package.json). Install Git and the `zip` CLI. The first build downloads Yomitan and its locked dependencies. For integration tests, install Zotero and set `ZOTERO_BIN` if the executable is neither in the default macOS location nor on your PATH.

1. Run `npm ci --ignore-scripts` to install the locked development tools.
2. Run `npm run check`. It checks formatting, JS, CSS, Markdown, workflows, module dependencies, types in `scripts/`, `src/` and `addon/`, private Reader API use, the manifest, translations, unit coverage and the [reviewed patch](patches/yomitan.patch). The last line identifies the verified Yomitan commit.
3. Run `npm run build` to write `dist/zotero-yomitan.xpi`. Run `npm run verify:xpi` to compare an existing XPI with a fresh build, including ZIP metadata. Use `npm run verify:reproducible` to do both in sequence.
4. Run `npm test` for three headless launches in an isolated profile with synthetic documents and a local AnkiConnect mock. Look for `ALL MVP CHECKS PASSED`. The final launch tests backup recovery after the harness deliberately truncates the temporary profile’s settings file. A failed run prints the path to the retained test profile.
5. Run `npm run check:all` before merging. It combines the static checks, reproducible build, Zotero tests and mutation tests. Pushes and pull requests that change only Markdown files or `docs/` do not start CI, so run `npm run lint:docs` and `npm run format:check` locally for them. CI runs static checks, reproducible build, mutation tests and a headless Linux integration matrix across the versions pinned in [zotero-matrix.mjs](scripts/zotero-matrix.mjs); scheduled and manual runs add the current Zotero release and beta (uploading the XPI, `test-results.json` and screenshots as artifacts).

### Publish a release

Maintainers publish from a reviewed commit on `main`. The [workflow](.github/workflows/verify.yml) needs permission to create releases and update [updates.json](updates.json) and [updates-beta.json](updates-beta.json) on `main`. The [publication script](scripts/release.mjs) targets `ilyankin/zotero-yomitan`. The local simulation uses a mock GitHub CLI.

1. Set the [manifest version](addon/manifest.json) to the intended release and update the changelog. Use three numeric components starting at `0.9.0`, with `-beta.N` appended for a beta. Leave the update feeds unchanged until the release assets are available.

   Zotero has no update channels, so a beta also needs `update_url` pointed at `updates-beta.json`; point it back at `updates.json` for the next stable version. A stable release is listed in both feeds, so beta users move on to it and then follow stable updates.

2. Run `npm run check:all`, then `RELEASE_TAG="v$(node -p 'require("./addon/manifest.json").version')" npm run verify:release` and `npm run release:simulate`. Expect a verified XPI and passing simulation tests. A mismatched tag must fail verification.
3. Once the version commit is on GitHub and all compatibility checks pass, push its matching tag, for example `v0.9.0`. This triggers publication. The release job waits for the full matrix, compares the archived XPI with a fresh build and checks licenses. Betas and versions below `1.0.0` are marked as pre-releases.
4. Check that the release contains `zotero-yomitan.xpi` and `SHA256SUMS`. The workflow downloads and verifies both files before and after publishing. Check that each feed it belongs in lists the same version, download URL, SHA-256 hash and Zotero range.

If upload stops with a draft, inspect its assets and tag before removing an incomplete draft and retrying. If publication succeeds but the feed update fails, check branch permissions and the current feed, then rerun the failed job. It rechecks the published assets and refuses to replace conflicting metadata. For a faulty published version, withdraw its feed entry through a reviewed change and publish a corrected higher version. Existing installations need the higher version to update.

### Investigate a failed check

- **Reader and settings** — Run `npm run verify:zotero-api` for the Zotero API registry and private Reader boundaries, and `npm run verify:locales` for Fluent and preference bindings. Keep version-specific access in [the Reader adapter](src/reader/reader-adapter.js). The integration test checks actual API availability and disables and re-enables the plugin with readers open, verifying post-re-enable scanning.
- **Styles and markup** — After building, run `npm run verify:css`, `npm run verify:selectors`, and `npm run verify:accessibility` individually on the XPI. `verify:selectors` prints a full PASS/FAIL Yomitan DOM compatibility report for settings, modals, popup, CSS overrides, and preferences. Review new Gecko warnings against [the existing exceptions](scripts/interface.mjs). Static axe checks cover page metadata, ARIA and tab order. The live test checks toolbar focus and custom styles.
- **Archive** — Run `npm run verify:bundle` or `npm run verify:licenses` on the current XPI. Compare size changes with [the bundle limits](scripts/package-quality.mjs) and package notices with the pinned Yomitan installation.
- **Zotero** — Run `verify:anki`, `verify:lifecycle`, `verify:upstream-parity`, `verify:performance` or `verify:storage` for focused checks (`node tests/zotero.mjs --only=<scope>`), or `npm test` for the full integration scenario (PDF, rotated/no-text PDF, horizontal and vertical-rl `<ruby>`/multi-`<span>` EPUB, HTML Snapshot, tab unload/reload reattachment, live disable/re-enable). [tests/parity.mjs](tests/parity.mjs) compares both the pinned upstream translator corpus and live Anki Handlebars template rendering against upstream Yomitan. Inspect `dist/test-results.json` for timings on the small fixture.
- **Visual changes** — Run `npm run test:visual` on macOS with Zotero 10.0.11. Compare [the dark-theme references](tests/visual/darwin-10.0.11) with the screenshots in `dist/`. A pixel difference above 0.1% writes expected, actual and difference images under `dist/visual/`. Review changes before replacing a reference. Other environments need their own references.
- **Test strength** — Run `npm run test:coverage` for the modules listed in [package.json](package.json). Run `npm run test:mutation` to inspect surviving mutations across text normalization, HTTP policy, popup geometry, storage and the Reader adapter at `dist/mutation/index.html`.

## Review the Yomitan patch

The [registry](scripts/yomitan.json) pins the upstream commit and lists required bundles and assets. The port changes upstream files in three ways:

- **Build-time rewrite** ([asset-paths.mjs](scripts/asset-paths.mjs)): root-relative asset URLs and module script tags. The build fails on a reference that no rule covers.
- **Replaced modules** (`replacements` in the registry): a file under `src/yomitan/` is bundled instead of the upstream module. Verification pins the blob of the original.
- **Patch**: everything else.

The patch holds these groups of changes. Add a new change to one of them, or describe a new group here.

| Group                                                    | Upstream files under `ext/`                                                                                                                                                               |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Network requests go through Zotero HTTP                  | `request-builder.js`, `anki-connect.js`, `backend.js`, `dictionary-controller.js`, `dictionary-import-controller.js`                                                                      |
| Clipboard, file export and media opening use Zotero APIs | `clipboard-reader.js`, `backup-controller.js`, `anki-deck-generator-controller.js`, `display-content-manager.js`                                                                          |
| Zotero popup themes                                      | `options-schema.json`, `theme-controller.js`, `settings-display-controller.js`, `settings.html`                                                                                           |
| Frames and messaging under `chrome://`                   | `popup.js`, `frame-client.js`, `popup-preview-controller.js`, `popup-preview-frame.js`                                                                                                    |
| Workers, canvas media and Gecko compatibility            | `dictionary-database.js`, `dictionary-worker.js`, `structured-content-generator.js`, `display.js`, `css-style-applier.js`, `audio-system.js`, `anki-controller.js`, `modal-controller.js` |
| Extra stylesheets and page links                         | `popup.html`, `search.html`, `info.html`, `legal.html`, `popup-preview.html`, `settings.html`                                                                                             |

Each file in the [Git patch](patches/yomitan.patch) carries the full original and resulting blob IDs. Verification applies it to a temporary Git index. Keep `.build/yomitan` clean. If a local change blocks the build, move the checkout aside to preserve your edits and rerun `npm run verify:patches`.

1. Run `npm run build`, then `npm run upstream:compare`. It prints the pinned and remote HEAD commits and writes the upstream changes to patched and replaced files in `.build/yomitan-targets.diff`. A changed one fails verification even when every hunk still applies. It also lists changed files that the build ships unpatched; that list does not fail the command. Changes elsewhere need separate review via the printed comparison link. This command leaves the pin unchanged and never executes the candidate revision. CI runs it weekly in its own job.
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
- Added an in-process `chrome.*` / `Application` / `API` bridge (`src/chrome-shim.js`) and reader scanner (`src/reader-scanner.js`) for PDF, EPUB (including Shadow DOM chapters) and HTML snapshot documents.
- Rewrote asset paths for `chrome://yomitan/content/` at build time, replaced `TemplateRendererProxy` with a same-origin bridge, and applied [the reviewed patch](patches/yomitan.patch) for classic Web Worker loading, direct 2D canvas media rendering and native file export / external URL handling.
- Hid browser-extension-only settings sections in `addon/zotero-settings.css`.

Reviewed against repository scripts on 2026-12-22.
