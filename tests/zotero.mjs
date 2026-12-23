import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {existsSync} from "node:fs";
import {cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile} from "node:fs/promises";
import http from "node:http";
import {join, resolve} from "node:path";

import {compareScreenshots} from "./visual.mjs";
import {prepareCorpus, verifyParity, verifyTemplateParity} from "./parity.mjs";

const zipBin = existsSync("/usr/bin/zip") ? "/usr/bin/zip" : "zip";

function resolveZoteroBin() {
  if (process.env.ZOTERO_BIN) return process.env.ZOTERO_BIN;
  const macDefault = "/Applications/Zotero.app/Contents/MacOS/zotero";
  if (process.platform === "darwin" && existsSync(macDefault)) return macDefault;
  return "zotero";
}

async function removeTestWorkspace(dir) {
  if (process.platform === "darwin") {
    try {
      execFileSync("/bin/chmod", ["-RN", dir], {stdio: "ignore"});
    } catch {}
  }
  await rm(dir, {recursive: true, force: true});
}

const VALID_SCOPES = new Set(["all", "anki", "lifecycle", "parity", "performance", "storage"]);
const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
const onlyScope = onlyArg ? onlyArg.slice("--only=".length) : "all";
if (!VALID_SCOPES.has(onlyScope)) {
  throw new Error(`Invalid --only scope "${onlyScope}". Expected one of: ${[...VALID_SCOPES].join(", ")}`);
}

async function pruneOldTestWorkspaces(currentRoot, maxRetained = 2) {
  const buildDir = resolve(".build");
  let entries;
  try {
    entries = await readdir(buildDir, {withFileTypes: true});
  } catch {
    return;
  }
  const workspaces = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("test-")) continue;
    const fullPath = join(buildDir, entry.name);
    if (fullPath === currentRoot) continue;
    try {
      const info = await stat(fullPath);
      workspaces.push({fullPath, mtimeMs: info.mtimeMs});
    } catch {}
  }
  workspaces.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const stale of workspaces.slice(maxRetained)) {
    try {
      await removeTestWorkspace(stale.fullPath);
    } catch {}
  }
}

