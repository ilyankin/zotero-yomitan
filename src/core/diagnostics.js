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
 * Format a collected diagnostics report into sanitized Markdown suitable for
 * pasting into a GitHub issue. Never includes secrets or personal paths.
 *
 * @param {import("../../types/runtime.js").DiagnosticsReport} report
 * @returns {string}
 */
export function formatDiagnosticsMarkdown(report) {
  const lines = [
    "### Yomitan for Zotero — Diagnostics Report",
    "",
    "#### Environment",
    `- **Plugin:** ${report.environment.pluginId} v${report.environment.pluginVersion}`,
    `- **Zotero:** ${report.environment.zoteroVersion || "unknown"}`,
    `- **Platform:** ${report.environment.platform.os} (${report.environment.platform.arch})`,
    `- **UI Locale:** ${report.environment.uiLocale}`,
    `- **Menu Integration:** ${report.environment.menuMode}`,
    `- **Yomitan Enabled:** ${report.environment.enabled ? "yes" : "no"} (language: \`${report.environment.language}\`)`,
    "",
    "#### Backend & Storage",
    `- **Backend Ready:** ${report.backend.ready ? "yes" : "no"}`,
    `- **Storage File:** ${report.backend.storageConfigured ? (report.backend.storageExists ? "present" : "not created yet") : "unconfigured"} (${report.backend.storageKeyCount} keys)`,
    `- **Runtime Contexts:** ${report.backend.activeContexts} active, ${report.backend.openPopups} popup window(s)`,
    "",
    `#### Dictionaries (${report.dictionaries.length})`,
  ];

  if (report.dictionaries.length === 0) {
    lines.push("- _(none installed)_");
  } else {
    for (const dict of report.dictionaries) {
      const state = dict.enabled ? "enabled" : "disabled";
      const rev = dict.revision ? ` rev ${dict.revision}` : "";
      lines.push(`- **${dict.title}**${rev} (${state})`);
    }
  }

  lines.push("", `#### Open Readers (${report.readers.length})`);
  if (report.readers.length === 0) {
    lines.push("- _(no readers open)_");
  } else {
    for (const [index, reader] of report.readers.entries()) {
      lines.push(
        `- Reader #${index + 1}: \`${reader.type}\` — ${reader.attachedHandles}/${reader.subWindows} sub-window(s) attached`,
      );
    }
  }

  lines.push("", "#### AnkiConnect");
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

  lines.push("", "#### Zotero API Self-Check");
  for (const check of report.apis) {
    lines.push(`- \`${check.name}\`: ${check.available ? "PASS" : "MISSING"}`);
  }

  lines.push("", `_Generated at ${report.generatedAt}_`);
  return lines.join("\n");
}
