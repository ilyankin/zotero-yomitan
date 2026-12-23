import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync, writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {unzipSync} from "fflate";

const repository = "ilyankin/zotero-yomitan";
const pluginId = "yomitan@ilyankin.github.io";
const xpiName = "zotero-yomitan.xpi";
const checksumName = "SHA256SUMS";

/** @param {Uint8Array} bytes */
export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

// Zotero has no update channels, so betas get a feed of their own. Stable releases go into both.
const STABLE_FEED = "updates.json";
const BETA_FEED = "updates-beta.json";

/** @param {string} version */
function feedsFor(version) {
  return version.includes("-beta.") ? [BETA_FEED] : [STABLE_FEED, BETA_FEED];
}

/** @param {string} tag */
export function releaseVersion(tag) {
  assert.equal(tag, tag.trim(), "Unexpected tag whitespace");
  assert.match(
    tag,
    /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-beta\.[1-9]\d*)?$/,
    "Expected a semver tag, optionally with a -beta.N suffix",
  );
  const version = tag.slice(1);
  assert(compareVersions(version, "0.9.0") >= 0, "Releases start at v0.9.0");
  return version;
}

/** @param {string} left @param {string} right */
function compareVersions(left, right) {
  // A beta sorts below the release it precedes.
  const parts = (/** @type {string} */ version) => {
    const [core, beta] = version.split("-beta.");
    return [...core.split(".").map(BigInt), beta ? 0n : 1n, BigInt(beta || 0)];
  };
  const a = parts(left);
  const b = parts(right);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

/** @param {string} tag @param {Uint8Array} bytes @param {unknown} sourceManifest */
export function releaseMetadata(tag, bytes, sourceManifest) {
  const version = releaseVersion(tag);
  const files = unzipSync(bytes);
  assert(files["manifest.json"], "Missing packaged manifest");
  const manifest = JSON.parse(Buffer.from(files["manifest.json"]).toString());
  assert.deepEqual(sourceManifest, manifest, "Packaged manifest differs from source");
  assert.equal(manifest.version, version, "Tag differs from manifest version");
  const app = manifest.applications.zotero;
  assert.equal(app.id, pluginId, "Unexpected plugin ID");
  const feed = feedsFor(version)[0];
  assert.equal(
    app.update_url,
    `https://raw.githubusercontent.com/${repository}/main/${feed}`,
    `Version ${version} has to use the ${feed} update feed`,
  );
  assert.equal(app.strict_min_version, "7.0", "Unreviewed minimum Zotero version");
  assert.equal(app.strict_max_version, "11.*", "Unreviewed maximum Zotero version");
  const hash = sha256(bytes);
  return {
    tag,
    version,
    prerelease: version.startsWith("0.") || version.includes("-beta."),
    feeds: feedsFor(version),
    hash,
    checksum: `${hash}  ${xpiName}\n`,
    update: {
      version,
      update_link: `https://github.com/${repository}/releases/download/${tag}/${xpiName}`,
      update_hash: `sha256:${hash}`,
      applications: {
        zotero: {strict_min_version: app.strict_min_version, strict_max_version: app.strict_max_version},
      },
    },
  };
}

/** @typedef {ReturnType<typeof releaseMetadata>} Metadata */
/** @typedef {{addons: Record<string, {updates: Metadata["update"][]}>}} UpdateManifest */

/** @param {UpdateManifest} current @param {Metadata} metadata */
export function updateManifest(current, metadata) {
  const next = structuredClone(current);
  const addon = next.addons[pluginId];
  assert(addon && Array.isArray(addon.updates), "Missing plugin update list");
  const existing = addon.updates.find((entry) => entry.version === metadata.version);
  if (existing) {
    assert.deepEqual(existing, metadata.update, "Refusing to overwrite existing version metadata");
    return next;
  }
  for (const entry of addon.updates) releaseVersion(`v${entry.version}`);
  addon.updates.push(metadata.update);
  addon.updates.sort((a, b) => compareVersions(b.version, a.version));
  return next;
}

/**
 * @typedef {{id:number, tag_name:string, draft:boolean, prerelease:boolean, body:string, assets:{id:number, name:string, state:string}[], published_at:string|null}} Release
 * @typedef {{checkTag:()=>void, list:()=>Release[], create:(body:string)=>void, download:(name:string)=>Buffer, publish:()=>void, view:()=>Release, readUpdates:(feed:string)=>{sha:string, data:UpdateManifest}, writeUpdates:(feed:string, sha:string, data:UpdateManifest)=>void}} ReleaseIO
 */

/** @param {Metadata} metadata @param {string} commit @param {ReleaseIO} io */
export function publishRelease(metadata, commit, io) {
  assert.match(commit, /^[a-f\d]{40}$/, "Expected exact commit SHA");
  io.checkTag();
  const marker = `Verified commit: ${commit}\nXPI SHA256: ${metadata.hash}`;
  const releases = io.list().filter((release) => release.tag_name === metadata.tag);
  assert(releases.length <= 1, "Ambiguous release tag");
  if (releases.length) {
    assert.equal(releases[0].body, marker, "Existing release provenance differs");
    assert(!releases[0].draft, "Existing draft requires manual inspection");
    assert.equal(releases[0].prerelease, metadata.prerelease, "Existing release prerelease flag differs");
  } else {
    // Upload into a draft; a failed upload can never advertise an incomplete release.
    io.create(marker);
  }
  const verifyAssets = () => {
    const release = io.view();
    assert.equal(release.tag_name, metadata.tag);
    assert.equal(release.body, marker);
    assert.equal(release.prerelease, metadata.prerelease, "Release prerelease flag differs");
    assert.deepEqual(
      release.assets.map((asset) => asset.name).sort(),
      [checksumName, xpiName].sort(),
      "Unexpected or missing release assets",
    );
    assert(release.assets.every((asset) => asset.state === "uploaded"));
    assert.equal(sha256(io.download(xpiName)), metadata.hash, "Published XPI checksum differs");
    assert.equal(io.download(checksumName).toString(), metadata.checksum, "Published checksum file differs");
    return release;
  };
  const staged = verifyAssets();
  if (staged.draft) {
    io.checkTag();
    io.publish();
  }
  const published = verifyAssets();
  assert(!published.draft && published.published_at, "Release was not published");
  // Read after publication; the contents API SHA is a compare-and-swap, never a force push.
  for (const feed of metadata.feeds) {
    io.checkTag();
    const current = io.readUpdates(feed);
    const next = updateManifest(current.data, metadata);
    if (JSON.stringify(next) !== JSON.stringify(current.data)) io.writeUpdates(feed, current.sha, next);
  }
}

/** @param {string[]} args @param {string | undefined} [input] */
function gh(args, input) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function main() {
  assert.equal(process.env.GITHUB_EVENT_NAME, "push", "Publication requires a tag push workflow");
  assert.equal(process.env.GITHUB_REPOSITORY, repository);
  const tag = process.env.RELEASE_TAG || "";
  releaseVersion(tag);
  assert.equal(process.env.GITHUB_REF, `refs/tags/${tag}`);
  const commit = process.env.GITHUB_SHA || "";
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], {encoding: "utf8"}).trim(), commit);
  const checkTag = () => {
    let object = JSON.parse(gh(["api", `repos/${repository}/git/ref/tags/${tag}`])).object;
    for (let depth = 0; object.type === "tag" && depth < 10; depth++) {
      object = JSON.parse(gh(["api", `repos/${repository}/git/tags/${object.sha}`])).object;
    }
    assert.equal(object.type, "commit", "Tag does not resolve to a commit");
    assert.equal(object.sha, commit, "Remote tag moved or is missing");
  };
  const metadata = releaseMetadata(
    tag,
    readFileSync(`dist/${xpiName}`),
    JSON.parse(readFileSync("addon/manifest.json", "utf8")),
  );
  writeFileSync(`dist/${checksumName}`, metadata.checksum);
  const endpoint = `repos/${repository}`;
  /** @param {string[]} args */
  const release = (args) => gh(["release", ...args, "--repo", repository]);
  publishRelease(metadata, commit, {
    checkTag,
    list: () => JSON.parse(gh(["api", "--paginate", "--slurp", `${endpoint}/releases?per_page=100`])).flat(),
    create: (body) => {
      release([
        "create",
        tag,
        `dist/${xpiName}`,
        `dist/${checksumName}`,
        "--verify-tag",
        "--target",
        commit,
        "--draft",
        ...(metadata.prerelease ? ["--prerelease"] : []),
        "--title",
        tag,
        "--notes",
        body,
      ]);
    },
    view: () => {
      const releases = JSON.parse(gh(["api", "--paginate", "--slurp", `${endpoint}/releases?per_page=100`])).flat();
      const found = releases.filter((/** @type {Release} */ entry) => entry.tag_name === tag);
      assert.equal(found.length, 1, "Release missing or ambiguous");
      return found[0];
    },
    download: (name) => {
      const releases = JSON.parse(gh(["api", "--paginate", "--slurp", `${endpoint}/releases?per_page=100`])).flat();
      const found = releases.find((/** @type {Release} */ entry) => entry.tag_name === tag);
      const asset = found?.assets.find((/** @type {Release["assets"][number]} */ entry) => entry.name === name);
      assert(asset?.id, "Missing downloadable asset");
      return execFileSync(
        "gh",
        ["api", `${endpoint}/releases/assets/${asset.id}`, "-H", "Accept: application/octet-stream"],
        {maxBuffer: 64 * 1024 * 1024},
      );
    },
    publish: () => {
      release(["edit", tag, "--draft=false"]);
    },
    readUpdates: (feed) => {
      const file = JSON.parse(gh(["api", `${endpoint}/contents/${feed}?ref=main`]));
      return {sha: file.sha, data: JSON.parse(Buffer.from(file.content, "base64").toString())};
    },
    writeUpdates: (feed, sha, data) => {
      gh(
        ["api", "--method", "PUT", `${endpoint}/contents/${feed}`, "--input", "-"],
        JSON.stringify({
          message: `Release ${tag}: update ${feed}`,
          branch: "main",
          sha,
          content: Buffer.from(JSON.stringify(data, null, 2) + "\n").toString("base64"),
        }),
      );
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
