import assert from "node:assert/strict";
import {makeArchive, verifyApi, verifyLicenses, verifySize} from "./package-quality.mjs";
import {verifyInterface} from "./interface.mjs";
import {existsSync, readFileSync} from "node:fs";
import {licenseFiles} from "./licenses.mjs";
import {cp, mkdir, mkdtemp, rm, readFile, readdir, writeFile} from "node:fs/promises";
import {join, relative, resolve, sep} from "node:path";
import {build} from "esbuild";
import {verifyAddon, verifyArchive, verifyResources} from "./verification.mjs";
import {verifyBundles} from "./patches.mjs";
import {rewriteAssetPaths} from "./asset-paths.mjs";
import {
  assets,
  bundles,
  checkout,
  copies,
  prepareLibraries,
  recordInputs,
  replacements,
  reviewedFiles,
  revision,
  scripts,
  upstream,
  vendor,
} from "./upstream.mjs";

const manifest = verifyAddon((file) => readFileSync(join("addon", file), "utf8"), process.argv.includes("--release"));
await checkout();
const files = await reviewedFiles();
await prepareLibraries();

/** @param {string} file */
function required(file) {
  const contents = files.get(file);
  if (!contents) throw new Error("Missing patch: " + file);
  return contents;
}
const stage = await mkdtemp(resolve(".build/package-"));
try {
  await cp("addon", stage, {recursive: true});
  await cp("LICENSE", join(stage, "LICENSE"));
  await writeFile(join(stage, "UPSTREAM"), `${upstream}/tree/${revision}\n`);
  for (const name of ["css", "fonts", "images", "data", "templates-display.html", "templates-settings.html"]) {
    await cp(join(vendor, "ext", name), join(stage, name), {recursive: true});
  }
  for (const [name, contents] of licenseFiles()) {
    await mkdir(join(stage, name, ".."), {recursive: true});
    await writeFile(join(stage, name), contents);
  }
  /** Upstream paths taken from the checkout, for the upstream comparison. */
  const shipped = new Set();
  for (const file of assets) await writeFile(join(stage, relative("ext", file)), required(file));
  for (const file of copies) await cp(join(vendor, file), join(stage, relative("ext", file)));
  for (const entry of await readdir(stage, {recursive: true, withFileTypes: true})) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    const file = relative(stage, path).split(sep).join("/");
    if (existsSync(join(vendor, "ext", file))) shipped.add("ext/" + file);
    if (!/\.(css|html)$/.test(file)) continue;
    const contents = await readFile(path, "utf8");
    const rewritten = rewriteAssetPaths(file, contents, scripts);
    if (rewritten !== contents) await writeFile(path, rewritten);
  }

  const bootstrapBuild = await build({
    write: false,
    logLevel: "silent",
    entryPoints: ["src/bootstrap.js"],
    outfile: join(stage, "bootstrap.js"),
    bundle: true,
    format: "iife",
    globalName: "__yomitanBootstrap",
    target: "firefox115",
    footer: {
      js: [
        "function install(...args) { return __yomitanBootstrap.install(...args); }",
        "function uninstall(...args) { return __yomitanBootstrap.uninstall(...args); }",
        "function startup(...args) { return __yomitanBootstrap.startup(...args); }",
        "function shutdown(...args) { return __yomitanBootstrap.shutdown(...args); }",
        "function onMainWindowLoad(...args) { return __yomitanBootstrap.onMainWindowLoad(...args); }",
        "function onMainWindowUnload(...args) { return __yomitanBootstrap.onMainWindowUnload(...args); }",
      ].join("\n"),
    },
    legalComments: "eof",
  });
  assert.equal(
    bootstrapBuild.warnings.length,
    0,
    "Unexpected bootstrap esbuild warnings: " + bootstrapBuild.warnings.map((w) => w.text).join("; "),
  );

  /** @type {Set<string>} */
  const loaded = new Set();
  const {metafile, outputFiles, warnings} = await build({
    write: false,
    logLevel: "silent",
    entryPoints: [
      "src/background.js",
      "src/popup.js",
      "src/action-popup.js",
      "src/popup-preview.js",
      "src/search.js",
      "src/info.js",
      "src/settings.js",
      "src/diagnostics.js",
      "src/template-renderer.js",
      "src/dictionary-worker.js",
      "src/reader-scanner.js",
    ],
    outdir: stage,
    bundle: true,
    metafile: true,
    format: "iife",
    target: "firefox115",
    alias: {yomitan: join(vendor, "ext")},
    plugins: [
      {
        name: "zotero-yomitan",
        setup(builder) {
          builder.onLoad({filter: /\.js$/}, ({path}) => {
            const file = relative(vendor, path).split(sep).join("/");
            const replacement = Object.hasOwn(replacements, file)
              ? replacements[/** @type {keyof typeof replacements} */ (file)]
              : null;
            if (!replacement && !Object.hasOwn(bundles, file)) return;
            if (loaded.has(file)) throw new Error(`Duplicate load of ${file}`);
            loaded.add(file);
            return {contents: replacement ? readFileSync(replacement.source, "utf8") : required(file)};
          });
        },
      },
    ],
    legalComments: "eof",
  });
  const unexpectedWarnings = warnings.filter(
    (w) =>
      !(
        w.id === "empty-import-meta" &&
        w.location?.file &&
        relative(vendor, w.location.file).split(sep).join("/") === "ext/js/application.js"
      ),
  );
  assert.equal(
    unexpectedWarnings.length,
    0,
    "Unexpected esbuild warnings: " +
      unexpectedWarnings.map((w) => `${w.location?.file}:${w.location?.line} ${w.text}`).join("; "),
  );
  const replaced = Object.entries(replacements).map(([file, {bundles}]) => [file, bundles]);
  verifyBundles(vendor, {...bundles, ...Object.fromEntries(replaced)}, loaded, metafile.outputs);
  console.log(`Verified ${loaded.size} patched and replaced modules in esbuild outputs`);
  for (const input of Object.keys(metafile.inputs)) {
    const file = relative(vendor, resolve(input)).split(sep).join("/");
    if (file.startsWith("ext/")) shipped.add(file);
  }
  await recordInputs([...shipped]);

  /** @type {Map<string, Buffer>} */
  const expected = new Map();
  for (const entry of await readdir(stage, {recursive: true, withFileTypes: true})) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath, entry.name);
    const file = relative(stage, path).split(sep).join("/");
    assert(
      entry.isFile() && !/(?:^|\/)(?:\.|tests\/|node_modules\/)|\.map$/.test(file),
      "Unexpected package file: " + file,
    );
    expected.set(file, await readFile(path));
  }
  for (const {path, contents} of [...bootstrapBuild.outputFiles, ...outputFiles]) {
    expected.set(relative(stage, path), Buffer.from(contents));
    await writeFile(path, contents);
  }
  for (const file of assets)
    assert.equal(expected.get(file.slice(4))?.toString(), rewriteAssetPaths(file, required(file), scripts), file);
  for (const file of [
    "bootstrap.js",
    "LICENSE",
    "UPSTREAM",
    "templates-display.html",
    "templates-settings.html",
    "background.html",
    "action-popup.html",
    "action-popup.js",
    "diagnostics.html",
    "diagnostics.js",
    "reader-scanner.js",
    "dictionary-worker.js",
    ...Object.values(manifest.icons),
  ])
    assert(expected.has(file), "Missing package file: " + file);
  verifyResources(expected);
  verifyApi();
  verifySize(expected);
  verifyLicenses(expected, vendor);
  await verifyInterface(expected);
  const output = "dist/zotero-yomitan.xpi";
  if (process.argv.includes("--verify-xpi")) {
    const actual = await readFile(output);
    verifyArchive(actual, expected);
    assert(actual.equals(makeArchive(expected)), "XPI bytes differ from canonical build");
  } else {
    const archive = makeArchive(expected);
    verifyArchive(archive, expected);
    await mkdir("dist", {recursive: true});
    await writeFile(output, archive);
  }
  console.log(`Verified ${expected.size} files in ${output}`);
} finally {
  await rm(stage, {recursive: true, force: true});
}
