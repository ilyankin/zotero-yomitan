import assert from "node:assert/strict";
import {readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {test} from "node:test";
import {zipSync, strToU8} from "fflate";
import {releaseMetadata, releaseVersion, updateManifest, publishRelease} from "../../scripts/release.mjs";

const id = "yomitan@ilyankin.github.io";
// The fixture is a stable release, also while the source manifest holds a beta.
const manifest = {...JSON.parse(readFileSync("addon/manifest.json", "utf8")), version: "0.9.0"};
manifest.applications.zotero.update_url = manifest.applications.zotero.update_url.replace("-beta.json", ".json");
const archive = (value = manifest) => Buffer.from(zipSync({"manifest.json": strToU8(JSON.stringify(value))}));
const bytes = archive();
const metadata = releaseMetadata("v0.9.0", bytes, manifest);
const empty = () => ({addons: {[id]: {updates: []}, "another@plugin": {updates: []}}});
const commit = "a".repeat(40);

function simulation(failure, releaseInfo = metadata, releaseBytes = bytes) {
  const events = [];
  let release;
  const feeds = {"updates.json": empty(), "updates-beta.json": empty()};
  const io = {
    checkTag: () => {},
    list: () => (release ? [release] : []),
    create: (body) => {
      events.push("create-draft");
      release = {
        id: 1,
        body,
        tag_name: releaseInfo.tag,
        draft: true,
        prerelease: releaseInfo.prerelease,
        published_at: null,
        assets: [
          {name: "zotero-yomitan.xpi", state: "uploaded"},
          {name: "SHA256SUMS", state: "uploaded"},
        ],
      };
      if (failure === "upload") throw new Error("upload interrupted");
    },
    view: () => structuredClone(release),
    download: (name) => {
      events.push(`download:${name}`);
      return name === "zotero-yomitan.xpi"
        ? failure === "checksum"
          ? Buffer.from("bad")
          : releaseBytes
        : Buffer.from(releaseInfo.checksum);
    },
    publish: () => {
      events.push("publish");
      if (failure === "publish") throw new Error("publication rejected");
      release.draft = false;
      release.published_at = "2026-12-22T00:00:00Z";
    },
    readUpdates: (feed) => {
      events.push(`read:${feed}`);
      return {sha: "old-sha", data: feeds[feed]};
    },
    writeUpdates: (feed, sha, next) => {
      events.push(`write:${feed}`);
      assert.equal(sha, "old-sha");
      if (failure === "conflict") throw new Error("409 concurrent feed change");
      feeds[feed] = next;
    },
  };
  return {io, events, data: (feed = "updates.json") => feeds[feed]};
}

test("release tags start at 0.9.0 and match the source and packaged manifest exactly", () => {
  for (const tag of ["v0.9.0", "v1.0.0", "v12.10.1"]) assert.equal(releaseVersion(tag), tag.slice(1));
  for (const tag of [
    "v0.2.0",
    "v0.8.99",
    "v01.0.0",
    "v1.0.0-rc.1",
    "v1.0.0-beta",
    "v1.0.0-beta.0",
    "v1.0.0+meta",
    "1.0.0",
    "v1.0",
    "v1.0.0\n",
  ]) {
    assert.throws(() => releaseVersion(tag));
  }
  assert.throws(() => releaseMetadata("v1.0.0", bytes, manifest), /Tag differs/);
  assert.throws(
    () => releaseMetadata("v0.9.0", archive({...manifest, version: "0.9.1"}), manifest),
    /Packaged manifest/,
  );
  for (const field of ["id", "update_url", "strict_min_version", "strict_max_version"]) {
    const bad = structuredClone(manifest);
    bad.applications.zotero[field] = "bad";
    assert.throws(() => releaseMetadata("v0.9.0", archive(bad), bad));
  }
});

test("feed preserves other add-ons and prior versions, sorts newest first, and rejects version overwrite", () => {
  const current = updateManifest(empty(), metadata);
  const newerManifest = {...manifest, version: "0.10.0"};
  const newer = releaseMetadata("v0.10.0", archive(newerManifest), newerManifest);
  const next = updateManifest(current, newer);
  assert.deepEqual(
    next.addons[id].updates.map((entry) => entry.version),
    ["0.10.0", "0.9.0"],
  );
  assert.deepEqual(next.addons["another@plugin"], current.addons["another@plugin"]);
  assert.deepEqual(updateManifest(next, metadata), next);
  assert.equal(current.addons[id].updates.length, 1);
  assert.throws(
    () => updateManifest(current, {...metadata, update: {...metadata.update, update_hash: "different"}}),
    /overwrite/,
  );
});

test("local publication simulation verifies both assets before and after publication, then updates feed; rerun is idempotent", () => {
  const {io, events, data} = simulation();
  publishRelease(metadata, commit, io);
  assert.deepEqual(events, [
    "create-draft",
    "download:zotero-yomitan.xpi",
    "download:SHA256SUMS",
    "publish",
    "download:zotero-yomitan.xpi",
    "download:SHA256SUMS",
    "read:updates.json",
    "write:updates.json",
    "read:updates-beta.json",
    "write:updates-beta.json",
  ]);
  assert.deepEqual(data("updates-beta.json").addons[id].updates, [metadata.update]);
  assert.deepEqual(data().addons[id].updates, [metadata.update]);
  events.length = 0;
  publishRelease(metadata, commit, io);
  assert(
    !events.includes("create-draft") &&
      !events.includes("publish") &&
      !events.some((event) => event.startsWith("write:")),
  );
});

test("upload, checksum and publication failures cannot update the feed; CAS conflict leaves published assets intact", () => {
  for (const failure of ["upload", "checksum", "publish", "conflict"]) {
    const {io, events, data} = simulation(failure);
    assert.throws(() => publishRelease(metadata, commit, io));
    assert.deepEqual(data(), empty());
    if (failure !== "conflict") assert(!events.some((event) => event.startsWith("read:")));
    else assert(events.includes("publish"));
  }
});

test("an existing draft, unknown provenance or incorrect prerelease flag never gets overwritten", () => {
  for (const change of [{draft: true}, {body: "foreign"}, {prerelease: false}]) {
    const {io, events} = simulation();
    publishRelease(metadata, commit, io);
    const original = io.list()[0];
    io.list = () => [{...original, ...change}];
    events.length = 0;
    assert.throws(() => publishRelease(metadata, commit, io));
    assert.deepEqual(events, []);
  }
});

test("tag movement, missing assets and failure to become public block the feed", () => {
  for (const failure of ["tag", "assets", "public"]) {
    const {io, events} = simulation();
    if (failure === "tag") {
      let count = 0;
      io.checkTag = () => {
        if (++count === 2) throw new Error("tag moved");
      };
    } else if (failure === "assets") {
      const view = io.view;
      io.view = () => ({...view(), assets: []});
    } else io.publish = () => {};
    assert.throws(() => publishRelease(metadata, commit, io));
    assert(!events.some((event) => event.startsWith("read:")));
  }
});

test("CLI simulation uses real adapter arguments, annotated tag peeling, binary assets over 1 MiB and feed SHA locking", () => {
  const root = mkdtempSync(join(tmpdir(), "yomitan-release-"));
  const cli = resolve("scripts/release.mjs");
  try {
    mkdirSync(join(root, "bin"));
    mkdirSync(join(root, "addon"));
    mkdirSync(join(root, "dist"));
    writeFileSync(join(root, "addon/manifest.json"), JSON.stringify(manifest));
    const bigXpi = zipSync(
      {"manifest.json": strToU8(JSON.stringify(manifest)), padding: new Uint8Array(2 * 1024 * 1024)},
      {level: 0},
    );
    writeFileSync(join(root, "dist/zotero-yomitan.xpi"), bigXpi);
    writeFileSync(join(root, "bin/git"), `#!${process.execPath}\nprocess.stdout.write('${commit}\\n');\n`, {
      mode: 0o755,
    });
    writeFileSync(
      join(root, "bin/gh"),
      `#!${process.execPath}
const fs = require('node:fs');
const assert = require('node:assert/strict');
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync('state.json', 'utf8'));
state.calls.push(args);
const endpoint = args.find(arg => arg.startsWith('repos/')) || '';
let response;
if (args[0] === 'release' && args[1] === 'create') {
  assert(args.includes('--verify-tag') && args.includes('--draft'));
  assert.equal(args[args.indexOf('--target') + 1], '${commit}');
  assert.equal(args.includes('--prerelease'), process.env.RELEASE_TAG.startsWith('v0.'));
  state.release = {id:1, tag_name:process.env.RELEASE_TAG, draft:true, prerelease:args.includes('--prerelease'), published_at:null,
    body:args[args.indexOf('--notes') + 1], assets:[
    {id:2, name:'zotero-yomitan.xpi',state:'uploaded'}, {id:3, name:'SHA256SUMS',state:'uploaded'}]};
} else if (args[0] === 'release' && args[1] === 'edit') {
  assert(args.includes('--draft=false'));
  state.release.draft = false;
  state.release.published_at = '2026-12-22';
} else if (endpoint.includes('/git/ref/tags/')) {
  response = {object:{type:'tag',sha:'${"c".repeat(40)}'}};
} else if (endpoint.includes('/git/tags/')) {
  response = {object:{type:'commit',sha:process.env.SIMULATE_MOVED_TAG ? '${"b".repeat(40)}' : '${commit}'}};
} else if (endpoint.endsWith('/releases?per_page=100')) {
  assert(args.includes('--paginate') && args.includes('--slurp'));
  response = [state.release ? [state.release] : []];
} else if (endpoint.includes('/releases/assets/')) {
  assert(args.includes('Accept: application/octet-stream'));
  process.stdout.write(fs.readFileSync(endpoint.endsWith('/2') ? 'dist/zotero-yomitan.xpi' : 'dist/SHA256SUMS'));
} else if (endpoint.includes('/contents/updates')) {
  const name = endpoint.split('/contents/')[1].split('?')[0];
  if (args.includes('PUT')) {
    const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
    assert.equal(payload.sha, state.sha);
    assert.equal(payload.branch, 'main');
    assert(!state.release.draft && state.release.published_at);
    state.feeds[name] = JSON.parse(Buffer.from(payload.content, 'base64'));
    state.writes++;
  } else response = {sha:state.sha, content:Buffer.from(JSON.stringify(state.feeds[name])).toString('base64')};
} else throw new Error('Unexpected mock call ' + JSON.stringify(args));
fs.writeFileSync('state.json', JSON.stringify(state));
if (response) process.stdout.write(JSON.stringify(response));
`,
      {mode: 0o755},
    );
    const initial = {
      calls: [],
      sha: "contents-blob-sha",
      feeds: {"updates.json": empty(), "updates-beta.json": empty()},
      writes: 0,
    };
    const reset = () => writeFileSync(join(root, "state.json"), JSON.stringify(initial));
    const invoke = (extra = {}) =>
      spawnSync(process.execPath, [cli], {
        cwd: root,
        encoding: "utf8",
        env: {
          PATH: join(root, "bin"),
          GITHUB_EVENT_NAME: "push",
          GITHUB_REPOSITORY: "ilyankin/zotero-yomitan",
          GITHUB_REF: "refs/tags/v0.9.0",
          GITHUB_SHA: commit,
          RELEASE_TAG: "v0.9.0",
          ...extra,
        },
      });
    reset();
    const result = invoke();
    assert.equal(result.status, 0, result.stderr);
    let state = JSON.parse(readFileSync(join(root, "state.json"), "utf8"));
    assert.equal(state.writes, 2);
    assert.equal(
      state.feeds["updates.json"].addons[id].updates[0].update_hash,
      `sha256:${releaseMetadata("v0.9.0", bigXpi, manifest).hash}`,
    );
    assert.equal(invoke().status, 0);
    state = JSON.parse(readFileSync(join(root, "state.json"), "utf8"));
    assert.equal(state.writes, 2, "Published rerun must not create another feed commit");
    for (const extra of [
      {GITHUB_EVENT_NAME: "pull_request"},
      {GITHUB_REF: "refs/heads/main"},
      {GITHUB_REPOSITORY: "foreign/repo"},
      {GITHUB_SHA: "b".repeat(40)},
      {SIMULATE_MOVED_TAG: "1"},
    ]) {
      reset();
      assert.notEqual(invoke(extra).status, 0);
      state = JSON.parse(readFileSync(join(root, "state.json"), "utf8"));
      assert(!state.calls.some((args) => args.includes("create") || args.includes("PUT")));
    }

    const stableManifest = {...manifest, version: "1.0.0"};
    writeFileSync(join(root, "addon/manifest.json"), JSON.stringify(stableManifest));
    writeFileSync(join(root, "dist/zotero-yomitan.xpi"), archive(stableManifest));
    reset();
    const stableEnv = {RELEASE_TAG: "v1.0.0", GITHUB_REF: "refs/tags/v1.0.0"};
    const stableResult = invoke(stableEnv);
    assert.equal(stableResult.status, 0, stableResult.stderr);
    state = JSON.parse(readFileSync(join(root, "state.json"), "utf8"));
    assert.equal(state.release.prerelease, false);
    assert.equal(
      state.feeds["updates.json"].addons[id].updates[0].update_link,
      "https://github.com/ilyankin/zotero-yomitan/releases/download/v1.0.0/zotero-yomitan.xpi",
    );
    assert.equal(invoke(stableEnv).status, 0);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test("0.x publishes as GitHub prerelease and 1.x as regular release; both update both feeds", () => {
  for (const version of ["0.9.0", "0.10.1", "1.0.0", "2.1.0"]) {
    const source = {...manifest, version};
    const releaseBytes = archive(source);
    const info = releaseMetadata(`v${version}`, releaseBytes, source);
    assert.equal(info.prerelease, version.startsWith("0."));
    const {io, events, data} = simulation(undefined, info, releaseBytes);
    publishRelease(info, commit, io);
    assert.equal(io.list()[0].prerelease, info.prerelease);
    assert.equal(
      data().addons[id].updates[0].update_link,
      `https://github.com/ilyankin/zotero-yomitan/releases/download/v${version}/zotero-yomitan.xpi`,
    );
    events.length = 0;
    publishRelease(info, commit, io);
    assert(!events.includes("publish") && !events.some((event) => event.startsWith("write:")));
    const list = io.list;
    io.list = () => list().map((release) => ({...release, prerelease: !info.prerelease}));
    assert.throws(() => publishRelease(info, commit, io), /prerelease flag differs/);
  }
});

test("a beta uses its own feed, is a prerelease, and sorts below its release", () => {
  const version = "1.0.0-beta.2";
  const source = structuredClone({...manifest, version});
  assert.throws(() => releaseMetadata(`v${version}`, archive(source), source), /updates-beta\.json/);
  source.applications.zotero.update_url = source.applications.zotero.update_url.replace(
    "updates.json",
    "updates-beta.json",
  );
  const info = releaseMetadata(`v${version}`, archive(source), source);
  assert.equal(info.prerelease, true);

  const {io, events, data} = simulation(undefined, info, archive(source));
  publishRelease(info, commit, io);
  assert.deepEqual(data("updates.json"), empty());
  assert.deepEqual(data("updates-beta.json").addons[id].updates, [info.update]);
  assert(!events.some((event) => event.endsWith(":updates.json")));

  let feed = updateManifest(empty(), info);
  for (const other of ["1.0.0-beta.10", "1.0.0", "0.9.0"]) {
    feed = updateManifest(feed, {...info, version: other, update: {...info.update, version: other}});
  }
  assert.deepEqual(
    feed.addons[id].updates.map((item) => item.version),
    ["1.0.0", "1.0.0-beta.10", "1.0.0-beta.2", "0.9.0"],
  );
});
