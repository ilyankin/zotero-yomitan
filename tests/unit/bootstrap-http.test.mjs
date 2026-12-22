import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {
  ALLOWED_HTTP_METHODS,
  DEFAULT_HOMEPAGE_URL,
  DEFAULT_MAX_HTTP_RESPONSE_BYTES,
  FORBIDDEN_REQUEST_HEADERS,
  buildAppUserAgent,
  getRedirectBlockReason,
  isLoopbackHost,
  parseResponseHeaders,
  resolveHttpUserAgent,
  sanitizeRequestHeaders,
} from "../../src/core/http-policy.js";

describe("HTTP policy constants", () => {
  it("defines exact allowed methods, forbidden headers, response limit, and default homepage", () => {
    assert.deepEqual([...ALLOWED_HTTP_METHODS], ["GET", "POST", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]);
    assert.deepEqual(
      [...FORBIDDEN_REQUEST_HEADERS],
      [
        "cookie",
        "host",
        "referer",
        "user-agent",
        "connection",
        "keep-alive",
        "transfer-encoding",
        "upgrade",
        "te",
        "proxy-connection",
        "proxy-authorization",
        "content-length",
      ],
    );
    assert.equal(DEFAULT_MAX_HTTP_RESPONSE_BYTES, 26214400);
    assert.equal(DEFAULT_HOMEPAGE_URL, "https://github.com/ilyankin/zotero-yomitan");
  });
});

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
      "::ffff:127.255.12.1",
    ]) {
      assert.equal(isLoopbackHost(host), true, `Expected loopback for ${host}`);
    }
  });

  it("rejects non-loopback and spoofed hostnames", () => {
    for (const host of [
      "",
      null,
      undefined,
      "example.com",
      "127.0.0.1.evil.test",
      "evil127.0.0.1",
      "::ffff:127.0.0.1.evil.test",
      "x::ffff:127.0.0.1",
      "::ffff:127.1234.0.1",
      "a[127.0.0.1",
      "127.0.0.1]a",
      "192.168.1.1",
      "10.0.0.1",
      "notlocalhost",
    ]) {
      assert.equal(isLoopbackHost(host), false, `Expected non-loopback for ${host}`);
    }
  });
});

describe("getRedirectBlockReason", () => {
  it("allows safe HTTP, HTTPS, and loopback redirects", () => {
    assert.equal(getRedirectBlockReason("https://a.example/1", "https://b.example/2"), null);
    assert.equal(getRedirectBlockReason("http://a.example/1", "http://b.example/2"), null);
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
  it("sanitizes headers from plain objects, arrays, and Headers-like iterables", () => {
    assert.deepEqual(sanitizeRequestHeaders(null), {headers: {}, customOrigin: null});
    assert.deepEqual(sanitizeRequestHeaders(undefined, "  https://trimmed.example  "), {
      headers: {},
      customOrigin: "https://trimmed.example",
    });

    const objResult = sanitizeRequestHeaders(
      {
        " Accept ": "application/json",
        Cookie: "secret=1",
        "User-Agent": "Spoof",
        Origin: "  https://origin.example  ",
        "Bad\r\nKey": "x",
        "X-Bad-Val": "a\nb",
      },
      "https://initial.example",
    );
    assert.deepEqual(objResult, {
      headers: {Accept: "application/json"},
      customOrigin: "https://origin.example",
    });

    const mapResult = sanitizeRequestHeaders(
      new Map([
        ["X-Test", "1"],
        ["Referer", "https://bad.example"],
      ]),
      "https://initial.example\r\nEvil: 1",
    );
    assert.deepEqual(mapResult, {
      headers: {"X-Test": "1"},
      customOrigin: null,
    });

    const arrResult = sanitizeRequestHeaders(
      [
        ["X-Arr", "ok"],
        [null, "ignored"],
        ["X-Null-Val", null],
      ],
      "https://safe.example",
    );
    assert.deepEqual(arrResult, {
      headers: {"X-Arr": "ok", "X-Null-Val": ""},
      customOrigin: "https://safe.example",
    });
  });

  it("parses raw CRLF and LF response headers and skips malformed lines", () => {
    assert.deepEqual(
      parseResponseHeaders(" Content-Type : text/html; charset=utf-8\r\n:ignored\r\n   :blank\nNoColon\nX-Test: a:b\n"),
      [
        ["Content-Type", "text/html; charset=utf-8"],
        ["X-Test", "a:b"],
      ],
    );
    assert.deepEqual(parseResponseHeaders(""), []);
    assert.deepEqual(parseResponseHeaders(null), []);
  });

  it("builds app User-Agent without literal Zotero/ token", () => {
    assert.equal(buildAppUserAgent(), "ZoteroYomitan/0.2.0 (+https://github.com/ilyankin/zotero-yomitan; Zotero)");
    const ua = buildAppUserAgent({
      pluginVersion: "0.2.0",
      homepageUrl: "https://github.com/ilyankin/zotero-yomitan",
      zoteroVersion: "8.0.0",
    });
    assert.equal(ua, "ZoteroYomitan/0.2.0 (+https://github.com/ilyankin/zotero-yomitan; Zotero 8.0.0)");
    assert.equal(ua.includes("Zotero/"), false);
    assert.equal(
      buildAppUserAgent({pluginVersion: "0.2.0", homepageUrl: "http://yomitan.example", zoteroVersion: ""}),
      "ZoteroYomitan/0.2.0 (+http://yomitan.example; Zotero)",
    );
    assert.equal(
      buildAppUserAgent({pluginVersion: "0.2.0", homepageUrl: "javascript:https://evil", zoteroVersion: ""}),
      "ZoteroYomitan/0.2.0 (Zotero)",
    );
  });

  it("resolves User-Agent according to mode and host", () => {
    const appUa = buildAppUserAgent({pluginVersion: "0.2.0", zoteroVersion: "8.0.0"});
    assert.equal(resolveHttpUserAgent("default", "https://commons.wikimedia.org/w/api.php", appUa), null);
    assert.equal(resolveHttpUserAgent("app", "https://example.com/dict.zip", appUa), appUa);
    assert.equal(resolveHttpUserAgent("auto", "https://wikimedia.org/w/api.php", appUa), appUa);
    assert.equal(resolveHttpUserAgent("auto", "https://commons.wikimedia.org/w/api.php", appUa), appUa);
    assert.equal(resolveHttpUserAgent("auto", "https://en.wiktionary.org/wiki/test", appUa), appUa);
    assert.equal(resolveHttpUserAgent("auto", "https://wikimedia.org.evil.test/api", appUa), null);
    assert.equal(resolveHttpUserAgent("auto", "https://jisho.org/search/test", appUa), null);
    assert.equal(resolveHttpUserAgent("auto", "not-a-url", appUa), null);
  });
});
