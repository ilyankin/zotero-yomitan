import {execFileSync} from "node:child_process";
import {existsSync} from "node:fs";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";
import {applyReviewedPatch, assertClean} from "./patches.mjs";
import config from "./yomitan.json" with {type: "json"};

export const vendor = resolve(".build/yomitan");
export const upstream = "https://github.com/yomidevs/yomitan";
export const {revision, bundles, assets, copies, replacements, scripts} = config;
const targets = [...Object.keys(bundles), ...assets];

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

export async function compareLatest() {
  const latest = git("ls-remote", "--exit-code", upstream + ".git", "HEAD").split("\t")[0];
  if (!/^[a-f0-9]{40}$/.test(latest)) throw new Error("Invalid Yomitan HEAD");
  if (latest !== revision) git("fetch", "--no-tags", "--depth=1", upstream + ".git", latest);
  console.log(`Pinned  ${revision}\nLatest  ${latest}`);
  /** @param {...string} args */
  const diff = (...args) => git("diff", "--no-ext-diff", "--no-textconv", ...args, revision, latest, "--", ...targets);
  await writeFile(".build/yomitan-targets.diff", diff("--full-index"));
  const summary = diff("--stat");
  if (summary) console.log(summary, "\nReview .build/yomitan-targets.diff");
  if (latest !== revision) {
    console.log(`${upstream}/compare/${revision}...${latest}`);
    await reviewedFiles(latest);
  }
}
