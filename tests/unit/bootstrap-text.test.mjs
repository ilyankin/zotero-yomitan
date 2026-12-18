import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {loadBootstrapSandbox} from "./helpers/load-bootstrap.mjs";

const {normalizeLookupText, uint8ArrayToBase64} = loadBootstrapSandbox();

describe("normalizeLookupText", () => {
  it("joins single and consecutive CJK line breaks", () => {
    assert.equal(normalizeLookupText("内\n容"), "内容");
    assert.equal(normalizeLookupText("日\n本\n語"), "日本語");
    assert.equal(normalizeLookupText("読み\n方\n法"), "読み方法");
    assert.equal(normalizeLookupText("日 \r\n 本 \n 語"), "日本語");
    assert.equal(normalizeLookupText("한\n국\n어"), "한국어");
  });

  it("rejoins Latin words hyphenated across PDF line breaks", () => {
    assert.equal(normalizeLookupText("lan-\nguage"), "language");
    assert.equal(normalizeLookupText("a-\nb-\nc"), "abc");
    assert.equal(normalizeLookupText("café-\r\nstyle"), "caféstyle");
  });

  it("strips control characters, soft hyphens, and zero-width characters", () => {
    assert.equal(normalizeLookupText("lan-\nguage\u00AD\u200B\u200C\u200D\uFEFF"), "language");
    assert.equal(normalizeLookupText("abc\u0000\u0007\u001F\u007Fdef"), "abcdef");
  });

  it("collapses remaining whitespace and applies NFKC normalization", () => {
    assert.equal(normalizeLookupText("  hello\t\n  world  "), "hello world");
    assert.equal(normalizeLookupText("ＡＢＣ１２３"), "ABC123");
  });

  it("handles empty, null, and undefined inputs safely", () => {
    assert.equal(normalizeLookupText(""), "");
    assert.equal(normalizeLookupText(null), "");
    assert.equal(normalizeLookupText(undefined), "");
  });
});

describe("uint8ArrayToBase64", () => {
  it("encodes empty, ASCII, and binary byte arrays", () => {
    assert.equal(uint8ArrayToBase64(new Uint8Array()), "");
    assert.equal(uint8ArrayToBase64(new TextEncoder().encode("Hello")), "SGVsbG8=");
    assert.equal(uint8ArrayToBase64(new Uint8Array([0, 128, 255])), "AID/");
  });

  it("handles payloads larger than the 32 KiB chunk size", () => {
    const bytes = new Uint8Array(40_000);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = i % 251;
    }
    assert.equal(uint8ArrayToBase64(bytes), Buffer.from(bytes).toString("base64"));
  });
});
