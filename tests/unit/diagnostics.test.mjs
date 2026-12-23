import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
  buildIssueReportUrl,
  formatBytes,
  formatDiagnosticsMarkdown,
  sanitizeAnkiServerUrl,
  sanitizeDiagnosticText,
  splitMarkdownStatuses,
  statusTone,
} from "../../src/core/diagnostics.js";

describe("status highlighting", () => {
  it("marks success and failure values and leaves other values neutral", () => {
    assert.deepEqual(
      ["OK (40 ms)", "Present (1 keys)", "Reachable (v6)", "No", "Not ready", "Error (timeout)"].map(statusTone),
      ["good", "good", "good", "bad", "bad", "bad"],
    );
    assert.deepEqual(["Not checked", "Not created yet", "Disabled", "Skipped"].map(statusTone), [
      null,
      null,
      null,
      null,
    ]);
  });

  it("splits out only the status words and preserves the report text", () => {
    const markdown = [
      "- **Backend Ready:** yes",
      "- **Zotero Debug Logging:** disabled",
      "- **Status:** error at `http://127.0.0.1:8765` — unreachable",
      "- `Zotero.Items.get`: MISSING",
      "- **Custom Styles:** popup `no`",
    ].join("\n");
    const segments = splitMarkdownStatuses(markdown);
    assert.equal(segments.map((segment) => segment.text).join(""), markdown);
    assert.deepEqual(
      segments.filter((segment) => segment.tone).map(({text, tone}) => [text, tone]),
      [
        ["yes", "good"],
        ["error", "bad"],
        ["MISSING", "bad"],
      ],
    );
  });
});

describe("sanitizeAnkiServerUrl", () => {
  it("strips credentials, query strings, and fragments from HTTP(S) URLs", () => {
    assert.equal(sanitizeAnkiServerUrl("http://user:pass@127.0.0.1:8765/anki?key=secret#top"), "http://127.0.0.1:8765");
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
  it("keeps the origin but removes credentials, tokens and JSON secrets from detailed logs", () => {
    const clean = sanitizeDiagnosticText(
      'POST https://me:pw@host.test/api?apiKey=abc123 Authorization: Bearer tok_999 {"apiKey":"secret99"} key=private-value',
    );
    assert.match(clean, /^POST https:\/\/host\.test Authorization: Bearer /);
    assert.doesNotMatch(clean, /me:pw|\/api|abc123|tok|999|secret99|private-value/);
    assert.match(sanitizeDiagnosticText("x".repeat(500)), /\.\.\.$/);
  });

  it("removes whole paths including filenames across platforms", () => {
    for (const path of [
      "file:///Users/alice/Library/Zotero/Profiles/random/file.pdf",
      "/home/bob/a secret/profile.json",
      "C:\\Users\\carol\\AppData\\profile\\secret.pdf",
      "file:///C:/Users/alice/a.pdf",
      "\\\\server\\share\\private.pdf",
      "/tmp/random-profile/settings.json",
      "/Users/Alice O'Brien/My Files/private.pdf",
      "C:\\Users\\Alice O'Brien\\My Files\\private.pdf",
    ]) {
      const clean = sanitizeDiagnosticText(`Failed at ${path}`);
      assert.equal(clean, "Failed at ［local path］");
    }
    assert.equal(sanitizeDiagnosticText("alice@example.org token=private-value"), "［email］ ［secret］");
    assert.equal(sanitizeDiagnosticText(""), "");
    assert.equal(sanitizeDiagnosticText("x".repeat(500)).length, 400);
    assert.equal(sanitizeDiagnosticText("<script> [click](https://a.test/secret?q=x)").includes("<script>"), false);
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
    assert.match(md, /Reader #2: `pdf` \(1\/2 sub-window\(s\) attached, detached window\)/);
    assert.match(md, /<details><summary>Scanning &amp; Popup Settings<\/summary>/);
    assert.match(md, /Scan Inputs:\*\* `shift\+mouse`/);
    assert.match(md, /Custom Popup CSS:\*\* yes \| \*\*Profiles:\*\* 2/);
    assert.match(md, /<details><summary>Other Active Zotero Extensions \(1\)<\/summary>/);
    assert.match(md, /\*\*Dictionary #1\*\* \(enabled, custom CSS\)/);
    assert.match(md, /\*\*Extension #1\*\*/);
    assert.doesNotMatch(
      md,
      /JMdict|2026\.12|Better Notes|better-notes@example|Recent Plugin Errors|Recent Zotero Debug Lines/,
    );
    assert.match(md, /Zotero Debug Logging:\*\* enabled/);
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
    assert.match(errorMd, /Audio:\*\* enabled \(auto-play on; sources: none\)/);
    assert.match(errorMd, /Storage File:\*\* not created yet/);
    assert.equal(errorMd.includes("Connection refused"), false);
    assert.equal(errorMd.includes("/Users/"), false);
    assert.equal(errorMd.includes("Recent Zotero Debug Lines"), false);
    const detailed = formatDiagnosticsMarkdown(baseReport, {includeDetails: true});
    assert.match(detailed, /Recent Plugin Errors/);
    assert.match(detailed, /Recent Zotero Debug Lines/);
    assert.doesNotMatch(detailed, /JMdict|Better Notes|better-notes@example|storage\.json/);
    assert.equal(detailed.includes("alice"), false);
    assert.equal(detailed.includes("test.pdf"), false);
    const hostile = structuredClone(baseReport);
    hostile.dictionaries[0].title = "PRIVATE_MARKER <img>";
    hostile.extensions[0].name = "PRIVATE_MARKER";
    hostile.settings.scanInputs = ["PRIVATE_MARKER"];
    hostile.audio.sourceTypes = ["PRIVATE_MARKER"];
    hostile.recentErrors = ["PRIVATE_MARKER"];
    hostile.backend.searchPipeline.error = "PRIVATE_MARKER";
    hostile.anki.server = "http://user:password@localhost:8765/PRIVATE_MARKER?token=PRIVATE_MARKER";
    const publicText = formatDiagnosticsMarkdown(hostile);
    assert.equal(publicText.includes("PRIVATE_MARKER"), false);
    assert.equal(publicText.includes("password"), false);
    assert.equal(publicText.includes("<img>"), false);
  });
});
