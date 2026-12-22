import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
  buildIssueReportUrl,
  formatBytes,
  formatDiagnosticsMarkdown,
  sanitizeAnkiServerUrl,
  sanitizeDiagnosticText,
} from "../../src/core/diagnostics.js";

describe("sanitizeAnkiServerUrl", () => {
  it("strips credentials, query strings, and fragments from HTTP(S) URLs", () => {
    assert.equal(
      sanitizeAnkiServerUrl("http://user:pass@127.0.0.1:8765/anki?key=secret#top"),
      "http://127.0.0.1:8765/anki",
    );
    assert.equal(sanitizeAnkiServerUrl("https://anki.example.org/"), "https://anki.example.org");
    assert.equal(sanitizeAnkiServerUrl("  http://localhost:8765  "), "http://localhost:8765");
  });

  it("handles empty, unsupported schemes, and invalid URLs safely", () => {
    assert.equal(sanitizeAnkiServerUrl(""), "");
    assert.equal(sanitizeAnkiServerUrl(null), "");
    assert.equal(sanitizeAnkiServerUrl("file:///etc/passwd"), "(unsupported scheme)");
    assert.equal(sanitizeAnkiServerUrl("not a url"), "(invalid URL)");
  });
});

describe("sanitizeDiagnosticText", () => {
  it("redacts user home paths, URL credentials, query tokens, and JSON secrets", () => {
    assert.equal(
      sanitizeDiagnosticText("Error at file:///Users/alice/Zotero/profile/yomitan.json\nline 2"),
      "Error at file:///Users/<user>/Zotero/profile/yomitan.json | line 2",
    );
    assert.equal(
      sanitizeDiagnosticText("Failed /home/bob/data and C:\\Users\\carol\\AppData and file:///C:/Users/dave/doc.pdf"),
      "Failed /home/<user>/data and C:\\Users\\<user>\\AppData and file:///C:/Users/<user>/doc.pdf",
    );
    assert.equal(
      sanitizeDiagnosticText(
        'POST https://me:pw@host.test/api?apiKey=abc123 Authorization: Bearer tok_999 {"apiKey":"secret99"}',
      ),
      'POST https://<redacted>@host.test/api?apiKey=<redacted> Authorization: Bearer <redacted> {"apiKey":"<redacted>"}',
    );
    assert.equal(sanitizeDiagnosticText(""), "");
    const longText = "x".repeat(500);
    assert.equal(sanitizeDiagnosticText(longText).length, 400);
    assert.equal(sanitizeDiagnosticText(longText).endsWith("..."), true);
  });
});

describe("formatBytes", () => {
  it("formats byte counts across B, KB, MB, and GB ranges", () => {
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(2048), "2.0 KB");
    assert.equal(formatBytes(150 * 1024), "150 KB");
    assert.equal(formatBytes(15 * 1024 * 1024), "15.0 MB");
    assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024), "2.5 GB");
    assert.equal(formatBytes(-1), "unknown");
    assert.equal(formatBytes(null), "unknown");
  });
});

describe("buildIssueReportUrl", () => {
  it("builds a GitHub bug form URL from a repository homepage and handles fallbacks", () => {
    assert.equal(
      buildIssueReportUrl("https://github.com/example/zotero-yomitan/"),
      "https://github.com/example/zotero-yomitan/issues/new?template=bug_report.yml",
    );
    assert.equal(
      buildIssueReportUrl("https://github.com/example/zotero-yomitan/tree/main"),
      "https://github.com/example/zotero-yomitan/issues/new?template=bug_report.yml",
    );
    assert.equal(buildIssueReportUrl("https://example.org/help"), "https://example.org/help");
    assert.equal(buildIssueReportUrl("javascript:alert(1)"), "");
    assert.equal(buildIssueReportUrl(""), "");
  });
});