function createMinimalPdf(text, {rotate = 0, empty = false} = {}) {
  const escaped = text.replace(/([\\()])/g, "\\$1");
  const stream = empty ? "100 100 200 200 re f\n" : `BT\n/F1 24 Tf\n72 720 Td\n(${escaped}) Tj\nET\n`;
  const rotateEntry = rotate ? ` /Rotate ${rotate}` : "";
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${rotateEntry} /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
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

async function createVerticalJapaneseEpub(outPath, workDir) {
  const epubDir = join(workDir, "epub-vertical-src");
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
    <dc:identifier id="uid">urn:uuid:yomitan-zotero-vertical-epub</dc:identifier>
    <dc:title>縦書きテスト書籍</dc:title>
    <dc:language>ja</dc:language>
    <meta property="dcterms:modified">2026-12-22T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine page-progression-direction="rtl">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`,
  );
  await writeFile(
    join(epubDir, "OEBPS", "nav.xhtml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="ja">
<head><title>目次</title></head>
<body><nav epub:type="toc"><ol><li><a href="chapter1.xhtml">第一章</a></li><li><a href="chapter2.xhtml">第二章</a></li></ol></nav></body>
</html>`,
  );
  await writeFile(
    join(epubDir, "OEBPS", "chapter1.xhtml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="ja" style="writing-mode: vertical-rl;">
<head>
  <meta charset="utf-8"/>
  <title>第一章</title>
  <style>
    html, body { writing-mode: vertical-rl; font-size: 26px; line-height: 2; padding: 24px; }
    .inline-latin { writing-mode: horizontal-tb; display: inline-block; }
  </style>
</head>
<body>
  <p id="p-ruby"><ruby>内容<rt>ないよう</rt></ruby>を読む。</p>
  <p id="p-split"><span id="s1">打ち</span><span id="s2">込んでいた。</span></p>
  <p id="p-mixed">英語は<span id="s-en" class="inline-latin">English</span>です。</p>
</body>
</html>`,
  );
  await writeFile(
    join(epubDir, "OEBPS", "chapter2.xhtml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="ja" style="writing-mode: vertical-rl;">
<head><meta charset="utf-8"/><title>第二章</title></head>
<body><p id="ch2-p1">内容を読む。</p></body>
</html>`,
  );
  execFileSync(zipBin, ["-q", "-0", "-X", outPath, "mimetype"], {cwd: epubDir});
  execFileSync(zipBin, ["-q", "-r", "-u", outPath, "META-INF", "OEBPS"], {cwd: epubDir});
}

async function createSnapshotHtml(outPath) {
  await writeFile(
    outPath,
    `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <title>Yomitan Snapshot Test</title>
  <style>
    body { font-size: 24px; line-height: 1.8; padding: 24px; color: #111; background: #fff; }
    .article { max-width: 720px; }
    .badge { display: inline-block; padding: 2px 6px; border: 1px solid #ccc; }
  </style>
</head>
<body>
  <article class="article">
    <h1><a href="https://example.org/article">日本語スナップショット</a></h1>
    <p id="snap-p1"><span class="badge"><span id="snap-s1">打ち</span><span id="snap-s2">込んでいた。</span></span></p>
    <p id="snap-p2"><ruby>内容<rt>ないよう</rt></ruby>を読む。</p>
  </article>
</body>
</html>`,
    "utf8",
  );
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

const zoteroBin = resolveZoteroBin();
const root = await mkdtemp(resolve(".build/test-"));
await pruneOldTestWorkspaces(root, 2);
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
const rotatedPdfPath = join(fixturesDir, "rotated.pdf");
await writeFile(rotatedPdfPath, createMinimalPdf("English language", {rotate: 90}));
const emptyPdfPath = join(fixturesDir, "no-text.pdf");
await writeFile(emptyPdfPath, createMinimalPdf("", {empty: true}));
const epubPath = join(fixturesDir, "sample.epub");
await createMinimalEpub(epubPath, fixturesDir);
const verticalEpubPath = join(fixturesDir, "vertical.epub");
await createVerticalJapaneseEpub(verticalEpubPath, fixturesDir);
const snapshotPath = join(fixturesDir, "sample-snapshot.html");
await createSnapshotHtml(snapshotPath);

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
const mockStats = {
  optionsCount: 0,
  ankiOrigins: [],
  ankiCookies: [],
  ankiAccepts: [],
  ankiUserAgents: [],
  ankiReferers: [],
  ankiActions: [],
  ankiKeys: [],
  storedMedia: [],
  addedNotes: [],
  anonOrigins: [],
  anonCookies: [],
  anonUserAgents: [],
  anonReferers: [],
  localAudioCookies: [],
  localAudioAccepts: [],
  localAudioUserAgents: [],
  dictIndexHeaders: [],
  dictDownloadHeaders: [],
};
const slowTimers = new Set();
const contractErrors = [];

function handleAnkiAction(action, params = {}) {
  if (action === "version") return 6;
  if (action === "deckNames") return ["Default", "Japanese"];
  if (action === "modelNames") return ["Basic"];
  if (action === "modelFieldNames") return ["Front", "Back"];
  if (action === "apiReflect") {
    return {
      scopes: ["actions"],
      actions: [
        "version",
        "deckNames",
        "modelNames",
        "modelFieldNames",
        "canAddNotes",
        "canAddNotesWithErrorDetail",
        "findNotes",
        "notesInfo",
        "cardsInfo",
        "storeMediaFile",
        "addNote",
        "multi",
      ],
    };
  }
  if (action === "canAddNotes") {
    return (params.notes || []).map(() => true);
  }
  if (action === "canAddNotesWithErrorDetail") {
    return (params.notes || []).map(() => ({canAdd: true, error: null}));
  }
  if (action === "findNotes") {
    return [];
  }
  if (action === "notesInfo" || action === "cardsInfo") {
    return [];
  }
  if (action === "storeMediaFile") {
    const byteLength = typeof params.data === "string" ? Buffer.from(params.data, "base64").byteLength : 0;
    mockStats.storedMedia.push({filename: params.filename, byteLength});
    return params.filename;
  }
  if (action === "addNote") {
    mockStats.addedNotes.push(params.note);
    return 987654321;
  }
  if (action === "multi") {
    return (params.actions || []).map((sub) => handleAnkiAction(sub.action, sub.params || {}));
  }
  throw new Error("Unexpected AnkiConnect action: " + action);
}

const mockServer = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    mockStats.optionsCount++;
    res.writeHead(403);
    res.end("Preflight should never be sent");
    return;
  }
  const urlPath = (req.url || "/").split("?")[0];
  if (urlPath === "/anki-redirect") {
    res.writeHead(302, {Location: "/anki"});
    res.end();
    return;
  }
  if (urlPath === "/anki" && req.method === "POST") {
    mockStats.ankiOrigins.push(req.headers.origin ?? null);
    mockStats.ankiCookies.push(req.headers.cookie ?? null);
    mockStats.ankiAccepts.push(req.headers.accept ?? null);
    mockStats.ankiUserAgents.push(req.headers["user-agent"] ?? null);
    mockStats.ankiReferers.push(req.headers.referer ?? null);
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        const payload = JSON.parse(raw);
        assert.equal(payload.version, 2, "Expected upstream AnkiConnect protocol version 2");
        assert.equal(typeof payload.action, "string");
        assert(
          payload.params && typeof payload.params === "object" && !Array.isArray(payload.params),
          "Expected Anki parameters",
        );
        mockStats.ankiActions.push(payload.action);
        mockStats.ankiKeys.push(payload.key ?? null);
        const reply = handleAnkiAction(payload.action, payload.params || {});
        res.writeHead(200, {"Content-Type": "application/json"});
        res.end(JSON.stringify(reply));
      } catch (error) {
        contractErrors.push(error.message);
        res.writeHead(400, {"Content-Type": "application/json"});
        res.end(JSON.stringify({error: "bad json"}));
      }
    });
    return;
  }
  if (urlPath === "/anon-audio") {
    mockStats.anonOrigins.push(req.headers.origin ?? null);
    mockStats.anonCookies.push(req.headers.cookie ?? null);
    mockStats.anonUserAgents.push(req.headers["user-agent"] ?? null);
    mockStats.anonReferers.push(req.headers.referer ?? null);
    res.writeHead(200, {
      "Content-Type": "audio/mpeg",
      "Set-Cookie": "yomitan_test_cookie=leaked; Path=/",
    });
    res.end(Buffer.from("ID3mock-audio"));
    return;
  }
  if (urlPath === "/local-audio") {
    mockStats.localAudioCookies.push(req.headers.cookie ?? null);
    mockStats.localAudioAccepts.push(req.headers.accept ?? null);
    mockStats.localAudioUserAgents.push(req.headers["user-agent"] ?? null);
    res.writeHead(200, {"Content-Type": "audio/mpeg"});
    res.end(Buffer.from("ID3local"));
    return;
  }
  if (urlPath === "/dict-index.json") {
    mockStats.dictIndexHeaders.push({...req.headers});
    res.writeHead(200, {"Content-Type": "application/json"});
    res.end(
      JSON.stringify({
        title: "Test Dictionary",
        format: 3,
        revision: "2026.12.22",
        sequenced: true,
        isUpdatable: true,
        indexUrl: `${mockHttpBase}/dict-index.json`,
        downloadUrl: `${mockHttpBase}/dict-download.zip`,
      }),
    );
    return;
  }
  if (urlPath === "/dict-download.zip") {
    mockStats.dictDownloadHeaders.push({...req.headers});
    readFile(dictZipPath)
      .then((buf) => {
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Length": String(buf.byteLength),
        });
        res.end(buf);
      })
      .catch(() => {
        res.writeHead(500);
        res.end("read failed");
      });
    return;
  }
  if (urlPath === "/stall") {
    res.writeHead(200, {"Content-Type": "application/octet-stream", "Content-Length": "1048576"});
    res.write(Buffer.alloc(16, 0x42));
    const t = setTimeout(() => {
      slowTimers.delete(t);
      if (!res.writableEnded) res.end();
    }, 10000);
    slowTimers.add(t);
    req.on("close", () => {
      clearTimeout(t);
      slowTimers.delete(t);
    });
    return;
  }
  if (urlPath === "/redirect-ok") {
    res.writeHead(302, {Location: "/anon-audio"});
    res.end();
    return;
  }
  if (urlPath === "/redirect-to-data") {
    res.writeHead(302, {Location: "data:text/plain,blocked"});
    res.end();
    return;
  }
  if (urlPath === "/oversized") {
    const big = Buffer.alloc(65536, 0x41);
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(big.byteLength),
    });
    res.end(big);
    return;
  }
  if (urlPath === "/echo-headers") {
    res.writeHead(200, {"Content-Type": "application/json"});
    res.end(JSON.stringify(req.headers));
    return;
  }
  if (urlPath === "/slow") {
    const t = setTimeout(() => {
      slowTimers.delete(t);
      if (!res.writableEnded) {
        res.writeHead(200, {"Content-Type": "text/plain"});
        res.end("too late");
      }
    }, 10000);
    slowTimers.add(t);
    req.on("close", () => {
      clearTimeout(t);
      slowTimers.delete(t);
    });
    return;
  }
  res.writeHead(404);
  res.end("Not Found");
});

