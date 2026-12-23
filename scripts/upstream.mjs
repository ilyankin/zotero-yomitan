import {execFileSync} from "node:child_process";
import {existsSync} from "node:fs";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";
import {applyReviewedPatch, assertClean, changedShipped} from "./patches.mjs";
import config from "./yomitan.json" with {type: "json"};

export const vendor = resolve(".build/yomitan");
export const upstream = "https://github.com/yomidevs/yomitan";
export const {revision, bundles, assets, copies, replacements, scripts} = config;
const targets = [...Object.keys(bundles), ...assets];
/** Everything compareLatest() leaves to the patch and replacement checks. */
const reviewed = [...targets, ...Object.keys(replacements)];
// Lets compareLatest() report upstream changes in files that ship without any patch.
const inputsFile = resolve(".build/yomitan-inputs.json");

/** @param {...string} args */
function git(...args) {
  return execFileSync("git", args, {cwd: vendor, encoding: "utf8", maxBuffer: 64 * 1024 * 1024});
}

export async function checkout() {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("Expected a full Yomitan commit SHA");
  await mkdir(vendor, {recursive: true});
  if (!existsSync(join(vendor, ".git"))) git("init", "-q");
  assertClean(vendor);
  if ((await readFile(join(vendor, ".git", "HEAD"), "utf8")).trim() !== revision) {
    git("fetch", "--no-tags", "--depth=1", upstream + ".git", revision);
    git("checkout", "--quiet", "--detach", revision);
  }
  if (git("rev-parse", "HEAD").trim() !== revision) throw new Error("Unexpected Yomitan checkout");
  assertClean(vendor);
}

export async function prepareLibraries() {
  const stamp = join(vendor, ".git", "zotero-dependencies");
  const key = [revision, process.platform, process.arch, process.versions.modules].join("/");
  /** @param {...string} args */
  const run = (...args) => execFileSync("npm", args, {cwd: vendor, stdio: "inherit"});
  if (
    !existsSync(stamp) ||
    (await readFile(stamp, "utf8")) !== key ||
    !existsSync(join(vendor, "node_modules/esbuild/lib/main.js"))
  ) {
    run("ci", "--ignore-scripts", "--no-audit", "--no-fund");
    await writeFile(stamp, key);
  }
  run("run", "build:libs");
  assertClean(vendor);
}

export async function reviewedFiles(ref = revision) {
  const patch = await readFile("patches/yomitan.patch", "utf8");
  const files = await applyReviewedPatch(vendor, ref, patch, targets);
  console.log(`Verified ${files.size} Yomitan patches against ${ref}`);
  for (const [file, {original}] of Object.entries(replacements)) {
    const blob = git("rev-parse", `${ref}:${file}`).trim();
    if (blob !== original)
      throw new Error(`${file}: replaced module changed at ${ref}. Review it, then record blob ${blob}`);
  }
  return files;
}

/** @param {string[]} shipped upstream paths that the build took from the checkout */
export async function recordInputs(shipped) {
  await writeFile(inputsFile, JSON.stringify({revision, files: [...shipped].sort()}, null, 2) + "\n");
}

/** @param {string} candidate */
async function reportUnreviewed(candidate) {
  const inputs = existsSync(inputsFile) ? JSON.parse(await readFile(inputsFile, "utf8")) : null;
  if (inputs?.revision !== revision) throw new Error("Run npm run build before comparing with upstream");
  const changed = changedShipped(diff(candidate, "--name-only").split("\n"), inputs.files, reviewed);
  if (changed.length)
    console.log(`Changed upstream files that ship unpatched (${changed.length}):\n  ${changed.join("\n  ")}`);
}

/** @param {string} candidate @param {...string} args */
function diff(candidate, ...args) {
  return git("diff", "--no-ext-diff", "--no-textconv", ...args, revision, candidate);
}

export async function compareLatest(
  latest = git("ls-remote", "--exit-code", upstream + ".git", "HEAD").split("\t")[0],
) {
  if (!/^[a-f0-9]{40}$/.test(latest)) throw new Error("Invalid Yomitan HEAD");
  if (latest !== revision) git("fetch", "--no-tags", "--depth=1", upstream + ".git", latest);
  console.log(`Pinned  ${revision}\nLatest  ${latest}`);
  await writeFile(".build/yomitan-targets.diff", diff(latest, "--full-index", "--", ...reviewed));
  const summary = diff(latest, "--stat", "--", ...reviewed);
  if (summary) console.log(summary, "\nReview .build/yomitan-targets.diff");
  if (latest !== revision) {
    console.log(`${upstream}/compare/${revision}...${latest}`);
    await reportUnreviewed(latest);
    await reviewedFiles(latest);
  }
}
