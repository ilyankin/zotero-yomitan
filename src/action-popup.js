import {ThemeController} from "yomitan/js/app/theme-controller.js";
import {HotkeyHelpController} from "yomitan/js/input/hotkey-help-controller.js";
import {HotkeyUtil} from "yomitan/js/input/hotkey-util.js";
import {createHybridApplication, resolveHost} from "./chrome-shim.js";
import {useHostMenuForSelects} from "./panel-select.js";

/**
 * @typedef {import("../types/runtime.js").YomitanProfileOptions & {
 *   general?: {enable?: boolean, popupTheme?: string},
 *   scanning?: {inputs?: Array<{include?: string}>},
 *   dictionaries?: Array<{name?: string, enabled?: boolean}>,
 * }} ActionProfileOptions
 * @typedef {{name: string, options: ActionProfileOptions, conditionGroups: unknown[]}} ActionProfile
 * @typedef {{profiles: ActionProfile[], profileCurrent: number}} ActionOptionsFull
 */

/**
 * Render the modifier key scan hint into `.tooltip` elements.
 * @param {ActionProfileOptions} options
 * @param {HotkeyUtil} hotkeyUtil
 */
function updateModifierKeyHint(options, hotkeyUtil) {
  const currentModifierKey = options?.scanning?.inputs?.[0]?.include || "";
  /** @type {Record<string, string>} */
  const modifierKeys = {};
  for (const value of /** @type {const} */ (["alt", "ctrl", "shift", "meta"])) {
    modifierKeys[value] = hotkeyUtil.getModifierDisplayValue(value);
  }

  for (const node of document.querySelectorAll(".tooltip")) {
    node.classList.remove("enable-dictionary-tooltip");
    if (currentModifierKey) {
      node.textContent = "Hold ";
      const em = document.createElement("em");
      em.textContent = modifierKeys[currentModifierKey] || currentModifierKey;
      node.appendChild(em);
      node.appendChild(document.createTextNode(" to scan"));
    } else {
      node.textContent = "Hover over text to scan";
    }
  }
}

/**
 * Show a warning in `.tooltip` if no installed dictionary is enabled in the active profile.
 * @param {import("yomitan/js/comm/api.js").API} api
 * @param {ActionProfileOptions} options
 */
async function updateDictionaryWarning(api, options) {
  const dictionaries = await api.getDictionaryInfo();
  const enabledNames = new Set(
    (options?.dictionaries || []).filter((entry) => entry.enabled).map((entry) => entry.name),
  );
  const enabledCount = dictionaries.filter((dict) => enabledNames.has(String(dict.title || ""))).length;
  if (enabledCount === 0) {
    for (const node of document.querySelectorAll(".tooltip")) {
      node.textContent = "No dictionary enabled";
      node.classList.add("enable-dictionary-tooltip");
    }
  }
}

