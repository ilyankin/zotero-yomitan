import {installWindowErrorCapture, resolveHost} from "./chrome-shim.js";
import {buildIssueReportUrl, formatBytes, formatDiagnosticsMarkdown} from "./core/diagnostics.js";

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

async function readUpstreamRevision() {
  try {
    const resp = await fetch("UPSTREAM");
    if (!resp.ok) return "";
    const text = (await resp.text()).trim();
    const match = text.match(/([0-9a-f]{7,40})$/i);
    return match ? match[1].slice(0, 12) : text;
  } catch {
    return "";
  }
}

/** @param {import("./host/host.js").YomitanHost} host */
function applyLocalization(host) {
  /** @type {Array<[string, string]>} */
  const textBindings = [
    ["diag-title", "yomitan-diag-title"],
    ["diag-subtitle", "yomitan-diag-subtitle"],
    ["diag-refresh-btn", "yomitan-diag-refresh"],
    ["diag-copy-btn", "yomitan-diag-copy"],
    ["diag-save-btn", "yomitan-diag-save"],
    ["diag-issue-btn", "yomitan-diag-report-bug"],
    ["diag-settings-btn", "yomitan-diag-open-settings"],
    ["diag-heading-env", "yomitan-diag-section-env"],
    ["diag-heading-backend", "yomitan-diag-section-backend"],
    ["diag-heading-dicts", "yomitan-diag-section-dicts"],
    ["diag-heading-readers", "yomitan-diag-section-readers"],
    ["diag-heading-anki", "yomitan-diag-section-anki"],
    ["diag-heading-apis", "yomitan-diag-section-apis"],
    ["diag-heading-extensions", "yomitan-diag-section-extensions"],
    ["diag-heading-errors", "yomitan-diag-section-errors"],
    ["diag-heading-markdown", "yomitan-diag-section-markdown"],
  ];
  document.title = host.l10n("yomitan-diag-title");
  for (const [elId, key] of textBindings) {
    const el = document.getElementById(elId);
    if (el) el.textContent = host.l10n(key);
  }
}

/** @param {import("../types/runtime.js").DiagnosticsReport} report */
function renderReport(report) {
  const env = report.environment;
  const envRows = /** @type {Array<[string, string]>} */ ([
    ["Plugin", `${env.pluginId} v${env.pluginVersion}`],
    ["Zotero", `${env.zoteroVersion || "unknown"}${env.geckoVersion ? ` (Gecko ${env.geckoVersion})` : ""}`],
    ["Platform", `${env.platform.os} (${env.platform.arch}), DPR ${env.devicePixelRatio}x, ${env.theme}`],
    ["UI Locale", env.uiLocale],
    ["Menu", `${env.menuMode} (${env.mainWindows} window${env.mainWindows === 1 ? "" : "s"})`],
    ["Debug Log", env.debugLoggingEnabled ? "Enabled" : "Disabled"],
    ["Enabled", `${env.enabled ? "Yes" : "No"} (${env.language})`],
  ]);
  if (env.upstreamRevision) {
    envRows.splice(1, 0, ["Upstream", env.upstreamRevision]);
  }
  renderDefinitionList(document.getElementById("diag-env"), envRows);

  const storageSize =
    report.backend.storageExists && typeof report.backend.storageBytes === "number"
      ? `, ${formatBytes(report.backend.storageBytes)}`
      : "";
  const backendRows = /** @type {Array<[string, string]>} */ ([
    ["Ready", report.backend.ready ? "Yes" : "No"],
    [
      "Storage",
      report.backend.storageConfigured
        ? `${report.backend.storageExists ? "Present" : "Not created yet"} (${report.backend.storageKeyCount} keys${storageSize})`
        : "Unconfigured",
    ],
    ["Contexts", `${report.backend.activeContexts} active, ${report.backend.openPopups} popup(s)`],
    ["Recent Errors", String(report.recentErrors.length)],
  ]);
  if (typeof report.backend.idbUsageBytes === "number") {
    const quota =
      typeof report.backend.idbQuotaBytes === "number" ? ` / ${formatBytes(report.backend.idbQuotaBytes)}` : "";
    backendRows.splice(2, 0, ["IndexedDB", `${formatBytes(report.backend.idbUsageBytes)}${quota}`]);
  }
  renderDefinitionList(document.getElementById("diag-backend"), backendRows);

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
          (r, i) =>
            `Reader #${i + 1}: ${r.type} (${r.attachedHandles}/${r.subWindows} sub-windows, ${r.windowMode} window)`,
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

  renderBulletList(
    document.getElementById("diag-extensions"),
    report.extensions.length > 0
      ? report.extensions.map((ext) => `${ext.name} (${ext.id}) v${ext.version || "?"}`)
      : ["None"],
  );

  renderBulletList(
    document.getElementById("diag-errors"),
    report.recentErrors.length > 0 ? report.recentErrors : ["No recent errors recorded"],
  );
}

async function init() {
  const host = resolveHost(window);
  installWindowErrorCapture(host, window, "diagnostics");
  applyLocalization(host);

  const statusEl = document.getElementById("diag-copy-status");
  const markdownEl = document.getElementById("diag-markdown");
  const refreshBtn = document.getElementById("diag-refresh-btn");
  const copyBtn = document.getElementById("diag-copy-btn");
  const saveBtn = document.getElementById("diag-save-btn");
  const issueBtn = document.getElementById("diag-issue-btn");
  const settingsBtn = document.getElementById("diag-settings-btn");
  const upstreamRevision = await readUpstreamRevision();

  /** @type {import("../types/runtime.js").DiagnosticsReport | null} */
  let lastReport = null;
  let lastMarkdown = "";

  async function refresh() {
    if (statusEl) statusEl.textContent = "";
    const report = await host.collectDiagnostics();
    if (upstreamRevision && !report.environment.upstreamRevision) {
      report.environment.upstreamRevision = upstreamRevision;
    }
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
      statusEl.textContent = host.l10n(copied ? "yomitan-diag-copy-success" : "yomitan-diag-copy-failed");
    }
  }

  async function saveReport() {
    if (!lastMarkdown) return;
    const dateStamp = (lastReport?.generatedAt || new Date().toISOString()).slice(0, 10);
    const saved = await host.saveTextToFile(window, lastMarkdown, `yomitan-diagnostics-${dateStamp}.md`);
    if (statusEl && saved) {
      statusEl.textContent = host.l10n("yomitan-diag-save-success");
    }
  }

  copyBtn?.addEventListener("click", () => {
    void copyReport();
  });

  saveBtn?.addEventListener("click", () => {
    void saveReport();
  });

  issueBtn?.addEventListener("click", () => {
    const issueUrl = buildIssueReportUrl(lastReport?.environment?.homepageUrl || host.homepageUrl);
    if (issueUrl) host.openExternalUrl(issueUrl);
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
