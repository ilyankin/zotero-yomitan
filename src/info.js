import {ThemeController} from "yomitan/js/app/theme-controller.js";
import {DocumentFocusController} from "yomitan/js/dom/document-focus-controller.js";
import {querySelectorNotNull} from "yomitan/js/dom/query-selector.js";
import {BackupController} from "yomitan/js/pages/settings/backup-controller.js";
import {SettingsController} from "yomitan/js/pages/settings/settings-controller.js";
import {createHybridApplication, resolveHost} from "./chrome-shim.js";

/** @param {string} browser */
function getBrowserDisplayName(browser) {
  switch (browser) {
    case "chrome":
      return "Chrome";
    case "firefox":
      return "Firefox";
    case "firefox-mobile":
      return "Firefox for Android";
    case "edge":
      return "Edge";
    case "edge-legacy":
      return "Edge Legacy";
    case "safari":
      return "Safari";
    default:
      return `${browser}`;
  }
}

/** @param {string} os */
function getOperatingSystemDisplayName(os) {
  switch (os) {
    case "mac":
      return "Mac OS";
    case "win":
      return "Windows";
    case "android":
      return "Android";
    case "cros":
      return "Chrome OS";
    case "linux":
      return "Linux";
    case "openbsd":
      return "Open BSD";
    case "unknown":
      return "Unknown";
    default:
      return `${os}`;
  }
}

/** @param {import("yomitan/js/comm/api.js").API} api */
async function showAnkiConnectInfo(api) {
  let ankiConnectVersion = null;
  try {
    ankiConnectVersion = await api.getAnkiConnectVersion();
  } catch {}

  const ankiVersionElement = querySelectorNotNull(document, "#anki-connect-version");
  const ankiVersionContainerElement = querySelectorNotNull(document, "#anki-connect-version-container");
  const ankiVersionUnknownElement = querySelectorNotNull(document, "#anki-connect-version-unknown-message");

  ankiVersionElement.textContent = ankiConnectVersion !== null ? `${ankiConnectVersion}` : "Unknown";
  ankiVersionContainerElement.dataset.hasError = `${ankiConnectVersion === null}`;
  ankiVersionUnknownElement.hidden = ankiConnectVersion !== null;
}

/** @param {import("yomitan/js/comm/api.js").API} api */
async function showDictionaryInfo(api) {
  let dictionaryInfos;
  try {
    dictionaryInfos = await api.getDictionaryInfo();
  } catch {
    return;
  }

  const fragment = document.createDocumentFragment();
  let first = true;
  for (const {title} of dictionaryInfos) {
    if (first) {
      first = false;
    } else {
      fragment.appendChild(document.createTextNode(", "));
    }
    const node = document.createElement("span");
    node.className = "installed-dictionary";
    node.textContent = String(title || "");
    fragment.appendChild(node);
  }

  const noneElement = querySelectorNotNull(document, "#installed-dictionaries-none");
  noneElement.hidden = dictionaryInfos.length > 0;
  const container = querySelectorNotNull(document, "#installed-dictionaries");
  container.textContent = "";
  container.appendChild(fragment);
}

/** @returns {Promise<void>} */
async function init() {
  const host = resolveHost(window);
  const tabId = host.allocateTabId();
  const {application, api} = await createHybridApplication(host, {
    role: "info",
    tabId,
    frameId: 0,
    win: window,
  });

  const settingsController = new SettingsController(application);
  await settingsController.prepare();

  const themeController = new ThemeController(document.documentElement);
  themeController.prepare();
  const optionsFull = await api.optionsGetFull();
  const {profiles, profileCurrent} = optionsFull;
  const defaultProfile = profileCurrent >= 0 && profileCurrent < profiles.length ? profiles[profileCurrent] : null;
  if (defaultProfile !== null) {
    themeController.theme = String(defaultProfile.options?.general?.popupTheme || "default");
    themeController.siteOverride = true;
    themeController.updateTheme();
  }

  document.body.hidden = false;

  const documentFocusController = new DocumentFocusController();
  documentFocusController.prepare();

  const chromeApi = /** @type {any} */ (chrome);
  const manifest = chromeApi.runtime.getManifest();
  const language = chromeApi.i18n?.getUILanguage?.() || "en";
  const {userAgent} = navigator;
  const {name, version} = manifest;
  const {
    browser,
    platform: {os},
  } = await api.getEnvironmentInfo();

  const thisVersionLink = /** @type {HTMLAnchorElement} */ (
    querySelectorNotNull(document, "#release-notes-this-version-link")
  );
  const {hrefFormat} = thisVersionLink.dataset;
  thisVersionLink.href = typeof hrefFormat === "string" ? hrefFormat.replace(/\{version\}/g, version) : "";

  querySelectorNotNull(document, "#version").textContent = `${name} ${version}`;
  querySelectorNotNull(document, "#browser").textContent = getBrowserDisplayName(browser);
  querySelectorNotNull(document, "#platform").textContent = getOperatingSystemDisplayName(os);
  querySelectorNotNull(document, "#language").textContent = `${language}`;
  querySelectorNotNull(document, "#user-agent").textContent = userAgent;

  void showAnkiConnectInfo(api);
  void showDictionaryInfo(api);

  const backupController = new BackupController(settingsController, null);
  await backupController.prepare();

  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link) return;
    const href = link.getAttribute("href") || "";
    if (href.includes("legal.html")) {
      event.preventDefault();
      host.openLegal();
    } else if (href.includes("settings.html")) {
      event.preventDefault();
      const hashIndex = href.indexOf("#");
      host.openSettings(hashIndex >= 0 ? href.slice(hashIndex) : "");
    } else if (/^https?:\/\//i.test(href)) {
      event.preventDefault();
      host.openExternalUrl(href);
    }
  });

  application.ready();
  document.documentElement.dataset.loaded = "true";
  window.__yomitanInfo = {application, api};
}

window.__yomitanInfoReady = init().catch((error) => {
  console.error("[Yomitan] Info init failed:", error);
  document.documentElement.dataset.error = String(error) + "\n" + (error?.stack || "");
  throw error;
});
