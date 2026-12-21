export const BROWSER_ONLY_SECTIONS = /** @type {const} */ (["window", "accessibility", "security"]);

/** @type {ReadonlyArray<readonly [string, string]>} */
export const BROWSER_ONLY_CLOSEST_TARGETS = [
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

/** @param {Document} doc @param {(selector:string)=>void} [missing] */
export function hideBrowserOnlySettings(doc, missing) {
  /** @param {Element|null|undefined} el */
  const hide = (el) => el?.classList?.add("zotero-hidden");

  // Entire browser-only sections: Search Window, Accessibility, Security
  for (const id of BROWSER_ONLY_SECTIONS) {
    const heading = doc.getElementById(id)?.closest(".heading-container");
    if (!heading || !heading.nextElementSibling?.classList.contains("settings-group")) missing?.("#" + id);
    hide(heading);
    const group = heading?.nextElementSibling;
    if (group?.classList.contains("settings-group")) hide(group);
  }

  // Clipboard wraps .heading-container inside an outer <div>
  const clipboardWrapper = doc.getElementById("clipboard")?.closest(".heading-container")?.parentElement;
  if (!clipboardWrapper?.nextElementSibling?.classList.contains("settings-group")) missing?.("#clipboard");
  if (clipboardWrapper?.tagName === "DIV") {
    hide(clipboardWrapper);
    const group = clipboardWrapper.nextElementSibling;
    if (group?.classList.contains("settings-group")) hide(group);
  }

  // Browser shortcuts description item under Shortcuts
  const shortcutsHeading = doc.getElementById("shortcuts")?.closest(".heading-container");
  const shortcutsGroup = shortcutsHeading?.nextElementSibling;
  if (!shortcutsGroup?.querySelector(":scope > .settings-item:first-child")) missing?.("#shortcuts");
  if (shortcutsGroup?.classList.contains("settings-group")) {
    hide(shortcutsGroup.querySelector(":scope > .settings-item:first-child"));
  }

  // Individual browser-only settings rows and modal items
  for (const [descendantSelector, ancestorSelector] of BROWSER_ONLY_CLOSEST_TARGETS) {
    const nodes = doc.querySelectorAll(descendantSelector);
    if (!nodes.length) missing?.(descendantSelector);
    for (const node of nodes) {
      const ancestor = node.closest(ancestorSelector);
      if (!ancestor) missing?.(descendantSelector + " in " + ancestorSelector);
      hide(ancestor);
    }
  }

  // Custom popup outer CSS header directly preceding #custom-popup-outer-css
  const outerCss = doc.getElementById("custom-popup-outer-css");
  const outerCssHeader = outerCss?.previousElementSibling;
  if (outerCssHeader?.classList.contains("custom-popup-css-header")) {
    hide(outerCssHeader);
  } else missing?.("#custom-popup-outer-css header");
}
