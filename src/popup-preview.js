import {PopupFactory} from "yomitan/js/app/popup-factory.js";
import {HotkeyHandler} from "yomitan/js/input/hotkey-handler.js";
import {PopupPreviewFrame} from "yomitan/js/pages/settings/popup-preview-frame.js";
import {createHybridApplication, resolveHost} from "./chrome-shim.js";

async function init() {
  if (document.readyState === "loading") {
    await new Promise((resolve) => {
      document.addEventListener("DOMContentLoaded", () => resolve(undefined), {once: true});
    });
  }
  const host = resolveHost(window);
  const tabId = host.allocateTabId();
  window.__yomitanPopupPreviewTabId = tabId;

  const {application} = await createHybridApplication(host, {
    role: "popup-preview",
    tabId,
    frameId: 0,
    win: window,
  });

  const hotkeyHandler = new HotkeyHandler();
  hotkeyHandler.prepare(application.crossFrame);

  const popupFactory = new PopupFactory(application);
  popupFactory.prepare();

  const preview = new PopupPreviewFrame(application, popupFactory, hotkeyHandler);
  window.__yomitanPopupPreview = preview;
  await preview.prepare();

  document.documentElement.dataset.loaded = "true";
}

window.__yomitanPopupPreviewReady = init().catch((error) => {
  console.error("[Yomitan] Popup preview init failed:", error);
  document.documentElement.dataset.error = String(error) + "\n" + (error?.stack || "");
  throw error;
});
