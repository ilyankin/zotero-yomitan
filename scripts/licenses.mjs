import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import manifest from "../licenses/manifest.json" with {type: "json"};

/** @param {Buffer} bytes */
function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** @param {string} text */
function escape(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** Construct the canonical, offline license payload from reviewed, checked-in texts. */
export function licenseFiles() {
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  for (const entry of manifest.files) {
    const data = readFileSync(join("licenses", entry.file));
    assert.equal(digest(data), entry.sha256, "Changed license text: " + entry.file);
    files.set("licenses/" + entry.file, data);
  }
  files.set("licenses/manifest.json", readFileSync("licenses/manifest.json"));
  const notice = readFileSync("licenses/NOTICE.txt");
  files.set("NOTICE.txt", notice);
  const sections = manifest.files.map(
    ({file, source}) =>
      `<section><h2>${escape(file)}</h2><p>Source: <a href="${escape(source)}">${escape(source)}</a></p><pre>${escape(files.get("licenses/" + file)?.toString() ?? "")}</pre></section>`,
  );
  const html = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Licenses and notices</title></head><body><h1>Licenses and notices</h1><pre>${escape(notice.toString())}</pre><p><a href="LICENSE">GNU General Public License</a> · <a href="licenses/manifest.json">Source inventory</a></p>${sections.join("\n")}</body></html>\n`;
  files.set("legal-npm.html", Buffer.from(html));
  return files;
}

/** @param {Map<string, Buffer>} files */
export function verifyLicenseContents(files) {
  for (const [name, bytes] of licenseFiles()) {
    assert(files.get(name)?.equals(bytes), "Missing or modified license payload: " + name);
  }
}

/** @param {Map<string, Buffer>} files @param {string} vendor */
export function verifyLicensePayload(files, vendor) {
  verifyLicenseContents(files);
  assert.equal(
    digest(files.get("LICENSE") ?? Buffer.alloc(0)),
    digest(readFileSync(join(vendor, "LICENSE"))),
    "Yomitan GPL license text mismatch",
  );
  const upstream = JSON.parse(readFileSync("scripts/yomitan.json", "utf8"));
  assert.equal(manifest.revision, upstream.revision, "Review license inventory for new Yomitan revision");
  const dependencies = JSON.parse(readFileSync(join(vendor, "package.json"), "utf8")).dependencies;
  for (const name of Object.keys(dependencies)) {
    const path = "node_modules/" + name;
    assert(
      manifest.packages.some((pkg) => pkg.path === path),
      "Missing direct dependency inventory: " + name,
    );
    assert(
      manifest.files.some(
        (entry) =>
          entry.upstreamFile?.startsWith(path + "/") ||
          (name === "@resvg/resvg-wasm" && entry.file === "resvg-MPL-2.0.txt"),
      ),
      "Missing direct dependency license: " + name,
    );
  }
  for (const pkg of manifest.packages) {
    const meta = JSON.parse(readFileSync(join(vendor, pkg.path, "package.json"), "utf8"));
    assert.equal(meta.name, pkg.name, "License package name: " + pkg.path);
    assert.equal(meta.version, pkg.version, "License package version: " + pkg.path);
  }
  for (const entry of manifest.files) {
    if (entry.upstreamFile)
      assert.equal(
        digest(readFileSync(join(vendor, entry.upstreamFile))),
        entry.sha256,
        "Upstream license changed: " + entry.upstreamFile,
      );
  }
  // Source maps include components embedded by upstream's own bundler, which npm's
  // dependency graph omits. Any changed input requires a fresh notice review.
  const maps = readdirSync(join(vendor, "ext/lib"))
    .filter((name) => name.endsWith(".map"))
    .sort();
  assert.deepEqual(maps, Object.keys(manifest.maps).sort(), "License source-map inventory changed");
  for (const [name, hash] of Object.entries(manifest.maps))
    assert.equal(digest(readFileSync(join(vendor, "ext/lib", name))), hash, "Review embedded licenses: " + name);
  for (const [name, hash] of Object.entries(manifest.assets))
    assert.equal(digest(files.get(name) ?? Buffer.alloc(0)), hash, "Review asset license: " + name);
  assert(!files.has("lib/resvg.wasm"), "Review native Rust dependency licenses before distributing resvg.wasm");
  console.log(
    `Verified ${manifest.files.length} full license and notice texts, upstream packages and asset provenance`,
  );
}
