import {execFileSync} from "node:child_process";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {basename, join, resolve} from "node:path";

/** @param {string} dir */
export function assertClean(dir) {
  const changes = execFileSync("git", ["status", "--porcelain", "--untracked-files=normal"], {
    cwd: dir,
    encoding: "utf8",
  });
  if (changes)
    throw new Error(
      `Local changes in ${dir}. Preserve them and move the checkout aside before rebuilding.\n${changes}`,
    );
}

// A hunk can still apply after unrelated changes in the same file. Check both complete Git blobs.
/** @param {string} patch @param {string[]} expected */
function reviewedBlobs(patch, expected) {
  const files = new Map();
  const headers = /^diff --git a\/([\w./-]+) b\/\1\nindex ([0-9a-f]{40})\.\.([0-9a-f]{40}) 100644$/gm;
  for (const [, file, original, result] of patch.matchAll(headers)) {
    if (!expected.includes(file)) throw new Error(`Unexpected patch target: ${file}`);
    if (files.has(file)) throw new Error(`Duplicate patch target: ${file}`);
    files.set(file, {original, result});
  }
  for (const file of expected) {
    if (!files.has(file)) throw new Error(`Missing full-index patch for ${file}`);
  }
  if (files.size !== patch.match(/^diff --git /gm)?.length) throw new Error("Unsupported patch header");
  return files;
}

/**
 * @param {string} dir
 * @param {string} revision
 * @param {string} patch
 * @param {string[]} expected
 */
export async function applyReviewedPatch(dir, revision, patch, expected) {
  const blobs = reviewedBlobs(patch, expected);
  const temp = await mkdtemp(join(tmpdir(), "yomitan-index-"));
  // Never stage the port in the upstream checkout, including when git apply fails.
  const env = {...process.env, GIT_INDEX_FILE: join(temp, "index")};
  /** @param {string[]} args @param {string} [input] */
  const git = (args, input = undefined) => execFileSync("git", args, {cwd: dir, env, encoding: "utf8", input});
  /** @param {"original"|"result"} side */
  function checkIndex(side) {
    const entries = git(["ls-files", "--stage", "--", ...expected])
      .trimEnd()
      .split("\n");
    const index = new Map(
      entries.map((line) => {
        const [mode, hash, , file] = line.split(/[ \t]/);
        return [file, mode === "100644" ? hash : null];
      }),
    );
    for (const [file, ids] of blobs) {
      if (index.get(file) !== ids[side])
        throw new Error(
          `${file}: ${side} blob mismatch at ${revision}. Expected ${ids[side]}, found ${index.get(file) ?? "missing"}`,
        );
    }
  }
  try {
    git(["read-tree", revision]);
    checkIndex("original");
    git(["apply", "--cached", "--whitespace=error", "-"], patch);
    checkIndex("result");
    return new Map(expected.map((file) => [file, git(["show", ":" + file])]));
  } finally {
    await rm(temp, {recursive: true, force: true});
  }
}

/**
 * @param {string[]} changed paths that differ upstream
 * @param {string[]} shipped paths the build takes from the checkout
 * @param {string[]} reviewed paths already covered by the patch and replacement checks
 */
export function changedShipped(changed, shipped, reviewed) {
  const covered = new Set(reviewed);
  // Changed dependency versions change the built libraries, which are not tracked in git.
  const watched = new Set([...shipped, "package.json", "package-lock.json"]);
  return changed.filter((file) => watched.has(file) && !covered.has(file));
}

/**
 * @param {string} dir
 * @param {Record<string,string[]>} expected
 * @param {Set<string>} loaded
 * @param {import("esbuild").Metafile["outputs"]} outputs
 */
export function verifyBundles(dir, expected, loaded, outputs) {
  const byName = new Map(Object.entries(outputs).map(([path, out]) => [basename(path), out]));
  for (const [file, bundles] of Object.entries(expected)) {
    if (!loaded.has(file)) throw new Error(`${file}: patch not loaded by esbuild`);
    for (const name of bundles) {
      const inputs = byName.get(name)?.inputs ?? {};
      const input = Object.keys(inputs).find((path) => resolve(path) === resolve(dir, file));
      if (!input || !inputs[input].bytesInOutput) throw new Error(`${file}: patch missing from ${name}`);
    }
  }
}
