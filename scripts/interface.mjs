import ts from "typescript";
import {readFileSync, readdirSync} from "node:fs";
import assert from "node:assert/strict";
import {posix} from "node:path";
import {JSDOM} from "jsdom";
import {HtmlValidate} from "html-validate";
import axe from "axe-core";
import postcss from "postcss";
import parseSelector from "postcss-selector-parser";
import values from "postcss-value-parser";
import stylelint from "stylelint";
import config from "../stylelint.config.mjs";
import {hideBrowserOnlySettings} from "../src/settings-visibility.js";

// Known optional features and partial-support warnings in the pinned upstream sheets.
// A new location or feature must be reviewed, even if the page already uses that feature.
const reviewed = new Set([
  "css/action-popup.css:60:intrinsic-width",
  "css/action-popup.css:61:intrinsic-width",
  "css/action-popup.css:311:intrinsic-width",
  "css/action-popup.css:344:intrinsic-width",
  "css/display.css:296:text-decoration",
  "css/display.css:298:css-has",
  "css/display.css:893:css-content-visibility",
  "css/display.css:1019:text-decoration",
  "css/settings.css:747:css-has",
  "css/settings.css:2584:css-has",
  ...[1807, 1838, 1907, 2016, 2201].map((line) => "css/settings.css:" + line + ":multicolumn"),
]);

