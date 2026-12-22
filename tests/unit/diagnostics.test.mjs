import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {formatDiagnosticsMarkdown, sanitizeAnkiServerUrl} from "../../src/core/diagnostics.js";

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

describe("formatDiagnosticsMarkdown", () => {
  const baseReport = {
    generatedAt: "2026-12-22T10:00:00.000Z",
    environment: {
      pluginId: "yomitan@zotero.local",
      pluginVersion: "0.2.0",
      zoteroVersion: "10.0.11",
      platform: {os: "mac", arch: "arm64"},
      uiLocale: "en-US",
      menuMode: "MenuManager",
      enabled: true,
      language: "ja",
    },
    backend: {
      ready: true,
      storageConfigured: true,
      storageExists: true,
      storageKeyCount: 4,
      activeContexts: 3,
      openPopups: 1,
    },
    dictionaries: [
      {title: "JMdict", revision: "2026.12", enabled: true},
      {title: "Kanjidic", revision: "", enabled: false},
    ],
    readers: [
      {type: "epub", subWindows: 2, attachedHandles: 2},
      {type: "pdf", subWindows: 2, attachedHandles: 1},
    ],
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

  it("renders a full Markdown diagnostics report with all sections", () => {
    const md = formatDiagnosticsMarkdown(baseReport);
    assert.match(md, /### Yomitan for Zotero — Diagnostics Report/);
    assert.match(md, /yomitan@zotero\.local v0\.2\.0/);
    assert.match(md, /Zotero:\*\* 10\.0\.11/);
    assert.match(md, /mac \(arm64\)/);
    assert.match(md, /present \(4 keys\)/);
    assert.match(md, /\*\*JMdict\*\* rev 2026\.12 \(enabled\)/);
    assert.match(md, /\*\*Kanjidic\*\* \(disabled\)/);
    assert.match(md, /Reader #1: `epub` — 2\/2 sub-window\(s\) attached/);
    assert.match(md, /reachable \(API v6\) at `http:\/\/127\.0\.0\.1:8765`/);
    assert.match(md, /`Zotero\.Reader\.registerEventListener`: PASS/);
    assert.match(md, /`Zotero\.MenuManager\.registerMenu`: MISSING/);
  });

  it("handles empty dictionaries/readers, unconfigured storage, disabled and errored AnkiConnect", () => {
    const disabledMd = formatDiagnosticsMarkdown({
      ...baseReport,
      environment: {...baseReport.environment, zoteroVersion: "", enabled: false},
      backend: {...baseReport.backend, ready: false, storageConfigured: false, storageExists: false},
      dictionaries: [],
      readers: [],
      anki: {enabled: false, status: "disabled", server: "", version: null, error: null},
    });
    assert.match(disabledMd, /Zotero:\*\* unknown/);
    assert.match(disabledMd, /Yomitan Enabled:\*\* no/);
    assert.match(disabledMd, /Storage File:\*\* unconfigured/);
    assert.match(disabledMd, /_\(none installed\)_/);
    assert.match(disabledMd, /_\(no readers open\)_/);
    assert.match(disabledMd, /Status:\*\* disabled/);

    const errorMd = formatDiagnosticsMarkdown({
      ...baseReport,
      backend: {...baseReport.backend, storageConfigured: true, storageExists: false},
      anki: {
        enabled: true,
        status: "error",
        server: "http://127.0.0.1:8765",
        version: null,
        error: "Connection refused",
      },
    });
    assert.match(errorMd, /Storage File:\*\* not created yet/);
    assert.match(errorMd, /Status:\*\* error at `http:\/\/127\.0\.0\.1:8765` — Connection refused/);
  });
});
