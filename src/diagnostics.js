import {installWindowErrorCapture, resolveHost} from "./chrome-shim.js";
import {
  buildIssueReportUrl,
  formatBytes,
  formatDiagnosticsMarkdown,
  splitMarkdownStatuses,
  statusTone,
} from "./core/diagnostics.js";

/**
 * @param {HTMLElement} el
 * @param {"good" | "bad" | null} tone
 */
function applyTone(el, tone) {
  if (tone) el.className = `diag-${tone}`;
}

/**
 * @param {HTMLElement | null} listEl
 * @param {Array<[string, string]>} rows
 * @param {string[]} [statusLabels] Labels of the rows whose value reports success or failure.
 */
function renderDefinitionList(listEl, rows, statusLabels = []) {
  if (!listEl) return;
  const frag = document.createDocumentFragment();
  for (const [label, value] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    if (statusLabels.includes(label)) applyTone(dd, statusTone(value));
    frag.append(dt, dd);
  }
  listEl.replaceChildren(frag);
}

/**
 * @param {HTMLElement | null} listEl
 * @param {string[]} items
 * @param {(text: string) => "good" | "bad" | null} [toneOf]
 */
function renderBulletList(listEl, items, toneOf) {
  if (!listEl) return;
  const frag = document.createDocumentFragment();
  for (const text of items) {
    const li = document.createElement("li");
    li.textContent = text;
    if (toneOf) applyTone(li, toneOf(text));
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

/** @returns {Promise<import("../types/runtime.js").DiagnosticsTemplateRendererStatus>} */
async function probeTemplateRenderer() {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:none;visibility:hidden;pointer-events:none;";
  try {
    const renderer = await new Promise((resolve, reject) => {
      let settled = false;
      const deadline = Date.now() + 5000;
      /** @param {boolean} ok @param {unknown} value */
      const finish = (ok, value) => {
        if (settled) return;
        settled = true;
        if (ok) resolve(value);
        else reject(value);
      };
      const poll = () => {
        if (settled) return;
        const fw = frame.contentWindow;
        if (fw?.__yomitanTemplateRendererReady) {
          fw.__yomitanTemplateRendererReady.then(
            (r) => finish(true, r),
            (err) => finish(false, err),
          );
          return;
        }
        if (Date.now() > deadline) {
          finish(false, new Error("Timeout waiting for template-renderer.html"));
          return;
        }
        setTimeout(poll, 25);
      };
      frame.addEventListener("error", () => finish(false, new Error("Failed to load template-renderer.html")), {
        once: true,
      });
      frame.src = "template-renderer.html";
      document.body.appendChild(frame);
      poll();
    });
    if (typeof (/** @type {{render?: unknown}} */ (renderer)?.render) !== "function") {
      return {status: "error", error: "Template renderer missing render()"};
    }
    return {status: "ok", error: null};
  } catch (error) {
    return {status: "error", error: error instanceof Error ? error.message : String(error)};
  } finally {
    frame.remove();
  }
}

/** @param {import("./host/host.js").YomitanHost} host */
function applyLocalization(host) {
  /** @type {Array<[string, string]>} */
  const textBindings = [
    ["diag-title", "yomitan-diag-title"],
    ["diag-subtitle", "yomitan-diag-subtitle"],
    ["diag-details-label", "yomitan-diag-details"],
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
    ["diag-heading-audio-css", "yomitan-diag-section-audio-css"],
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

/**
 * @param {HTMLElement | null} markdownEl
 * @param {string} markdown
 */
function renderMarkdown(markdownEl, markdown) {
  markdownEl?.replaceChildren(
    ...splitMarkdownStatuses(markdown).map(({text, tone}) => {
      if (!tone) return text;
      const span = document.createElement("span");
      applyTone(span, tone);
      span.textContent = text;
      return span;
    }),
  );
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
  renderDefinitionList(document.getElementById("diag-env"), envRows, ["Enabled"]);

  const storageSize =
    report.backend.storageExists && typeof report.backend.storageBytes === "number"
      ? `, ${formatBytes(report.backend.storageBytes)}`
      : "";
  const searchStatus =
    report.backend.searchPipeline.status === "ok"
      ? `OK (${report.backend.searchPipeline.durationMs ?? 0} ms)`
      : report.backend.searchPipeline.status === "skipped"
        ? "Skipped (no enabled dictionaries)"
        : `Error (${report.backend.searchPipeline.error || "failed"})`;
  const templateRendererStatus =
    report.backend.templateRenderer.status === "ok"
      ? "OK"
      : report.backend.templateRenderer.status === "not-checked"
        ? "Not checked"
        : `Error (${report.backend.templateRenderer.error || "failed"})`;
  const backendRows = /** @type {Array<[string, string]>} */ ([
    ["Ready", report.backend.ready ? "Yes" : "No"],
    ["Dictionary DB", report.backend.dictionaryDbReady ? "Ready" : "Not ready"],
    ["Search Pipeline", searchStatus],
    ["Template Renderer", templateRendererStatus],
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
    backendRows.splice(5, 0, ["IndexedDB", `${formatBytes(report.backend.idbUsageBytes)}${quota}`]);
  }
  renderDefinitionList(document.getElementById("diag-backend"), backendRows, [
    "Ready",
    "Dictionary DB",
    "Search Pipeline",
    "Template Renderer",
    "Storage",
  ]);

  const enabledDictCount = report.dictionaries.filter((d) => d.enabled).length;
  renderBulletList(
    document.getElementById("diag-dicts"),
    report.dictionaries.length > 0
      ? [
          `${enabledDictCount} enabled / ${report.dictionaries.length} installed`,
          ...report.dictionaries.map(
            (d) =>
              `${d.title}${d.revision ? ` (rev ${d.revision})` : ""} — ${d.enabled ? "enabled" : "disabled"}${d.hasStyles ? ", custom CSS" : ""}`,
          ),
        ]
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
  renderDefinitionList(document.getElementById("diag-anki"), ankiRows, ["Status", "Error"]);

  const audioSources = [];
  if (report.audio.enableDefaultSources) audioSources.push("default");
  for (const type of report.audio.sourceTypes) audioSources.push(type);
  const customStyleParts = [];
  if (report.css.hasCustomPopupCss) customStyleParts.push("popup");
  if (report.css.hasCustomPopupOuterCss) customStyleParts.push("outer");
  if (report.css.dictionariesWithStyles > 0) {
    customStyleParts.push(`${report.css.dictionariesWithStyles} dict`);
  }
  renderDefinitionList(document.getElementById("diag-audio-css"), [
    [
      "Audio",
      report.audio.enabled
        ? `Enabled (${audioSources.length > 0 ? audioSources.join(", ") : "no sources"}${report.audio.autoPlay ? ", auto-play" : ""})`
        : "Disabled",
    ],
    ["Theme", env.theme],
    [
      "CSS Scoping",
      report.css.scopingMode === "native-nesting"
        ? "Native CSS nesting"
        : report.css.scopingMode === "legacy-fallback"
          ? "Legacy fallback (Gecko < 117)"
          : "Unknown",
    ],
    ["Custom Styles", customStyleParts.length > 0 ? customStyleParts.join(", ") : "None"],
  ]);

  renderBulletList(
    document.getElementById("diag-apis"),
    report.apis.map((api) => `${api.available ? "PASS" : "MISSING"}  ${api.name}`),
    statusTone,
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
    report.recentErrors.length > 0 ? () => "bad" : undefined,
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
  const detailsInput = /** @type {HTMLInputElement | null} */ (document.getElementById("diag-details"));

  /** @type {import("../types/runtime.js").DiagnosticsReport | null} */
  let lastReport = null;
  let lastMarkdown = "";

  let refreshGeneration = 0;
  async function refresh() {
    const generation = ++refreshGeneration;
    const includeDetails = detailsInput?.checked === true;
    if (statusEl) statusEl.textContent = "";
    const [report, templateRenderer] = await Promise.all([
      host.collectDiagnostics({includeDetails}),
      probeTemplateRenderer(),
    ]);
    if (upstreamRevision && !report.environment.upstreamRevision) {
      report.environment.upstreamRevision = upstreamRevision;
    }
    report.backend.templateRenderer = templateRenderer;
    if (generation !== refreshGeneration) return report;
    lastReport = report;
    lastMarkdown = formatDiagnosticsMarkdown(lastReport, {includeDetails});
    renderReport(lastReport);
    renderMarkdown(markdownEl, lastMarkdown);
    return report;
  }

  // Select All inside the focused report card selects the report, not the whole page.
  document.getElementById("diag-report")?.addEventListener("keydown", (event) => {
    // The physical key covers non-Latin layouts, where `key` is not "a".
    const isA = event.key.toLowerCase() === "a" || (event.code === "KeyA" && !/^[a-z]$/i.test(event.key));
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !isA || !markdownEl) return;
    event.preventDefault();
    window.getSelection()?.selectAllChildren(markdownEl);
  });

  detailsInput?.addEventListener("change", () => {
    lastMarkdown = "";
    if (markdownEl) markdownEl.textContent = "";
    void refresh();
  });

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
    const issueUrl = buildIssueReportUrl(host.homepageUrl);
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
