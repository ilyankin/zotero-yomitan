import assert from "node:assert/strict";
import {test} from "node:test";
import {verifyReaderAccess, makeArchive, verifySize} from "../../scripts/package-quality.mjs";
import {
  checkCss,
  checkPage,
  collectPageSelectors,
  formatSelectorReport,
  inlineStyles,
} from "../../scripts/interface.mjs";

test("reader internals and Zotero API registry are strictly enforced", () => {
  verifyReaderAccess("src/host/host.js", "// reader._window\nconst id = reader.itemID;\nZotero.logError(id);");
  verifyReaderAccess("src/reader/reader-adapter.js", "const list = zotero?.Reader?._readers;");
  assert.throws(() => verifyReaderAccess("src/host/host.js", 'reader?.["_iframeWindow"]'), /_iframeWindow/);
  assert.throws(() => verifyReaderAccess("src/reader/reader-adapter.js", "reader._newView"), /_newView/);
  assert.throws(() => verifyReaderAccess("src/host/host.js", "Zotero.Reader._readers"), /internal Zotero Reader API/);
  assert.throws(() => verifyReaderAccess("src/host/host.js", "Zotero.UndocumentedApi()"), /unregistered Zotero API/);
  assert.throws(() => verifyReaderAccess("src/host/host.js", "Zotero.Items._secret()"), /unregistered Zotero API/);
});

test("archive bytes are independent of traversal order and file size limits are enforced", () => {
  const entries = [
    ["b.txt", Buffer.from("abc")],
    ["a.txt", Buffer.from("def")],
  ];
  assert.deepEqual(makeArchive(new Map(entries)), makeArchive(new Map(entries.reverse())));
  assert.throws(() => verifySize(new Map([["bootstrap.js", Buffer.alloc(200000)]])), /bootstrap.js/);
});

test("UI checks catch unsupported CSS, missing assets, stale selectors and cascade inversions", async () => {
  const files = new Map();
  for (const css of [
    'a{background:url("gone.svg")}',
    '@import "other.css";',
    "a:has(rt){display:none}",
    "a{color:var(--missing)}",
  ]) {
    await assert.rejects(checkCss("zotero-popup.css", css, files));
  }
  const style = '<link rel="stylesheet" href="zotero-popup.css">';
  const page = '<!doctype html><html lang="en"><head><title>Test</title>';
  assert.throws(
    () => checkPage("popup", page + style + '<link rel="stylesheet" href="css/display.css">', "body {}", ""),
    /last/,
  );
  assert.throws(() => checkPage("popup", page + style, ".removed {}", ""), /FAIL\s+\.removed/);
  const checks = collectPageSelectors(
    "popup",
    page + style + '</head><body><div id="dictionary-entries"></div></body></html>',
    "body {} .missing {}",
    "",
  );
  const report = formatSelectorReport(checks);
  assert.match(report, /Yomitan DOM compatibility/);
  assert.match(report, /PASS\s+#dictionary-entries/);
  assert.match(
    report,
    /FAIL\s+\.missing[\s\S]*Expected matches\s+>= 1[\s\S]*Actual matches\s+0[\s\S]*Consumer\s+addon\/zotero-popup\.css[\s\S]*Upstream\s+ext\/popup\.html/,
  );
});

test("inline CSS extraction preserves units and rejects unknown expressions", () => {
  assert.deepEqual(inlineStyles("overlay.js", 'box.style.cssText = ["top: 0", `width: ${rect.width}px`].join(";")'), [
    "top: 0;width: 1px",
  ]);
  assert.throws(() => inlineStyles("overlay.js", "box.style.cssText = computed"), /dynamic cssText/);
});