/** @returns {Promise<void>} */
async function init() {
  const host = resolveHost(window);
  const tabId = host.allocateTabId();
  const {application, api} = await createHybridApplication(host, {
    role: "action-popup",
    tabId,
    frameId: 0,
    win: window,
  });

  const themeController = new ThemeController(document.documentElement);
  themeController.prepare();

  const hotkeyUtil = new HotkeyUtil();
  try {
    const {
      platform: {os},
    } = await api.getEnvironmentInfo();
    hotkeyUtil.os = os;
  } catch {}

  const hotkeyHelpController = new HotkeyHelpController();
  await hotkeyHelpController.prepare(api);

  /** @type {ActionOptionsFull | null} */
  let optionsFull = null;

  /** @param {ActionProfile} profile */
  const applyProfileOptions = (profile) => {
    const options = profile.options;
    const enabled = Boolean(options?.general?.enable);
    for (const toggle of /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll(".enable-search"))) {
      if (toggle.checked !== enabled) {
        toggle.checked = enabled;
      }
    }
    updateModifierKeyHint(options, hotkeyUtil);
    void updateDictionaryWarning(api, options);

    themeController.theme = String(options.general?.popupTheme || "default");
    themeController.siteOverride = true;
    themeController.updateTheme();

    hotkeyHelpController.setOptions(options);
    hotkeyHelpController.setupNode(document.documentElement);
  };

  const renderProfileSelect = () => {
    if (!optionsFull) return;
    const {profiles, profileCurrent} = optionsFull;
    for (const container of /** @type {NodeListOf<HTMLElement>} */ (
      document.querySelectorAll(".action-select-profile")
    )) {
      container.hidden = profiles.length === 0;
    }
    for (const select of /** @type {NodeListOf<HTMLSelectElement>} */ (document.querySelectorAll(".profile-select"))) {
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < profiles.length; i++) {
        const option = document.createElement("option");
        option.textContent = profiles[i].name;
        option.value = String(i);
        fragment.appendChild(option);
      }
      select.textContent = "";
      select.appendChild(fragment);
      select.value = String(profileCurrent);
    }
  };

  const refresh = async () => {
    optionsFull = await api.optionsGetFull();
    const {profiles, profileCurrent} = optionsFull;
    const activeProfile =
      profileCurrent >= 0 && profileCurrent < profiles.length ? profiles[profileCurrent] : profiles[0] || null;
    if (activeProfile) {
      applyProfileOptions(activeProfile);
    }
    renderProfileSelect();
  };

  for (const toggle of /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll(".enable-search"))) {
    toggle.addEventListener("change", () => {
      void api.commandExec("toggleTextScanning");
    });
  }

  for (const select of /** @type {NodeListOf<HTMLSelectElement>} */ (document.querySelectorAll(".profile-select"))) {
    select.addEventListener("change", (event) => {
      if (!optionsFull) return;
      const node = /** @type {HTMLSelectElement} */ (event.currentTarget);
      const value = Number.parseInt(node.value, 10);
      if (!Number.isFinite(value) || value < 0 || value >= optionsFull.profiles.length) return;
      optionsFull.profileCurrent = value;
      const selectedProfile = optionsFull.profiles[value];
      if (selectedProfile) {
        applyProfileOptions(selectedProfile);
      }
      void api.modifySettings(
        [
          {
            action: "set",
            path: "profileCurrent",
            value,
            scope: "global",
            optionsContext: null,
          },
        ],
        "action-popup",
      );
    });
  }

  useHostMenuForSelects((...args) => host.openPanelSelectMenu(window, ...args));

  for (const btn of document.querySelectorAll(".action-open-settings")) {
    btn.addEventListener("click", () => {
      host.openSettings();
      host.hideActionPopup?.(window);
    });
  }

  for (const btn of document.querySelectorAll(".action-open-search")) {
    btn.addEventListener("click", () => {
      host.openSearch?.();
      host.hideActionPopup?.(window);
    });
  }

  for (const btn of document.querySelectorAll(".action-open-info")) {
    btn.addEventListener("click", () => {
      host.openInfo?.();
      host.hideActionPopup?.(window);
    });
  }

  application.on("optionsUpdated", () => {
    void refresh();
  });

  await refresh();
  application.ready();
  document.documentElement.dataset.mode = "mini";
  document.body.dataset.loaded = "true";

  const getSize = () => {
    const rootRect = document.getElementById("action-popup")?.getBoundingClientRect();
    const bodyRect = document.body.getBoundingClientRect();
    const width = Math.max(
      210,
      Math.ceil(Math.max((rootRect?.width || 0) + 20, bodyRect.width, document.documentElement.scrollWidth)),
    );
    const height = Math.max(
      140,
      Math.ceil(Math.max((rootRect?.height || 0) + 16, bodyRect.height, document.documentElement.scrollHeight)),
    );
    return {width, height};
  };

  window.__yomitanActionPopup = {
    application,
    api,
    refresh,
    getSize,
  };
}

window.__yomitanActionPopupReady = init().catch((error) => {
  console.error("[Yomitan] Action popup init failed:", error);
  document.documentElement.dataset.error = String(error) + "\n" + (error?.stack || "");
  throw error;
});
