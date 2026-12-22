import assert from "node:assert/strict";
import {test} from "node:test";
import {licenseFiles, verifyLicenseContents} from "../../scripts/licenses.mjs";

const payload = () => licenseFiles();

test("license payload includes full notices and rejects missing or changed texts", () => {
  verifyLicenseContents(payload());
  for (const name of licenseFiles().keys()) {
    const files = payload();
    files.delete(name);
    assert.throws(() => verifyLicenseContents(files), /Missing or modified license payload/);
    files.set(name, Buffer.from("changed"));
    assert.throws(() => verifyLicenseContents(files), /Missing or modified license payload/);
  }
});

test("reviewed license inventory retains every required text", () => {
  const files = licenseFiles();
  for (const name of [
    "npm/@zip.js__zip.js-2.7.54-LICENSE",
    "npm/ajv-8.17.1-LICENSE",
    "npm/css-what-6.1.0-LICENSE",
    "npm/cssom-0.5.0-LICENSE.txt",
    "npm/dexie-4.0.11-LICENSE",
    "npm/dexie-4.0.11-NOTICE",
    "npm/dexie-export-import-4.1.4-LICENSE",
    "npm/dom-serializer-2.0.0-LICENSE",
    "npm/domelementtype-2.3.0-LICENSE",
    "npm/domhandler-5.0.3-LICENSE",
    "npm/handlebars-4.7.8-LICENSE",
    "npm/hangul-js-0.2.6-LICENSE",
    "npm/htmlparser2-10.0.0-LICENSE",
    "npm/entities-6.0.0-LICENSE",
    "npm/kanji-processor-1.0.2-LICENSE",
    "npm/linkedom-0.18.10-LICENSE",
    "npm/parse5-7.2.1-LICENSE",
    "npm/source-map-0.6.1-LICENSE",
    "npm/uhyphen-0.2.0-LICENSE",
    "npm/@kbn__handlebars-1.0.0-LICENSE",
    "noto-sans-jp-OFL.txt",
    "kanji-stroke-orders-copyright.txt",
    "resvg-MPL-2.0.txt",
    "boolbase-LICENSE.txt",
    "embedded/tslib-2.3.1-package__LICENSE.txt",
    "embedded/safari-14-idb-fix-3.0.0-package__LICENSE",
    "clarinet-LICENSE.txt",
    "babel-helpers-LICENSE.txt",
    "embedded/typeson-5.18.2-LICENSE-MIT.txt",
    "embedded/typeson-registry-1.0.0-alpha.39-LICENSE-MIT.txt",
    "embedded/base64-arraybuffer-es6-1.0.0-LICENSE-MIT.txt",
    "embedded/base64-arraybuffer-es6-0.7.0-LICENSE-MIT.txt",
    "embedded/typeson-6.1.0-LICENSE-MIT.txt",
  ])
    assert(files.has("licenses/" + name), "Missing reviewed license: " + name);
});