describe("formatDiagnosticsMarkdown", () => {
  const baseReport = {
    generatedAt: "2026-12-22T10:00:00.000Z",
    environment: {
      pluginId: "yomitan@ilyankin.github.io",
      pluginVersion: "0.2.0",
      upstreamRevision: "93f66dd291bf",
      homepageUrl: "https://github.com/example/zotero-yomitan",
      zoteroVersion: "10.0.11",
      geckoVersion: "140.17.0",
      platform: {os: "mac", arch: "arm64"},
      devicePixelRatio: 2,
      theme: "dark",
      uiLocale: "en-US",
      menuMode: "MenuManager",
      mainWindows: 1,
      debugLoggingEnabled: true,
      enabled: true,
      language: "ja",
    },
    backend: {
      ready: true,
      dictionaryDbReady: true,
      searchPipeline: {status: "ok", durationMs: 4, error: null},
      templateRenderer: {status: "ok", error: null},
      storageConfigured: true,
      storageExists: true,
      storageBytes: 4096,
      storageKeyCount: 4,
      idbUsageBytes: 12 * 1024 * 1024,
      idbQuotaBytes: 2 * 1024 * 1024 * 1024,
      activeContexts: 3,
      openPopups: 1,
    },
    audio: {
      enabled: true,
      autoPlay: false,
      enableDefaultSources: true,
      sourceTypes: ["jpod101", "custom"],
    },
    css: {
      scopingMode: "native-nesting",
      hasCustomPopupCss: true,
      hasCustomPopupOuterCss: false,
      dictionariesWithStyles: 1,
    },
    dictionaries: [
      {title: "JMdict", revision: "2026.12", enabled: true, hasStyles: true},
      {title: "Kanjidic", revision: "", enabled: false, hasStyles: false},
    ],
    readers: [
      {type: "epub", subWindows: 2, attachedHandles: 2, windowMode: "main"},
      {type: "pdf", subWindows: 2, attachedHandles: 1, windowMode: "detached"},
    ],
    settings: {
      scanInputs: ["shift+mouse"],
      deepDomScan: false,
      layoutAwareScan: true,
      scanOnDoubleClick: false,
      selectText: true,
      popupDisplayMode: "default",
      popupScalingFactor: 1,
      resultOutputMode: "group",
      hasCustomPopupCss: true,
      profileCount: 2,
    },
    extensions: [{id: "better-notes@example", name: "Better Notes", version: "2.1.0"}],
    recentErrors: ["reader(pdf): Error at /Users/alice/test.pdf"],
    debugLines: ["[Yomitan] backend ready for file:///C:/Users/alice/storage.json"],
    anki: {
      enabled: true,
      status: "ok",
      server: "http://127.0.0.1:8765",
      version: 6,
      error: null,
    },
    apis: [
      {name: "Zotero.Reader.registerEventListener", available: true},
      {name: "Zotero.MenuManager.registerMenu", available: false},
    ],
  };

  it("renders a full Markdown diagnostics report with collapsible details sections", () => {
    const md = formatDiagnosticsMarkdown(baseReport);
    assert.match(md, /### Yomitan for Zotero — Diagnostics Report/);
    assert.match(md, /Upstream Yomitan:\*\* `93f66dd291bf`/);
    assert.match(md, /Zotero:\*\* 10\.0\.11 \(Gecko 140\.17\.0\)/);
    assert.match(md, /mac \(arm64\), DPR 2x, theme `dark`/);
    assert.match(md, /Dictionary DB:\*\* ready/);
    assert.match(md, /Search Pipeline:\*\* ok \(4 ms\)/);
    assert.match(md, /Template Renderer:\*\* ok/);
    assert.match(md, /present \(4 keys, 4\.0 KB\)/);
    assert.match(md, /IndexedDB Usage:\*\* 12\.0 MB \/ 2\.0 GB/);
    assert.match(md, /#### Audio & CSS/);
    assert.match(md, /Audio:\*\* enabled \(auto-play off; sources: `default`, `jpod101`, `custom`\)/);
    assert.match(md, /CSS Scoping:\*\* `native-nesting`/);
    assert.match(md, /Custom Styles:\*\* popup `yes`, outer `no`, dictionary styles: 1/);
    assert.match(md, /<details><summary>Dictionaries \(1 enabled \/ 2 installed\)<\/summary>/);
    assert.match(md, /\*\*JMdict\*\* rev 2026\.12 \(enabled, custom CSS\)/);
    assert.match(md, /Reader #2: `pdf` \(1\/2 sub-window\(s\) attached, detached window\)/);
    assert.match(md, /<details><summary>Scanning &amp; Popup Settings<\/summary>/);
    assert.match(md, /Scan Inputs:\*\* `shift\+mouse`/);
    assert.match(md, /Custom Popup CSS:\*\* yes \| \*\*Profiles:\*\* 2/);
    assert.match(md, /<details><summary>Other Active Zotero Extensions \(1\)<\/summary>/);
    assert.match(md, /\*\*Better Notes\*\* \(`better-notes@example`\) v2\.1\.0/);
    assert.match(md, /<details><summary>Recent Plugin Errors \(1\)<\/summary>/);
    assert.match(md, /\/Users\/<user>\/test\.pdf/);
    assert.match(md, /Zotero Debug Logging:\*\* enabled/);
    assert.match(md, /<details><summary>Recent Zotero Debug Lines \(1\)<\/summary>/);
    assert.match(md, /file:\/\/\/C:\/Users\/<user>\/storage\.json/);
    assert.equal(md.includes("alice"), false);
  });

  it("handles empty dictionaries/readers/extensions/errors, unconfigured storage, and Anki errors", () => {
    const disabledMd = formatDiagnosticsMarkdown({
      ...baseReport,
      environment: {
        ...baseReport.environment,
        upstreamRevision: "",
        zoteroVersion: "",
        geckoVersion: "",
        debugLoggingEnabled: false,
        enabled: false,
      },
      backend: {
        ...baseReport.backend,
        ready: false,
        dictionaryDbReady: false,
        searchPipeline: {status: "skipped", durationMs: null, error: null},
        templateRenderer: {status: "not-checked", error: null},
        storageConfigured: false,
        storageExists: false,
        storageBytes: null,
        idbUsageBytes: null,
        idbQuotaBytes: null,
      },
      audio: {
        enabled: false,
        autoPlay: false,
        enableDefaultSources: false,
        sourceTypes: [],
      },
      css: {
        scopingMode: "legacy-fallback",
        hasCustomPopupCss: false,
        hasCustomPopupOuterCss: true,
        dictionariesWithStyles: 0,
      },
      dictionaries: [],
      readers: [],
      settings: null,
      extensions: [],
      recentErrors: [],
      debugLines: [],
      anki: {enabled: false, status: "disabled", server: "", version: null, error: null},
    });
    assert.match(disabledMd, /Zotero:\*\* unknown/);
    assert.match(disabledMd, /Zotero Debug Logging:\*\* disabled/);
    assert.match(disabledMd, /Yomitan Enabled:\*\* no/);
    assert.match(disabledMd, /Dictionary DB:\*\* not ready/);
    assert.match(disabledMd, /Search Pipeline:\*\* skipped \(no enabled dictionaries\)/);
    assert.equal(disabledMd.includes("Template Renderer:"), false);
    assert.match(disabledMd, /Audio:\*\* disabled/);
    assert.match(disabledMd, /CSS Scoping:\*\* `legacy-fallback`/);
    assert.match(disabledMd, /Custom Styles:\*\* popup `no`, outer `yes`, dictionary styles: 0/);
    assert.match(disabledMd, /Storage File:\*\* unconfigured/);
    assert.match(disabledMd, /Dictionaries \(0 enabled \/ 0 installed\)/);
    assert.match(disabledMd, /_\(none installed\)_/);
    assert.match(disabledMd, /_\(no readers open\)_/);
    assert.match(disabledMd, /_\(none\)_/);
    assert.match(disabledMd, /_\(no recent errors recorded\)_/);
    assert.match(disabledMd, /no \[Yomitan\] debug lines captured/);
    assert.match(disabledMd, /Status:\*\* disabled/);

    const errorMd = formatDiagnosticsMarkdown({
      ...baseReport,
      backend: {
        ...baseReport.backend,
        searchPipeline: {status: "error", durationMs: 9, error: "DB error at /Users/secret/db"},
        templateRenderer: {status: "error", error: "Timeout at /home/bob/frame"},
        storageConfigured: true,
        storageExists: false,
      },
      audio: {
        enabled: true,
        autoPlay: true,
        enableDefaultSources: false,
        sourceTypes: [],
      },
      anki: {
        enabled: true,
        status: "error",
        server: "http://127.0.0.1:8765",
        version: null,
        error: "Connection refused for /Users/secret/file",
      },
    });
    assert.match(errorMd, /Search Pipeline:\*\* error — DB error at \/Users\/<user>\/db/);
    assert.match(errorMd, /Template Renderer:\*\* error — Timeout at \/home\/<user>\/frame/);
    assert.match(errorMd, /Audio:\*\* enabled \(auto-play on; sources: none\)/);
    assert.match(errorMd, /Storage File:\*\* not created yet/);
    assert.match(
      errorMd,
      /Status:\*\* error at `http:\/\/127\.0\.0\.1:8765` — Connection refused for \/Users\/<user>\/file/,
    );
  });
});
