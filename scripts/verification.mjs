import assert from "node:assert/strict";
import {readdirSync, readFileSync} from "node:fs";
import {join, posix} from "node:path";
import {parse as parseFluent, Visitor} from "@fluent/syntax";
import {unzipSync} from "fflate";
import {parse as parseHtml} from "parse5";
import {SaxesParser} from "saxes";

/** @param {string} [rootDir] */
function collectHostSources(rootDir = ".") {
  /** @type {string[]} */
  const files = [join(rootDir, "src", "bootstrap.js")];
  for (const dir of ["host", "reader", "core"]) {
    const full = join(rootDir, "src", dir);
    for (const entry of readdirSync(full, {withFileTypes: true})) {
      if (entry.isFile() && entry.name.endsWith(".js")) {
        files.push(join(full, entry.name));
      }
    }
  }
  return files.sort().map((file) => readFileSync(file, "utf8"));
}

class Variables extends Visitor {
  names = new Set();
  /** @param {import("@fluent/syntax").VariableReference} node */
  visitVariableReference(node) {
    this.names.add(node.id.name);
  }
}

/** @param {string} source @param {string} locale */
function messages(source, locale) {
  const result = new Map();
  for (const entry of parseFluent(source, {}).body) {
    if (entry.type === "Junk") throw new Error(`${locale}: malformed Fluent message ${entry.content}`);
    if (entry.type !== "Message" && entry.type !== "Term") continue;
    const name = entry.id.name;
    assert(!result.has(name), `${locale}: duplicate ${name}`);
    const variables = new Variables();
    variables.visit(entry);
    const attrs = entry.attributes.map((a) => a.id.name).sort();
    assert.equal(new Set(attrs).size, attrs.length, `${locale}: duplicate attribute on ${name}`);
    result.set(name, {attrs, value: !!entry.value, variables: [...variables.names].sort()});
  }
  return result;
}