await new Promise((resolveListen) => {
  mockServer.listen(0, "127.0.0.1", resolveListen);
});
const mockPort = mockServer.address().port;
const mockHttpBase = `http://127.0.0.1:${mockPort}`;

const driverCode = await readFile("tests/driver.js", "utf8");
await writeFile(
  join(root, "driver", "bootstrap.js"),
  [
    `const EXPECTED_PROFILE = ${JSON.stringify(profile)};`,
    `const EXPECTED_DATA = ${JSON.stringify(data)};`,
    `const FIXTURE_DICT_ZIP = ${JSON.stringify(dictZipPath)};`,
    `const FIXTURE_PDF = ${JSON.stringify(pdfPath)};`,
    `const FIXTURE_ROTATED_PDF = ${JSON.stringify(rotatedPdfPath)};`,
    `const FIXTURE_EMPTY_PDF = ${JSON.stringify(emptyPdfPath)};`,
    `const FIXTURE_EPUB = ${JSON.stringify(epubPath)};`,
    `const FIXTURE_VERTICAL_EPUB = ${JSON.stringify(verticalEpubPath)};`,
    `const FIXTURE_SNAPSHOT = ${JSON.stringify(snapshotPath)};`,
    `const MOCK_HTTP_BASE = ${JSON.stringify(mockHttpBase)};`,
    `const TEST_ONLY = ${JSON.stringify(onlyScope)};`,
    "const structuredClone = (value) => Zotero.getMainWindow().structuredClone(value);",
    await prepareCorpus(),
    driverCode,
  ].join("\n"),
);
execFileSync(zipBin, ["-q", join(extensions, "driver@zotero.local.xpi"), "bootstrap.js", "manifest.json"], {
  cwd: join(root, "driver"),
});

