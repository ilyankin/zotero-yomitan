/**
 * Strip credentials, query strings, and fragments from a URL before including
 * it in a user-shareable diagnostics report.
 *
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function sanitizeAnkiServerUrl(rawUrl) {
  const str = String(rawUrl ?? "").trim();
  if (!str) return "";
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "(unsupported scheme)";
    }
    const path = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
    return `${parsed.protocol}//${parsed.host}${path}`;
  } catch {
    return "(invalid URL)";
  }
}

/**
 * Redact local home directory paths, URL credentials, and query secrets from
 * error strings before placing them in a shareable diagnostics report.
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeDiagnosticText(raw) {
  let text = String(raw ?? "")
    .replace(/\r?\n+/g, " | ")
    .trim();
  if (!text) return "";
  text = text
    .replace(/(file:\/\/)?\/Users\/[^/\s"')]+/gi, "$1/Users/<user>")
    .replace(/(file:\/\/)?\/home\/[^/\s"')]+/gi, "$1/home/<user>")
    .replace(/(file:\/\/\/)?([A-Za-z]:[/\\]Users[/\\])[^/\\\s"')]+/gi, "$1$2<user>")
    .replace(/(https?:\/\/)[^/\s@]+@/gi, "$1<redacted>@")
    .replace(/(Authorization\s*:\s*(?:Bearer|Basic)\s+)[^\s"',}]+/gi, "$1<redacted>")
    .replace(/([?&](?:api[-_]?key|key|token|secret|password|auth)=)[^&\s"')]+/gi, "$1<redacted>")
    .replace(/("(?:apiKey|key|token|secret|password)"\s*:\s*")[^"]+(")/gi, "$1<redacted>$2");
  if (text.length > 400) {
    text = text.slice(0, 397) + "...";
  }
  return text;
}

/**
 * @param {number | null | undefined} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "unknown";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIdx]}`;
}

/**
 * Build the GitHub issue creation URL from a repository homepage URL.
 *
 * @param {unknown} homepageUrl
 * @returns {string}
 */
export function buildIssueReportUrl(homepageUrl) {
  const str = String(homepageUrl ?? "").trim();
  if (!str) return "";
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (parsed.hostname.toLowerCase() === "github.com") {
      const segments = parsed.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
      if (segments.length >= 2) {
        return `https://github.com/${segments[0]}/${segments[1]}/issues/new?template=bug_report.yml`;
      }
    }
    return parsed.href;
  } catch {
    return "";
  }
}

/**
 * Format a collected diagnostics report into sanitized Markdown suitable for
 * pasting into a GitHub issue. Never includes secrets or personal paths.
 *
 * @param {import("../../types/runtime.js").DiagnosticsReport} report
 * @returns {string}
 */
