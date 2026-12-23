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
import {
  BROWSER_ONLY_CLOSEST_TARGETS,
  BROWSER_ONLY_SECTIONS,
  hideBrowserOnlySettings,
} from "../src/settings-visibility.js";

/**
 * @typedef {{
 *   selector: string,
 *   expected: string,
 *   actual: number,
 *   passed: boolean,
 *   consumer: string,
 *   upstream: string,
 * }} SelectorCheckResult
 */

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

/**
 * @param {string} css
 * @returns {string[]}
 */
function extractCssSelectors(css) {
  /** @type {string[]} */
  const selectors = [];
  const seen = new Set();
  postcss.parse(css).walkRules((rule) => {
    parseSelector((root) => {
      root.each((selector) => {
        const text = selector.toString().trim();
        if (text && !seen.has(text)) {
          seen.add(text);
          selectors.push(text);
        }
      });
    }).processSync(rule.selector);
  });
  return selectors;
}

/**
 * @param {Document} doc
 * @param {string} html
 * @param {string[]} ids
 */
function appendTemplates(doc, html, ids) {
  const templates = new JSDOM(html).window.document;
  try {
    for (const id of ids) {
      const template = templates.getElementById(id);
      assert(templates.defaultView && template instanceof templates.defaultView.HTMLTemplateElement, id);
      doc.body.append(template.content.cloneNode(true));
    }
  } finally {
    templates.defaultView?.close();
  }
}

/**
 * @param {SelectorCheckResult[]} checks
 * @returns {string}
 */
export function formatSelectorReport(checks) {
  const lines = ["Yomitan DOM compatibility", ""];
  for (const check of checks) {
    lines.push(`${check.passed ? "PASS" : "FAIL"}  ${check.selector}`);
    if (!check.passed) {
      lines.push(`      Expected matches   ${check.expected}`);
      lines.push(`      Actual matches     ${check.actual}`);
      lines.push(`      Consumer           ${check.consumer}`);
      lines.push(`      Upstream           ${check.upstream}`);
    }
  }
  return lines.join("\n");
}

/**
 * @param {string} page
 * @param {string} html
 * @param {string} css
 * @param {string} modals
 * @param {string} [displayTemplates]
 * @returns {SelectorCheckResult[]}
 */
