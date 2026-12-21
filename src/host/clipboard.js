import {DEFAULT_MAX_HTTP_RESPONSE_BYTES} from "../core/http-policy.js";
import {uint8ArrayToBase64} from "../core/text-normalization.js";

const CLIPBOARD_IMAGE_FLAVORS = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const CLIPBOARD_TEXT_FLAVORS = ["text/unicode", "text/plain"];

/** @param {nsIInputStream} stream @param {number} [maxBytes] */
function readInputStreamBytes(stream, maxBytes = DEFAULT_MAX_HTTP_RESPONSE_BYTES) {
  const bis = Components.classes["@mozilla.org/binaryinputstream;1"].createInstance(
    Components.interfaces.nsIBinaryInputStream,
  );
  bis.setInputStream(stream);
  /** @type {number[][]} */
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const avail = bis.available();
      if (avail <= 0) break;
      const chunk = bis.readByteArray(Math.min(avail, 65536));
      if (!chunk || chunk.length === 0) break;
      total += chunk.length;
      if (total > maxBytes) {
        throw new Error(`Clipboard image exceeded maximum size limit (${total} > ${maxBytes} bytes)`);
      }
      chunks.push(chunk);
    }
  } finally {
    try {
      bis.close();
    } catch {}
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** @param {nsITransferable} trans */
export function extractTextFromTransferable(trans) {
  /** @type {{value?: string}} */
  const flavorObj = {};
  /** @type {{value?: nsISupports}} */
  const dataObj = {};
  try {
    trans.getAnyTransferData(flavorObj, dataObj);
  } catch {
    return "";
  }
  if (!dataObj.value) return "";
  try {
    return String(dataObj.value.QueryInterface?.(Components.interfaces.nsISupportsString).data || "");
  } catch {
    try {
      return String(dataObj.value.QueryInterface?.(Components.interfaces.nsISupportsCString).data || "");
    } catch {
      return "";
    }
  }
}

/** @param {nsITransferable} trans */
export function extractImageDataUrlFromTransferable(trans) {
  /** @type {{value?: string}} */
  const flavorObj = {};
  /** @type {{value?: nsISupports}} */
  const dataObj = {};
  try {
    trans.getAnyTransferData(flavorObj, dataObj);
  } catch {
    return null;
  }
  const mime = String(flavorObj.value || "image/png");
  const raw = dataObj.value;
  if (!raw) return null;

  let stream;
  let effectiveMime = mime;
  try {
    stream = raw.QueryInterface?.(Components.interfaces.nsIInputStream);
  } catch {
    try {
      const img = raw.QueryInterface?.(Components.interfaces.imgIContainer);
      if (!img) return null;
      const imgTools = Components.classes["@mozilla.org/image/tools;1"].getService(Components.interfaces.imgITools);
      stream = imgTools.encodeImage(img, "image/png");
      effectiveMime = "image/png";
    } catch {
      return null;
    }
  }
  if (!stream) return null;
  const bytes = readInputStreamBytes(stream);
  if (bytes.byteLength === 0) return null;
  return `data:${effectiveMime};base64,${uint8ArrayToBase64(bytes)}`;
}

export function readSystemClipboardText() {
  try {
    const trans = Components.classes["@mozilla.org/widget/transferable;1"].createInstance(
      Components.interfaces.nsITransferable,
    );
    trans.init(null);
    for (const flavor of CLIPBOARD_TEXT_FLAVORS) trans.addDataFlavor(flavor);
    Services.clipboard.getData(trans, Services.clipboard.kGlobalClipboard);
    return extractTextFromTransferable(trans);
  } catch {
    return "";
  }
}

export function readSystemClipboardImage() {
  try {
    const trans = Components.classes["@mozilla.org/widget/transferable;1"].createInstance(
      Components.interfaces.nsITransferable,
    );
    trans.init(null);
    for (const flavor of CLIPBOARD_IMAGE_FLAVORS) trans.addDataFlavor(flavor);
    Services.clipboard.getData(trans, Services.clipboard.kGlobalClipboard);
    return extractImageDataUrlFromTransferable(trans);
  } catch {
    return null;
  }
}
