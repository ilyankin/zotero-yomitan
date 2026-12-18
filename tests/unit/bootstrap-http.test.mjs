import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {loadBootstrapSandbox} from "./helpers/load-bootstrap.mjs";

const {FORBIDDEN_REQUEST_HEADERS, YomitanHost, getRedirectBlockReason, isLoopbackHost} = loadBootstrapSandbox();

describe("isLoopbackHost", () => {
  it("recognizes IPv4, IPv6, and localhost loopback addresses", () => {
    for (const host of [
      "localhost",
      "LOCALHOST",
      "sub.localhost",
      "127.0.0.1",
      "127.255.0.1",
      "::1",
      "[::1]",
      "0:0:0:0:0:0:0:1",
      "0.0.0.0",
      "::",
      "::ffff:127.0.0.1",
    ]) {
      assert.equal(isLoopbackHost(host), true, `Expected loopback for ${host}`);
    }
  });

  it("rejects non-loopback and spoofed hostnames", () => {
    for (const host of ["", "example.com", "127.0.0.1.evil.test", "192.168.1.1", "10.0.0.1", "notlocalhost"]) {
      assert.equal(isLoopbackHost(host), false, `Expected non-loopback for ${host}`);
    }
  });
});

describe("getRedirectBlockReason", () => {
  it("allows safe HTTPS and loopback redirects", () => {
    assert.equal(getRedirectBlockReason("https://a.example/1", "https://b.example/2"), null);
    assert.equal(getRedirectBlockReason("http://127.0.0.1:8765/a", "http://localhost:8765/b"), null);
    assert.equal(getRedirectBlockReason("https://127.0.0.1/a", "http://127.0.0.1/b"), null);
  });

  it("blocks invalid URLs and non-HTTP(S) schemes", () => {
    assert.match(getRedirectBlockReason("https://a.example", "not a url"), /invalid URL/i);
    assert.match(getRedirectBlockReason("https://a.example", "file:///etc/passwd"), /non-HTTP\(S\)/i);
    assert.match(
      getRedirectBlockReason("https://a.example", "chrome://yomitan/content/manifest.json"),
      /non-HTTP\(S\)/i,
    );
    assert.match(getRedirectBlockReason("https://a.example", "data:text/plain,hi"), /non-HTTP\(S\)/i);
  });

  it("blocks external-to-loopback SSRF and HTTPS downgrade redirects", () => {
    assert.match(getRedirectBlockReason("https://audio.example/a", "http://127.0.0.1:8765/"), /loopback/i);
    assert.match(getRedirectBlockReason("https://audio.example/a", "http://[::1]:8765/"), /loopback/i);
    assert.match(getRedirectBlockReason("https://audio.example/a", "http://audio.example/b"), /downgrade/i);
  });
});

describe("HTTP headers and User-Agent policy", () => {
  it("blocks forbidden hop-by-hop and sensitive request headers", () => {
    for (const header of ["cookie", "host", "referer", "user-agent", "proxy-authorization", "upgrade"]) {
      assert.equal(FORBIDDEN_REQUEST_HEADERS.has(header), true, `Expected ${header} to be forbidden`);
    }
  });

  it("builds app User-Agent without literal Zotero/ token", () => {
    const host = new YomitanHost({
      pluginVersion: "0.2.0",
      homepageUrl: "https://github.com/yomidevs/yomitan",
    });
    const ua = host.getAppUserAgent();
    assert.equal(ua, "ZoteroYomitan/0.2.0 (+https://github.com/yomidevs/yomitan; Zotero 8.0.0)");
    assert.equal(ua.includes("Zotero/"), false);
  });

  it("resolves User-Agent according to mode and host", () => {
    const host = new YomitanHost({pluginVersion: "0.2.0"});
    assert.equal(host.resolveHttpUserAgent("default", "https://commons.wikimedia.org/w/api.php"), null);
    assert.equal(host.resolveHttpUserAgent("app", "https://example.com/dict.zip"), host.getAppUserAgent());
    assert.equal(host.resolveHttpUserAgent("auto", "https://commons.wikimedia.org/w/api.php"), host.getAppUserAgent());
    assert.equal(host.resolveHttpUserAgent("auto", "https://en.wiktionary.org/wiki/test"), host.getAppUserAgent());
    assert.equal(host.resolveHttpUserAgent("auto", "https://jisho.org/search/test"), null);
    assert.equal(host.resolveHttpUserAgent("auto", "not-a-url"), null);
  });
});
