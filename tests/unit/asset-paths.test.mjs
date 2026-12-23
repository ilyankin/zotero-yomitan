import {test} from "node:test";
import assert from "node:assert/strict";
import {rewriteAssetPaths} from "../../scripts/asset-paths.mjs";
import {changedShipped} from "../../scripts/patches.mjs";

const scripts = {"js/display/popup-main.js": "popup.js", "js/pages/generic-page-main.js": null};

test("root-relative assets become relative to the package and page links stay", () => {
  assert.equal(
    rewriteAssetPaths("css/a.css", "url('/images/a.svg') url(/data/fonts/b.ttf)", scripts),
    "url('../images/a.svg') url(../data/fonts/b.ttf)",
  );
  const page = [
    '<link href="/css/material.css">',
    '    <script src="/js/display/popup-main.js" type="module"></script>',
    '    <script src="/js/pages/generic-page-main.js" type="module"></script>',
    '<a href="/search.html">Search</a>',
    "",
  ].join("\n");
  assert.equal(
    rewriteAssetPaths("popup.html", page, scripts),
    [
      '<link href="css/material.css">',
      '    <script src="popup.js" defer></script>',
      '<a href="/search.html">Search</a>',
      "",
    ].join("\n"),
  );
});

test("new upstream references that no rule covers fail the build", () => {
  assert.throws(
    () => rewriteAssetPaths("new.html", '<script src="/js/new-main.js" type="module"></script>\n', scripts),
    /no bundle/,
  );
  for (const [file, contents] of [
    ["a.html", '<img src="/new-folder/a.svg">'],
    ["a.css", "url(/new-folder/a.svg)"],
  ])
    assert.throws(() => rewriteAssetPaths(file, contents, scripts), /unrewritten/);
});

test("upstream comparison lists shipped files that neither the patch nor a replacement covers", () => {
  const changed = ["ext/js/a.js", "ext/js/patched.js", "ext/js/unused.js", "package-lock.json", ""];
  assert.deepEqual(changedShipped(changed, ["ext/js/a.js", "ext/js/patched.js"], ["ext/js/patched.js"]), [
    "ext/js/a.js",
    "package-lock.json",
  ]);
});
