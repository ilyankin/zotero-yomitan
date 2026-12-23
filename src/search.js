import {DisplayAnki} from "yomitan/js/display/display-anki.js";
import {DisplayAudio} from "yomitan/js/display/display-audio.js";
import {Display} from "yomitan/js/display/display.js";
import {SearchActionPopupController} from "yomitan/js/display/search-action-popup-controller.js";
import {SearchDisplayController} from "yomitan/js/display/search-display-controller.js";
import {SearchPersistentStateController} from "yomitan/js/display/search-persistent-state-controller.js";
import {DocumentFocusController} from "yomitan/js/dom/document-focus-controller.js";
import {HotkeyHandler} from "yomitan/js/input/hotkey-handler.js";
import {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
import {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";
import {SettingsDisplayController} from "yomitan/js/pages/settings/settings-display-controller.js";
import {withJapaneseFallback} from "./core/popup-font.js";
import {createHybridApplication, resolveHost} from "./chrome-shim.js";

/** @returns {Promise<void>} */
async function init() {
  const host = resolveHost(window);
  const tabId = host.allocateTabId();
  const {application} = await createHybridApplication(host, {
    role: "search",
    tabId,
    frameId: 0,
    win: window,
  });

  const documentFocusController = new DocumentFocusController("#search-textbox");
  documentFocusController.prepare();

  const searchPersistentStateController = new SearchPersistentStateController();
  searchPersistentStateController.prepare();

  const searchActionPopupController = new SearchActionPopupController(searchPersistentStateController);
  searchActionPopupController.prepare();

  const hotkeyHandler = new HotkeyHandler();
  hotkeyHandler.prepare(application.crossFrame);

  const display = new Display(application, "search", documentFocusController, hotkeyHandler);
  const setFontOptions = display.setFontOptions.bind(display);
  display.setFontOptions = (fontFamily, fontSize, lineHeight) => {
    setFontOptions(withJapaneseFallback(fontFamily), fontSize, lineHeight);
  };
  await display.prepare();
  const fallbackCopyText = display._copyText?.bind(display);
  display._copyText = (/** @type {string} */ text) => {
    if (!host.copyTextToClipboard?.(text)) {
      fallbackCopyText?.(text);
    }
  };

  const displayAudio = new DisplayAudio(display);
  displayAudio.prepare();

  const displayAnki = new DisplayAnki(display, displayAudio);
  displayAnki.prepare();

  const searchDisplayController = new SearchDisplayController(display, displayAudio, searchPersistentStateController);
  await searchDisplayController.prepare();

  const modalController = new ModalController([]);
  await modalController.prepare();

  const settingsController = new SettingsController(application);
  await settingsController.prepare();

  const settingsDisplayController = new SettingsDisplayController(settingsController, modalController);
  await settingsDisplayController.prepare();

  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link) return;
    const href = link.getAttribute("href") || "";
    if (href.includes("settings.html")) {
      event.preventDefault();
      const hashIndex = href.indexOf("#");
      host.openSettings(hashIndex >= 0 ? href.slice(hashIndex) : "");
    } else if (/^https?:\/\//i.test(href)) {
      event.preventDefault();
      host.openExternalUrl(href);
    }
  });

  document.body.hidden = false;
  documentFocusController.focusElement();
  display.initializeState();
  application.ready();
  document.documentElement.dataset.loaded = "true";

  window.__yomitanSearch = {
    application,
    display,
  };
}

window.__yomitanSearchReady = init().catch((error) => {
  console.error("[Yomitan] Search init failed:", error);
  document.documentElement.dataset.error = String(error) + "\n" + (error?.stack || "");
  throw error;
});
