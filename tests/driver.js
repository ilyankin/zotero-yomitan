// Test-only add-on, packed separately from Yomitan for Zotero.
function install() {}
function uninstall() {}
function shutdown() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}

function startup() {
  if (Zotero.Profile.dir !== EXPECTED_PROFILE || Zotero.DataDirectory.dir !== EXPECTED_DATA) return;
  Zotero.uiReadyPromise.then(exercise).catch((error) => finish({error: String(error) + "\n" + (error?.stack || "")}));
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitFor(fn, timeoutMs = 20000, intervalMs = 80, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await sleep(intervalMs);
  }
  throw new Error("Timeout waiting for: " + label);
}

async function screenshotWindow(doc, view, outName) {
  const canvas = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
  canvas.width = Math.max(1, view.innerWidth || 800);
  canvas.height = Math.max(1, view.innerHeight || 600);
  const ctx = canvas.getContext("2d");
  ctx.drawWindow(view, 0, 0, canvas.width, canvas.height, "white");
  const png = await new Promise((resolve) => {
    canvas.toBlob(resolve);
  });
  await IOUtils.write(PathUtils.join(EXPECTED_PROFILE, outName), new Uint8Array(await png.arrayBuffer()));
}

function getPopupFrame(doc) {
  return doc.querySelector("#yomitan-popup-panel iframe");
}

function getFirstHeadwordText(popupDoc) {
  const hw = popupDoc?.querySelector("#dictionary-entries .entry .headword-term");
  if (!hw) return null;
  const clone = hw.cloneNode(true);
  for (const el of clone.querySelectorAll("rt, rp")) el.remove();
  return clone.textContent.trim();
}

async function openAttachmentReader(win, filePath) {
  const item = await Zotero.Attachments.importFromFile({
    file: filePath,
    libraryID: Zotero.Libraries.userLibraryID,
  });
  await Zotero.Reader.open(item.id, undefined, {openInWindow: false});
  const reader = await waitFor(
    () => (Zotero.Reader._readers || []).find((r) => r.itemID === item.id && r._iframeWindow),
    15000,
    100,
    "reader for " + filePath,
  );
  await reader._initPromise;
  Zotero.Yomitan.attachToReader(reader);
  return reader;
}