export function collectPageSelectors(page, html, css, modals, displayTemplates = "") {
  /** @type {SelectorCheckResult[]} */
  const checks = [];
  const dom = new JSDOM(html);
  const {document: doc} = dom.window;
  const upstream = `ext/${page}.html`;
  /**
   * @param {string} selector
   * @param {number} actual
   * @param {{exact?: number, min?: number, consumer: string, target?: string}} spec
   */
  const record = (selector, actual, spec) => {
    const passed = spec.exact !== undefined ? actual === spec.exact : actual >= (spec.min ?? 1);
    const expected = spec.exact !== undefined ? String(spec.exact) : `>= ${spec.min ?? 1}`;
    checks.push({selector, expected, actual, passed, consumer: spec.consumer, upstream: spec.target ?? upstream});
  };

  try {
    const links = doc.querySelectorAll('link[rel="stylesheet"]');
    assert.equal(
      links[links.length - 1]?.getAttribute("href"),
      "zotero-" + page + ".css",
      page + ": override must load last",
    );

    if (page === "settings") {
      if (modals) appendTemplates(doc, modals, ["shared-modals-template", "settings-modals-template"]);
      for (const id of BROWSER_ONLY_SECTIONS) {
        const heading = doc.getElementById(id)?.closest(".heading-container");
        const matched = heading && heading.nextElementSibling?.classList.contains("settings-group") ? 1 : 0;
        record(`#${id} (.heading-container + .settings-group)`, matched, {
          exact: 1,
          consumer: "src/settings-visibility.js",
        });
      }
      const clipboardWrapper = doc.getElementById("clipboard")?.closest(".heading-container")?.parentElement;
      const clipboardMatched =
        clipboardWrapper?.tagName === "DIV" && clipboardWrapper.nextElementSibling?.classList.contains("settings-group")
          ? 1
          : 0;
      record("#clipboard (wrapper + .settings-group)", clipboardMatched, {
        exact: 1,
        consumer: "src/settings-visibility.js",
      });
      const shortcutsGroup = doc.getElementById("shortcuts")?.closest(".heading-container")?.nextElementSibling;
      const shortcutsMatched =
        shortcutsGroup?.classList.contains("settings-group") &&
        shortcutsGroup.querySelector(":scope > .settings-item:first-child")
          ? 1
          : 0;
      record("#shortcuts (> .settings-item:first-child)", shortcutsMatched, {
        exact: 1,
        consumer: "src/settings-visibility.js",
      });
      for (const [descendantSelector, ancestorSelector] of BROWSER_ONLY_CLOSEST_TARGETS) {
        const nodes = [...doc.querySelectorAll(descendantSelector)];
        const matched = nodes.filter((node) => node.closest(ancestorSelector)).length;
        const ok = nodes.length > 0 && matched === nodes.length;
        record(descendantSelector, ok ? matched : 0, {
          min: 1,
          consumer: "src/settings-visibility.js",
        });
      }
      const outerCssHeader = doc.getElementById("custom-popup-outer-css")?.previousElementSibling;
      record(
        "#custom-popup-outer-css (.custom-popup-css-header)",
        outerCssHeader?.classList.contains("custom-popup-css-header") ? 1 : 0,
        {
          exact: 1,
          consumer: "src/settings-visibility.js",
        },
      );

      hideBrowserOnlySettings(doc);

      for (const selector of [
        ".status-footer-container",
        "#dictionary-import-file-input",
        "#custom-popup-css",
        "#dictionary-list",
        "#language-select",
        "#dictionary-import-modal",
      ]) {
        record(selector, doc.querySelectorAll(selector).length, {exact: 1, consumer: "src/settings.js"});
      }
    }

    if (page === "popup") {
      record("#dictionary-entries", doc.querySelectorAll("#dictionary-entries").length, {
        exact: 1,
        consumer: "src/popup.js",
      });
      if (displayTemplates) {
        const templatesDom = new JSDOM(displayTemplates);
        try {
          const templatesDoc = templatesDom.window.document;
          const allTemplates = [...templatesDoc.querySelectorAll("template")];
          /** @param {string} selector */
          const countInTemplates = (selector) =>
            allTemplates.reduce((sum, tpl) => sum + tpl.content.querySelectorAll(selector).length, 0);
          for (const selector of [".headword-term", '.action-button[data-action="save-note"]']) {
            record(selector, countInTemplates(selector), {
              min: 1,
              consumer: "src/popup.js",
              target: "ext/templates-display.html",
            });
          }
        } finally {
          templatesDom.window.close();
        }
      }
    }

    if (page === "diagnostics") {
      for (const selector of [
        "#diag-summary",
        "#diag-env",
        "#diag-backend",
        "#diag-dicts",
        "#diag-readers",
        "#diag-anki",
        "#diag-audio-css",
        "#diag-apis",
        "#diag-extensions",
        "#diag-errors",
        "#diag-markdown",
        "#diag-refresh-btn",
        "#diag-copy-btn",
        "#diag-save-btn",
        "#diag-issue-btn",
        "#diag-settings-btn",
      ]) {
        record(selector, doc.querySelectorAll(selector).length, {
          exact: 1,
          consumer: "src/diagnostics.js",
          target: "addon/diagnostics.html",
        });
      }
    }

    if (page === "diagnostics") {
      // Status tones are assigned at runtime, so the static page has no element with them.
      doc.body.insertAdjacentHTML("beforeend", '<span class="diag-good"></span><span class="diag-bad"></span>');
    }

    for (const selector of extractCssSelectors(css)) {
      record(selector, doc.querySelectorAll(selector).length, {
        min: 1,
        consumer: `addon/zotero-${page}.css`,
        target: page === "diagnostics" ? "addon/diagnostics.html" : upstream,
      });
    }
  } finally {
    dom.window.close();
  }
  return checks;
}

/** @param {string} page @param {string} html @param {string} css @param {string} modals */
export function checkPage(page, html, css, modals) {
  const checks = collectPageSelectors(page, html, css, modals);
  const failed = checks.filter((c) => !c.passed);
  assert.equal(failed.length, 0, formatSelectorReport(checks));
  return checks;
}