export function formatDiagnosticsMarkdown(report) {
  const env = report.environment;
  const backend = report.backend;
  const geckoSuffix = env.geckoVersion ? ` (Gecko ${env.geckoVersion})` : "";
  const upstreamLine = env.upstreamRevision ? `- **Upstream Yomitan:** \`${env.upstreamRevision}\`` : null;
  const storageSizeSuffix =
    backend.storageExists && typeof backend.storageBytes === "number" ? `, ${formatBytes(backend.storageBytes)}` : "";
  const idbLine =
    typeof backend.idbUsageBytes === "number"
      ? `- **IndexedDB Usage:** ${formatBytes(backend.idbUsageBytes)}${typeof backend.idbQuotaBytes === "number" ? ` / ${formatBytes(backend.idbQuotaBytes)}` : ""}`
      : null;
  const searchStatusText =
    backend.searchPipeline.status === "ok"
      ? `ok (${backend.searchPipeline.durationMs ?? 0} ms)`
      : backend.searchPipeline.status === "skipped"
        ? "skipped (no enabled dictionaries)"
        : `error — ${sanitizeDiagnosticText(backend.searchPipeline.error) || "failed"}`;
  const templateRendererLine =
    backend.templateRenderer.status === "not-checked"
      ? null
      : backend.templateRenderer.status === "ok"
        ? "- **Template Renderer:** ok"
        : `- **Template Renderer:** error — ${sanitizeDiagnosticText(backend.templateRenderer.error) || "failed"}`;

  const lines = [
    "### Yomitan for Zotero — Diagnostics Report",
    "",
    "#### Environment",
    `- **Plugin:** ${env.pluginId} v${env.pluginVersion}`,
    ...(upstreamLine ? [upstreamLine] : []),
    `- **Zotero:** ${env.zoteroVersion || "unknown"}${geckoSuffix}`,
    `- **Platform:** ${env.platform.os} (${env.platform.arch}), DPR ${env.devicePixelRatio}x, theme \`${env.theme}\``,
    `- **UI Locale:** ${env.uiLocale}`,
    `- **Menu Integration:** ${env.menuMode} (${env.mainWindows} main window(s))`,
    `- **Zotero Debug Logging:** ${env.debugLoggingEnabled ? "enabled" : "disabled"}`,
    `- **Yomitan Enabled:** ${env.enabled ? "yes" : "no"} (language: \`${env.language}\`)`,
    "",
    "#### Backend & Storage",
    `- **Backend Ready:** ${backend.ready ? "yes" : "no"}`,
    `- **Dictionary DB:** ${backend.dictionaryDbReady ? "ready" : "not ready"}`,
    `- **Search Pipeline:** ${searchStatusText}`,
    ...(templateRendererLine ? [templateRendererLine] : []),
    `- **Storage File:** ${backend.storageConfigured ? (backend.storageExists ? "present" : "not created yet") : "unconfigured"} (${backend.storageKeyCount} keys${storageSizeSuffix})`,
    ...(idbLine ? [idbLine] : []),
    `- **Runtime Contexts:** ${backend.activeContexts} active, ${backend.openPopups} popup window(s)`,
    "",
    "#### AnkiConnect",
  ];

  if (!report.anki.enabled) {
    lines.push("- **Status:** disabled");
  } else if (report.anki.status === "ok") {
    lines.push(
      `- **Status:** reachable (API v${report.anki.version ?? "?"})${report.anki.server ? ` at \`${report.anki.server}\`` : ""}`,
    );
  } else {
    lines.push(
      `- **Status:** error${report.anki.server ? ` at \`${report.anki.server}\`` : ""} — ${sanitizeDiagnosticText(report.anki.error) || "unreachable"}`,
    );
  }

  const audioParts = [];
  if (report.audio.enableDefaultSources) audioParts.push("default");
  for (const type of report.audio.sourceTypes) audioParts.push(type);
  const audioSummary = !report.audio.enabled
    ? "disabled"
    : `enabled (auto-play ${report.audio.autoPlay ? "on" : "off"}; sources: ${audioParts.length > 0 ? audioParts.map((s) => `\`${s}\``).join(", ") : "none"})`;
  lines.push(
    "",
    "#### Audio & CSS",
    `- **Audio:** ${audioSummary}`,
    `- **CSS Scoping:** \`${report.css.scopingMode}\``,
    `- **Custom Styles:** popup \`${report.css.hasCustomPopupCss ? "yes" : "no"}\`, outer \`${report.css.hasCustomPopupOuterCss ? "yes" : "no"}\`, dictionary styles: ${report.css.dictionariesWithStyles}`,
  );

  lines.push("", "#### Zotero API Self-Check");
  for (const check of report.apis) {
    lines.push(`- \`${check.name}\`: ${check.available ? "PASS" : "MISSING"}`);
  }

  const enabledDictCount = report.dictionaries.filter((d) => d.enabled).length;
  lines.push(
    "",
    `<details><summary>Dictionaries (${enabledDictCount} enabled / ${report.dictionaries.length} installed)</summary>`,
    "",
  );
  if (report.dictionaries.length === 0) {
    lines.push("- _(none installed)_");
  } else {
    for (const dict of report.dictionaries) {
      const stateParts = [dict.enabled ? "enabled" : "disabled"];
      if (dict.hasStyles) stateParts.push("custom CSS");
      const rev = dict.revision ? ` rev ${dict.revision}` : "";
      lines.push(`- **${dict.title}**${rev} (${stateParts.join(", ")})`);
    }
  }
  lines.push("", "</details>");

  lines.push("", `<details><summary>Open Readers (${report.readers.length})</summary>`, "");
  if (report.readers.length === 0) {
    lines.push("- _(no readers open)_");
  } else {
    for (const [index, reader] of report.readers.entries()) {
      const mode = reader.windowMode ? `, ${reader.windowMode} window` : "";
      lines.push(
        `- Reader #${index + 1}: \`${reader.type}\` (${reader.attachedHandles}/${reader.subWindows} sub-window(s) attached${mode})`,
      );
    }
  }
  lines.push("", "</details>");

  if (report.settings) {
    const s = report.settings;
    lines.push(
      "",
      "<details><summary>Scanning &amp; Popup Settings</summary>",
      "",
      `- **Scan Inputs:** ${s.scanInputs.length > 0 ? s.scanInputs.map((v) => `\`${v}\``).join(", ") : "_(none)_"}`,
      `- **Deep DOM Scan:** ${s.deepDomScan ? "yes" : "no"} | **Layout-Aware:** ${s.layoutAwareScan ? "yes" : "no"} | **Double-Click:** ${s.scanOnDoubleClick ? "yes" : "no"} | **Highlight:** ${s.selectText ? "yes" : "no"}`,
      `- **Popup Mode:** \`${s.popupDisplayMode}\` (scale ${s.popupScalingFactor}x, output \`${s.resultOutputMode}\`)`,
      `- **Custom Popup CSS:** ${s.hasCustomPopupCss ? "yes" : "no"} | **Profiles:** ${s.profileCount}`,
      "",
      "</details>",
    );
  }

  lines.push("", `<details><summary>Other Active Zotero Extensions (${report.extensions.length})</summary>`, "");
  if (report.extensions.length === 0) {
    lines.push("- _(none)_");
  } else {
    for (const ext of report.extensions) {
      lines.push(`- **${ext.name}** (\`${ext.id}\`) v${ext.version || "?"}`);
    }
  }
  lines.push("", "</details>");

  lines.push("", `<details><summary>Recent Plugin Errors (${report.recentErrors.length})</summary>`, "");
  if (report.recentErrors.length === 0) {
    lines.push("- _(no recent errors recorded)_");
  } else {
    for (const err of report.recentErrors) {
      lines.push(`- ${sanitizeDiagnosticText(err)}`);
    }
  }
  lines.push("", "</details>");

  const debugLines = report.debugLines || [];
  lines.push("", `<details><summary>Recent Zotero Debug Lines (${debugLines.length})</summary>`, "");
  if (debugLines.length === 0) {
    lines.push("- _(no [Yomitan] debug lines captured; enable Help -> Debug Output Logging to record verbose logs)_");
  } else {
    for (const line of debugLines) {
      lines.push(`- ${sanitizeDiagnosticText(line)}`);
    }
  }
  lines.push("", "</details>");

  lines.push("", `_Generated at ${report.generatedAt}_`);
  return lines.join("\n");
}
