import assert from "node:assert/strict";
import {test} from "node:test";
import {zoteroMatrix} from "../../scripts/zotero-matrix.mjs";

test("pinned versions are always tested, with Zotero 7 as the only bzip2 archive", () => {
  const matrix = zoteroMatrix();
  assert.equal(matrix.length, 5);
  assert.deepEqual(
    matrix.map((item) => item.url.endsWith(".tar.bz2")),
    matrix.map((item) => item.zotero.startsWith("7.")),
  );
});

test("current channel versions are added once, from their own channel", () => {
  const beta = "12.0-beta.1+abc123";
  const matrix = zoteroMatrix({release: "11.0", beta});
  assert.equal(matrix.length, 6);
  assert.deepEqual(matrix.at(-1), {
    zotero: beta,
    url: "https://download.zotero.org/client/beta/12.0-beta.1%2Babc123/Zotero-12.0-beta.1%2Babc123_linux-x86_64.tar.xz",
  });
});