/** @param {Map<string,Buffer>} files @param {{verbose?: boolean}} [options] */
export function verifySelectors(files, {verbose = false} = {}) {
  /** @type {SelectorCheckResult[]} */
  const checks = [];
  for (const page of ["settings", "popup", "diagnostics"]) {
    const css = files.get(`zotero-${page}.css`)?.toString();
    assert(css !== undefined, "Missing styles for " + page);
    checks.push(
      ...collectPageSelectors(
        page,
        files.get(`${page}.html`)?.toString() ?? "",
        css,
        files.get("templates-modals.html")?.toString() ?? "",
        files.get("templates-display.html")?.toString() ?? "",
      ),
    );
  }
  const prefsXhtml = files.get("preferences.xhtml")?.toString();
  if (prefsXhtml) {
    const prefsDom = new JSDOM(
      '<root xmlns="http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul" xmlns:html="http://www.w3.org/1999/xhtml">' +
        prefsXhtml +
        "</root>",
      {contentType: "application/xml"},
    );
    try {
      const prefsDoc = prefsDom.window.document;
      for (const id of [
        "yomitan-prefpane",
        "yomitan-prefs-status",
        "yomitan-prefs-open-settings-btn",
        "yomitan-prefs-open-dicts-btn",
        "yomitan-prefs-open-diagnostics-btn",
        "yomitan-prefs-open-legal-btn",
      ]) {
        const count = prefsDoc.querySelectorAll(`#${id}`).length;
        checks.push({
          selector: `#${id}`,
          expected: "1",
          actual: count,
          passed: count === 1,
          consumer: "addon/preferences.js",
          upstream: "addon/preferences.xhtml",
        });
      }
    } finally {
      prefsDom.window.close();
    }
  }
  const failed = checks.filter((c) => !c.passed);
  if (verbose || failed.length > 0) {
    console.log(formatSelectorReport(checks));
  }
  assert.equal(failed.length, 0, `${failed.length} DOM selector check(s) failed`);
  console.log(`Verified ${checks.length} DOM selectors`);
  return checks;
}

/** @param {Map<string,Buffer>} files */
export async function verifyCss(files) {
  await verifyInlineStyles();
  for (const page of ["settings", "popup", "diagnostics"])
    assert(files.has("zotero-" + page + ".css"), "Missing styles for " + page);
  let count = 0;
  for (const [name, bytes] of files) {
    if (!name.endsWith(".css")) continue;
    const vars = new Set();
    if (name.startsWith("zotero-")) {
      const page = name.slice(7, -4);
      const html = files.get(page + ".html")?.toString() ?? "";
      const dom = new JSDOM(html);
      try {
        const links = dom.window.document.querySelectorAll('link[rel="stylesheet"]');
        assert.equal(links[links.length - 1]?.getAttribute("href"), name, page + ": override must load last");
        for (const link of links) {
          const sheet = files.get(link.getAttribute("href") ?? "");
          if (sheet)
            postcss.parse(sheet.toString()).walkDecls(/^--/, (d) => {
              vars.add(d.prop);
            });
        }
      } finally {
        dom.window.close();
      }
    }
    count += await checkCss(name, bytes.toString(), files, vars);
  }
  console.log(`Verified CSS resources and Gecko compatibility (${count} reviewed warnings)`);
}

/** @param {Map<string,Buffer>} files */
export async function verifyAccessibility(files) {
  const validate = new HtmlValidate({
    rules: {
      "no-dup-id": "error",
      "no-dup-attr": "error",
      "element-required-attributes": "error",
      "no-implicit-close": "error",
    },
  });
  for (const page of [
    "settings",
    "popup",
    "action-popup",
    "popup-preview",
    "search",
    "info",
    "background",
    "diagnostics",
    "template-renderer",
  ]) {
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
    try {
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
    } finally {
      window.close();
    }
  }
  console.log("Verified HTML and static axe accessibility rules");
}

/** @param {Map<string,Buffer>} files */
export async function verifyInterface(files) {
  await verifyCss(files);
  verifySelectors(files);
  await verifyAccessibility(files);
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
