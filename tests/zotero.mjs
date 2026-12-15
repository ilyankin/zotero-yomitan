import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {existsSync} from "node:fs";
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";

const zipBin = existsSync("/usr/bin/zip") ? "/usr/bin/zip" : "zip";

function createMinimalPdf(text) {
  const escaped = text.replace(/([\\()])/g, "\\$1");
  const stream = `BT\n/F1 24 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}endstream\nendobj\n`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

async function createMinimalEpub(outPath, workDir) {
  const epubDir = join(workDir, "epub-src");
  await mkdir(join(epubDir, "META-INF"), {recursive: true});
  await mkdir(join(epubDir, "OEBPS"), {recursive: true});
  await writeFile(join(epubDir, "mimetype"), "application/epub+zip");
  await writeFile(
    join(epubDir, "META-INF", "container.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
  );
  await writeFile(
    join(epubDir, "OEBPS", "content.opf"),
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:yomitan-zotero-test-epub</dc:identifier>
    <dc:title>Yomitan EPUB Test</dc:title>
    <dc:language>ja</dc:language>
    <meta property="dcterms:modified">2026-12-21T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`,
  );
  await writeFile(
    join(epubDir, "OEBPS", "nav.xhtml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="ja">
<head><title>TOC</title></head>
<body><nav epub:type="toc"><ol><li><a href="chapter1.xhtml">Chapter 1</a></li></ol></nav></body>
</html>`,
  );
  await writeFile(
    join(epubDir, "OEBPS", "chapter1.xhtml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="ja">
<head><meta charset="utf-8"/><title>Chapter 1</title></head>
<body style="font-size: 28px; line-height: 2; padding: 32px;">
  <p id="p1">打ち込んでいた。</p>
  <p id="p2">内容を読む。</p>
</body>
</html>`,
  );
  execFileSync(zipBin, ["-q", "-0", "-X", outPath, "mimetype"], {cwd: epubDir});
  execFileSync(zipBin, ["-q", "-r", "-u", outPath, "META-INF", "OEBPS"], {cwd: epubDir});
}

const root = await mkdtemp(resolve(".build/test-"));
const profile = join(root, "profile");
const data = join(root, "data");
const home = join(root, "home");
const extensions = join(profile, "extensions");
const fixturesDir = join(root, "fixtures");
for (const dir of [extensions, data, home, fixturesDir, join(root, "driver")]) {
  await mkdir(dir, {recursive: true});
}
console.log("Test workspace:", root);

const dictZipPath = join(fixturesDir, "valid-dictionary1.zip");
execFileSync(zipBin, ["-q", "-r", dictZipPath, "."], {
  cwd: resolve(".build/yomitan/test/data/dictionaries/valid-dictionary1"),
});
const pdfPath = join(fixturesDir, "sample.pdf");
await writeFile(pdfPath, createMinimalPdf("English language"));
const epubPath = join(fixturesDir, "sample.epub");
await createMinimalEpub(epubPath, fixturesDir);

const manifest = JSON.parse(await readFile("addon/manifest.json", "utf8"));
await cp("dist/zotero-yomitan.xpi", join(extensions, `${manifest.applications.zotero.id}.xpi`));

const driverManifest = {
  manifest_version: 2,
  name: "Isolated MVP test runner",
  version: manifest.version,
  applications: {
    zotero: {
      ...manifest.applications.zotero,
      id: "driver@zotero.local",
    },
  },
};
await writeFile(join(root, "driver", "manifest.json"), JSON.stringify(driverManifest));
const driverCode = await readFile("tests/driver.js", "utf8");
await writeFile(
  join(root, "driver", "bootstrap.js"),
  [
    `const EXPECTED_PROFILE = ${JSON.stringify(profile)};`,
    `const EXPECTED_DATA = ${JSON.stringify(data)};`,
    `const FIXTURE_DICT_ZIP = ${JSON.stringify(dictZipPath)};`,
    `const FIXTURE_PDF = ${JSON.stringify(pdfPath)};`,
    `const FIXTURE_EPUB = ${JSON.stringify(epubPath)};`,
    driverCode,
  ].join("\n"),
);
execFileSync(zipBin, ["-q", join(extensions, "driver@zotero.local.xpi"), "bootstrap.js", "manifest.json"], {
  cwd: join(root, "driver"),
});

const prefs = {
  "extensions.zotero.useDataDir": true,
  "extensions.zotero.dataDir": data,
  "extensions.zotero.sync.autoSync": false,
  "extensions.zotero.httpServer.enabled": false,
  "extensions.zotero.automaticScraperUpdates": false,
  "extensions.zotero.firstRun2": false,
  "extensions.zotero.firstRunGuidance": false,
  "extensions.zoteroMacWordIntegration.skipInstallation": true,
  "extensions.zoteroOpenOfficeIntegration.skipInstallation": true,
  "extensions.autoDisableScopes": 0,
  "extensions.startupScanScopes": 1,
  "extensions.update.enabled": false,
  "app.update.auto": false,
};
await writeFile(
  join(profile, "user.js"),
  Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n") + "\n",
);

async function launch(phase) {
  const resultFile = join(profile, "result.json");
  await rm(resultFile, {force: true});
  await writeFile(join(profile, "phase.txt"), phase);

  const proc = spawn(
    "/Applications/Zotero.app/Contents/MacOS/zotero",
    ["-no-remote", "-headless", "-profile", profile, "-datadir", data, "-ZoteroDebugText"],
    {
      env: {...process.env, HOME: home, CFFIXED_USER_HOME: home, MOZ_NO_REMOTE: "1", MOZ_HEADLESS: "1"},
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const logs = [];
  const stderrTail = [];
  proc.stdout.on("data", (chunk) => {
    for (const line of chunk.toString().split("\n")) {
      if (line.includes("Getting contents of ")) continue;
      if (/yomitan|driver@zotero|bootstrap\.js|JavaScript error|uncaught|extension.*(error|invalid)|MenuManager|PreferencePanes/i.test(line)
        && !/https?:|authorization|proxy|token/i.test(line)) {
        logs.push(line.slice(0, 350));
      }
    }
  });
  proc.stderr.on("data", (chunk) => {
    for (const line of chunk.toString().split("\n")) {
      if (line.trim()) {
        stderrTail.push(line.slice(0, 350));
        if (stderrTail.length > 40) stderrTail.shift();
      }
    }
  });
  const timeout = setTimeout(() => proc.kill("SIGTERM"), 60000);
  const {code, signal} = await new Promise((res, rej) => {
    proc.on("error", rej);
    proc.on("exit", (exitCode, exitSignal) => res({code: exitCode, signal: exitSignal}));
  });
  clearTimeout(timeout);

  try {
    const result = JSON.parse(await readFile(resultFile, "utf8"));
    console.log(`[${phase}]`, result);
    if (result.error) {
      console.error(logs.slice(-30).join("\n"));
      throw new Error(`Driver error in ${phase}: ${result.error}`);
    }
    if (code !== 0) {
      console.error("STDERR tail:\n" + stderrTail.join("\n"));
    }
    assert.equal(code, 0, `Zotero exited with code=${code} signal=${signal}`);
    assert.equal(result.pid, proc.pid);
    return result;
  } catch (error) {
    console.error("Recent Zotero logs:\n" + logs.slice(-35).join("\n"));
    throw error;
  }
}

try {
  assert.ok(manifest.icons && manifest.icons["48"] === "images/icon48.png", "Expected icons in manifest.json");
  assert.ok(
    typeof manifest.applications.zotero.update_url === "string" && manifest.applications.zotero.update_url.startsWith("https://"),
    "Expected https update_url required by Zotero add-on manager",
  );
  const prefsXhtml = await readFile("addon/preferences.xhtml", "utf8");
  assert.ok(!/\bon(load|command|click)=/i.test(prefsXhtml), "Expected zero inline event handlers in preferences.xhtml");

  const first = await launch("first");
  assert.equal(first.settingsLoaded, true);
  assert.ok(/Yomitan/i.test(first.toolsMenuLabel), `Expected localized Tools menu label, got: ${first.toolsMenuLabel}`);
  assert.equal(first.prefPaneRegistered, true, "Expected Yomitan PreferencePane to be registered");
  assert.equal(first.shimManifestVersion, manifest.version);
  assert.ok(first.shimPlatformInfo && first.shimPlatformInfo.os && first.shimPlatformInfo.arch);
  assert.ok(typeof first.shimUiLocale === "string" && first.shimUiLocale.length > 0);
  assert.equal(first.normalizedLatin, "language");
  assert.equal(first.normalizedCjk, "内容");
  assert.equal(first.toastShown, true, "Expected ProgressWindow toast to succeed");
  assert.equal(first.importedTitle, "Test Dictionary");
  assert.equal(first.dictionaryCountInUi, 1);
  assert.ok(first.recommendedJaCount > 0, "Expected recommended dictionaries for ja");
  assert.ok(first.recommendedEnCount > 0, "Expected recommended dictionaries for en");
  assert.ok(
    typeof first.capturedExternalUrl === "string" && first.capturedExternalUrl.startsWith("https://"),
    "Expected external link click to route through host.openExternalUrl",
  );
  assert.equal(first.templateRendererReady, true);
  assert.deepEqual(first.leakedBrowserControls, [], "Expected all browser-only settings controls to be hidden");
  assert.equal(first.legalLoaded, true);
  assert.equal(first.screenshotCaptured, true);
  assert.equal(first.contextMenuEnabledDefault, true);
  assert.equal(first.popupVisibleWhileOpen, true);
  assert.equal(first.popupHiddenAfterClose, true);
  assert.equal(first.popupHasParentId, true);
  assert.equal(first.popupHostMapped, true);
  assert.equal(first.altYIgnoredInInput, true);
  assert.equal(first.popupResizedWidth, 460);
  assert.equal(first.structuredContentRendered, true);
  assert.equal(first.epubHoverTerm, "打ち込む");
  assert.ok(first.epubHighlightCount > 0, "Expected highlight box on EPUB Shift+Hover");
  assert.equal(first.epubHighlightsAfterFocusOut, 0, "Expected highlights cleared when Zotero window loses focus");
  assert.equal(first.epubSelectionTerm, "内容");
  assert.ok(first.epubPopupTheme === "light" || first.epubPopupTheme === "dark", `Expected popup pageTheme, got: ${first.epubPopupTheme}`);
  assert.ok(
    /^zotero:\/\/select\/library\/items\/[A-Z0-9]+$/i.test(first.epubDeepLink),
    `Expected Zotero select deep-link for EPUB, got: ${first.epubDeepLink}`,
  );
  assert.ok(first.epubDocTitle.length > 0, "Expected real document title for EPUB");
  assert.equal(first.pdfHoverTerm, "English");
  assert.ok(first.pdfHighlightCount > 0, "Expected highlight box on PDF Shift+Hover");
  assert.equal(first.pdfSelectionTerm, "language");
  assert.ok(
    /^zotero:\/\/open-pdf\/library\/items\/[A-Z0-9]+(\?page=\d+)?$/i.test(first.pdfDeepLink),
    `Expected Zotero open-pdf deep-link for PDF, got: ${first.pdfDeepLink}`,
  );
  assert.ok(first.pdfDocTitle.length > 0, "Expected real document title for PDF");
  assert.equal(first.toolbarHasSvgIcon, true, "Expected reader toolbar button to use yomitan-icon.svg");

  const second = await launch("second");
  assert.notEqual(first.pid, second.pid);
  assert.equal(second.persistedDictionaryCount, 1);
  assert.equal(second.persistedLookupTerm, "打ち込む");

  await mkdir("dist", {recursive: true});
  if (existsSync(join(profile, "settings.png"))) {
    await cp(join(profile, "settings.png"), "dist/settings.png");
  }
  if (existsSync(join(profile, "popup-structured.png"))) {
    await cp(join(profile, "popup-structured.png"), "dist/popup-structured.png");
  }
  await writeFile("dist/test-results.json", JSON.stringify({first, second}, null, 2) + "\n");
  console.log("ALL MVP CHECKS PASSED");
} finally {
  await rm(join(extensions, "driver@zotero.local.xpi"), {force: true});
}