async function testEpub(mainWin, doc) {
  const reader = await openAttachmentReader(mainWin, FIXTURE_EPUB);

  // Locate the EPUB chapter iframe (including inside shadow roots) where our Japanese text is rendered.
  let epubTarget;
  try {
    epubTarget = await waitFor(
      () => {
        const wins = Zotero.Yomitan._collectAllSubWindows(reader._iframeWindow);
        for (const cw of wins) {
          try {
            const p1 = cw?.document?.getElementById("p1");
            const handle = Zotero.Yomitan.getReaderHandle(cw);
            if (p1 && handle) return {win: cw, handle};
          } catch {}
        }
        return null;
      },
      15000,
      100,
      "EPUB chapter iframe with Yomitan scanner",
    );
  } catch (err) {
    const wins = Zotero.Yomitan._collectAllSubWindows(reader._iframeWindow);
    const info = wins.map((w) => ({
      href: String(w.location?.href || ""),
      hasP1: Boolean(w.document?.getElementById?.("p1")),
      hasHandle: Boolean(Zotero.Yomitan.getReaderHandle(w)),
      text: (w.document?.body?.textContent || "").trim().slice(0, 80),
    }));
    throw new Error(err.message + " | subWindows=" + JSON.stringify(info), {cause: err});
  }

  const {win: epubWin, handle: epubHandle} = epubTarget;

  // 1. Shift + Hover on "打ち込んでいた。"
  const p1 = epubWin.document.getElementById("p1");
  const range1 = epubWin.document.createRange();
  range1.setStart(p1.firstChild, 0);
  range1.setEnd(p1.firstChild, 1);
  const r1 = range1.getBoundingClientRect();
  epubHandle.scanAt(r1.left + r1.width / 2, r1.top + r1.height / 2);

  let epubHoverTerm;
  try {
    epubHoverTerm = await waitFor(
      () => {
        const pdoc = getPopupFrame(doc)?.contentDocument;
        const hw = getFirstHeadwordText(pdoc);
        return hw === "打ち込む" ? hw : null;
      },
      10000,
      80,
      "EPUB Shift+Hover popup for 打ち込む",
    );
  } catch (err) {
    const pframe = getPopupFrame(doc);
    const pdoc = pframe?.contentDocument;
    throw new Error(
      err.message +
        " | rect=" +
        JSON.stringify({l: r1.left, t: r1.top, w: r1.width, h: r1.height}) +
        " | debug=" +
        JSON.stringify(epubHandle.debugState) +
        " | popupLoaded=" +
        pdoc?.documentElement?.dataset?.loaded +
        " | popupError=" +
        pdoc?.documentElement?.dataset?.error +
        " | popupText=" +
        (pdoc?.body?.textContent || "").trim().slice(0, 120),
      {cause: err},
    );
  }

  const epubHighlightCount = epubWin.document.querySelectorAll(".yomitan-zotero-highlight-box").length;

  // Verify OS window deactivation clears active reader highlights without affecting popup open.
  mainWin.dispatchEvent(new mainWin.Event("deactivate"));
  const epubHighlightsAfterFocusOut = epubWin.document.querySelectorAll(".yomitan-zotero-highlight-box").length;

  // 2. Selected text lookup on "内容" (Structured Content entry!)
  const p2 = epubWin.document.getElementById("p2");
  const sel = epubWin.getSelection();
  sel.removeAllRanges();
  const range2 = epubWin.document.createRange();
  range2.setStart(p2.firstChild, 0);
  range2.setEnd(p2.firstChild, 2);
  sel.addRange(range2);
  epubHandle.lookupCurrentSelection();

  const epubSelectionTerm = await waitFor(
    () => {
      const pdoc = getPopupFrame(doc)?.contentDocument;
      const hw = getFirstHeadwordText(pdoc);
      return hw === "内容" ? hw : null;
    },
    10000,
    80,
    "EPUB selection popup for 内容",
  );

  // Wait briefly for Structured Content + media to paint and take screenshot.
  await sleep(350);
  const popupDoc = getPopupFrame(doc).contentDocument;
  const popupWin = popupDoc.defaultView;
  const popupVisibleWhileOpen = Boolean(popupWin.__yomitanPopup?.display?.frameVisible);
  const popupHasParentId = Boolean(popupWin.__yomitanPopup?.display?.parentPopupId);
  const resizedViaCrossFrame = await popupWin.__yomitanPopup.display.invokeParentFrame("popupFactorySetFrameSize", {
    id: "zotero-popup",
    width: 460,
    height: 360,
  });
  const sizeAfterResize = await popupWin.__yomitanPopup.display.invokeParentFrame("popupFactoryGetFrameSize", {
    id: "zotero-popup",
  });
  const structuredContentRendered = Boolean(
    popupDoc.querySelector("#dictionary-entries .structured-content") &&
    popupDoc.querySelector("#dictionary-entries .structured-content ruby") &&
    popupDoc.querySelector("#dictionary-entries canvas.gloss-image"),
  );
  const epubPopupState = popupWin.__yomitanPopup?.display?._history?.state || {};
  const epubDeepLink = String(epubPopupState.url || "");
  const epubDocTitle = String(epubPopupState.documentTitle || "");
  const epubPopupTheme = String(epubPopupState.pageTheme || "");
  const epubSelectionSentence = String(epubPopupState.sentence?.text || "");
  const popupHostMapped = Zotero.Yomitan._resolveHostWindowForPopupFrame(popupWin) === mainWin;

  // End-to-end DisplayAnki "Add Note" flow directly from the popup UI (renders templates, captures screenshot, downloads audio, reads clipboard, calls storeMediaFile + addNote).
  Zotero.Yomitan._clipboardTextOverride = "Clipboard context note";
  let popupAnkiSaveCompleted;
  let highlightVisibilityRestoredAfterScreenshot;
  let popupAnkiErrorText = "";
  try {
    const saveNoteBtn = await waitFor(
      () => {
        const btn = popupDoc.querySelector('.entry .action-button[data-action="save-note"]');
        return btn && !btn.disabled ? btn : null;
      },
      10000,
      80,
      "enabled Anki save-note button in popup",
    );

    const hlLayer = epubWin.document.getElementById("yomitan-zotero-highlight-layer");
    if (hlLayer) hlLayer.style.visibility = "visible";

    saveNoteBtn.click();
    popupAnkiSaveCompleted = await waitFor(
      () => {
        const viewBtn = popupDoc.querySelector('.entry .action-button[data-action="view-note"]');
        return Boolean((viewBtn && !viewBtn.hidden) || saveNoteBtn.disabled);
      },
      15000,
      100,
      "DisplayAnki save-note completion",
    );
    await sleep(150);
    const errNode = popupDoc.querySelector(".footer-notification .anki-note-error-list");
    if (errNode) popupAnkiErrorText = errNode.textContent.trim();

    highlightVisibilityRestoredAfterScreenshot = !hlLayer || hlLayer.style.visibility === "visible";
  } finally {
    delete Zotero.Yomitan._clipboardTextOverride;
  }

  // Verify Alt+Y is NOT hijacked when focus is inside an editable <input>.
  const tempInput = epubWin.document.createElement("input");
  epubWin.document.body.appendChild(tempInput);
  tempInput.focus();
  const keyEvt = new epubWin.KeyboardEvent("keydown", {
    key: "y",
    code: "KeyY",
    altKey: true,
    bubbles: true,
    cancelable: true,
  });
  tempInput.dispatchEvent(keyEvt);
  const altYIgnoredInInput = !keyEvt.defaultPrevented;
  tempInput.remove();

  await screenshotWindow(doc, popupWin, "popup-structured.png");
  Zotero.Yomitan.hidePopupForWindow(mainWin);
  await sleep(100);
  const popupHiddenAfterClose = popupWin.__yomitanPopup?.display?.frameVisible === false;

  return {
    epubHoverTerm,
    epubHighlightCount,
    epubHighlightsAfterFocusOut,
    epubSelectionTerm,
    epubSelectionSentence,
    epubDeepLink,
    epubDocTitle,
    epubPopupTheme,
    popupAnkiSaveCompleted,
    popupAnkiErrorText,
    highlightVisibilityRestoredAfterScreenshot,
    popupHostMapped,
    altYIgnoredInInput,
    structuredContentRendered,
    popupVisibleWhileOpen,
    popupHiddenAfterClose,
    popupHasParentId,
    popupResizedWidth: resizedViaCrossFrame ? sizeAfterResize?.width : 0,
  };
}