/** @param {(path:string)=>string} read @param {boolean} [release] @param {string[]} [hostSources] @param {string} [releaseTag] */
export function verifyAddon(
  read,
  release = false,
  hostSources = collectHostSources(),
  releaseTag = process.env.RELEASE_TAG || "",
) {
  const manifest = JSON.parse(read("manifest.json"));
  const app = manifest.applications.zotero;
  const hostCode = hostSources.join("\n");
  assert.equal(manifest.manifest_version, 2);
  assert.match(manifest.version, /^\d+(?:\.\d+){1,3}(?:-beta\.\d+)?$/);
  assert.match(String(app.strict_min_version || ""), /^\d+(?:\.\d+){1,3}$/, "Invalid strict_min_version");
  assert.match(String(app.strict_max_version || ""), /^\d+(?:\.\d+|\.\*)+$/, "Invalid strict_max_version");
  assert.ok(
    app.id && app.id === hostCode.match(/(?:export )?const PLUGIN_ID = "([^"]+)"/)?.[1],
    "Manifest ID differs from bootstrap host constants",
  );
  if (release) {
    assert(!/\.local$/i.test(app.id), "Placeholder .local plugin ID cannot be used in release builds");
    if (releaseTag) {
      assert.equal(releaseTag.replace(/^v/i, ""), manifest.version, "Release tag does not match manifest version");
    }
  }
  const url = new URL(app.update_url);
  assert(
    url.protocol === "https:" && !(release && /(?:^|\.)invalid\.?$/i.test(url.hostname)),
    "Invalid update_url for this build",
  );
  assert.equal(
    url.pathname.endsWith("/updates-beta.json"),
    manifest.version.includes("-beta."),
    "Beta versions, and only they, use updates-beta.json",
  );
  const base = messages(read("locale/en-US/yomitan.ftl"), "en-US");
  const locales = readdirSync("addon/locale", {withFileTypes: true})
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  for (const locale of ["ru", "ru-RU"]) assert(locales.includes(locale), "Missing locale " + locale);
  for (const locale of locales) {
    if (locale === "en-US") continue;
    const translated = messages(read(`locale/${locale}/yomitan.ftl`), locale);
    for (const [key, value] of base)
      assert.deepEqual(translated.get(key), value, `${locale}: translation mismatch for ${key}`);
    assert.equal(translated.size, base.size, `${locale}: unexpected translations`);
  }
  const ids = new Set();
  const parser = new SaxesParser({xmlns: true});
  parser.on("opentag", (tag) => {
    for (const {name, value} of Object.values(tag.attributes)) {
      if (name === "id") {
        assert(!ids.has(value), "Duplicate ID " + value);
        ids.add(value);
      }
      if (name === "data-l10n-id") assert(base.has(value), "Missing translation " + value);
      assert(!/^on/i.test(name), "Inline handler " + name);
    }
  });
  // Zotero supplies these namespaces when inserting the preference pane fragment.
  parser
    .write(
      '<root xmlns="http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul" xmlns:html="http://www.w3.org/1999/xhtml">' +
        read("preferences.xhtml") +
        "</root>",
    )
    .close();
  const prefs = read("preferences.js");
  for (const [, id] of prefs.matchAll(/"(yomitan-prefs-[\w-]+-btn|yomitan-prefs-status)"/g))
    assert(ids.has(id), "Missing preference " + id);
  for (const [, id] of (hostCode + "\n" + prefs).matchAll(/(?:\.l10n\(|setAttributes\?\.\(statusEl,\s*)"([\w-]+)"/g))
    assert(base.has(id), "Missing translation " + id);
  for (const [, id] of hostCode.matchAll(/"(yomitan-[\w-]+)"\s*:/g))
    assert(base.has(id), "Missing fallback translation " + id);
  return manifest;
}

/** @param {Map<string,Buffer>} files */
export function verifyResources(files) {
  for (const [file, bytes] of files) {
    /** @param {string} path */
    function check(path) {
      if (/^(?:data:|https?:|#)/.test(path)) return;
      const name = posix.join(posix.dirname(file), path.split(/[?#]/)[0]);
      assert(!path.startsWith("/") && files.has(name), `${file}: unresolved resource ${path}`);
    }
    if (file.endsWith(".css")) {
      for (const [, url] of bytes.toString().matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)) check(url);
    }
    if (!file.endsWith(".html")) continue;
    const page = file.slice(0, -5);
    /** @type {string[]} */
    const scripts = [];
    /** @type {string[]} */
    const styles = [];
    /** @param {import("parse5").DefaultTreeAdapterMap["node"]} node */
    function visit(node) {
      if ("tagName" in node) {
        const attrs = Object.fromEntries(node.attrs.map((attr) => [attr.name, attr.value]));
        if (node.tagName === "script") {
          assert(attrs.type?.toLowerCase() !== "module", file + ": unexpected module script");
          scripts.push(attrs.src);
        }
        if (node.tagName === "link" && attrs.rel === "stylesheet") styles.push(attrs.href);
        if (attrs.src) check(attrs.src);
        if (node.tagName === "link" && attrs.href) check(attrs.href);
        if ("content" in node) visit(node.content);
      }
      if ("childNodes" in node) node.childNodes.forEach(visit);
    }
    visit(parseHtml(bytes.toString()));
    if (
      [
        "popup",
        "action-popup",
        "popup-preview",
        "search",
        "info",
        "settings",
        "background",
        "diagnostics",
        "template-renderer",
      ].includes(page)
    ) {
      assert.deepEqual(scripts, [page + ".js"], file + ": expected a single " + page + ".js");
    }
    if (["popup", "settings", "diagnostics"].includes(page)) {
      const css = "zotero-" + page + ".css";
      assert.equal(styles.filter((path) => path === css).length, 1, file + ": expected a single " + css);
    }
    if (page === "legal") assert.equal(scripts.length, 0, "legal.html must be static");
  }
}

/** @param {Uint8Array} bytes @param {Map<string,Buffer>} expected */
export function verifyArchive(bytes, expected) {
  const archive = unzipSync(bytes);
  for (const [name, contents] of expected) {
    assert(archive[name] && contents.equals(archive[name]), `Missing or modified XPI entry: ${name}`);
  }
  for (const name of Object.keys(archive)) {
    if (!name.endsWith("/")) assert(expected.has(name), `Unexpected XPI entry: ${name}`);
  }
}
