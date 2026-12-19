import assert from "node:assert/strict";
import {describe, it} from "node:test";
import * as fc from "fast-check";
import {FORBIDDEN_REQUEST_HEADERS, getRedirectBlockReason, sanitizeRequestHeaders} from "../../src/core/http-policy.js";
import {computePopupGeometry} from "../../src/core/popup-geometry.js";
import {normalizeLookupText, uint8ArrayToBase64} from "../../src/core/text-normalization.js";

const cjkChars = [..."日本語漢字仮名読み方法内容勉強食べる韓国語"];
const trickyAlphabet = [
  ..."abcXYZ- \t\r\n",
  ...cjkChars,
  "\u0000",
  "\u0007",
  "\u001F",
  "\u007F",
  "\u00AD",
  "\u200B",
  "\u200C",
  "\u200D",
  "\uFEFF",
  "Ａ",
  "１",
  "é",
];

describe("property-based invariants", () => {
  it("normalizeLookupText is idempotent and strips forbidden control/whitespace artifacts", () => {
    const arbText = fc.array(fc.constantFrom(...trickyAlphabet), {maxLength: 40}).map((chars) => chars.join(""));

    fc.assert(
      fc.property(arbText, (input) => {
        const out = normalizeLookupText(input);
        assert.equal(normalizeLookupText(out), out, "normalizeLookupText must be idempotent");
        assert.equal(out.trim(), out, "must not have leading or trailing whitespace");
        assert.equal(out.includes("  "), false, "must not contain consecutive spaces");
        assert.equal(/[\r\n\t]/.test(out), false, "must not contain raw line breaks or tabs");
        // eslint-disable-next-line no-control-regex
        assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200D\uFEFF]/.test(out), false);
      }),
      {numRuns: 200},
    );
  });

  it("normalizeLookupText always collapses arbitrary line breaks between CJK characters", () => {
    const arbCjkChunks = fc.array(fc.constantFrom(...cjkChars), {minLength: 2, maxLength: 12});
    const arbBreak = fc.constantFrom("\n", "\r\n", " \n ", "  \r\n  ");

    fc.assert(
      fc.property(arbCjkChunks, fc.array(arbBreak, {minLength: 1, maxLength: 11}), (chars, breaks) => {
        let joined = chars[0];
        for (let i = 1; i < chars.length; i++) {
          joined += breaks[(i - 1) % breaks.length] + chars[i];
        }
        assert.equal(normalizeLookupText(joined), chars.join("").normalize("NFKC"));
      }),
      {numRuns: 150},
    );
  });

  it("uint8ArrayToBase64 always matches Buffer base64 encoding", () => {
    fc.assert(
      fc.property(fc.uint8Array({maxLength: 4096}), (bytes) => {
        assert.equal(uint8ArrayToBase64(bytes), Buffer.from(bytes).toString("base64"));
      }),
      {numRuns: 100},
    );
  });

  it("computePopupGeometry always returns finite integer bounds clamped inside the host window", () => {
    const arbWindow = fc.record({
      screenX: fc.integer({min: -2000, max: 4000}),
      screenY: fc.integer({min: -2000, max: 4000}),
      outerWidth: fc.integer({min: 360, max: 3840}),
      outerHeight: fc.integer({min: 300, max: 2160}),
    });
    const arbSize = fc.record({
      width: fc.integer({min: 100, max: 900}),
      height: fc.integer({min: 80, max: 700}),
    });
    const arbAnchor = fc
      .record({
        left: fc.integer({min: -2500, max: 6000}),
        top: fc.integer({min: -2500, max: 6000}),
        w: fc.integer({min: 0, max: 300}),
        h: fc.integer({min: 0, max: 120}),
      })
      .map(({left, top, w, h}) => ({left, top, right: left + w, bottom: top + h}));
    const arbLayout = fc.record({
      displayMode: fc.constantFrom("default", "full-width"),
      fullWidthPosition: fc.constantFrom("top", "bottom", "above-cursor"),
      writingMode: fc.constantFrom("horizontal-tb", "vertical-rl", "vertical-lr"),
      horizontalTextPosition: fc.constantFrom("below", "above"),
      verticalTextPosition: fc.constantFrom("default", "before", "after", "left", "right"),
      horizontalOffset: fc.integer({min: -40, max: 40}),
      verticalOffset: fc.integer({min: -40, max: 40}),
      horizontalOffset2: fc.integer({min: -40, max: 40}),
      verticalOffset2: fc.integer({min: -40, max: 40}),
      scale: fc.double({min: 0.5, max: 3, noNaN: true, noDefaultInfinity: true}),
    });
    const margin = 12;

    fc.assert(
      fc.property(arbWindow, arbSize, arbAnchor, arbLayout, (windowBounds, popupSize, anchorRect, layout) => {
        const res = computePopupGeometry({windowBounds, popupSize, anchorRect, layout, margin});
        for (const n of [res.x, res.y, res.width, res.height]) {
          assert.equal(Number.isFinite(n), true);
          assert.equal(Number.isInteger(n), true);
        }
        assert.ok(res.x >= windowBounds.screenX + margin, "x must not overflow left margin");
        assert.ok(res.y >= windowBounds.screenY + margin, "y must not overflow top margin");

        if (res.width + margin * 2 <= windowBounds.outerWidth) {
          assert.ok(
            res.x + res.width <= windowBounds.screenX + windowBounds.outerWidth - margin,
            "right edge must stay inside host window when popup fits",
          );
        }
        if (res.height + margin * 2 <= windowBounds.outerHeight) {
          assert.ok(
            res.y + res.height <= windowBounds.screenY + windowBounds.outerHeight - margin,
            "bottom edge must stay inside host window when popup fits",
          );
        }
        if (layout.displayMode === "full-width") {
          assert.equal(res.width, Math.max(320, windowBounds.outerWidth - margin * 2));
          assert.equal(res.x, windowBounds.screenX + margin);
        }
      }),
      {numRuns: 300},
    );
  });

  it("getRedirectBlockReason always blocks non-HTTP(S) schemes and external-to-loopback SSRF", () => {
    const arbScheme = fc.constantFrom("file", "chrome", "data", "javascript", "ftp", "about");
    const arbLoopback = fc.constantFrom("localhost", "sub.localhost", "127.0.0.1", "127.42.0.1", "[::1]", "0.0.0.0");

    fc.assert(
      fc.property(arbScheme, fc.string({maxLength: 20}), (scheme, tail) => {
        const reason = getRedirectBlockReason("https://example.org/a", `${scheme}://${tail}`);
        assert.notEqual(reason, null);
      }),
      {numRuns: 100},
    );

    fc.assert(
      fc.property(arbLoopback, fc.integer({min: 1, max: 65535}), (host, port) => {
        const reason = getRedirectBlockReason("https://example.org/a", `http://${host}:${port}/secret`);
        assert.match(String(reason), /loopback/i);
      }),
      {numRuns: 100},
    );
  });

  it("sanitizeRequestHeaders never leaks forbidden headers or CRLF injection", () => {
    const arbHeaderEntries = fc.array(
      fc.tuple(
        fc.oneof(
          fc.constantFrom(...FORBIDDEN_REQUEST_HEADERS, "Cookie", "User-Agent", "Referer", "Host", "Origin"),
          fc.string({minLength: 1, maxLength: 24}),
        ),
        fc.string({maxLength: 40}),
      ),
      {maxLength: 15},
    );

    fc.assert(
      fc.property(arbHeaderEntries, (entries) => {
        const {headers, customOrigin} = sanitizeRequestHeaders(entries);
        for (const [k, v] of Object.entries(headers)) {
          assert.equal(FORBIDDEN_REQUEST_HEADERS.has(k.toLowerCase()), false);
          assert.notEqual(k.toLowerCase(), "origin");
          assert.equal(/[\r\n:]/.test(k), false);
          assert.equal(/[\r\n]/.test(v), false);
        }
        if (customOrigin !== null) {
          assert.equal(/[\r\n]/.test(customOrigin), false);
        }
      }),
      {numRuns: 150},
    );
  });
});
