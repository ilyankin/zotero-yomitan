/** @param {unknown} rawText */
export function normalizeLookupText(rawText) {
  let text = String(rawText ?? "");
  // Strip control characters (except CR/LF/TAB), soft hyphens, and zero-width characters.
  // eslint-disable-next-line no-control-regex
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200D\uFEFF]/g, "");
  // Rejoin Latin words hyphenated across PDF line breaks.
  text = text.replace(/([A-Za-z\u00C0-\u024F])-\s*\r?\n\s*(?=[A-Za-z\u00C0-\u024F])/g, "$1");
  // Remove line breaks inserted between CJK characters in wrapped PDF/EPUB lines.
  text = text.replace(
    /([\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF])\s*\r?\n\s*(?=[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF])/g,
    "$1",
  );
  text = text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  try {
    text = text.normalize("NFKC");
  } catch {}
  return text;
}

/** @param {Uint8Array} bytes */
export function uint8ArrayToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}
