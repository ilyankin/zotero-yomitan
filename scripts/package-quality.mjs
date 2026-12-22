import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {zipSync} from "fflate";
import {JSDOM} from "jsdom";
import ts from "typescript";

const privateReaderFields = new Set([
  "_readers",
  "_window",
  "_iframeWindow",
  "_internalReader",
  "_primaryView",
  "_lastView",
  "_state",
  "_initPromise",
]);

const zoteroApiNamespaces = new Set([
  "Debug",
  "Groups",
  "HTTP",
  "Items",
  "Libraries",
  "MenuManager",
  "Notifier",
  "PreferencePanes",
  "Profile",
  "Reader",
]);

// Explicit registry of Zotero APIs used by the plugin.
// Any new Zotero.* usage or unisolated internal API fails verify:zotero-api until reviewed.
const zoteroApiRegistry = new Map(
  Object.entries({
    "Zotero.Debug.enabled": "documented",
    "Zotero.Debug.getConsoleViewerOutput": "documented",
    "Zotero.Groups.getGroupIDFromLibraryID": "documented",
    "Zotero.HTTP.CancelledException": "documented",
    "Zotero.HTTP.TimeoutException": "documented",
    "Zotero.HTTP.checkSecurity": "documented",
    "Zotero.HTTP.request": "documented",
    "Zotero.Items.get": "documented",
    "Zotero.Libraries.userLibraryID": "documented",
    "Zotero.MenuManager.registerMenu": "documented",
    "Zotero.MenuManager.unregisterMenu": "documented",
    "Zotero.Notifier.registerObserver": "documented",
    "Zotero.Notifier.unregisterObserver": "documented",
    "Zotero.PreferencePanes.register": "documented",
    "Zotero.PreferencePanes.unregister": "documented",
    "Zotero.Profile.dir": "documented",
    "Zotero.ProgressWindow": "documented",
    "Zotero.Reader._readers": "internal-reader",
    "Zotero.Reader.getByTabID": "documented",
    "Zotero.Reader.registerEventListener": "documented",
    "Zotero.Reader.unregisterEventListener": "documented",
    "Zotero.debug": "documented",
    "Zotero.getErrors": "documented",
    "Zotero.getMainWindow": "documented",
    "Zotero.getMainWindows": "documented",
    "Zotero.launchURL": "documented",
    "Zotero.locale": "documented",
    "Zotero.logError": "documented",
    "Zotero.uiReadyPromise": "documented",
    "Zotero.version": "documented",
  }),
);

/**
 * @param {ts.Expression} expr
 * @returns {boolean}
 */
function isZoteroRoot(expr) {
  if (ts.isIdentifier(expr)) return expr.text === "Zotero" || expr.text === "zotero";
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text === "Zotero";
  return false;
}

