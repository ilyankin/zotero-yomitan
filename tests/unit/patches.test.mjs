import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {applyReviewedPatch, verifyBundles, assertClean} from "../../scripts/patches.mjs";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "yomitan-git-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const git = (...args) => execFileSync("git", args, {cwd: dir, encoding: "utf8"});
  git("init", "-q");
  const file = "worker.js";
  const source = "original\n1\n2\n3\n4\n5\n6\n";
  const edited = source.replace("original", "adapted");
  await writeFile(join(dir, file), source);
  git("add", file);
  const base = git("write-tree").trim();
  await writeFile(join(dir, file), edited);
  const patch = git("diff", "--full-index", "--no-color", "--src-prefix=a/", "--dst-prefix=b/");
  await writeFile(join(dir, file), source);
  return {dir, git, file, source, edited, base, patch};
}

test("applies the reviewed edit without writing to the checkout or staging it", async (t) => {
  const {dir, git, file, source, edited, base, patch} = await fixture(t);
  const files = await applyReviewedPatch(dir, base, patch, [file]);
  assert.equal(files.get(file), edited);
  assert.equal(await readFile(join(dir, file), "utf8"), source);
  assert.equal(git("write-tree").trim(), base);
});

test("rejects drift outside the hunk even when git can still apply the edit", async (t) => {
  const {dir, git, file, source, patch} = await fixture(t);
  await writeFile(join(dir, file), source + "new upstream code\n");
  git("add", file);
  const changed = git("write-tree").trim();
  await assert.rejects(applyReviewedPatch(dir, changed, patch, [file]), /worker.js.*original/);
});

test("rejects a changed replacement with a stale result ID", async (t) => {
  const {dir, base, patch, file} = await fixture(t);
  await assert.rejects(applyReviewedPatch(dir, base, patch.replace("+adapted", "+wrong"), [file]), /worker.js.*result/);
});

test("rejects missing, duplicate and unregistered patch targets", async (t) => {
  const {dir, base, patch, file} = await fixture(t);
  await assert.rejects(applyReviewedPatch(dir, base, patch, [file, "lost.js"]), /lost.js/);
  await assert.rejects(applyReviewedPatch(dir, base, patch + patch, [file]), /duplicate.*worker.js/i);
  await assert.rejects(applyReviewedPatch(dir, base, patch, []), /unexpected.*worker.js/i);
});

test("rejects a dirty cache even when HEAD has the pinned SHA", async (t) => {
  const {dir, file, git} = await fixture(t);
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "--no-gpg-sign", "-qm", "fixture");
  assertClean(dir);
  await writeFile(join(dir, file), "dirty");
  assert.throws(() => assertClean(dir), /worker.js/);
});

test("detects a skipped loader, tree shaking and the wrong output bundle", () => {
  const expected = {"ext/js/worker.js": ["worker.js"]};
  const used = new Set(Object.keys(expected));
  const output = (bytesInOutput) => ({"dist/worker.js": {inputs: {"vendor/ext/js/worker.js": {bytesInOutput}}}});
  verifyBundles("vendor", expected, used, output(20));
  assert.throws(() => verifyBundles("vendor", expected, new Set(), output(20)), /not loaded/);
  assert.throws(() => verifyBundles("vendor", expected, used, output(0)), /worker.js/);
  assert.throws(
    () => verifyBundles("vendor", expected, used, {"dist/other.js": output(20)["dist/worker.js"]}),
    /worker.js/,
  );
});
