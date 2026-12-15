import {Backend} from "yomitan/js/background/backend.js";
import {WebExtension} from "yomitan/js/extension/web-extension.js";
import {installChromeShim, resolveHost} from "./chrome-shim.js";

async function start() {
  const host = resolveHost(window);
  installChromeShim(host, {role: "background", tabId: 0, frameId: 0, win: window});

  const webExtension = new WebExtension();
  const backend = new Backend(webExtension);
  window.__yomitanBackend = backend;
  await backend.prepare();
  host.markBackendReady(backend);
}

start().catch((error) => {
  console.error("[Yomitan] Backend failed to start:", error);
  try {
    resolveHost(window).markBackendFailed(error);
  } catch {}
});
