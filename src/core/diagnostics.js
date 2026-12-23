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
    return parsed.origin;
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
    .replace(/https?:\/\/[^\s<>]+/gi, (url) => sanitizeAnkiServerUrl(url))
    .replace(/[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b(?:api[-_]?key|key|token|secret|password)\s*[=:]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, "[secret]")
    .replace(/file:\/\/[^\n|<>]*/gi, "[local path]")
    .replace(/(?<![a-z])(?:[A-Za-z]:[\\/]|\\\\)[^\n|<>]*/gi, "[local path]")
    .replace(/(?<![:/\w])\/(?!\/)[^\n|<>]*/g, "[local path]")
    .replace(/(Authorization\s*:\s*(?:Bearer|Basic)\s+)[^\s"',}]+/gi, "$1[redacted]")
    .replace(/([?&](?:api[-_]?key|key|token|secret|password|auth)=)[^&\s"')]+/gi, "$1[redacted]")
    .replace(/("(?:apiKey|key|token|secret|password)"\s*:\s*")[^"]+(")/gi, "$1[redacted]$2");
  if (text.length > 400) {
    text = text.slice(0, 397) + "...";
  }
  return text.replace(/[&<>`*_[\]{}()!\\]/g, (character) => String.fromCharCode(character.charCodeAt(0) + 0xfee0));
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

const GOOD_STATUS = /^(?:yes|ready|ok|present|reachable|pass)\b/i;
const BAD_STATUS = /^(?:no|not ready|error|unconfigured|missing)\b/i;
const MARKDOWN_STATUS =
  /^(- (?:\*\*(?:Yomitan Enabled|Backend Ready|Dictionary DB|Search Pipeline|Template Renderer|Storage File|Status):\*\*|`Zotero\.[\w.]+`:) )(yes|no|ready|not ready|ok|error|present|unconfigured|reachable|PASS|MISSING)\b/gm;

/**
 * Whether a status value reports success or failure; other values are neutral.
 *
 * @param {string} value
 * @returns {"good" | "bad" | null}
 */
export function statusTone(value) {
  if (GOOD_STATUS.test(value)) return "good";
  return BAD_STATUS.test(value) ? "bad" : null;
}

/**
 * Split the Markdown report around its status words so the page can colour
 * them. The segments concatenate back to the original text.
 *
 * @param {string} markdown
 * @returns {Array<{text: string, tone: "good" | "bad" | null}>}
 */
export function splitMarkdownStatuses(markdown) {
  /** @type {Array<{text: string, tone: "good" | "bad" | null}>} */
  const segments = [];
  let end = 0;
  for (const match of markdown.matchAll(MARKDOWN_STATUS)) {
    const start = match.index + match[1].length;
    segments.push({text: markdown.slice(end, start), tone: null}, {text: match[2], tone: statusTone(match[2])});
    end = start + match[2].length;
  }
  segments.push({text: markdown.slice(end), tone: null});
  return segments;
}

/**
 * Format a collected diagnostics report into sanitized Markdown suitable for
 * pasting into a GitHub issue. Review the result before publishing.
 *
 * @param {import("../../types/runtime.js").DiagnosticsReport} report
 * @param {{includeDetails?: boolean}} [options]
 * @returns {string}
 */
export function formatDiagnosticsMarkdown(report, {includeDetails = false} = {}) {
  report = prepareDiagnosticsReport(report, {includeDetails});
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
        : `error — ${backend.searchPipeline.error || "failed"}`;
  const templateRendererLine =
    backend.templateRenderer.status === "not-checked"
      ? null
      : backend.templateRenderer.status === "ok"
        ? "- **Template Renderer:** ok"
        : `- **Template Renderer:** error — ${backend.templateRenderer.error || "failed"}`;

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
      `- **Status:** error${report.anki.server ? ` at \`${report.anki.server}\`` : ""} — ${report.anki.error || "unreachable"}`,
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

  if (includeDetails) {
    lines.push("", `<details><summary>Recent Plugin Errors (${report.recentErrors.length})</summary>`, "");
    if (report.recentErrors.length === 0) {
      lines.push("- _(no recent errors recorded)_");
    } else {
      for (const err of report.recentErrors) {
        lines.push(`- ${err}`);
      }
    }
    lines.push("", "</details>");

    const debugLines = report.debugLines || [];
    lines.push("", `<details><summary>Recent Zotero Debug Lines (${debugLines.length})</summary>`, "");
    if (debugLines.length === 0) {
      lines.push("- _(no [Yomitan] debug lines captured; enable Help -> Debug Output Logging to record verbose logs)_");
    } else {
      for (const line of debugLines) {
        lines.push(`- ${line}`);
      }
    }
    lines.push("", "</details>");
  }
  lines.push("", `_Generated at ${report.generatedAt}_`);
  return lines.join("\n");
}

/**
 * Create a bounded summary: user metadata and error text are not public by default.
 * @param {import("../../types/runtime.js").DiagnosticsReport} report
 * @param {{includeDetails?: boolean}} [options]
 * @returns {import("../../types/runtime.js").DiagnosticsReport}
 */
function prepareDiagnosticsReport(report, {includeDetails = false} = {}) {
  /** @param {string} value @param {string[]} allowed */
  const enumValue = (value, allowed) => (allowed.includes(value) ? value : "other");
  /** @param {string} value */
  const version = (value) => (/^[\d.]{1,24}$/.test(value) ? value : "unknown");
  /** @param {string | null} value */
  const error = (value) => (includeDetails ? sanitizeDiagnosticText(value) : null);
  return {
    ...report,
    generatedAt: /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(report.generatedAt) ? report.generatedAt : "unknown",
    environment: {
      ...report.environment,
      pluginId: "Yomitan for Zotero",
      pluginVersion: version(report.environment.pluginVersion),
      zoteroVersion: version(report.environment.zoteroVersion),
      geckoVersion: report.environment.geckoVersion ? version(report.environment.geckoVersion) : "",
      upstreamRevision: /^[a-f0-9]{7,40}$/i.test(report.environment.upstreamRevision)
        ? report.environment.upstreamRevision
        : "",
      homepageUrl: "",
      uiLocale: /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(report.environment.uiLocale) ? report.environment.uiLocale : "other",
      language: /^[a-z]{2,3}$/.test(report.environment.language) ? report.environment.language : "other",
    },
    backend: {
      ...report.backend,
      searchPipeline: {...report.backend.searchPipeline, error: error(report.backend.searchPipeline.error)},
      templateRenderer: {...report.backend.templateRenderer, error: error(report.backend.templateRenderer.error)},
    },
    dictionaries: report.dictionaries.map((dictionary, index) => ({
      ...dictionary,
      title: `Dictionary #${index + 1}`,
      revision: "",
    })),
    extensions: report.extensions.map((extension, index) => ({
      ...extension,
      id: "omitted",
      name: `Extension #${index + 1}`,
      version: version(extension.version),
    })),
    settings: report.settings
      ? {
          ...report.settings,
          scanInputs: report.settings.scanInputs.map((value) =>
            /^(?:alt|ctrl|shift|meta|mouse[0-9]|mouse|touch|pen)(?:[+, ]+(?:alt|ctrl|shift|meta|mouse[0-9]|mouse|touch|pen))*$/.test(
              value,
            )
              ? value
              : "other",
          ),
          popupDisplayMode: enumValue(report.settings.popupDisplayMode, ["default", "full-width"]),
          resultOutputMode: enumValue(report.settings.resultOutputMode, ["group", "merge", "split"]),
        }
      : null,
    audio: {
      ...report.audio,
      sourceTypes: report.audio.sourceTypes.map((value) =>
        enumValue(value, [
          "jpod101",
          "jpod101-alternate",
          "jisho",
          "lingua-libre",
          "language-pod-101",
          "text-to-speech",
          "text-to-speech-reading",
          "custom",
          "custom-json",
        ]),
      ),
    },
    anki: {
      ...report.anki,
      server: sanitizeDiagnosticText(sanitizeAnkiServerUrl(report.anki.server)),
      error: error(report.anki.error),
    },
    recentErrors: includeDetails ? report.recentErrors.slice(-20).map(sanitizeDiagnosticText) : [],
    debugLines: includeDetails ? (report.debugLines || []).slice(-25).map(sanitizeDiagnosticText) : [],
  };
}
