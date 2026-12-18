import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import vm from "node:vm";

const bootstrapPath = resolve("addon/bootstrap.js");
const bootstrapSource = readFileSync(bootstrapPath, "utf8");

export function loadBootstrapSandbox(overrides = {}) {
  const context = vm.createContext({
    ArrayBuffer,
    Boolean,
    Error,
    Map,
    Math,
    Number,
    Object,
    Promise,
    RegExp,
    Set,
    String,
    Uint8Array,
    URL,
    WeakMap,
    WeakSet,
    atob,
    btoa,
    console,
    Services: {
      appinfo: {OS: "Darwin", XPCOMABI: "aarch64-gcc3"},
    },
    Zotero: {
      locale: "en-US",
      version: "8.0.0",
    },
    ...overrides,
  });

  const exportTail = `
;globalThis.__exports = {
  FORBIDDEN_REQUEST_HEADERS,
  YomitanHost,
  getRedirectBlockReason,
  isLoopbackHost,
  normalizeLookupText,
  uint8ArrayToBase64,
};
`;

  vm.runInContext(bootstrapSource + exportTail, context, {filename: bootstrapPath});
  return context.__exports;
}