async function testPdf(mainWin, doc) {
  const reader = await openAttachmentReader(mainWin, FIXTURE_PDF);

  // Wait for PDF.js textLayer span containing "English language" and attached Yomitan scanner.
  const target = await waitFor(
    () => {
      const wins = Zotero.Yomitan._collectAllSubWindows(reader._iframeWindow);
      for (const w of wins) {
        const handle = Zotero.Yomitan.getReaderHandle(w);
        if (!handle) continue;
        const spans = w.document.querySelectorAll(".textLayer span");
        for (const span of spans) {
          if (span.textContent && span.textContent.includes("English")) {
            const rect = span.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) return {win: w, span, handle};
          }
        }
      }
      return null;
    },
    20000,
    120,
    "PDF textLayer with Yomitan scanner",
  );

  // 1. Shift + Hover over "English"
  const textNode = target.span.firstChild;
  const idxEnglish = textNode.nodeValue.indexOf("English");
  const rEng = target.win.document.createRange();
  rEng.setStart(textNode, idxEnglish);
  rEng.setEnd(textNode, idxEnglish + 1);
  const rectEng = rEng.getBoundingClientRect();
  target.handle.scanAt(rectEng.left + rectEng.width / 2, rectEng.top + rectEng.height / 2);

  const pdfHoverTerm = await waitFor(
    () => {
      const pdoc = getPopupFrame(doc)?.contentDocument;
      const hw = getFirstHeadwordText(pdoc);
      return hw === "English" ? hw : null;
    },
    10000,
    80,
    "PDF Shift+Hover popup for English",
  );

  const pdfHighlightCount = target.win.document.querySelectorAll(".yomitan-zotero-highlight-box").length;

  // 2. Selected text lookup on "language"
  const idxLang = textNode.nodeValue.indexOf("language");
  const sel = target.win.getSelection();
  sel.removeAllRanges();
  const rLang = target.win.document.createRange();
  rLang.setStart(textNode, idxLang);
  rLang.setEnd(textNode, idxLang + "language".length);
  sel.addRange(rLang);
  target.handle.lookupCurrentSelection();

  const pdfSelectionTerm = await waitFor(
    () => {
      const pdoc = getPopupFrame(doc)?.contentDocument;
      const hw = getFirstHeadwordText(pdoc);
      return hw === "language" ? hw : null;
    },
    10000,
    80,
    "PDF selection popup for language",
  );

  const pdfPopupWin = getPopupFrame(doc)?.contentWindow;
  const pdfPopupState = pdfPopupWin?.__yomitanPopup?.display?._history?.state || {};
  const pdfDeepLink = String(pdfPopupState.url || "");
  const pdfDocTitle = String(pdfPopupState.documentTitle || "");
  const toolbarIconImg = reader._iframeWindow?.document?.querySelector(".yomitan-toolbar-button img");
  const toolbarHasSvgIcon = Boolean(
    toolbarIconImg && /yomitan-icon\.svg$/.test(toolbarIconImg.getAttribute("src") || ""),
  );

  Zotero.Yomitan.hidePopupForWindow(mainWin);
  return {pdfHoverTerm, pdfHighlightCount, pdfSelectionTerm, pdfDeepLink, pdfDocTitle, toolbarHasSvgIcon};
}

