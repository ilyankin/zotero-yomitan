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

/** @param {string} file @param {string} code */
export function verifyReaderAccess(file, code) {
  const adapter = file === "src/reader/reader-adapter.js";
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  /** @param {ts.Node} node */
  function visit(node) {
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
  console.log("Verified Zotero Reader private API boundaries");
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
      "bootstrap.js": 110000,
      "settings.js": 3800000,
      "popup.js": 1100000,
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
