import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {zipSync, strToU8} from "fflate";
import {verifyArchive, verifyResources, verifyAddon} from "../../scripts/verification.mjs";

const source = (file) => readFileSync("addon/" + file, "utf8");

test("rejects a missing or stale file inside the actual XPI", () => {
  const bytes = Buffer.from("bundled");
  const expected = new Map([["popup.js", bytes]]);
  verifyArchive(zipSync({"popup.js": bytes}), expected);
  assert.throws(() => verifyArchive(zipSync({"popup.js": strToU8("original")}), expected), /popup.js/);
  assert.throws(() => verifyArchive(zipSync({}), expected), /popup.js/);
  assert.throws(() => verifyArchive(zipSync({"popup.js": bytes, "tests/driver.js": bytes}), expected), /driver.js/);
});

test("catches root paths, missing dependencies and WebExtension scripts in packaged pages", () => {
  const files = new Map([
    ["popup.js", Buffer.from("")],
    ["css/app.css", Buffer.from("body {background:url('../images/missing.svg')}")],
  ]);
  assert.throws(() => verifyResources(files), /missing.svg/);
  files.delete("css/app.css");
  for (const html of [
    "<script src='/js/popup.js'></script>",
    "<link href='bad.css' rel='stylesheet'>",
    "<script type=module src='popup.js'></script>",
  ]) {
    files.set("popup.html", Buffer.from(html));
    assert.throws(() => verifyResources(files), /popup.html/);
  }
});

test("catches bad Fluent syntax, variables, attributes and preference bindings", () => {
  verifyAddon(source);
  const change = (file, from, to) => () =>
    verifyAddon((path) => (path === file ? source(path).replace(from, to) : source(path)));
  for (const [before, after] of [
    ["$enabled", "$other"],
    [".label", ".other"],
    ["yomitan-menu-settings =", "broken ?"],
    ["yomitan-menu-settings", "yomitan-menu-lookup"],
  ]) {
    assert.throws(change("locale/ru/yomitan.ftl", before, after), /ru/);
  }
  assert.throws(change("preferences.xhtml", "yomitan-prefs-header", "yomitan-absent"), /yomitan-absent/);
  assert.throws(
    change("preferences.xhtml", "yomitan-prefs-open-settings-btn", "other"),
    /yomitan-prefs-open-settings-btn/,
  );
  assert.throws(change("preferences.xhtml", "<button", "<button onclick='bad()'"), /onclick/);
  assert.throws(
    () =>
      verifyAddon(source, false, ['export const PLUGIN_ID = "yomitan@ilyankin.github.io"; host.l10n("missing-key");']),
    /missing-key/,
  );
  assert.throws(
    () =>
      verifyAddon(source, false, [
        'export const PLUGIN_ID = "yomitan@ilyankin.github.io"; {"yomitan-missing-fb": "x"};',
      ]),
    /yomitan-missing-fb/,
  );
});

test("rejects inconsistent manifest ID, placeholder release metadata, and tag mismatches", () => {
  verifyAddon(source, true);
  assert.throws(
    () => verifyAddon((path) => (path === "manifest.json" ? source(path).replace("yomitan@", "wrong@") : source(path))),
    /ID/,
  );
  const manifest = JSON.parse(source("manifest.json"));
  const read = (path) => (path === "manifest.json" ? JSON.stringify(manifest) : source(path));
  manifest.applications.zotero.id = "yomitan@zotero.local";
  assert.throws(() => verifyAddon(read, true, ['export const PLUGIN_ID = "yomitan@zotero.local";']), /\.local/);

  manifest.applications.zotero.id = "yomitan@example.org";
  const hostSources = ['export const PLUGIN_ID = "yomitan@example.org";'];
  manifest.applications.zotero.update_url = "https://example.invalid/updates.json";
  assert.throws(() => verifyAddon(read, true, hostSources), /update_url/);

  const feed = manifest.version.includes("-beta.") ? "updates-beta.json" : "updates.json";
  manifest.applications.zotero.update_url = "https://example.org/" + feed;
  assert.throws(() => verifyAddon(read, true, hostSources, "v9.9.9"), /Release tag/);
  verifyAddon(read, true, hostSources, "v" + manifest.version);
});

test("requires the Zotero bundle and stylesheet even if an upstream page drops its tags", () => {
  const page = (html) =>
    new Map([
      ["popup.html", Buffer.from(html)],
      ["popup.js", Buffer.from("")],
      ["zotero-popup.css", Buffer.from("")],
    ]);
  const script = '<script src="popup.js" defer></script>';
  const css = '<link rel="stylesheet" href="zotero-popup.css">';
  verifyResources(page(script + css));
  assert.throws(() => verifyResources(page(css)), /popup.js/);
  assert.throws(() => verifyResources(page(script)), /zotero-popup.css/);
  assert.throws(() => verifyResources(page(script + script + css)), /popup.js/);
});