const prefs = {
  "ui.systemUsesDarkTheme": 1,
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
  Object.entries(prefs)
    .map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`)
    .join("\n") + "\n",
);

async function launch(phase) {
  const resultFile = join(profile, "result.json");
  await rm(resultFile, {force: true});
  await writeFile(join(profile, "phase.txt"), phase);

  const proc = spawn(
    zoteroBin,
    ["-no-remote", "-headless", "-profile", profile, "-datadir", data, "-ZoteroDebugText"],
    {
      env: {...process.env, HOME: home, CFFIXED_USER_HOME: home, MOZ_NO_REMOTE: "1", MOZ_HEADLESS: "1"},
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const logs = [];
  const stderrTail = [];
  let leakedSecretInLogs = false;
  proc.stdout.on("data", (chunk) => {
    const text = chunk.toString();
    if (text.includes("secret-test-key")) leakedSecretInLogs = true;
    for (const line of text.split("\n")) {
      if (line.includes("Getting contents of ")) continue;
      if (
        /TypeError|ReferenceError|NS_ERROR|dead object|not defined|yomitan|driver@zotero|bootstrap\.js|JavaScript error|uncaught|extension.*(error|invalid)|MenuManager|PreferencePanes/i.test(
          line,
        ) &&
        !/https?:|authorization|proxy|token/i.test(line)
      ) {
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
  const timeout = setTimeout(() => proc.kill("SIGTERM"), 90000);
  const {code, signal} = await new Promise((res, rej) => {
    proc.on("error", rej);
    proc.on("exit", (exitCode, exitSignal) => res({code: exitCode, signal: exitSignal}));
  });
  clearTimeout(timeout);

  try {
    const result = JSON.parse(await readFile(resultFile, "utf8"));
    console.log(`[${phase}] Zotero ${result.version ?? "driver failure"}`);
    if (result.error) {
      console.error(logs.slice(-30).join("\n"));
      throw new Error(`Driver error in ${phase}: ${result.error}`);
    }
    if (code !== 0) {
      console.error("STDERR tail:\n" + stderrTail.join("\n"));
    }
    assert.equal(code, 0, `Zotero exited with code=${code} signal=${signal}`);
    if (process.env.EXPECTED_ZOTERO_VERSION) {
      assert.equal(result.version, process.env.EXPECTED_ZOTERO_VERSION, "Unexpected Zotero integration runtime");
    }
    assert.ok(Number.isInteger(result.pid) && result.pid > 0, `Expected positive Zotero pid, got ${result.pid}`);
    if (process.platform === "darwin") {
      assert.equal(result.pid, proc.pid);
    }
    assert.equal(
      leakedSecretInLogs,
      false,
      "AnkiConnect API key leaked into Zotero debug logs (logBodyLength must be 0)",
    );
    return result;
  } catch (error) {
    console.error("Recent Zotero logs:\n" + logs.slice(-35).join("\n"));
    throw error;
  }
}

async function checkStorageRecovery() {
  const file = join(profile, "yomitan-storage.json");
  const backup = JSON.parse(await readFile(file + ".bak", "utf8"));
  assert.equal(backup.testPersistence, "日本語");
  // This profile belongs to the test harness. Simulate damage only while Zotero is stopped.
  await writeFile(file, '{"incomplete":');
  const result = await launch("recovery");
  assert.equal(result.recovered, true);
  assert.equal(await readFile(file + ".corrupt", "utf8"), '{"incomplete":');
  const restored = JSON.parse(await readFile(file, "utf8"));
  assert.equal(restored.testPersistence, "日本語");
  assert.equal(restored.afterRecovery, true);
}

let testPassed = false;
try {
  assert.ok(manifest.icons && manifest.icons["48"] === "images/icon48.png", "Expected icons in manifest.json");
  assert.ok(
    typeof manifest.applications.zotero.update_url === "string" &&
      manifest.applications.zotero.update_url.startsWith("https://"),
    "Expected https update_url required by Zotero add-on manager",
  );
  const prefsXhtml = await readFile("addon/preferences.xhtml", "utf8");
  assert.ok(!/\bon(load|command|click)=/i.test(prefsXhtml), "Expected zero inline event handlers in preferences.xhtml");

  const first = await launch("first");
  if (onlyScope === "parity") {
    assert.equal(first.importedTitle, "Test Dictionary");
    assert.equal(first.templateRendererReady, true);
    await verifyTemplateParity(JSON.parse(await readFile(join(profile, "templates.json"), "utf8")));
    await verifyParity(JSON.parse(await readFile(join(profile, "translator.json"), "utf8")));
    testPassed = true;
    console.log("PARITY CHECKS PASSED");
  } else if (onlyScope === "performance") {
    assert.equal(first.popupLeakFree, true);
    console.log("Translator corpus (ms)", first.translatorMs, "warm p95 (ms)", first.warmLookupP95Ms);
    assert(first.warmLookupP95Ms >= 0 && first.warmLookupP95Ms < 100, "Warm lookup p95 exceeded 100ms");
    assert(first.translatorMs > 0 && first.translatorMs < 5000, "Upstream translator corpus exceeded 5s");
    testPassed = true;
    console.log("PERFORMANCE CHECKS PASSED");
  } else if (onlyScope === "lifecycle") {
    assert.equal(first.tabUnloadReattach, true, "Expected automatic reattach after Zotero tab unload/reload");
    assert.equal(first.readerLifecycle, true, "Expected live disable/cleanup/re-enable lifecycle to pass");
    testPassed = true;
    console.log("LIFECYCLE CHECKS PASSED");
  } else if (onlyScope === "storage") {
    assert.equal(first.importedTitle, "Test Dictionary");
    const second = await launch("second");
    assert.notEqual(first.pid, second.pid);
    assert.equal(second.persistedSettings, true);
    assert.equal(second.persistedDictionaryCount, 1);
    assert.equal(second.persistedLookupTerm, "打ち込む");
    await checkStorageRecovery();
    testPassed = true;
    console.log("STORAGE CHECKS PASSED");
  } else if (onlyScope === "anki") {
    assert.equal(first.ankiVersion, 6, "Expected AnkiConnect version via Zotero.HTTP.request");
    assert.deepEqual(first.ankiDecks, ["Default", "Japanese"]);
    assert.equal(first.ankiNoteId, 987654321);
    assert.equal(first.ankiRedirectStatus, 302, "Expected AnkiConnect 302 redirect to be blocked");
    assert.deepEqual(contractErrors, []);
    assert.equal(mockStats.optionsCount, 0, "Expected zero CORS OPTIONS preflights");
    assert.equal(first.popupAnkiSaveCompleted, true, "Expected DisplayAnki popup save-note click to succeed");
    assert.equal(first.popupAnkiErrorText, "", `Expected zero DisplayAnki UI errors, got: ${first.popupAnkiErrorText}`);
    const popupNote = mockStats.addedNotes.find((n) => n?.fields?.Front === "内容");
    assert.ok(popupNote, "Expected popup DisplayAnki note for 内容");
    assert.equal(popupNote.deckName, "Japanese");
    assert.equal(popupNote.modelName, "Basic");
    assert.ok(mockStats.storedMedia.some((m) => /^yomitan_browser_screenshot_.*\.png$/.test(m.filename)));
    assert.ok(mockStats.storedMedia.some((m) => /^yomitan_audio_.*\.mp3$/.test(m.filename)));
    testPassed = true;
    console.log("ANKI CHECKS PASSED");
  } else {
    assert.equal(first.readerLifecycle, true);
    assert.equal(first.tabUnloadReattach, true, "Expected automatic reattach after Zotero tab unload/reload");
    assert.equal(first.settingsLoaded, true);
    assert.ok(
      /Настройки и словари|Settings & Dictionaries/i.test(first.toolsMenuLabel),
      `Expected localized Tools menu label, got: ${first.toolsMenuLabel}`,
    );
    assert.equal(first.prefPaneRegistered, true, "Expected Yomitan PreferencePane to be registered");
    assert.equal(first.prefPaneCheck?.translated, true, "Expected PreferencePane Fluent labels to be translated");
    assert.ok(
      first.prefPaneCheck?.versionText?.includes(manifest.version),
      `Expected PreferencePane version text to include ${manifest.version}, got: ${first.prefPaneCheck?.versionText}`,
    );
    assert.ok(first.prefPaneCheck?.statusText?.length > 0, "Expected PreferencePane status summary to be populated");
    assert.equal(
      first.prefPaneCheck?.toolbarToggled,
      true,
      "Expected PreferencePane checkbox to toggle reader toolbar button",
    );
    assert.equal(first.manageDictsOpenedModal, true, "Expected Manage Dictionaries to open the dictionaries modal");
    assert.equal(
      first.manageDictsReopenedSameHash,
      true,
      "Expected Manage Dictionaries to reopen modal when #dictionaries hash is already set",
    );
    assert.equal(first.actionPopupOpened, true, "Expected toolbar button to open action popup");
    assert.equal(
      first.actionPopupLayoutOk,
      true,
      `Expected action popup layout OK, got: ${JSON.stringify(first.actionPopupLayout)}`,
    );
    assert.equal(first.actionPopupToggledEnable, true, "Expected action popup toggle to change general.enable");
    assert.equal(first.actionPopupSwitchedProfile, true, "Expected action popup to switch active profile");
    assert.equal(first.actionPopupOpenedSettings, true, "Expected action popup settings button to open Settings");
    assert.equal(first.searchTabCheck?.loaded, "true", "Expected search tab to load");
    assert.equal(first.searchTabCheck?.error, null, "Expected zero errors in search tab");
    assert.ok((first.searchTabCheck?.entryCount ?? 0) > 0, "Expected search tab to render dictionary entries");
    assert.equal(first.infoTabCheck?.loaded, "true", "Expected info tab to load");
    assert.equal(first.infoTabCheck?.error, null, "Expected zero errors in info tab");
    assert.ok(first.infoTabCheck?.version, "Expected info tab to show the version");
    assert.deepEqual(
      first.searchMenuCheck,
      {disabled: {search: false, info: true}, enabled: {search: true, info: true}},
      "Expected the Search menu item to follow its setting while Info stays",
    );
    assert.equal(first.popupPreviewCheck?.loaded, "true", "Expected popup preview frame to load");
    assert.equal(first.popupPreviewCheck?.error, null, "Expected zero errors in popup preview frame");
    assert.equal(first.popupPreviewCheck?.frameConnected, true, "Expected popup preview FrameClient to connect");
    assert.equal(first.popupPreviewCheck?.popupVisible, true, "Expected popup preview popup to be visible");
    assert.ok(
      (first.popupPreviewCheck?.innerEntryCount ?? 0) > 0,
      "Expected popup preview to render dictionary entries",
    );
    assert.ok(
      (first.popupPreviewCheck?.innerFrameRect?.width ?? 0) > 0 &&
        (first.popupPreviewCheck?.innerFrameRect?.height ?? 0) > 0,
      "Expected popup preview frame to have non-zero dimensions",
    );
    assert.equal(first.shimManifestVersion, manifest.version);
    assert.ok(first.shimPlatformInfo && first.shimPlatformInfo.os && first.shimPlatformInfo.arch);
    assert.ok(typeof first.shimUiLocale === "string" && first.shimUiLocale.length > 0);
    assert.equal(first.normalizedLatin, "language");
    assert.equal(first.normalizedCjk, "内容");
    assert.equal(first.toastShown, true, "Expected ProgressWindow toast to succeed");
    assert.equal(first.ankiVersion, 6, "Expected AnkiConnect version via Zotero.HTTP.request");
    assert.deepEqual(first.ankiDecks, ["Default", "Japanese"]);
    assert.equal(first.ankiNoteId, 987654321);
    assert.equal(first.ankiRedirectStatus, 302, "Expected AnkiConnect 302 redirect to be blocked");
    assert.deepEqual(contractErrors, []);
    assert.equal(mockStats.optionsCount, 0, "Expected zero CORS OPTIONS preflights");
    assert.ok(
      mockStats.ankiActions.includes("version") &&
        mockStats.ankiActions.includes("deckNames") &&
        mockStats.ankiActions.includes("addNote"),
    );
    assert.ok(
      mockStats.ankiOrigins.length >= 3 && mockStats.ankiOrigins.every((o) => o === null),
      "Expected no Origin header on AnkiConnect requests",
    );
    assert.ok(
      mockStats.ankiCookies.length >= 3 && mockStats.ankiCookies.every((c) => c === null),
      "Expected no Cookie header on AnkiConnect requests",
    );
    assert.ok(
      mockStats.ankiReferers.length >= 3 && mockStats.ankiReferers.every((r) => r === null),
      "Expected no Referer header on AnkiConnect requests",
    );
    assert.ok(
      mockStats.ankiAccepts.length >= 3 && mockStats.ankiAccepts.every((a) => a === "application/json"),
      "Expected Accept: application/json on AnkiConnect requests",
    );
    assert.ok(
      mockStats.ankiUserAgents.length >= 3 &&
        mockStats.ankiUserAgents.every((ua) => /^ZoteroYomitan\/[0-9.]+(?:-beta\.\d+)? \(.*Zotero /.test(ua || "")),
      `Expected ZoteroYomitan User-Agent on AnkiConnect requests, got: ${JSON.stringify(mockStats.ankiUserAgents)}`,
    );
    assert.ok(mockStats.ankiKeys.length >= 3 && mockStats.ankiKeys.every((k) => k === "secret-test-key"));
    assert.equal(first.anonText1, "ID3mock-audio");
    assert.equal(first.anonText2, "ID3mock-audio");
    assert.equal(first.anonContentType, "audio/mpeg");
    assert.ok(
      mockStats.anonOrigins.length >= 3 && mockStats.anonOrigins.every((o) => o === mockHttpBase),
      "Expected target Origin on fetchAnonymous",
    );
    assert.ok(
      mockStats.anonCookies.length >= 3 && mockStats.anonCookies.every((c) => c === null),
      "Expected Set-Cookie never persisted/replayed in fetchAnonymous",
    );
    assert.ok(
      mockStats.anonReferers.length >= 3 && mockStats.anonReferers.every((r) => r === null),
      "Expected no Referer header in fetchAnonymous",
    );
    assert.ok(
      mockStats.anonUserAgents.length >= 3 &&
        mockStats.anonUserAgents.every(
          (ua) => /Mozilla\/5\.0.*Gecko\//.test(ua || "") && !/ZoteroYomitan\//.test(ua || ""),
        ),
      `Expected default Gecko/Zotero UA on non-Wikimedia fetchAnonymous requests, got: ${JSON.stringify(mockStats.anonUserAgents)}`,
    );
    assert.ok(
      /^ZoteroYomitan\/[0-9.]+(?:-beta\.\d+)? \(.*Zotero /.test(first.wikimediaAutoUa || ""),
      `Expected Wikimedia-compliant app UA for commons.wikimedia.org, got: ${first.wikimediaAutoUa}`,
    );
    assert.equal(
      first.jishoAutoUa,
      null,
      "Expected non-Wikimedia audio host to keep default Gecko UA under userAgent=auto",
    );
    assert.equal(first.abortErrorName, "AbortError", "Expected AbortSignal to cancel Zotero.HTTP.request");
    assert.ok(first.abortElapsedMs < 4000, `Expected fast abort, got ${first.abortElapsedMs}ms`);
    assert.equal(
      first.inactivityErrorName,
      "TimeoutError",
      "Expected inactivityTimeout to abort stalled download with TimeoutError",
    );
    assert.ok(first.inactivityElapsedMs < 4000, `Expected fast inactivity timeout, got ${first.inactivityElapsedMs}ms`);
    assert.equal(first.localAudio?.contentType, "audio/mpeg");
    assert.equal(Buffer.from(first.localAudio?.data || "", "base64").toString("utf8"), "ID3local");
    assert.deepEqual(mockStats.localAudioCookies, [null]);
    assert.deepEqual(mockStats.localAudioAccepts, ["audio/*, */*;q=0.5"]);
    assert.ok(
      mockStats.localAudioUserAgents.every((ua) => /^ZoteroYomitan\/[0-9.]+(?:-beta\.\d+)? \(.*Zotero /.test(ua || "")),
      `Expected ZoteroYomitan UA on local audio, got: ${JSON.stringify(mockStats.localAudioUserAgents)}`,
    );
    assert.equal(
      first.dictUpdateDetected,
      true,
      "Expected DictionaryEntry.checkForUpdate to detect newer revision via Zotero.HTTP.request",
    );
    assert.equal(first.dictUpdateDownloadUrl, `${mockHttpBase}/dict-download.zip`);
    assert.equal(mockStats.dictIndexHeaders.length, 1);
    assert.equal(mockStats.dictIndexHeaders[0].accept, "application/json");
    assert.ok(
      /^ZoteroYomitan\/[0-9.]+(?:-beta\.\d+)? \(.*Zotero /.test(mockStats.dictIndexHeaders[0]["user-agent"] || ""),
      `Unexpected dict index UA: ${mockStats.dictIndexHeaders[0]["user-agent"]}`,
    );
    assert.equal(mockStats.dictIndexHeaders[0].cookie, undefined);
    assert.equal(mockStats.dictIndexHeaders[0].referer, undefined);
    const expectedZipSize = (await readFile(dictZipPath)).byteLength;
    assert.equal(
      first.dictUrlDownloadSize,
      expectedZipSize,
      "Expected DictionaryImportController._generateFilesFromUrls to download full ZIP via Zotero.HTTP.request",
    );
    assert.ok(first.dictUrlProgressEvents > 0, "Expected download progress events from Zotero.HTTP.request");
    assert.equal(mockStats.dictDownloadHeaders.length, 1);
    assert.equal(mockStats.dictDownloadHeaders[0].accept, "application/zip, application/octet-stream, */*;q=0.5");
    assert.ok(
      /^ZoteroYomitan\/[0-9.]+(?:-beta\.\d+)? \(.*Zotero /.test(mockStats.dictDownloadHeaders[0]["user-agent"] || ""),
      `Unexpected dict download UA: ${mockStats.dictDownloadHeaders[0]["user-agent"]}`,
    );
    assert.equal(mockStats.dictDownloadHeaders[0].cookie, undefined);
    assert.equal(mockStats.dictDownloadHeaders[0].referer, undefined);
    assert.equal(first.blockedFileScheme, true, "Expected file:// URL to be blocked");
    assert.equal(first.blockedChromeScheme, true, "Expected chrome:// URL to be blocked");
    assert.equal(first.redirectOkText, "ID3mock-audio", "Expected legitimate redirect to succeed");
    assert.equal(first.blockedDataRedirect, true, "Expected redirect to data: scheme to be blocked");
    assert.equal(first.blockedExternalToLoopbackRedirect, true, "Expected external -> loopback redirect to be blocked");
    assert.equal(first.blockedHttpsDowngradeRedirect, true, "Expected HTTPS -> HTTP downgrade redirect to be blocked");
    assert.equal(first.allowedHttpsRedirect, true, "Expected HTTPS -> HTTPS redirect to be allowed");
    assert.equal(first.blockedOversizedResponse, true, "Expected response exceeding maxResponseBytes to be aborted");
    assert.equal(first.echoedHeaders["x-allowed"], "yes");
    assert.equal(
      first.echoedHeaders["proxy-authorization"],
      undefined,
      "Expected Proxy-Authorization header to be stripped",
    );
    assert.equal(first.echoedHeaders.upgrade, undefined, "Expected Upgrade header to be stripped");
    assert.equal(first.echoedHeaders.cookie, undefined, "Expected Cookie header to be stripped");
    assert.equal(first.echoedHeaders.referer, undefined, "Expected Referer header to be stripped");
    assert.equal(first.echoedHeaders.host, `127.0.0.1:${mockPort}`, "Expected Host override to be ignored");
    assert.equal(first.liveClipTextType, "string");
    assert.equal(first.liveClipImgValid, true);
    assert.equal(first.decodedClipboardText, "Зотэро-клипборд");
    assert.equal(
      first.decodedClipboardImage,
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    );
    assert.equal(first.epubSelectionSentence, "内容を読む。", "Expected full extracted sentence on selection lookup");
    assert.equal(first.popupAnkiSaveCompleted, true, "Expected DisplayAnki popup save-note click to succeed");
    assert.equal(first.popupAnkiErrorText, "", `Expected zero DisplayAnki UI errors, got: ${first.popupAnkiErrorText}`);
    assert.equal(
      first.highlightVisibilityRestoredAfterScreenshot,
      true,
      "Expected highlight overlay visibility restored after clean screenshot capture",
    );
    const popupNote = mockStats.addedNotes.find((n) => n?.fields?.Front === "内容");
    assert.ok(
      popupNote,
      `Expected popup DisplayAnki note for 内容 in mockStats.addedNotes: ${JSON.stringify(mockStats.addedNotes)}`,
    );
    assert.equal(popupNote.deckName, "Japanese");
    assert.equal(popupNote.modelName, "Basic");
    assert.ok(
      popupNote.fields.Back.includes("内容を読む。"),
      `Expected full sentence in Back: ${popupNote.fields.Back}`,
    );
    assert.ok(popupNote.fields.Back.includes("sample"), `Expected documentTitle in Back: ${popupNote.fields.Back}`);
    assert.ok(
      /zotero:\/\/select\/library\/items\/[A-Z0-9]+/i.test(popupNote.fields.Back),
      `Expected Zotero deep-link in Back: ${popupNote.fields.Back}`,
    );
    assert.ok(
      /<img\s+src="yomitan_browser_screenshot_[^"]+\.png"\s*\/?>/i.test(popupNote.fields.Back),
      `Expected screenshot img in Back: ${popupNote.fields.Back}`,
    );
    assert.ok(
      popupNote.fields.Back.includes("Clipboard context note"),
      `Expected clipboard-text in Back: ${popupNote.fields.Back}`,
    );
    assert.ok(
      /\[sound:yomitan_audio_[^\]]+\.mp3\]/i.test(popupNote.fields.Back),
      `Expected audio tag in Back: ${popupNote.fields.Back}`,
    );
    assert.ok(
      mockStats.storedMedia.some((m) => /^yomitan_browser_screenshot_.*\.png$/.test(m.filename) && m.byteLength > 100),
      `Expected stored PNG screenshot in mockStats.storedMedia: ${JSON.stringify(mockStats.storedMedia)}`,
    );
    assert.ok(
      mockStats.storedMedia.some(
        (m) => /^yomitan_audio_.*\.mp3$/.test(m.filename) && m.byteLength === Buffer.byteLength("ID3mock-audio"),
      ),
      `Expected stored MP3 audio in mockStats.storedMedia: ${JSON.stringify(mockStats.storedMedia)}`,
    );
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
    assert.equal(first.diagnosticsLoaded, true, "Expected Diagnostics tab to render sanitized report");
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
    assert.ok(
      first.epubPopupTheme === "light" || first.epubPopupTheme === "dark",
      `Expected popup pageTheme, got: ${first.epubPopupTheme}`,
    );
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
    assert.equal(first.verticalWritingMode, "vertical-rl", "Expected vertical-rl writing mode in vertical EPUB");
    assert.equal(first.verticalRubyTerm, "内容", "Expected lookup through <ruby>/<rt> furigana in vertical EPUB");
    assert.equal(
      first.verticalSplitSpanTerm,
      "打ち込む",
      "Expected lookup across split <span> elements in vertical EPUB",
    );
    assert.equal(
      first.verticalResizedTerm,
      "打ち込む",
      "Expected lookup to keep working after dynamic font-size change",
    );
    assert.equal(first.rotatedPdfTerm, "English", "Expected lookup on 90-degree rotated PDF");
    assert.equal(first.emptyPdfErrors, 0, "Expected zero scanner errors on PDF without text layer");
    assert.equal(first.emptyPdfHighlights, 0, "Expected zero highlight boxes on PDF without text layer");
    assert.equal(first.snapshotReaderType, "snapshot", "Expected HTML fixture to open in Zotero Snapshot reader");
    assert.equal(first.snapshotHoverTerm, "打ち込む", "Expected Shift+Hover lookup across spans in Snapshot reader");
    assert.ok(first.snapshotHighlightCount > 0, "Expected highlight box on Snapshot Shift+Hover");
    assert.equal(first.snapshotSelectionTerm, "内容", "Expected selection lookup in Snapshot reader");
    assert.ok(
      /^zotero:\/\/select\/library\/items\/[A-Z0-9]+$/i.test(first.snapshotDeepLink),
      `Expected Zotero select deep-link for Snapshot, got: ${first.snapshotDeepLink}`,
    );
    assert.deepEqual(
      {popup: first.regressions, actionPopupClosedOutside: first.actionPopupClosedOutside},
      {popup: [], actionPopupClosedOutside: true},
    );
    await verifyTemplateParity(JSON.parse(await readFile(join(profile, "templates.json"), "utf8")));

    const second = await launch("second");
    assert.notEqual(first.pid, second.pid);
    assert.equal(second.persistedSettings, true);
    assert.equal(second.lifecycle, true);
    if (parseInt(second.version, 10) >= 11) assert.equal(second.secondWindowLookup, true);
    assert.deepEqual(second.reloadedTitles, ["Test Dictionary"]);
    await verifyParity(JSON.parse(await readFile(join(profile, "translator.json"), "utf8")));
    console.log("Translator corpus (ms)", second.translatorMs, "warm p95 (ms)", second.warmLookupP95Ms);
    assert(second.warmLookupP95Ms >= 0 && second.warmLookupP95Ms < 100, "Warm lookup p95 exceeded 100ms");
    assert(second.translatorMs > 0 && second.translatorMs < 5000, "Upstream translator corpus exceeded 5s");
    assert.equal(second.persistedDictionaryCount, 1);
    assert.equal(second.persistedLookupTerm, "打ち込む");
    await checkStorageRecovery();

    await mkdir("dist", {recursive: true});
    if (existsSync(join(profile, "settings.png"))) {
      await cp(join(profile, "settings.png"), "dist/settings.png");
    }
    if (existsSync(join(profile, "popup-structured.png"))) {
      await cp(join(profile, "popup-structured.png"), "dist/popup-structured.png");
    }
    await writeFile("dist/test-results.json", JSON.stringify({first, second}, null, 2) + "\n");
    if (process.argv.includes("--visual")) await compareScreenshots(first.version, profile);
    testPassed = true;
    console.log("ALL MVP CHECKS PASSED");
  }
} finally {
  for (const t of slowTimers) clearTimeout(t);
  await new Promise((resolveClose) => {
    mockServer.close(resolveClose);
  });
  await rm(join(extensions, "driver@zotero.local.xpi"), {force: true});
  if (testPassed && !process.env.KEEP_TEST_PROFILE) {
    await removeTestWorkspace(root);
  } else if (!testPassed) {
    console.error("Preserved failed test workspace:", root);
  }
}
