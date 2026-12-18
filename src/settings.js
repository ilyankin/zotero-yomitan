import {DocumentFocusController} from "yomitan/js/dom/document-focus-controller.js";
import {querySelectorNotNull} from "yomitan/js/dom/query-selector.js";
import {ExtensionContentController} from "yomitan/js/pages/common/extension-content-controller.js";
import {AnkiController} from "yomitan/js/pages/settings/anki-controller.js";
import {AnkiDeckGeneratorController} from "yomitan/js/pages/settings/anki-deck-generator-controller.js";
import {AnkiTemplatesController} from "yomitan/js/pages/settings/anki-templates-controller.js";
import {AudioController} from "yomitan/js/pages/settings/audio-controller.js";
import {BackupController} from "yomitan/js/pages/settings/backup-controller.js";
import {CollapsibleDictionaryController} from "yomitan/js/pages/settings/collapsible-dictionary-controller.js";
import {DictionaryController} from "yomitan/js/pages/settings/dictionary-controller.js";
import {DictionaryImportController} from "yomitan/js/pages/settings/dictionary-import-controller.js";
import {GenericSettingController} from "yomitan/js/pages/settings/generic-setting-controller.js";
import {KeyboardShortcutController} from "yomitan/js/pages/settings/keyboard-shortcuts-controller.js";
import {LanguagesController} from "yomitan/js/pages/settings/languages-controller.js";
import {ModalController} from "yomitan/js/pages/settings/modal-controller.js";
import {ProfileController} from "yomitan/js/pages/settings/profile-controller.js";
import {RecommendedSettingsController} from "yomitan/js/pages/settings/recommended-settings-controller.js";
import {ScanInputsController} from "yomitan/js/pages/settings/scan-inputs-controller.js";
import {ScanInputsSimpleController} from "yomitan/js/pages/settings/scan-inputs-simple-controller.js";
import {SecondarySearchDictionaryController} from "yomitan/js/pages/settings/secondary-search-dictionary-controller.js";
import {SentenceTerminationCharactersController} from "yomitan/js/pages/settings/sentence-termination-characters-controller.js";
import {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";
import {SettingsDisplayController} from "yomitan/js/pages/settings/settings-display-controller.js";
import {SortFrequencyDictionaryController} from "yomitan/js/pages/settings/sort-frequency-dictionary-controller.js";
import {StatusFooter} from "yomitan/js/pages/settings/status-footer.js";
import {TranslationTextReplacementsController} from "yomitan/js/pages/settings/translation-text-replacements-controller.js";
import {createHybridApplication, resolveHost} from "./chrome-shim.js";

async function setupGenericSettingController(controller) {
  await controller.prepare();
  await controller.refresh();
}

function hideBrowserOnlySettings(doc) {
  const hide = (el) => el?.classList?.add("zotero-hidden");

  // Entire browser-only sections: Search Window, Accessibility, Security
  for (const id of ["window", "accessibility", "security"]) {
    const heading = doc.getElementById(id)?.closest(".heading-container");
    hide(heading);
    const group = heading?.nextElementSibling;
    if (group?.classList.contains("settings-group")) hide(group);
  }

  // Clipboard wraps .heading-container inside an outer <div>
  const clipboardWrapper = doc.getElementById("clipboard")?.closest(".heading-container")?.parentElement;
  if (clipboardWrapper?.tagName === "DIV") {
    hide(clipboardWrapper);
    const group = clipboardWrapper.nextElementSibling;
    if (group?.classList.contains("settings-group")) hide(group);
  }

  // Browser shortcuts description item under Shortcuts
  const shortcutsHeading = doc.getElementById("shortcuts")?.closest(".heading-container");
  const shortcutsGroup = shortcutsHeading?.nextElementSibling;
  if (shortcutsGroup?.classList.contains("settings-group")) {
    hide(shortcutsGroup.querySelector(":scope > .settings-item:first-child"));
  }

  // Individual browser-only settings rows and modal items
  const closestTargets = [
    ['[data-permissions-setting="general.enableYomitanApi"]', ".settings-item"],
    ['[data-permissions-setting="parsing.enableMecabParser"]', ".settings-item"],
    ['[data-setting="general.showGuide"]', ".settings-item"],
    ["#storage-refresh", ".settings-item"],
    ["#storage-persistent-checkbox", ".settings-item"],
    ['[data-setting="scanning.normalizeCssZoom"]', ".settings-item"],
    ['[data-setting="scanning.enableOnSearchPage"]', ".settings-item"],
    ["#nested-popups-enabled", ".settings-item"],
    ['[data-setting="general.showIframePopupsInRootFrame"]', ".settings-item"],
    ['[data-setting="general.popupOuterTheme"]', ".settings-item-group-item"],
    ['[data-setting="general.popupScaleRelativeToPageZoom"]', ".settings-item-children-group"],
    ['[data-setting$=".onSearchPages"]', ".input-prevention-option-list-item"],
    ['[data-setting$=".onSearchQuery"]', ".input-prevention-option-list-item"],
    ['[data-setting^="scanning.preventBackForward"]', ".input-prevention-option-list"],
  ];
  for (const [descendantSelector, ancestorSelector] of closestTargets) {
    for (const node of doc.querySelectorAll(descendantSelector)) {
      hide(node.closest(ancestorSelector));
    }
  }

  // Custom popup outer CSS header directly preceding #custom-popup-outer-css
  const outerCss = doc.getElementById("custom-popup-outer-css");
  const outerCssHeader = outerCss?.previousElementSibling;
  if (outerCssHeader?.classList.contains("custom-popup-css-header")) {
    hide(outerCssHeader);
  }
}

async function init() {
  const host = resolveHost(window);
  const tabId = host.allocateTabId();
  const {application} = await createHybridApplication(host, {
    role: "settings",
    tabId,
    frameId: 0,
    win: window,
  });

  const documentFocusController = new DocumentFocusController();
  documentFocusController.prepare();

  const extensionContentController = new ExtensionContentController();
  extensionContentController.prepare();

  const statusFooterElement = querySelectorNotNull(document, ".status-footer-container");
  const statusFooter = new StatusFooter(statusFooterElement);
  statusFooter.prepare();

  const modalController = new ModalController(["shared-modals", "settings-modals"]);
  await modalController.prepare();

  const settingsController = new SettingsController(application);
  await settingsController.prepare();

  const settingsDisplayController = new SettingsDisplayController(settingsController, modalController);
  await settingsDisplayController.prepare();

  hideBrowserOnlySettings(document);
  document.body.hidden = false;

  const preparePromises = [];

  const dictionaryController = new DictionaryController(settingsController, modalController, statusFooter);
  preparePromises.push(dictionaryController.prepare());

  const dictionaryImportController = new DictionaryImportController(settingsController, modalController, statusFooter);
  dictionaryImportController.prepare();

  const genericSettingController = new GenericSettingController(settingsController);
  preparePromises.push(setupGenericSettingController(genericSettingController));

  const audioController = new AudioController(settingsController, modalController);
  preparePromises.push(audioController.prepare());

  const profileController = new ProfileController(settingsController, modalController);
  preparePromises.push(profileController.prepare());

  const settingsBackup = new BackupController(settingsController, modalController);
  preparePromises.push(settingsBackup.prepare());

  const ankiController = new AnkiController(settingsController, application, modalController);
  preparePromises.push(ankiController.prepare());

  const ankiDeckGeneratorController = new AnkiDeckGeneratorController(
    application,
    settingsController,
    modalController,
    ankiController,
  );
  preparePromises.push(ankiDeckGeneratorController.prepare());

  const ankiTemplatesController = new AnkiTemplatesController(
    application,
    settingsController,
    modalController,
    ankiController,
  );
  preparePromises.push(ankiTemplatesController.prepare());

  const scanInputsController = new ScanInputsController(settingsController);
  preparePromises.push(scanInputsController.prepare());

  const simpleScanningInputController = new ScanInputsSimpleController(settingsController);
  preparePromises.push(simpleScanningInputController.prepare());

  const secondarySearchDictionaryController = new SecondarySearchDictionaryController(settingsController);
  preparePromises.push(secondarySearchDictionaryController.prepare());

  const languagesController = new LanguagesController(settingsController);
  preparePromises.push(languagesController.prepare());

  const translationTextReplacementsController = new TranslationTextReplacementsController(settingsController);
  preparePromises.push(translationTextReplacementsController.prepare());

  const sentenceTerminationCharactersController = new SentenceTerminationCharactersController(settingsController);
  preparePromises.push(sentenceTerminationCharactersController.prepare());

  const keyboardShortcutController = new KeyboardShortcutController(settingsController);
  preparePromises.push(keyboardShortcutController.prepare());

  const collapsibleDictionaryController = new CollapsibleDictionaryController(settingsController);
  preparePromises.push(collapsibleDictionaryController.prepare());

  const sortFrequencyDictionaryController = new SortFrequencyDictionaryController(settingsController);
  preparePromises.push(sortFrequencyDictionaryController.prepare());

  const recommendedSettingsController = new RecommendedSettingsController(settingsController);
  preparePromises.push(recommendedSettingsController.prepare());

  await Promise.allSettled(preparePromises);
  application.ready();

  // Route external links to the system browser and block unbundled browser-only pages.
  document.addEventListener("click", (event) => {
    const link = event.target?.closest?.("a[href]");
    if (!link) return;
    const rawHref = (link.getAttribute("href") || "").trim();
    if (!rawHref || rawHref.startsWith("#")) return;
    if (/^https?:\/\//i.test(rawHref)) {
      event.preventDefault();
      host.openExternalUrl(rawHref);
      return;
    }
    if (rawHref.includes("legal.html")) {
      event.preventDefault();
      host.openLegal();
      return;
    }
    if (rawHref.includes("search.html") || rawHref.includes("welcome.html") || rawHref.includes("info.html")) {
      event.preventDefault();
    }
  });

  window.__yomitanSaveBlob = (blob, fileName) => host.saveBlobToFile(window, blob, fileName);

  window.__yomitanSettings = {
    application,
    settingsController,
    dictionaryController,
    dictionaryImportController,
    ankiTemplatesController,
    modalController,
  };
  document.documentElement.dataset.loaded = "true";
}

window.__yomitanSettingsReady = init().catch((error) => {
  console.error("[Yomitan] Settings init failed:", error);
  document.documentElement.dataset.error = String(error) + "\n" + (error?.stack || "");
  throw error;
});