async function exercise() {
  const phase = (await IOUtils.readUTF8(PathUtils.join(EXPECTED_PROFILE, "phase.txt"))).trim();
  const mainWin = Zotero.getMainWindow();
  const doc = mainWin.document;

  const findToolsSettingsItem = () =>
    doc.getElementById("yomitan-settings-menu") ||
    doc.querySelector('#menu_ToolsPopup [data-l10n-id="yomitan-menu-settings"]');

  await waitFor(() => Zotero.Yomitan, 15000, 50, "Zotero.Yomitan host");
  await waitFor(() => Zotero.Yomitan._backendReady, 20000, 80, "Yomitan backend ready");
  // Zotero.MenuManager may populate menu items lazily on popupshowing; trigger if not yet in DOM.
  if (!findToolsSettingsItem()) {
    const toolsPopup = doc.getElementById("menu_ToolsPopup");
    toolsPopup?.dispatchEvent(new mainWin.Event("popupshowing", {bubbles: true}));
  }
  await waitFor(() => findToolsSettingsItem(), 10000, 50, "Tools menu item");

  if (phase === "second") {
    const backend = Zotero.Yomitan._backend;
    const dicts = await backend._dictionaryDatabase.getDictionaryInfo();
    await Zotero.Yomitan.lookupTextInPopup(mainWin, "打ち込んでいた。", {
      left: 100,
      top: 100,
      right: 160,
      bottom: 130,
    });
    const persistedLookupTerm = await waitFor(
      () => {
        const pdoc = getPopupFrame(doc)?.contentDocument;
        return getFirstHeadwordText(pdoc);
      },
      10000,
      80,
      "persisted lookup after restart",
    );
    await finish({
      version: Zotero.version,
      pid: Services.appinfo.processID,
      persistedDictionaryCount: dicts.length,
      persistedLookupTerm,
    });
    return;
  }

  // Phase 1: Open original Yomitan Settings via Zotero Tools menu (MenuManager or Zotero 7 fallback).
  const toolsSettingsItem = findToolsSettingsItem();
  await doc.l10n?.translateElements?.([toolsSettingsItem]);
  const toolsMenuLabel = toolsSettingsItem.getAttribute("label") || toolsSettingsItem.label || "";
  const registeredPanes = Object.values(
    Zotero.PreferencePanes?.pluginPanes ||
      Zotero.PreferencePanes?._registeredPanes ||
      Zotero.PreferencePanes?._panes ||
      {},
  );
  const prefPaneRegistered = Boolean(
    Zotero.Yomitan.prefPaneID || registeredPanes.some((p) => p?.pluginID === "yomitan@zotero.local"),
  );
  toolsSettingsItem.doCommand();

  const settingsWin = await waitFor(
    () => {
      const frame = doc.getElementById("yomitan-settings-iframe");
      const fw = frame?.contentWindow;
      if (fw?.document?.documentElement?.dataset?.error) {
        throw new Error("Settings error: " + fw.document.documentElement.dataset.error);
      }
      return fw?.document?.documentElement?.dataset?.loaded === "true" ? fw : null;
    },
    20000,
    100,
    "Yomitan settings tab load",
  );

  // Import real Yomitan dictionary ZIP through original DictionaryImportController file input!
  const zipBytes = await IOUtils.read(FIXTURE_DICT_ZIP);
  const file = new settingsWin.File([zipBytes], "valid-dictionary1.zip", {type: "application/zip"});
  const dt = new settingsWin.DataTransfer();
  dt.items.add(file);
  const fileInput = settingsWin.document.getElementById("dictionary-import-file-input");
  fileInput.files = dt.files;
  fileInput.dispatchEvent(new settingsWin.Event("change", {bubbles: true}));

  // Wait until DictionaryController renders the imported dictionary in the settings UI.
  const importedTitle = await waitFor(
    async () => {
      const errEl = settingsWin.document.getElementById("dictionary-error");
      if (errEl && !errEl.hidden && errEl.textContent.trim()) {
        throw new Error("Dictionary import UI error: " + errEl.textContent.trim());
      }
      const items = settingsWin.document.querySelectorAll("#dictionary-list .dictionary-title");
      for (const el of items) {
        if (el.textContent.trim() === "Test Dictionary") return el.textContent.trim();
      }
      return null;
    },
    25000,
    150,
    "Test Dictionary import in Settings UI",
  );

  const dictionaryCountInUi = settingsWin.document.querySelectorAll("#dictionary-list .dictionary-title").length;
  await screenshotWindow(doc, settingsWin, "settings.png");

  // Verify "Get recommended dictionaries..." loads and renders items for the selected language (ja & en).
  const recBtn = settingsWin.document.querySelector('[data-modal-action="show,recommended-dictionaries"]');
  recBtn.click();
  const recommendedJaCount = await waitFor(
    () => {
      const count = settingsWin.document.querySelectorAll(
        "#recommended-dictionaries-modal .recommended-dictionary-list .action-button[data-action=import-recommended-dictionary]",
      ).length;
      return count > 0 ? count : null;
    },
    10000,
    80,
    "recommended dictionaries for ja",
  );

  // Verify external link clicks in Settings route through host.openExternalUrl instead of failing.
  let capturedExternalUrl = null;
  const origOpenExternal = Zotero.Yomitan.openExternalUrl.bind(Zotero.Yomitan);
  Zotero.Yomitan.openExternalUrl = (url) => {
    capturedExternalUrl = url;
  };
  try {
    const wiktionaryLink = settingsWin.document.querySelector('#recommended-dictionaries-modal a[href^="https://"]');
    wiktionaryLink?.click();
  } finally {
    Zotero.Yomitan.openExternalUrl = origOpenExternal;
  }

  // Close recommended modal, switch language to English, verify recommended dictionaries update for en, then switch back to ja.
  settingsWin.document.querySelector('#recommended-dictionaries-modal [data-modal-action="hide"]')?.click();
  const langSelect = settingsWin.document.getElementById("language-select");
  langSelect.value = "en";
  langSelect.dispatchEvent(new settingsWin.Event("change", {bubbles: true}));
  await sleep(250);
  // Dismiss recommended settings modal if shown for English.
  settingsWin.document.querySelector('#recommended-settings-modal [data-modal-action="hide"]')?.click();
  recBtn.click();
  const recommendedEnCount = await waitFor(
    () => {
      const labels = [
        ...settingsWin.document.querySelectorAll(
          "#recommended-dictionaries-modal .recommended-dictionary-list .settings-item-label",
        ),
      ].map((el) => el.textContent.trim());
      return labels.some((t) => /en|wty-en|wordnet|english/i.test(t)) ? labels.length : null;
    },
    10000,
    80,
    "recommended dictionaries for en",
  );
  settingsWin.document.querySelector('#recommended-dictionaries-modal [data-modal-action="hide"]')?.click();

  langSelect.value = "ja";
  langSelect.dispatchEvent(new settingsWin.Event("change", {bubbles: true}));
  await sleep(250);

  // Verify full Anki template rendering pipeline (AnkiTemplatesController -> TemplateRendererProxy -> template-renderer.html).
  const ankiTemplates = settingsWin.__yomitanSettings.ankiTemplatesController;
  ankiTemplates._renderTextInput.value = "打ち込んでいた。";
  await ankiTemplates._validate(ankiTemplates._renderResult, "{expression}", true, false);
  const templateRendererReady = ankiTemplates._renderResult.textContent.trim() === "打ち込む";

  // Verify browser-only sections & controls stay hidden even in Advanced mode.
  const advCheckbox = settingsWin.document.getElementById("advanced-checkbox");
  advCheckbox.click();
  await sleep(150);
  const sdoc = settingsWin.document;
  const hiddenControls = [
    ['.outline-item[href="#window"]', sdoc.querySelector('.outline-item[href="#window"]')],
    ['.outline-item[href="#clipboard"]', sdoc.querySelector('.outline-item[href="#clipboard"]')],
    ['.outline-item[href="#accessibility"]', sdoc.querySelector('.outline-item[href="#accessibility"]')],
    ['.outline-item[href="#security"]', sdoc.querySelector('.outline-item[href="#security"]')],
    ["#window settings-group", sdoc.getElementById("window")?.closest(".heading-container")?.nextElementSibling],
    [
      "#clipboard settings-group",
      sdoc.getElementById("clipboard")?.closest(".heading-container")?.parentElement?.nextElementSibling,
    ],
    [
      "#accessibility settings-group",
      sdoc.getElementById("accessibility")?.closest(".heading-container")?.nextElementSibling,
    ],
    ["#security settings-group", sdoc.getElementById("security")?.closest(".heading-container")?.nextElementSibling],
    [
      "general.enableYomitanApi",
      sdoc.querySelector('[data-permissions-setting="general.enableYomitanApi"]')?.closest(".settings-item"),
    ],
    [
      "parsing.enableMecabParser",
      sdoc.querySelector('[data-permissions-setting="parsing.enableMecabParser"]')?.closest(".settings-item"),
    ],
    ["general.showGuide", sdoc.querySelector('[data-setting="general.showGuide"]')?.closest(".settings-item")],
    ["#storage-persistent-checkbox", sdoc.getElementById("storage-persistent-checkbox")?.closest(".settings-item")],
    [
      "scanning.normalizeCssZoom",
      sdoc.querySelector('[data-setting="scanning.normalizeCssZoom"]')?.closest(".settings-item"),
    ],
    [
      "scanning.enableOnSearchPage",
      sdoc.querySelector('[data-setting="scanning.enableOnSearchPage"]')?.closest(".settings-item"),
    ],
    ["#nested-popups-enabled", sdoc.getElementById("nested-popups-enabled")?.closest(".settings-item")],
    [
      "general.showIframePopupsInRootFrame",
      sdoc.querySelector('[data-setting="general.showIframePopupsInRootFrame"]')?.closest(".settings-item"),
    ],
    [
      "general.popupOuterTheme",
      sdoc.querySelector('[data-setting="general.popupOuterTheme"]')?.closest(".settings-item-group-item"),
    ],
    [
      "general.popupScaleRelativeToPageZoom",
      sdoc
        .querySelector('[data-setting="general.popupScaleRelativeToPageZoom"]')
        ?.closest(".settings-item-children-group"),
    ],
  ];
  const leakedBrowserControls = [];
  for (const [label, el] of hiddenControls) {
    if (!el || settingsWin.getComputedStyle(el).display !== "none") {
      leakedBrowserControls.push(label);
    }
  }
  advCheckbox.click();
  await sleep(100);

  // Verify Legal & Licenses sidebar link opens legal.html cleanly.
  settingsWin.document.querySelector('.outline-item[href="legal.html"]')?.click();
  const legalLoaded = await waitFor(
    () => {
      const frame = doc.getElementById("yomitan-legal-iframe");
      const ldoc = frame?.contentDocument;
      return ldoc && ldoc.readyState === "complete" && /GNU General Public License/i.test(ldoc.body?.textContent || "");
    },
    10000,
    80,
    "legal.html tab load",
  );

  // Configure AnkiConnect + custom audio source in profile options for live DisplayAnki popup test.
  const settingsController = settingsWin.__yomitanSettings.settingsController;
  const fullOptions = JSON.parse(JSON.stringify(await settingsController.getOptionsFull()));
  const profileOpts = fullOptions.profiles[0].options;
  profileOpts.anki.enable = true;
  profileOpts.anki.server = `${MOCK_HTTP_BASE}/anki`;
  profileOpts.anki.apiKey = "secret-test-key";
  profileOpts.anki.checkForDuplicates = true;
  profileOpts.anki.screenshot.format = "png";
  if (Array.isArray(profileOpts.anki.cardFormats) && profileOpts.anki.cardFormats.length > 0) {
    profileOpts.anki.cardFormats[0].deck = "Japanese";
    profileOpts.anki.cardFormats[0].model = "Basic";
    profileOpts.anki.cardFormats[0].fields = {
      Front: {value: "{expression}", overwriteMode: "coalesce"},
      Back: {
        value: "{sentence} | {document-title} | {url} | {screenshot} | {clipboard-text} | {audio}",
        overwriteMode: "coalesce",
      },
    };
  }
  profileOpts.audio.enableDefaultAudioSources = false;
  profileOpts.audio.sources = [{type: "custom", url: `${MOCK_HTTP_BASE}/anon-audio`, voice: ""}];
  await settingsController.setAllSettings(fullOptions);
  await sleep(200);

  // Test EPUB Shift+Hover, Highlight, Selected text, Structured Content, and live DisplayAnki Add Note.
  const epubRes = await testEpub(mainWin, doc);

  // Disable Anki again so Phase 2 persistence test stays independent of the mock server.
  profileOpts.anki.enable = false;
  await settingsController.setAllSettings(fullOptions);

  // Test PDF Shift+Hover, Highlight, and Selected text lookup.
  const pdfRes = await testPdf(mainWin, doc);

  // Verify Anki screenshot capture adapter works on the active Zotero reader.
  const screenshotDataUrl = await Zotero.Yomitan.captureScreenshot("png", 90);
  const screenshotCaptured =
    typeof screenshotDataUrl === "string" &&
    screenshotDataUrl.startsWith("data:image/png;base64,") &&
    screenshotDataUrl.length > 200;
  const contextMenuEnabledDefault = Zotero.Yomitan.isContextMenuEnabled("pdf");
  const shimManifestVersion = settingsWin.chrome.runtime.getManifest().version;
  const shimPlatformInfo = await new Promise((resolve) => {
    settingsWin.chrome.runtime.getPlatformInfo(resolve);
  });
  const shimUiLocale = settingsWin.chrome.i18n.getUILanguage();
  const normalizedLatin = Zotero.Yomitan.normalizeLookupText("lan-\nguage\u00AD\u200B");
  const normalizedCjk = Zotero.Yomitan.normalizeLookupText("内\n容");
  const toastHandle = Zotero.Yomitan.showToast(Zotero.Yomitan.l10n("yomitan-toast-no-selection"), {closeTime: 200});
  const toastShown = Boolean(toastHandle);

  // Verify native Zotero.HTTP.request transport for AnkiConnect, RequestBuilder.fetchAnonymous, and local audio.
  const backend = Zotero.Yomitan._backend;
  const anki = backend._anki;
  const prevAnkiEnabled = anki.enabled;
  const prevAnkiServer = anki.server;
  const prevAnkiKey = anki.apiKey;
  let ankiVersion;
  let ankiDecks;
  let ankiNoteId;
  let ankiRedirectStatus = 0;
  try {
    anki.enabled = true;
    anki.server = `${MOCK_HTTP_BASE}/anki`;
    anki.apiKey = "secret-test-key";
    anki._remoteVersion = 0;
    ankiVersion = await anki.getVersion();
    ankiDecks = await anki.getDeckNames();
    ankiNoteId = await anki.addNote({
      deckName: "Japanese",
      modelName: "Basic",
      fields: {Front: "打ち込む", Back: "to type"},
      tags: ["yomitan-zotero"],
    });

    // Verify followRedirects: false blocks 302 redirects on AnkiConnect.
    anki.server = `${MOCK_HTTP_BASE}/anki-redirect`;
    try {
      await anki._invoke("version", {});
    } catch (err) {
      ankiRedirectStatus = Number(err?.data?.status || 0);
    }
  } finally {
    anki.enabled = prevAnkiEnabled;
    anki.server = prevAnkiServer;
    anki.apiKey = prevAnkiKey;
  }

  // Verify RequestBuilder.fetchAnonymous (2 calls to verify Set-Cookie is never stored/replayed) and auto UA policy.
  const anonResp1 = await backend._requestBuilder.fetchAnonymous(`${MOCK_HTTP_BASE}/anon-audio`, {method: "GET"});
  const anonText1 = await anonResp1.text();
  const anonResp2 = await backend._requestBuilder.fetchAnonymous(`${MOCK_HTTP_BASE}/anon-audio`, {method: "GET"});
  const anonContentType = anonResp2.headers.get("content-type") || "";
  const anonText2 = await anonResp2.text();
  const wikimediaAutoUa = Zotero.Yomitan.resolveHttpUserAgent("auto", "https://commons.wikimedia.org/w/api.php");
  const jishoAutoUa = Zotero.Yomitan.resolveHttpUserAgent("auto", "https://jisho.org/search/test");

  // Verify AbortSignal -> cancellerReceiver cancellation.
  const bgWin = Zotero.Yomitan._bgFrame.contentWindow;
  const abortController = new bgWin.AbortController();
  bgWin.setTimeout(() => abortController.abort(), 80);
  const abortStart = Date.now();
  let abortErrorName = "";
  try {
    await backend._requestBuilder.fetchAnonymous(`${MOCK_HTTP_BASE}/slow`, {
      method: "GET",
      signal: abortController.signal,
    });
  } catch (err) {
    abortErrorName = String(err?.name || "");
  }
  const abortElapsedMs = Date.now() - abortStart;

  // Verify inactivityTimeout aborts stalled downloads cleanly with TimeoutError.
  const inactivityStart = Date.now();
  let inactivityErrorName = "";
  try {
    await Zotero.Yomitan.httpRequest("GET", `${MOCK_HTTP_BASE}/stall`, {
      responseType: "arraybuffer",
      timeout: 0,
      inactivityTimeout: 250,
    });
  } catch (err) {
    inactivityErrorName = String(err?.name || "");
  }
  const inactivityElapsedMs = Date.now() - inactivityStart;

  // Verify Backend._onApiFetchLocalAudioData works without CORS headers.
  const localAudio = await backend._onApiFetchLocalAudioData({url: `${MOCK_HTTP_BASE}/local-audio`});

  // Verify settings DictionaryEntry.checkForUpdate and DictionaryImportController._generateFilesFromUrls via Zotero.HTTP.request.
  let dictUpdateDetected = false;
  let dictUpdateDownloadUrl = "";
  const dictEntry = settingsWin.__yomitanSettings.dictionaryController._dictionaryEntries?.[0];
  if (dictEntry) {
    const prevInfo = dictEntry._dictionaryInfo;
    try {
      dictEntry._dictionaryInfo = {
        ...prevInfo,
        isUpdatable: true,
        revision: "2025.01.01",
        indexUrl: `${MOCK_HTTP_BASE}/dict-index.json`,
        downloadUrl: `${MOCK_HTTP_BASE}/dict-download.zip`,
      };
      dictUpdateDetected = await dictEntry.checkForUpdate();
      dictUpdateDownloadUrl = String(dictEntry.updateDownloadUrl || "");
    } finally {
      dictEntry._dictionaryInfo = prevInfo;
      dictEntry.hideUpdatesAvailableButton();
    }
  }

  let dictUrlDownloadSize = 0;
  let dictUrlProgressEvents = 0;
  const importController = settingsWin.__yomitanSettings.dictionaryImportController;
  for await (const file of importController._generateFilesFromUrls(
    [`${MOCK_HTTP_BASE}/dict-download.zip`, "   "],
    (evt) => {
      if (evt && evt.nextStep === false && evt.count > 0) {
        dictUrlProgressEvents++;
      }
    },
  )) {
    dictUrlDownloadSize = file.size;
  }

  // Verify non-HTTP(S) schemes are strictly rejected by host.httpRequest.
  let blockedFileScheme = false;
  let blockedChromeScheme = false;
  try {
    await Zotero.Yomitan.httpRequest("GET", "file:///etc/hosts");
  } catch (err) {
    blockedFileScheme = /Blocked non-HTTP\(S\) URL scheme/i.test(String(err));
  }
  try {
    await Zotero.Yomitan.httpRequest("GET", "chrome://yomitan/content/manifest.json");
  } catch (err) {
    blockedChromeScheme = /Blocked non-HTTP\(S\) URL scheme/i.test(String(err));
  }

  // Verify legitimate redirect still works while dangerous redirects, oversized bodies, and hop-by-hop headers are blocked.
  const redirectOkResp = await backend._requestBuilder.fetchAnonymous(`${MOCK_HTTP_BASE}/redirect-ok`, {method: "GET"});
  const redirectOkText = await redirectOkResp.text();

  let blockedDataRedirect;
  try {
    const dataRedirectRes = await Zotero.Yomitan.httpRequest("GET", `${MOCK_HTTP_BASE}/redirect-to-data`, {
      followRedirects: true,
    });
    blockedDataRedirect = dataRedirectRes.status === 302 && !String(dataRedirectRes.text || "").includes("blocked");
  } catch (err) {
    blockedDataRedirect = /Blocked redirect|non-HTTP\(S\)|Network request failed/i.test(String(err));
  }

  const blockedExternalToLoopbackRedirect = /loopback/i.test(
    String(Zotero.Yomitan.validateHttpRedirect("https://audio.example.com/clip.mp3", "http://127.0.0.1:8765/") || ""),
  );
  const blockedHttpsDowngradeRedirect = /downgrade/i.test(
    String(Zotero.Yomitan.validateHttpRedirect("https://audio.example.com/a", "http://audio.example.com/b") || ""),
  );
  const allowedHttpsRedirect =
    Zotero.Yomitan.validateHttpRedirect("https://audio.example.com/a", "https://cdn.example.com/b") === null;

  let blockedOversizedResponse = false;
  try {
    await Zotero.Yomitan.httpRequest("GET", `${MOCK_HTTP_BASE}/oversized`, {
      responseType: "arraybuffer",
      maxResponseBytes: 1024,
    });
  } catch (err) {
    blockedOversizedResponse = /exceeded maximum size limit/i.test(String(err));
  }

  const echoRes = await Zotero.Yomitan.httpRequest("GET", `${MOCK_HTTP_BASE}/echo-headers`, {
    headers: {
      Host: "evil.example",
      Referer: "chrome://yomitan/content/settings.html",
      "Proxy-Authorization": "Basic leaked",
      Upgrade: "h2c",
      Cookie: "a=b",
      "X-Allowed": "yes",
    },
  });
  const echoedHeaders = JSON.parse(echoRes.text);

  // Verify native Services.clipboard readers (read-only smoke check + in-memory nsITransferable decoding).
  const liveClipTextType = typeof Zotero.Yomitan.readClipboardText();
  const liveClipImg = Zotero.Yomitan.readClipboardImage();
  const liveClipImgValid =
    liveClipImg === null || (typeof liveClipImg === "string" && liveClipImg.startsWith("data:image/"));

  const textTrans = Components.classes["@mozilla.org/widget/transferable;1"].createInstance(
    Components.interfaces.nsITransferable,
  );
  textTrans.init(null);
  textTrans.addDataFlavor("text/unicode");
  const strWrapper = Components.classes["@mozilla.org/supports-string;1"].createInstance(
    Components.interfaces.nsISupportsString,
  );
  strWrapper.data = "Зотэро-клипборд";
  textTrans.setTransferData("text/unicode", strWrapper);
  const decodedClipboardText = Zotero.Yomitan._extractClipboardTextFromTransferable(textTrans);

  const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const pngRaw = atob(pngBase64);
  const imgStream = Components.classes["@mozilla.org/io/string-input-stream;1"].createInstance(
    Components.interfaces.nsIStringInputStream,
  );
  imgStream.setByteStringData(pngRaw);
  const imgTrans = Components.classes["@mozilla.org/widget/transferable;1"].createInstance(
    Components.interfaces.nsITransferable,
  );
  imgTrans.init(null);
  imgTrans.addDataFlavor("image/png");
  imgTrans.setTransferData("image/png", imgStream);
  const decodedClipboardImage = Zotero.Yomitan._extractClipboardImageFromTransferable(imgTrans);

  await finish({
    version: Zotero.version,
    pid: Services.appinfo.processID,
    settingsLoaded: true,
    toolsMenuLabel,
    prefPaneRegistered,
    shimManifestVersion,
    shimPlatformInfo,
    shimUiLocale,
    normalizedLatin,
    normalizedCjk,
    toastShown,
    ankiVersion,
    ankiDecks,
    ankiNoteId,
    ankiRedirectStatus,
    anonText1,
    anonText2,
    anonContentType,
    wikimediaAutoUa,
    jishoAutoUa,
    abortErrorName,
    abortElapsedMs,
    inactivityErrorName,
    inactivityElapsedMs,
    localAudio,
    dictUpdateDetected,
    dictUpdateDownloadUrl,
    dictUrlDownloadSize,
    dictUrlProgressEvents,
    blockedFileScheme,
    blockedChromeScheme,
    redirectOkText,
    blockedDataRedirect,
    blockedExternalToLoopbackRedirect,
    blockedHttpsDowngradeRedirect,
    allowedHttpsRedirect,
    blockedOversizedResponse,
    echoedHeaders,
    liveClipTextType,
    liveClipImgValid,
    decodedClipboardText,
    decodedClipboardImage,
    importedTitle,
    dictionaryCountInUi,
    recommendedJaCount,
    recommendedEnCount,
    capturedExternalUrl,
    templateRendererReady,
    leakedBrowserControls,
    legalLoaded: Boolean(legalLoaded),
    screenshotCaptured,
    contextMenuEnabledDefault,
    ...epubRes,
    ...pdfRes,
  });
}

async function finish(result) {
  await IOUtils.writeJSON(PathUtils.join(EXPECTED_PROFILE, "result.json"), result);
  Services.startup.quit(Components.interfaces.nsIAppStartup.eAttemptQuit);
}