/** @param {string} name @param {string} css @param {Map<string,Buffer>} files @param {Set<string>} [variables] */
export async function checkCss(name, css, files, variables = new Set()) {
  const sheet = postcss.parse(css, {from: name});
  sheet.walkAtRules(/^import$/i, () => assert.fail(name + ": unexpected @import"));
  sheet.walkDecls((d) => {
    if (d.prop.startsWith("--")) variables.add(d.prop);
  });
  sheet.walkDecls((d) => {
    values(d.value).walk((node) => {
      if (node.type !== "function") return;
      if (node.value.toLowerCase() === "url") {
        const url = node.nodes[0]?.value ?? "";
        if (/^(?:data:|#)/i.test(url)) return;
        const path = posix.join(posix.dirname(name), url.split(/[?#]/)[0]);
        assert(!/^(?:[a-z]+:|\/)/i.test(url) && files.has(path), name + ": unexpected CSS resource " + url);
      }
      if (
        name.startsWith("zotero-") &&
        node.value === "var" &&
        !node.nodes.some((n) => n.type === "div" && n.value === ",")
      ) {
        const key = node.nodes[0]?.value;
        assert(variables.has(key), name + ": missing variable " + key);
      }
    });
  });
  const rules = name.startsWith("zotero-")
    ? {...config.rules, "property-no-unknown": true, "declaration-property-value-no-unknown": true}
    : {"plugin/no-unsupported-browser-features": config.rules["plugin/no-unsupported-browser-features"]};
  const {results} = await stylelint.lint({code: css, config: {plugins: config.plugins, rules}});
  for (const warning of results[0].warnings) {
    const key = name + ":" + warning.line + ":" + warning.text.match(/feature "([^"]+)"/)?.[1];
    assert(reviewed.has(key), key + " " + warning.text);
  }
  return results[0].warnings.length;
}

/** @param {string} page @param {string} html @param {string} css @param {string} modals */
export function checkPage(page, html, css, modals) {
  const {document: doc} = new JSDOM(html).window;
  const links = doc.querySelectorAll('link[rel="stylesheet"]');
  assert.equal(
    links[links.length - 1]?.getAttribute("href"),
    "zotero-" + page + ".css",
    page + ": override must load last",
  );
  if (page === "settings") {
    const templates = new JSDOM(modals).window.document;
    for (const id of ["shared-modals-template", "settings-modals-template"]) {
      const template = templates.getElementById(id);
      assert(templates.defaultView && template instanceof templates.defaultView.HTMLTemplateElement, id);
      doc.body.append(template.content.cloneNode(true));
    }
    templates.defaultView?.close();
    hideBrowserOnlySettings(doc, (selector) => assert.fail("settings.js: missing " + selector));
    for (const id of ["dictionary-import-file-input", "custom-popup-css", "dictionary-list", "language-select"]) {
      assert.equal(doc.querySelectorAll("#" + id).length, 1, "settings: " + id);
    }
  }
  postcss.parse(css).walkRules((rule) => {
    parseSelector((root) => {
      root.each((selector) => {
        const text = selector.toString().trim();
        assert(doc.querySelector(text), page + ": stale CSS selector " + text);
      });
    }).processSync(rule.selector);
  });
  return doc;
}

/** @param {Map<string,Buffer>} files */
export async function verifyInterface(files) {
  await verifyInlineStyles();
  for (const page of ["settings", "popup"]) assert(files.has("zotero-" + page + ".css"), "Missing styles for " + page);
  const validate = new HtmlValidate({
    rules: {
      "no-dup-id": "error",
      "no-dup-attr": "error",
      "element-required-attributes": "error",
      "no-implicit-close": "error",
    },
  });
  let count = 0;
  for (const [name, bytes] of files) {
    if (!name.endsWith(".css")) continue;
    const vars = new Set();
    if (name.startsWith("zotero-")) {
      const page = name.slice(7, -4);
      const doc = checkPage(
        page,
        files.get(page + ".html")?.toString() ?? "",
        bytes.toString(),
        files.get("templates-modals.html")?.toString() ?? "",
      );
      for (const link of doc.querySelectorAll('link[rel="stylesheet"]')) {
        const sheet = files.get(link.getAttribute("href") ?? "");
        if (sheet)
          postcss.parse(sheet.toString()).walkDecls(/^--/, (d) => {
            vars.add(d.prop);
          });
      }
      doc.defaultView?.close();
    }
    count += await checkCss(name, bytes.toString(), files, vars);
  }
  console.log(`Verified CSS resources, Gecko compatibility (${count} reviewed warnings) and DOM selectors`);
  for (const page of ["settings", "popup", "background", "template-renderer"]) {
    const html = files.get(page + ".html")?.toString() ?? "";
    const report = await validate.validateString(html);
    assert(
      report.valid,
      page +
        ": " +
        report.results
          .flatMap((r) => r.messages.map((m) => m.line + " " + m.message))
          .slice(0, 5)
          .join(", "),
    );
    const {window} = new JSDOM(html);
    const results = await axe.run(window.document.documentElement, {
      runOnly: {
        type: "rule",
        values: [
          "html-has-lang",
          "html-lang-valid",
          "document-title",
          "aria-valid-attr",
          "aria-valid-attr-value",
          "aria-roles",
          "tabindex",
        ],
      },
    });
    assert(
      results.passes.some((rule) => rule.id === "document-title"),
      page + ": title audit did not pass",
    );
    assert(
      !results.violations.length,
      page + ": " + results.violations.map((v) => v.id + " " + v.nodes[0].target).join(", "),
    );
    window.close();
  }
  console.log("Verified HTML and static axe accessibility rules");
}

/** @param {string} file @param {string} source */
export function inlineStyles(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  /** @type {string[]} */
  const declarations = [];
  /** @param {ts.Expression} expression @returns {string} */
  function extract(expression) {
    if (ts.isStringLiteralLike(expression)) return expression.text;
    if (ts.isTemplateExpression(expression)) {
      // Reader overlay coordinates are measured at runtime. Validate their units with a sample value.
      return expression.head.text + expression.templateSpans.map((span) => "1" + span.literal.text).join("");
    }
    if (
      ts.isCallExpression(expression) &&
      ts.isPropertyAccessExpression(expression.expression) &&
      expression.expression.name.text === "join" &&
      ts.isArrayLiteralExpression(expression.expression.expression) &&
      expression.arguments.length === 1 &&
      ts.isStringLiteral(expression.arguments[0]) &&
      expression.arguments[0].text === ";"
    ) {
      return expression.expression.expression.elements.map(extract).join(";");
    }
    throw new Error(
      file +
        ": unsupported dynamic cssText assignment at " +
        tree.getLineAndCharacterOfPosition(expression.getStart(tree)).line,
    );
  }
  /** @param {ts.Node} node */
  function visit(node) {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === "cssText"
    )
      declarations.push(extract(node.right));
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return declarations;
}

async function verifyInlineStyles() {
  const files = readdirSync("src", {recursive: true, encoding: "utf8"})
    .filter((f) => f.endsWith(".js"))
    .map((f) => "src/" + f);
  const declarations = files.flatMap((file) => inlineStyles(file, readFileSync(file, "utf8")));
  for (const [, value] of readFileSync("addon/preferences.xhtml", "utf8").matchAll(/\bstyle="([^"]*)"/g))
    declarations.push(value);
  const css = declarations.map((value, i) => ".inline-" + i + "{" + value + "}").join("\n");
  await checkCss("zotero-inline.css", css, new Map());
  console.log("Verified " + declarations.length + " inline CSS blocks");
}