/** @param {string} file @param {string} code */
export function verifyReaderAccess(file, code) {
  const adapter = file === "src/reader/reader-adapter.js";
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  /** @param {ts.Node} node */
  function visit(node) {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      isZoteroRoot(node.expression.expression) &&
      zoteroApiNamespaces.has(node.expression.name.text)
    ) {
      const api = `Zotero.${node.expression.name.text}.${node.name.text}`;
      const category = zoteroApiRegistry.get(api);
      const {line} = tree.getLineAndCharacterOfPosition(node.name.getStart(tree));
      assert(category, `${file}:${line + 1} unregistered Zotero API ${api}`);
      if (category === "internal-reader") {
        assert(adapter, `${file}:${line + 1} internal Zotero Reader API must stay in reader-adapter.js: ${api}`);
      }
    } else if (ts.isPropertyAccessExpression(node) && isZoteroRoot(node.expression)) {
      const member = node.name.text;
      if (member !== "Yomitan" && !zoteroApiNamespaces.has(member)) {
        const api = `Zotero.${member}`;
        const {line} = tree.getLineAndCharacterOfPosition(node.name.getStart(tree));
        assert(zoteroApiRegistry.has(api), `${file}:${line + 1} unregistered Zotero API ${api}`);
      }
    }
    const key = ts.isPropertyAccessExpression(node)
      ? node.name
      : ts.isElementAccessExpression(node)
        ? node.argumentExpression
        : ts.isBindingElement(node)
          ? (node.propertyName ?? node.name)
          : undefined;
    if (key && (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && key.text.startsWith("_")) {
      const reader =
        (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
        /(?:^|\.)reader$/i.test(node.expression.getText(tree));
      if (adapter || reader || privateReaderFields.has(key.text)) {
        const {line} = tree.getLineAndCharacterOfPosition(key.getStart(tree));
        assert(
          adapter && privateReaderFields.has(key.text),
          `${file}:${line + 1} unreviewed Reader access ${key.text}`,
        );
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

export function verifyApi() {
  for (const root of ["src", "addon"]) {
    for (const path of readdirSync(root, {recursive: true, encoding: "utf8"})) {
      if (path.endsWith(".js")) verifyReaderAccess(root + "/" + path, readFileSync(join(root, path), "utf8"));
    }
  }
  const documented = [...zoteroApiRegistry.values()].filter((v) => v === "documented").length;
  console.log(
    `Verified Zotero API registry (${documented} documented APIs, ${privateReaderFields.size} internal Reader fields isolated to reader-adapter.js)`,
  );
}

/** @param {Map<string,Buffer>} files */
export function makeArchive(files) {
  // ZIP stores a local DOS date. Use the same local components in every timezone.
  return zipSync(Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), {
    level: 6,
    mtime: new Date(2000, 0, 1),
  });
}

/** @param {Map<string,Buffer>} files */
export function verifySize(files) {
  const limits = new Map(
    Object.entries({
      "background.js": 3100000,
      "bootstrap.js": 125000,
      "settings.js": 3800000,
      "popup.js": 1100000,
      "diagnostics.js": 40000,
      "reader-scanner.js": 260000,
      "template-renderer.js": 1050000,
      "dictionary-worker.js": 1500000,
      "preferences.js": 5000,
      "data/anki-compact-gloss-style.js": 3000,
    }),
  );
  let total = 0;
  for (const [name, data] of files) {
    total += data.length;
    if (name.endsWith(".js"))
      assert(
        data.length <= (limits.get(name) ?? 0),
        `${name}: unexpected bundle or size ${data.length} exceeds budget`,
      );
  }
  for (const name of limits.keys()) assert(files.get(name)?.length, "Missing bundle: " + name);
  assert(total <= 38000000, `Uncompressed XPI exceeds 38 MB: ${total}`);
  console.log(`Verified bundle budgets (${total} bytes unpacked)`);
}

/** @param {Map<string,Buffer>} files @param {string} vendor */
export function verifyLicenses(files, vendor) {
  assert.match(files.get("LICENSE")?.toString() ?? "", /GNU GENERAL PUBLIC LICENSE/);
  assert.match(files.get("legal.html")?.toString() ?? "", /src="legal-npm.html"/);
  const rows = new JSDOM(files.get("legal-npm.html")?.toString()).window.document.querySelectorAll("tbody tr");
  const names = new Set(Object.keys(JSON.parse(readFileSync(join(vendor, "package.json"), "utf8")).dependencies));
  for (const row of rows) {
    const [name, version, license] = [...row.querySelectorAll("td")].map((el) => el.textContent.trim());
    assert(names.delete(name), "Unknown or duplicate dependency: " + name);
    const meta = JSON.parse(readFileSync(join(vendor, "node_modules", name, "package.json"), "utf8"));
    assert.equal(version, meta.version, name + " license version");
    if (name === "kanji-processor" && license === "n/a") {
      const notice = readFileSync(join(vendor, "node_modules", name, "LICENSE"));
      assert.match(notice.toString(), /^MIT License/);
      assert(files.get("licenses/kanji-processor.txt")?.equals(notice), "Missing or modified kanji-processor license");
    } else {
      assert(license && license !== "n/a" && license === meta.license, name + " license mismatch: " + license);
    }
  }
  assert.equal(names.size, 0, "Missing license entries: " + [...names].join(", "));
  console.log("Verified dependency notices for " + rows.length + " upstream packages");
}
