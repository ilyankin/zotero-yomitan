import {resolveHost} from "./chrome-shim.js";
import {formatDiagnosticsMarkdown} from "./core/diagnostics.js";

/**
 * @param {HTMLElement | null} listEl
 * @param {Array<[string, string]>} rows
 */
function renderDefinitionList(listEl, rows) {
  if (!listEl) return;
  const frag = document.createDocumentFragment();
  for (const [label, value] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    frag.append(dt, dd);
  }
  listEl.replaceChildren(frag);
}

/**
 * @param {HTMLElement | null} listEl
 * @param {string[]} items
 */
function renderBulletList(listEl, items) {
  if (!listEl) return;
  const frag = document.createDocumentFragment();
  for (const text of items) {
    const li = document.createElement("li");
    li.textContent = text;
    frag.append(li);
  }
  listEl.replaceChildren(frag);
}

/** @param {import("../types/runtime.js").DiagnosticsReport} report */
function renderReport(report) {
  renderDefinitionList(document.getElementById("diag-env"), [
    ["Plugin", `${report.environment.pluginId} v${report.environment.pluginVersion}`],
    ["Zotero", report.environment.zoteroVersion || "unknown"],
    ["Platform", `${report.environment.platform.os} (${report.environment.platform.arch})`],
    ["UI Locale", report.environment.uiLocale],
    ["Menu", report.environment.menuMode],
    ["Enabled", `${report.environment.enabled ? "Yes" : "No"} (${report.environment.language})`],
  ]);

  renderDefinitionList(document.getElementById("diag-backend"), [
    ["Ready", report.backend.ready ? "Yes" : "No"],
    [
      "Storage",
      report.backend.storageConfigured
        ? `${report.backend.storageExists ? "Present" : "Not created yet"} (${report.backend.storageKeyCount} keys)`
        : "Unconfigured",
    ],
    ["Contexts", String(report.backend.activeContexts)],
    ["Popups", String(report.backend.openPopups)],
  ]);

  renderBulletList(
    document.getElementById("diag-dicts"),
    report.dictionaries.length > 0
      ? report.dictionaries.map(
          (d) => `${d.title}${d.revision ? ` (rev ${d.revision})` : ""} — ${d.enabled ? "enabled" : "disabled"}`,
        )
      : ["No dictionaries installed"],
  );

  renderBulletList(
    document.getElementById("diag-readers"),
    report.readers.length > 0
      ? report.readers.map(
          (r, i) => `Reader #${i + 1}: ${r.type} (${r.attachedHandles}/${r.subWindows} sub-windows attached)`,
        )
      : ["No readers open"],
  );

  const ankiRows = /** @type {Array<[string, string]>} */ ([
    [
      "Status",
      report.anki.enabled
        ? report.anki.status === "ok"
          ? `Reachable (v${report.anki.version ?? "?"})`
          : "Error"
        : "Disabled",
    ],
  ]);
  if (report.anki.server) ankiRows.push(["Server", report.anki.server]);
  if (report.anki.error) ankiRows.push(["Error", report.anki.error]);
  renderDefinitionList(document.getElementById("diag-anki"), ankiRows);

  renderBulletList(
    document.getElementById("diag-apis"),
    report.apis.map((api) => `${api.available ? "PASS" : "MISSING"}  ${api.name}`),
  );
}

async function init() {
  const host = resolveHost(window);
  const statusEl = document.getElementById("diag-copy-status");
  const markdownEl = document.getElementById("diag-markdown");
  const refreshBtn = document.getElementById("diag-refresh-btn");
  const copyBtn = document.getElementById("diag-copy-btn");
  const settingsBtn = document.getElementById("diag-settings-btn");

  /** @type {import("../types/runtime.js").DiagnosticsReport | null} */
  let lastReport = null;
  let lastMarkdown = "";

  async function refresh() {
    if (statusEl) statusEl.textContent = "";
    const report = await host.collectDiagnostics();
    lastReport = report;
    lastMarkdown = formatDiagnosticsMarkdown(report);
    renderReport(report);
    if (markdownEl) markdownEl.textContent = lastMarkdown;
    return report;
  }

  refreshBtn?.addEventListener("click", () => {
    void refresh();
  });

  async function copyReport() {
    if (!lastMarkdown) return;
    let copied = host.copyTextToClipboard(lastMarkdown);
    if (!copied && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(lastMarkdown);
        copied = true;
      } catch {}
    }
    if (statusEl) {
      statusEl.textContent = copied ? "Diagnostics report copied to clipboard." : "Failed to copy diagnostics report.";
    }
  }

  copyBtn?.addEventListener("click", () => {
    void copyReport();
  });

  settingsBtn?.addEventListener("click", () => {
    host.openSettings();
  });

  await refresh();
  window.__yomitanDiagnostics = {
    refresh,
    getLastReport: () => lastReport,
    getMarkdown: () => lastMarkdown,
  };
  document.documentElement.dataset.loaded = "true";
}

window.__yomitanDiagnosticsReady = init().catch((error) => {
  console.error("[Yomitan] Diagnostics init failed:", error);
  document.documentElement.dataset.error = String(error) + "\n" + (error?.stack || "");
  throw error;
});
