import {appendFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

// Versions that every run has to pass. Zotero 7 is the only one packaged as bzip2.
const PINNED = ["7.0.32", "8.0.4", "9.0.6", "10.0.11", "11.0"];
const CHANNELS = ["release", "beta"];

/** @param {string} version @param {string} [channel] */
function entry(version, channel = "release") {
  const encoded = encodeURIComponent(version);
  const extension = version.startsWith("7.") ? "tar.bz2" : "tar.xz";
  return {
    zotero: version,
    url: `https://download.zotero.org/client/${channel}/${encoded}/Zotero-${encoded}_linux-x86_64.${extension}`,
  };
}

/** @param {Partial<Record<string, string>>} [latest] current Linux version by channel */
export function zoteroMatrix(latest = {}) {
  const matrix = PINNED.map((version) => entry(version));
  for (const channel of CHANNELS) {
    const version = latest[channel];
    if (version && !matrix.some((item) => item.zotero === version)) matrix.push(entry(version, channel));
  }
  return matrix;
}

/** @param {string} channel */
async function latestVersion(channel) {
  const response = await fetch(`https://www.zotero.org/download/client/version?channel=${channel}`);
  if (!response.ok) throw new Error(`Zotero ${channel} version request failed: ${response.status}`);
  const version = /** @type {Record<string, string>} */ (await response.json())["linux-x86_64"];
  if (!/^\d+\.\d+(\.\d+)?(-beta\.\d+\+[0-9a-f]+)?$/.test(version || "")) {
    throw new Error(`Unexpected Zotero ${channel} version: ${version}`);
  }
  return version;
}

async function main() {
  /** @type {Record<string, string>} */
  const latest = {};
  if (process.argv.includes("--latest")) {
    for (const channel of CHANNELS) latest[channel] = await latestVersion(channel);
  }
  const line = `matrix=${JSON.stringify(zoteroMatrix(latest))}\n`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line);
  process.stdout.write(line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
