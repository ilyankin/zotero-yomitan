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

// A select inside a XUL panel is opened as a host menu, which has to sit right under the control.
async function pickFromPanelSelect(panel, frameWin, select, index) {
  select.dispatchEvent(new frameWin.MouseEvent("mousedown", {bubbles: true, cancelable: true, button: 0}));
  const menu = await waitFor(
    () => {
      const el = panel.querySelector("menupopup");
      return el?.state === "open" ? el : null;
    },
    5000,
    50,
    "select menu opened",
  );
  const box = select.getBoundingClientRect();
  const menuBox = menu.getOuterScreenRect();
  const offsetX = menuBox.left - (frameWin.mozInnerScreenX + box.left);
  const offsetY = menuBox.top - (frameWin.mozInnerScreenY + box.bottom);
  if (Math.abs(offsetX) > 16 || Math.abs(offsetY) > 16) {
    throw new Error(`Select menu is off its control by ${offsetX}, ${offsetY}`);
  }
  menu.activateItem(menu.children[index]);
  await waitFor(() => menu.state === "closed", 5000, 50, "select menu closed");
}

function getFirstHeadwordText(popupDoc) {
  const hw = popupDoc?.querySelector("#dictionary-entries .entry .headword-term");
  if (!hw) return null;
  const clone = hw.cloneNode(true);
  for (const el of clone.querySelectorAll("rt, rp")) el.remove();
  return clone.textContent.trim();
}

function isLiveDriverObject(obj) {
  if (!obj) return false;
  try {
    return !Components.utils.isDeadWrapper(obj);
  } catch {
    return false;
  }
}

function getLiveReaderDocument(reader) {
  if (!isLiveDriverObject(reader)) return null;
  const win = reader._iframeWindow;
  if (!isLiveDriverObject(win)) return null;
  try {
    if (win.closed) return null;
    const doc = win.document;
    return isLiveDriverObject(doc) ? doc : null;
  } catch {
    return null;
  }
}

function getLiveReaders() {
  return (Zotero.Reader._readers || []).filter((r) => Boolean(getLiveReaderDocument(r)));
}

async function openAttachmentReader(win, filePath) {
  const item = await Zotero.Attachments.importFromFile({
    file: filePath,
    libraryID: Zotero.Libraries.userLibraryID,
  });
  await Zotero.Reader.open(item.id, undefined, {openInWindow: false});
  const reader = await waitFor(
    () => (Zotero.Reader._readers || []).find((r) => r.itemID === item.id && Boolean(getLiveReaderDocument(r))),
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
  const rootStyle = popupWin.getComputedStyle(popupDoc.documentElement);
  if (rootStyle.getPropertyValue("--yomitan-test-profile").trim() !== "applied")
    throw new Error("Custom profile CSS was not applied");
  const entry = popupDoc.querySelector('[data-dictionary="Test Dictionary"] .definition-item-inner');
  const probe = popupDoc.createElement("div");
  probe.hidden = true;
  probe.className = "definition-item-inner";
  popupDoc.body.append(probe);
  try {
    if (
      !entry ||
      popupWin.getComputedStyle(entry).getPropertyValue("--yomitan-test-dictionary").trim() !== "applied" ||
      popupWin.getComputedStyle(probe).getPropertyValue("--yomitan-test-dictionary")
    )
      throw new Error("Dictionary CSS is missing or not scoped");
  } finally {
    probe.remove();
  }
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

function dumpPdfSubWindows(reader) {
  const wins = Zotero.Yomitan._collectAllSubWindows(reader._iframeWindow);
  return wins.map((w) => {
    const spans = [...(w.document?.querySelectorAll?.(".textLayer span") || [])];
    const mapVal = Zotero.Yomitan._readerBridge._readerHandleByWin.get(w);
    const docMapVal = w.document ? Zotero.Yomitan._readerBridge._readerHandleByDoc.get(w.document) : null;
    let waivedWin = null;
    let waivedDoc = null;
    let waivedPropType;
    try {
      waivedWin = Components.utils.waiveXrays(w);
      waivedPropType = typeof waivedWin?.__yomitanReaderAttached;
    } catch (e) {
      waivedPropType = "ERR:" + String(e);
    }
    try {
      waivedDoc = w.document ? Components.utils.waiveXrays(w.document) : null;
    } catch {}
    let propVal;
    try {
      propVal = w.__yomitanReaderAttached;
    } catch (e) {
      propVal = "ERR:" + String(e);
    }
    return {
      href: String(w.location?.href || ""),
      readyState: String(w.document?.readyState || ""),
      isSysPrincipal: Boolean(w.document?.nodePrincipal?.isSystemPrincipal),
      waivedSame: waivedWin === w,
      hasHandle: Boolean(Zotero.Yomitan.getReaderHandle(w)),
      mapHas: Boolean(mapVal),
      mapDead: mapVal ? Components.utils.isDeadWrapper(mapVal) : null,
      docMapHas: Boolean(docMapVal),
      docMapDead: docMapVal ? Components.utils.isDeadWrapper(docMapVal) : null,
      waivedWinMapHas: Boolean(waivedWin && Zotero.Yomitan._readerBridge._readerHandleByWin.get(waivedWin)),
      waivedDocMapHas: Boolean(waivedDoc && Zotero.Yomitan._readerBridge._readerHandleByDoc.get(waivedDoc)),
      attachedDocHas: Boolean(w.document && Zotero.Yomitan._readerBridge._attachedReaderDocuments.has(w.document)),
      propType: typeof propVal,
      propDead: propVal && typeof propVal === "object" ? Components.utils.isDeadWrapper(propVal) : null,
      waivedPropType,
      attached: w.document?.documentElement?.dataset?.yomitanAttached || null,
      stage: w.document?.documentElement?.dataset?.yomitanStage || null,
      pages: w.document?.querySelectorAll?.(".page")?.length || 0,
      spans: spans.length,
      sample: spans
        .slice(0, 3)
        .map((s) => s.textContent)
        .join("|")
        .slice(0, 80),
    };
  });
}

async function testPdf(mainWin, doc) {
  const reader = await openAttachmentReader(mainWin, FIXTURE_PDF);

  // Wait for PDF.js textLayer span containing "English language" and attached Yomitan scanner.
  let target;
  try {
    target = await waitFor(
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
  } catch (err) {
    throw new Error(
      err.message +
        " | subWindows=" +
        JSON.stringify(dumpPdfSubWindows(reader)) +
        " | errors=" +
        JSON.stringify(Zotero.Yomitan._recentErrors?.slice(-5) || []),
      {cause: err},
    );
  }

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
  const toolbarIconSvg = reader._iframeWindow?.document?.querySelector(".yomitan-toolbar-button svg");
  const button = toolbarIconSvg?.closest("button");
  if (!button?.title || !button.getAttribute("aria-label") || button.tabIndex < 0)
    throw new Error("Inaccessible reader toolbar button");
  button.focus();
  if (button.ownerDocument.activeElement !== button) throw new Error("Reader toolbar button cannot receive focus");
  const toolbarHasSvgIcon = Boolean(
    toolbarIconSvg &&
    toolbarIconSvg.getBoundingClientRect().width > 0 &&
    toolbarIconSvg.getBoundingClientRect().height > 0,
  );

  Zotero.Yomitan.hidePopupForWindow(mainWin);
  return {pdfHoverTerm, pdfHighlightCount, pdfSelectionTerm, pdfDeepLink, pdfDocTitle, toolbarHasSvgIcon};
}

async function testVerticalEpub(mainWin, doc) {
  const reader = await openAttachmentReader(mainWin, FIXTURE_VERTICAL_EPUB);
  const target = await waitFor(
    () => {
      const wins = Zotero.Yomitan._collectAllSubWindows(reader._iframeWindow);
      for (const cw of wins) {
        try {
          const pRuby = cw?.document?.getElementById("p-ruby");
          const handle = Zotero.Yomitan.getReaderHandle(cw);
          if (pRuby && handle) return {win: cw, handle};
        } catch {}
      }
      return null;
    },
    15000,
    100,
    "vertical EPUB chapter iframe with Yomitan scanner",
  );
  const {win: epubWin, handle} = target;
  const pRuby = epubWin.document.getElementById("p-ruby");
  const verticalWritingMode = epubWin.getComputedStyle(pRuby).writingMode;

  // 1. Furigana (<ruby>内容<rt>ないよう</rt></ruby>) lookup in vertical-rl mode
  const rubyBaseText = pRuby.querySelector("ruby").firstChild;
  const rRuby = epubWin.document.createRange();
  rRuby.setStart(rubyBaseText, 0);
  rRuby.setEnd(rubyBaseText, 1);
  const rectRuby = rRuby.getBoundingClientRect();
  handle.scanAt(rectRuby.left + rectRuby.width / 2, rectRuby.top + rectRuby.height / 2);
  const verticalRubyTerm = await waitFor(
    () => {
      const hw = getFirstHeadwordText(getPopupFrame(doc)?.contentDocument);
      return hw === "内容" ? hw : null;
    },
    10000,
    80,
    "vertical EPUB ruby lookup for 内容",
  );

  // 2. Word split across two <span> elements: <span id="s1">打ち</span><span id="s2">込んでいた。</span>
  const s1 = epubWin.document.getElementById("s1");
  const rSplit = epubWin.document.createRange();
  rSplit.setStart(s1.firstChild, 0);
  rSplit.setEnd(s1.firstChild, 1);
  const rectSplit = rSplit.getBoundingClientRect();
  handle.scanAt(rectSplit.left + rectSplit.width / 2, rectSplit.top + rectSplit.height / 2);
  const verticalSplitSpanTerm = await waitFor(
    () => {
      const hw = getFirstHeadwordText(getPopupFrame(doc)?.contentDocument);
      return hw === "打ち込む" ? hw : null;
    },
    10000,
    80,
    "vertical EPUB split-span lookup for 打ち込む",
  );

  // 3. Dynamic font-size change followed by fresh scan
  Zotero.Yomitan.hidePopupForWindow(mainWin);
  epubWin.document.body.style.fontSize = "36px";
  await sleep(120);
  const rectResized = rSplit.getBoundingClientRect();
  handle.scanAt(rectResized.left + rectResized.width / 2, rectResized.top + rectResized.height / 2);
  const verticalResizedTerm = await waitFor(
    () => {
      const hw = getFirstHeadwordText(getPopupFrame(doc)?.contentDocument);
      return hw === "打ち込む" ? hw : null;
    },
    10000,
    80,
    "vertical EPUB resized lookup for 打ち込む",
  );

  Zotero.Yomitan.hidePopupForWindow(mainWin);
  return {verticalWritingMode, verticalRubyTerm, verticalSplitSpanTerm, verticalResizedTerm};
}

async function testPdfEdgeCases(mainWin, doc) {
  // 1. 90-degree rotated PDF
  const rotatedReader = await openAttachmentReader(mainWin, FIXTURE_ROTATED_PDF);
  let rotTarget;
  try {
    rotTarget = await waitFor(
      () => {
        const wins = Zotero.Yomitan._collectAllSubWindows(rotatedReader._iframeWindow);
        for (const w of wins) {
          const handle = Zotero.Yomitan.getReaderHandle(w);
          if (!handle) continue;
          for (const span of w.document.querySelectorAll(".textLayer span")) {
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
      "rotated PDF textLayer with Yomitan scanner",
    );
  } catch (err) {
    throw new Error(
      err.message +
        " | subWindows=" +
        JSON.stringify(dumpPdfSubWindows(rotatedReader)) +
        " | errors=" +
        JSON.stringify(Zotero.Yomitan._recentErrors?.slice(-5) || []),
      {cause: err},
    );
  }
  const rotNode = rotTarget.span.firstChild;
  const idx = rotNode.nodeValue.indexOf("English");
  const rRot = rotTarget.win.document.createRange();
  rRot.setStart(rotNode, idx);
  rRot.setEnd(rotNode, idx + 1);
  const rectRot = rRot.getBoundingClientRect();
  rotTarget.handle.scanAt(rectRot.left + rectRot.width / 2, rectRot.top + rectRot.height / 2);
  const rotatedPdfTerm = await waitFor(
    () => {
      const hw = getFirstHeadwordText(getPopupFrame(doc)?.contentDocument);
      return hw === "English" ? hw : null;
    },
    10000,
    80,
    "rotated PDF lookup for English",
  );
  Zotero.Yomitan.hidePopupForWindow(mainWin);

  // 2. PDF without a text layer (vector/image only) -> scanner attaches cleanly with zero errors/highlights
  const emptyReader = await openAttachmentReader(mainWin, FIXTURE_EMPTY_PDF);
  let emptyTarget;
  try {
    emptyTarget = await waitFor(
      () => {
        const wins = Zotero.Yomitan._collectAllSubWindows(emptyReader._iframeWindow);
        for (const w of wins) {
          const handle = Zotero.Yomitan.getReaderHandle(w);
          if (handle && w.document.querySelector(".page, canvas")) return {win: w, handle};
        }
        return null;
      },
      15000,
      100,
      "empty PDF viewer with Yomitan scanner",
    );
  } catch (err) {
    throw new Error(
      err.message +
        " | subWindows=" +
        JSON.stringify(dumpPdfSubWindows(emptyReader)) +
        " | errors=" +
        JSON.stringify(Zotero.Yomitan._recentErrors?.slice(-5) || []),
      {cause: err},
    );
  }
  await waitFor(
    () =>
      (emptyReader._internalReader?._state?.primaryViewStats?.pageIndex ??
        emptyReader._state?.primaryViewStats?.pageIndex) === 0 &&
      emptyTarget.win.wrappedJSObject?.PDFViewerApplication?.pdfDocument,
    5000,
    50,
    "empty PDF page state",
  );
  emptyTarget.handle.scanAt(200, 200);
  await sleep(250);
  Zotero.Yomitan.lookupSelectionInWindow(mainWin);
  const hint = await waitFor(
    () => doc.querySelector('[data-yomitan-lookup-hint="yomitan-hint-pdf-no-text"]'),
    5000,
    80,
    "OCR hint on a page with no text layer",
  );
  hint.querySelector("button").click();
  const emptyPdfErrors = emptyTarget.handle.debugState.errors.length;
  const emptyPdfHighlights = emptyTarget.win.document.querySelectorAll(".yomitan-zotero-highlight-box").length;
  return {rotatedPdfTerm, emptyPdfErrors, emptyPdfHighlights};
}

async function testSnapshot(mainWin, doc) {
  const reader = await openAttachmentReader(mainWin, FIXTURE_SNAPSHOT);
  const snapshotReaderType = reader.type;
  const target = await waitFor(
    () => {
      const wins = Zotero.Yomitan._collectAllSubWindows(reader._iframeWindow);
      for (const cw of wins) {
        try {
          const p1 = cw?.document?.getElementById("snap-p1");
          const handle = Zotero.Yomitan.getReaderHandle(cw);
          if (p1 && handle) return {win: cw, handle};
        } catch {}
      }
      return null;
    },
    15000,
    100,
    "Snapshot iframe with Yomitan scanner",
  );
  const {win: snapWin, handle} = target;

  // 1. Shift+Hover across split spans inside nested article/badge
  const s1 = snapWin.document.getElementById("snap-s1");
  const r1 = snapWin.document.createRange();
  r1.setStart(s1.firstChild, 0);
  r1.setEnd(s1.firstChild, 1);
  const rect1 = r1.getBoundingClientRect();
  handle.scanAt(rect1.left + rect1.width / 2, rect1.top + rect1.height / 2);
  const snapshotHoverTerm = await waitFor(
    () => {
      const hw = getFirstHeadwordText(getPopupFrame(doc)?.contentDocument);
      return hw === "打ち込む" ? hw : null;
    },
    10000,
    80,
    "Snapshot Shift+Hover lookup for 打ち込む",
  );
  const snapshotHighlightCount = snapWin.document.querySelectorAll(".yomitan-zotero-highlight-box").length;

  const regressions = [];
  const panel = mainWin.document.getElementById("yomitan-popup-panel");
  await waitFor(() => panel.state === "open", 5000, 50, "Snapshot popup panel open");
  const wordTop = snapWin.mozInnerScreenY + rect1.top;
  const wordBottom = snapWin.mozInnerScreenY + rect1.bottom;
  // The popup goes above the word when the window has no room below it. The panel's outer rect includes margins.
  const popupTop = panel.getOuterScreenRect().top;
  const popupBottom = popupTop + panel.querySelector("iframe").getBoundingClientRect().height;
  if (popupTop < wordBottom && popupBottom > wordTop + 1) {
    regressions.push(`popup ${popupTop}..${popupBottom} covers the scanned word at ${wordTop}..${wordBottom}`);
  }
  Zotero.Yomitan.hidePopupForWindow(mainWin);
  await waitFor(() => panel.state === "closed", 5000, 50, "Snapshot popup panel closed");
  handle.scanAt(rect1.left + rect1.width / 2, rect1.top + rect1.height / 2);
  try {
    await waitFor(() => panel.state === "open", 3000, 50, "repeat scan");
  } catch {
    regressions.push("popup did not reopen on a repeated scan of the same word");
  }

  // 2. Selection lookup on <ruby>内容<rt>ないよう</rt></ruby>
  const p2 = snapWin.document.getElementById("snap-p2");
  const rubyBase = p2.querySelector("ruby").firstChild;
  const sel = snapWin.getSelection();
  sel.removeAllRanges();
  const r2 = snapWin.document.createRange();
  r2.setStart(rubyBase, 0);
  r2.setEnd(rubyBase, 2);
  sel.addRange(r2);
  handle.lookupCurrentSelection();
  const snapshotSelectionTerm = await waitFor(
    () => {
      const hw = getFirstHeadwordText(getPopupFrame(doc)?.contentDocument);
      return hw === "内容" ? hw : null;
    },
    10000,
    80,
    "Snapshot selection lookup for 内容",
  );
  const snapPopupWin = getPopupFrame(doc)?.contentWindow;
  const parserContainer = snapPopupWin.document.getElementById("query-parser-mode-container");
  const parserSelect = snapPopupWin.document.getElementById("query-parser-mode-select");
  parserContainer.closest("#query-parser-container").hidden = false;
  parserContainer.hidden = false;
  for (const name of ["first", "second"]) {
    const option = snapPopupWin.document.createElement("option");
    option.value = option.textContent = name;
    parserSelect.append(option);
  }
  let parserChanges = 0;
  parserSelect.addEventListener("change", () => parserChanges++);
  await waitFor(() => panel.state === "open", 5000, 50, "popup open before picking a parser");
  await pickFromPanelSelect(panel, snapPopupWin, parserSelect, parserSelect.options.length - 1);
  await waitFor(() => parserChanges === 1, 5000, 50, "parser select change");
  if (panel.state !== "open") regressions.push("closing the parser menu closed the popup");
  if (!snapWin.document.querySelector(".yomitan-zotero-highlight-box")) {
    regressions.push("closing the parser menu cleared the highlight");
  }
  const snapshotDeepLink = String(snapPopupWin?.__yomitanPopup?.display?._history?.state?.url || "");
  Zotero.Yomitan.hidePopupForWindow(mainWin);
  return {
    snapshotReaderType,
    snapshotHoverTerm,
    snapshotHighlightCount,
    snapshotSelectionTerm,
    snapshotDeepLink,
    regressions,
  };
}

async function testTabUnloadReattach(mainWin, doc) {
  const epubReader = getLiveReaders().find((r) => r.type === "epub");
  const epubTabId =
    (epubReader && mainWin.Zotero_Tabs?.getTabIDByItemID?.(epubReader.itemID)) || epubReader?.tabID || null;
  if (!epubReader || !epubTabId || !mainWin.Zotero_Tabs?.unload || !mainWin.Zotero_Tabs?.select) {
    throw new Error("Expected open EPUB reader tab for unload/reattach check");
  }
  const otherTabId = (mainWin.Zotero_Tabs._tabs || []).find((t) => t.id !== epubTabId)?.id || "zotero-pane";
  await mainWin.Zotero_Tabs.select(otherTabId);
  await waitFor(
    () =>
      mainWin.Zotero_Tabs.selectedID === otherTabId &&
      (!mainWin.Zotero_Tabs.canUnload || mainWin.Zotero_Tabs.canUnload(epubTabId)),
    5000,
    50,
    "select other tab before unload",
  );
  // Wait for EPUB full-text indexing and DB transactions to finish before unloading:
  // on Zotero 8/9, closing a tab during a Notifier transaction defers Reader.notify('close')
  // until after the <browser> is detached, causing BlockingObserver.unregister to throw.
  if (Zotero.Fulltext?.indexItems && epubReader.itemID) {
    try {
      await Zotero.Fulltext.indexItems([epubReader.itemID]);
    } catch {}
  }
  if (Zotero.DB?.inTransaction?.()) {
    try {
      await Zotero.DB.waitForTransaction?.();
    } catch {}
  }
  await mainWin.Zotero_Tabs.unload(epubTabId);
  try {
    await waitFor(
      () => {
        const tab = (mainWin.Zotero_Tabs._tabs || []).find((t) => t.id === epubTabId);
        const container = mainWin.document.getElementById(epubTabId);
        return (
          tab?.type === "reader-unloaded" &&
          !Zotero.Reader.getByTabID?.(epubTabId) &&
          !(Zotero.Reader._readers || []).some((r) => r.tabID === epubTabId) &&
          (!container || !container.querySelector("iframe"))
        );
      },
      10000,
      80,
      "EPUB tab unload",
    );
  } catch (err) {
    const tab = (mainWin.Zotero_Tabs._tabs || []).find((t) => t.id === epubTabId);
    const container = mainWin.document.getElementById(epubTabId);
    const diag = {
      epubTabId,
      otherTabId,
      selectedID: mainWin.Zotero_Tabs.selectedID,
      canUnload: mainWin.Zotero_Tabs.canUnload ? mainWin.Zotero_Tabs.canUnload(epubTabId) : null,
      tabType: tab?.type || null,
      hasReaderByTabId: Boolean(Zotero.Reader.getByTabID?.(epubTabId)),
      readerTabIds: (Zotero.Reader._readers || []).map((r) => ({type: r.type, tabID: r.tabID})),
      iframeConnected: Boolean(epubReader._iframe?.isConnected),
      browserId: epubReader._iframe?.browserId ?? null,
      inTransaction: Boolean(Zotero.DB?.inTransaction?.()),
      hasContainer: Boolean(container),
      hasIframe: Boolean(container?.querySelector("iframe")),
      deckChildIds: [...(mainWin.Zotero_Tabs.deck?.children || [])].map((c) => c.id),
      errors: Zotero.Yomitan._recentErrors?.slice(-5) || [],
    };
    throw new Error(`${err.message} | diag=${JSON.stringify(diag)}`, {cause: err});
  }
  // Allow Zotero's asynchronous tab close teardown to settle before re-selecting the unloaded tab.
  await sleep(250);

  // Return to the unloaded tab WITHOUT manually calling attachToReader; plugin Notifier must reattach automatically.
  await mainWin.Zotero_Tabs.select(epubTabId);
  let reloadedTarget;
  try {
    reloadedTarget = await waitFor(
      () => {
        const reloaded = Zotero.Reader.getByTabID?.(epubTabId);
        if (!reloaded?._iframeWindow) return null;
        for (const cw of Zotero.Yomitan._collectAllSubWindows(reloaded._iframeWindow)) {
          try {
            const p1 = cw?.document?.getElementById("p1");
            const handle = Zotero.Yomitan.getReaderHandle(cw);
            if (p1 && handle) {
              const rect = p1.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) return {win: cw, p1, handle};
            }
          } catch {}
        }
        return null;
      },
      15000,
      100,
      "automatic Yomitan reattach after Zotero tab unload/reload",
    );
  } catch (err) {
    const reloaded = Zotero.Reader.getByTabID?.(epubTabId);
    const iframeWin = reloaded?._iframeWindow;
    const subWindows = iframeWin
      ? Zotero.Yomitan._collectAllSubWindows(iframeWin).map((cw) => ({
          href: String(cw.location?.href || ""),
          hasP1: Boolean(cw.document?.getElementById?.("p1")),
          hasHandle: Boolean(Zotero.Yomitan.getReaderHandle(cw)),
          attached: cw.document?.documentElement?.dataset?.yomitanAttached || null,
          stage: cw.document?.documentElement?.dataset?.yomitanStage || null,
        }))
      : [];
    throw new Error(
      err.message +
        ` | selectedID=${String(mainWin.Zotero_Tabs?.selectedID || "")}` +
        ` | hasReloaded=${Boolean(reloaded)} | iframeConnected=${Boolean(reloaded?._iframe?.isConnected)}` +
        ` | hasIframeWindow=${Boolean(iframeWin)} | openReaders=${(Zotero.Reader._readers || []).length}` +
        ` | subWindows=${JSON.stringify(subWindows)}` +
        ` | errors=${JSON.stringify(Zotero.Yomitan._recentErrors?.slice(-5) || [])}`,
      {cause: err},
    );
  }

  const range = reloadedTarget.win.document.createRange();
  range.setStart(reloadedTarget.p1.firstChild, 0);
  range.setEnd(reloadedTarget.p1.firstChild, 1);
  const rect = range.getBoundingClientRect();
  reloadedTarget.handle.scanAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
  await waitFor(
    () => getFirstHeadwordText(getPopupFrame(doc)?.contentDocument) === "打ち込む",
    10000,
    80,
    "lookup after Zotero tab unload/reload",
  );
  Zotero.Yomitan.hidePopupForWindow(mainWin);
  return true;
}

async function runTemplateParity(settingsWin) {
  const ankiTemplates = settingsWin.__yomitanSettings.ankiTemplatesController;
  ankiTemplates._renderTextInput.value = "打ち込んでいた。";
  await ankiTemplates._validate(ankiTemplates._renderResult, "{expression}", true, false);
  const templateRendererReady = ankiTemplates._renderResult.textContent.trim() === "打ち込む";

  const templateRendererProxy = ankiTemplates._ankiNoteBuilder._templateRenderer;
  const templateParityResults = [];
  for (const item of templateCorpus.cases) {
    const renderData = {
      ...templateCorpus.data,
      marker: item.marker,
      commonData: {
        ...templateCorpus.data.commonData,
        dictionaryStylesMap: new settingsWin.Map(),
      },
    };
    const {result} = await templateRendererProxy.render(item.template, renderData, "ankiNote");
    templateParityResults.push({name: item.name, result});
  }
  await IOUtils.writeJSON(PathUtils.join(EXPECTED_PROFILE, "templates.json"), templateParityResults);
  return templateRendererReady;
}

async function runPopupLeakCheck(mainWin, doc) {
  await Zotero.Yomitan.lookupTextInPopup(mainWin, "打ち込んでいた。", {
    left: 100,
    top: 100,
    right: 160,
    bottom: 130,
  });
  await waitFor(() => getFirstHeadwordText(getPopupFrame(doc)?.contentDocument), 10000, 80, "popup warmup");
  const frame = getPopupFrame(doc);
  const contextCount = Zotero.Yomitan._contexts.size;
  for (let i = 0; i < 25; i++) {
    await Zotero.Yomitan.lookupTextInPopup(mainWin, i % 2 ? "打ち込んでいた。" : "内容", {
      left: 100,
      top: 100,
      right: 160,
      bottom: 130,
    });
    if (i % 5 === 4) Zotero.Yomitan.hidePopupForWindow(mainWin);
  }
  if (
    frame !== getPopupFrame(doc) ||
    Zotero.Yomitan._contexts.size !== contextCount ||
    Zotero.Yomitan._popupManager._popupWindows.size !== 1
  ) {
    throw new Error("Popup contexts grew on repeated lookup");
  }
  return true;
}

async function runAnkiContract(backend) {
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
  return {ankiVersion, ankiDecks, ankiNoteId, ankiRedirectStatus};
}

async function verifyTranslator(backend, win) {
  const translator = backend._translator;
  const results = [];
  const start = win.performance.now();
  for (const {name, func, mode, text, options} of corpus.tests) {
    const params = ["Test Dictionary", corpus.optionsPresets, options];
    if (func === "findKanji") {
      const dictionaryEntries = await translator.findKanji(text, translatorOptions.createFindKanjiOptions(...params));
      results.push({name, dictionaryEntries});
    } else if (func === "findTerms") {
      const {dictionaryEntries, originalTextLength} = await translator.findTerms(
        mode,
        text,
        translatorOptions.createFindTermsOptions(...params),
      );
      results.push({name, dictionaryEntries, originalTextLength});
    } else throw new Error("Unknown upstream case " + name);
  }
  const elapsed = win.performance.now() - start;
  await IOUtils.writeJSON(PathUtils.join(EXPECTED_PROFILE, "translator.json"), results);
  const sample = corpus.tests.find((item) => item.func === "findTerms");
  const options = translatorOptions.createFindTermsOptions("Test Dictionary", corpus.optionsPresets, sample.options);
  const latencies = [];
  for (let i = 0; i < 40; i++) {
    const before = win.performance.now();
    await translator.findTerms(sample.mode, sample.text, options);
    latencies.push(win.performance.now() - before);
  }
  latencies.sort((a, b) => a - b);
  return {translatorMs: elapsed, warmLookupP95Ms: latencies[37]};
}

async function cyclePlugin(win) {
  const {AddonManager} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const addon = await AddonManager.getAddonByID("yomitan@ilyankin.github.io");
  const old = Zotero.Yomitan;
  // Filter out readers whose iframe window became dead (e.g. Zotero 9 auto-unloading an inactive tab).
  const readerDocs = getLiveReaders()
    .map((r) => getLiveReaderDocument(r))
    .filter(Boolean);
  const getStillLiveReaderDocs = () =>
    readerDocs.filter((doc) => {
      if (!isLiveDriverObject(doc)) return false;
      try {
        return Boolean(doc.defaultView && !doc.defaultView.closed);
      } catch {
        return false;
      }
    });
  const contexts = old._contexts;
  const popups = old._popupManager._popupWindows;
  const records = old._readerBridge._attachedReaderRecords;
  await addon.disable();
  await waitFor(() => !Zotero.Yomitan, 5000, 50, "plugin shutdown");
  // Zotero removes closed tab containers on a later event loop turn.
  await waitFor(
    () => !win.document.querySelector("#yomitan-settings-iframe, #yomitan-legal-iframe, #yomitan-diagnostics-iframe"),
    5000,
    50,
    "plugin tabs removed",
  );
  const stale = win.document.querySelector(
    "#yomitan-background-frame, #yomitan-popup-panel, #yomitan-action-popup-panel, #yomitan-settings-iframe, #yomitan-legal-iframe, #yomitan-diagnostics-iframe, #yomitan-tools-separator, #yomitan-settings-menu, #yomitan-lookup-menu, #yomitan-help-separator, #yomitan-diagnostics-menu",
  );
  if (stale || win.__yomitanOnTabSelect || win.__yomitanOnDeactivate || contexts.size || records.size || popups.size) {
    throw new Error("Leaked plugin state on disable: " + (stale?.id || "listeners or contexts"));
  }
  if (
    getStillLiveReaderDocs().some((doc) =>
      doc.querySelector(".yomitan-toolbar-button, .yomitan-selection-lookup-button"),
    )
  )
    throw new Error("Leaked reader button on disable");
  await addon.enable();
  await waitFor(
    () => Zotero.Yomitan && Zotero.Yomitan !== old && Zotero.Yomitan._backendReady,
    15000,
    50,
    "plugin re-enable",
  );
  if (win.document.querySelectorAll("#yomitan-background-frame").length !== 1 || !win.__yomitanOnDeactivate)
    throw new Error("Invalid host registration after re-enable");
  if (readerDocs.length) {
    const activeReaderDocs = getStillLiveReaderDocs();
    if (!activeReaderDocs.length) {
      throw new Error("All open readers unloaded before plugin re-enable verification");
    }
    await waitFor(
      () => Zotero.Yomitan._readerBridge._attachedReaderRecords.size >= activeReaderDocs.length,
      10000,
      50,
      "reattached readers",
    );
    try {
      await waitFor(
        () => activeReaderDocs.every((doc) => doc.querySelectorAll(".yomitan-toolbar-button").length === 1),
        5000,
        50,
        "one toolbar button per reader",
      );
    } catch (err) {
      const info = (Zotero.Reader._readers || []).map((r) => {
        const d = getLiveReaderDocument(r);
        return {
          type: isLiveDriverObject(r) ? r.type : "dead",
          buttons: d?.querySelectorAll?.(".yomitan-toolbar-button")?.length ?? -1,
          hasAppearance: Boolean(d?.getElementById?.("appearance")),
          customSections: d?.querySelectorAll?.(".custom-sections")?.length ?? -1,
          toolbars: d?.querySelectorAll?.(".toolbar")?.length ?? -1,
        };
      });
      throw new Error(err.message + " | readers=" + JSON.stringify(info), {cause: err});
    }
    activeReaderDocs[0].querySelector(".yomitan-toolbar-button").click();
    const restoredActionFrame = await waitFor(
      () => {
        const panel = win.document.getElementById("yomitan-action-popup-panel");
        const frame = panel?.querySelector("iframe");
        return panel?.state === "open" && frame?.contentDocument?.body?.dataset.loaded === "true" ? frame : null;
      },
      12000,
      50,
      "action popup opened from restored toolbar",
    );
    restoredActionFrame.contentDocument.querySelector(".action-open-settings").click();
    await waitFor(
      () =>
        win.document.getElementById("yomitan-settings-iframe")?.contentDocument?.documentElement?.dataset.loaded ===
        "true",
      12000,
      50,
      "settings reopened from restored toolbar",
    );

    // Switch back to an open EPUB/Snapshot reader tab and verify scanning + popup lookup work after live re-enable.
    const liveReader = getLiveReaders().find((r) => r.type === "epub" || r.type === "snapshot");
    const targetTabId =
      (liveReader && win.Zotero_Tabs?.getTabIDByItemID?.(liveReader.itemID)) ||
      liveReader?.tabID ||
      (win.Zotero_Tabs?._tabs || []).find((t) => t.type === "reader")?.id ||
      null;
    if (targetTabId && win.Zotero_Tabs?.select) {
      win.Zotero_Tabs.select(targetTabId);
    }
    const liveReaderTarget = await waitFor(
      () => {
        for (const r of getLiveReaders()) {
          for (const cw of Zotero.Yomitan._collectAllSubWindows(r._iframeWindow)) {
            try {
              const targetEl = cw?.document?.querySelector("#p1, #s1, #snap-s1");
              const handle = Zotero.Yomitan.getReaderHandle(cw);
              if (targetEl && handle) {
                const rCheck = targetEl.getBoundingClientRect();
                if (rCheck.width > 0 && rCheck.height > 0) return {win: cw, targetEl, handle};
              }
            } catch {}
          }
        }
        return null;
      },
      10000,
      80,
      "reattached reader handle after re-enable",
    );
    const range = liveReaderTarget.win.document.createRange();
    range.setStart(liveReaderTarget.targetEl.firstChild, 0);
    range.setEnd(liveReaderTarget.targetEl.firstChild, 1);
    const rect = range.getBoundingClientRect();
    liveReaderTarget.handle.scanAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
    await waitFor(
      () => getFirstHeadwordText(getPopupFrame(win.document)?.contentDocument) === "打ち込む",
      10000,
      80,
      "reader lookup after live re-enable",
    );
    if (liveReaderTarget.win.document.querySelectorAll("#yomitan-zotero-highlight-layer").length !== 1) {
      throw new Error("Duplicate highlight layers after live re-enable");
    }
    Zotero.Yomitan.hidePopupForWindow(win);
  }
  return true;
}

// Zotero 11 opens a reader-only main window instead of a separate reader window.
async function testReaderInSecondWindow(mainWin) {
  const item = await Zotero.Attachments.importFromFile({
    file: FIXTURE_EPUB,
    libraryID: Zotero.Libraries.userLibraryID,
  });
  const reader = await Zotero.Reader.open(item.id, undefined, {openInWindow: true});
  await reader._initPromise;
  const win = await waitFor(
    () => Zotero.getMainWindows().find((w) => w !== mainWin && w.Zotero_Tabs?.selectedID === reader.tabID),
    15000,
    80,
    "reader tab in its own main window",
  );
  try {
    const {handle, rect} = await waitFor(
      () => {
        for (const frame of Zotero.Yomitan._collectAllSubWindows(reader._iframeWindow)) {
          const start = frame.document?.getElementById("p1")?.firstChild;
          const handle = Zotero.Yomitan.getReaderHandle(frame);
          if (!start || !handle) continue;
          const range = frame.document.createRange();
          range.setStart(start, 0);
          range.setEnd(start, 1);
          const rect = range.getBoundingClientRect();
          if (rect.width && rect.height) return {handle, rect};
        }
        return null;
      },
      15000,
      80,
      "automatic scanner attachment in second main window",
    );
    handle.scanAt(rect.left + rect.width / 2, rect.top + rect.height / 2);
    await waitFor(
      () => getFirstHeadwordText(getPopupFrame(win.document)?.contentDocument) === "打ち込む",
      10000,
      80,
      "lookup in second main window",
    );
    if (Zotero.Yomitan._resolveHostWindowForPopupFrame(getPopupFrame(win.document).contentWindow) !== win) {
      throw new Error("Reader popup belongs to the wrong main window");
    }
    return true;
  } finally {
    win.close();
  }
}

async function exercise() {
  for (const api of [
    "Reader.registerEventListener",
    "Reader.unregisterEventListener",
    "Reader.open",
    "Items.get",
    "HTTP.request",
    "Notifier.registerObserver",
    "Notifier.unregisterObserver",
    "getMainWindow",
    "getMainWindows",
  ]) {
    if (typeof api.split(".").reduce((object, key) => object?.[key], Zotero) !== "function")
      throw new Error("Unavailable API: Zotero." + api);
  }
  const phase = (await IOUtils.readUTF8(PathUtils.join(EXPECTED_PROFILE, "phase.txt"))).trim();
  const mainWin = Zotero.getMainWindow();
  const doc = mainWin.document;

  const findToolsSettingsItem = () => {
    const rootPopup = doc.querySelector('#menu_ToolsPopup [data-l10n-id="yomitan-menu-root"] > menupopup');
    if (rootPopup && !rootPopup.querySelector('[data-l10n-id="yomitan-menu-settings"]')) {
      rootPopup.dispatchEvent(new mainWin.Event("popupshowing", {bubbles: true}));
    }
    return (
      doc.getElementById("yomitan-settings-menu") ||
      doc.querySelector('#menu_ToolsPopup [data-l10n-id="yomitan-menu-settings"]')
    );
  };

  await waitFor(() => Zotero.Yomitan, 15000, 50, "Zotero.Yomitan host");
  await waitFor(() => Zotero.Yomitan._backendReady, 20000, 80, "Yomitan backend ready");
  if (phase === "recovery") {
    const settings = await Zotero.Yomitan.storageLocal.getAll();
    await Zotero.Yomitan.storageLocal.set({afterRecovery: true});
    await finish({
      version: Zotero.version,
      pid: Services.appinfo.processID,
      recovered: settings.testPersistence === "日本語",
    });
    return;
  }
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
    const local = await Zotero.Yomitan.storageLocal.getAll();
    const session = Zotero.Yomitan.storageSession.getAll();
    const persistedSettings = local.testPersistence === "日本語" && !("testPersistence" in session);
    // Force a second successful write so the previous snapshot is a real IOUtils backup.
    await Zotero.Yomitan.storageLocal.set({backupProbe: true});
    if (TEST_ONLY === "storage") {
      await finish({
        persistedSettings,
        version: Zotero.version,
        pid: Services.appinfo.processID,
        persistedDictionaryCount: dicts.length,
        persistedLookupTerm,
      });
      return;
    }
    const timings = await verifyTranslator(backend, mainWin);
    await runPopupLeakCheck(mainWin, doc);
    const lifecycle = await cyclePlugin(mainWin);
    const reloadedDictionaries = await Zotero.Yomitan._backend._dictionaryDatabase.getDictionaryInfo();
    const secondWindowLookup = parseInt(Zotero.version, 10) >= 11 ? await testReaderInSecondWindow(mainWin) : null;
    await finish({
      secondWindowLookup,
      ...timings,
      lifecycle,
      persistedSettings,
      reloadedTitles: reloadedDictionaries.map((d) => d.title),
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
    Zotero.Yomitan.prefPaneID || registeredPanes.some((p) => p?.pluginID === "yomitan@ilyankin.github.io"),
  );
  await Zotero.Yomitan.lookupTextInPopup(mainWin, "打ち込む", {left: 10, top: 10, right: 50, bottom: 30});
  const hint = await waitFor(
    () => doc.querySelector('[data-yomitan-lookup-hint="yomitan-hint-no-dictionaries"]'),
    5000,
    80,
    "first lookup without dictionaries",
  );
  Zotero.Yomitan.hidePopupForWindow(mainWin);
  hint.querySelector("button").click();
  await waitFor(() => doc.getElementById("yomitan-settings-iframe"), 10000, 80, "dictionary setup action");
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
  await waitFor(
    () => settingsWin.document.querySelector(".status-footer-container[hidden]:not(.hidden-animating)"),
    5000,
    50,
    "import status clear",
  );

  if (TEST_ONLY === "parity") {
    const templateRendererReady = await runTemplateParity(settingsWin);
    const timings = await verifyTranslator(Zotero.Yomitan._backend, mainWin);
    await finish({
      version: Zotero.version,
      pid: Services.appinfo.processID,
      importedTitle,
      dictionaryCountInUi,
      templateRendererReady,
      ...timings,
    });
    return;
  }
  if (TEST_ONLY === "performance") {
    const timings = await verifyTranslator(Zotero.Yomitan._backend, mainWin);
    const popupLeakFree = await runPopupLeakCheck(mainWin, doc);
    await finish({
      version: Zotero.version,
      pid: Services.appinfo.processID,
      popupLeakFree,
      ...timings,
    });
    return;
  }
  if (TEST_ONLY === "storage") {
    await Zotero.Yomitan.storageLocal.set({testPersistence: "日本語"});
    Zotero.Yomitan.storageSession.set({testPersistence: true});
    await finish({
      version: Zotero.version,
      pid: Services.appinfo.processID,
      importedTitle,
      dictionaryCountInUi,
    });
    return;
  }
  if (TEST_ONLY === "lifecycle") {
    await openAttachmentReader(mainWin, FIXTURE_EPUB);
    const tabUnloadReattach = await testTabUnloadReattach(mainWin, doc);
    const readerLifecycle = await cyclePlugin(mainWin);
    await finish({
      version: Zotero.version,
      pid: Services.appinfo.processID,
      tabUnloadReattach,
      readerLifecycle,
    });
    return;
  }
  if (TEST_ONLY === "anki") {
    const settingsController = settingsWin.__yomitanSettings.settingsController;
    const fullOptions = JSON.parse(JSON.stringify(await settingsController.getOptionsFull()));
    const profileOpts = fullOptions.profiles[0].options;
    profileOpts.general.customPopupCss = ":root { --yomitan-test-profile: applied; }";
    const dictionary = profileOpts.dictionaries.find((d) => d.name === "Test Dictionary");
    dictionary.styles = (dictionary.styles || "") + "\n.definition-item-inner { --yomitan-test-dictionary: applied; }";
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
    const epubRes = await testEpub(mainWin, doc);
    const ankiContract = await runAnkiContract(Zotero.Yomitan._backend);
    await finish({
      version: Zotero.version,
      pid: Services.appinfo.processID,
      ...epubRes,
      ...ankiContract,
    });
    return;
  }

  await screenshotWindow(doc, settingsWin, "settings.png");

  // The settings column stays centred in a wide window, unless the popup preview needs the room.
  // The frame is widened directly because CI's virtual screen is narrower than this.
  const settingsFrame = doc.getElementById("yomitan-settings-iframe");
  const frameMinWidth = settingsFrame.style.minWidth;
  settingsFrame.style.minWidth = "1600px";
  await waitFor(() => settingsWin.innerWidth >= 1600, 5000, 50, "wide settings frame");
  const columnBox = settingsWin.document.querySelector(".content-center").getBoundingClientRect();
  const viewWidth = settingsWin.document.querySelector(".content").clientWidth;
  const expectedLeft = Math.max(200, Math.min((viewWidth - columnBox.width) / 2, viewWidth - columnBox.width - 400));
  if (Math.abs(columnBox.left - expectedLeft) > 2) {
    throw new Error(`Settings column starts at ${columnBox.left}, expected ${expectedLeft} in ${viewWidth}px`);
  }
  settingsFrame.style.minWidth = frameMinWidth;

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

  // Verify full Anki template rendering pipeline + differential parity corpus through live template-renderer.html.
  const templateRendererReady = await runTemplateParity(settingsWin);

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
  profileOpts.general.customPopupCss = ":root { --yomitan-test-profile: applied; }";
  const dictionary = profileOpts.dictionaries.find((d) => d.name === "Test Dictionary");
  dictionary.styles = (dictionary.styles || "") + "\n.definition-item-inner { --yomitan-test-dictionary: applied; }";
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

  // Verify automatic scanner reattachment after Zotero unloads and reloads an EPUB tab.
  const tabUnloadReattach = await testTabUnloadReattach(mainWin, doc);

  // Disable Anki again so Phase 2 persistence test stays independent of the mock server.
  profileOpts.anki.enable = false;
  await settingsController.setAllSettings(fullOptions);

  // Test PDF Shift+Hover, Highlight, and Selected text lookup.
  const pdfRes = await testPdf(mainWin, doc);

  // Test Japanese vertical-rl EPUB (<ruby>, split <span>, dynamic font size), rotated/empty PDF, and HTML Snapshot.
  const verticalEpubRes = await testVerticalEpub(mainWin, doc);
  const pdfEdgeRes = await testPdfEdgeCases(mainWin, doc);
  const snapshotRes = await testSnapshot(mainWin, doc);

  // Verify Anki screenshot capture adapter works on the active Zotero reader.
  const screenshotDataUrl = await Zotero.Yomitan.captureScreenshot("png", 90);
  const screenshotCaptured =
    typeof screenshotDataUrl === "string" &&
    screenshotDataUrl.startsWith("data:image/png;base64,") &&
    screenshotDataUrl.length > 200;

  // Verify Yomitan Diagnostics tab loads, captures sanitized errors, reports dictionaries/readers/APIs, and never leaks secrets.
  Zotero.Yomitan.recordError(
    "selftest",
    new Error("Probe error at file:///C:/Users/alice/secret.pdf?apiKey=secret-test-key"),
  );
  Zotero.Yomitan.openDiagnostics();
  const diagWin = await waitFor(
    () => {
      const frame = doc.getElementById("yomitan-diagnostics-iframe");
      const fw = frame?.contentWindow;
      if (fw?.document?.documentElement?.dataset?.error) {
        throw new Error("Diagnostics error: " + fw.document.documentElement.dataset.error);
      }
      return fw?.document?.documentElement?.dataset?.loaded === "true" ? fw : null;
    },
    15000,
    80,
    "Yomitan diagnostics tab load",
  );
  const diagnosticsMarkdown = diagWin.__yomitanDiagnostics.getMarkdown();
  const diagnosticsReport = diagWin.__yomitanDiagnostics.getLastReport();
  const diagnosticsLoaded = Boolean(
    diagnosticsReport?.backend?.ready &&
    diagnosticsReport.backend.dictionaryDbReady &&
    diagnosticsReport.backend.searchPipeline?.status === "ok" &&
    diagnosticsReport.backend.templateRenderer?.status === "ok" &&
    typeof diagnosticsReport.audio?.enabled === "boolean" &&
    (diagnosticsReport.css?.scopingMode === "native-nesting" ||
      diagnosticsReport.css?.scopingMode === "legacy-fallback") &&
    diagnosticsReport.environment?.geckoVersion &&
    diagnosticsReport.environment?.upstreamRevision &&
    typeof diagnosticsReport.environment?.debugLoggingEnabled === "boolean" &&
    Array.isArray(diagnosticsReport.debugLines) &&
    diagnosticsReport.settings &&
    diagnosticsReport.extensions.some((ext) => ext.id === "driver@zotero.local") &&
    diagnosticsReport.dictionaries.some((d) => d.title === "Test Dictionary") &&
    diagnosticsReport.readers.length > 0 &&
    diagnosticsReport.recentErrors.length === 0 &&
    diagnosticsReport.debugLines.length === 0 &&
    diagWin.document.getElementById("diag-save-btn") &&
    diagWin.document.getElementById("diag-issue-btn") &&
    diagWin.document.getElementById("diag-audio-css")?.textContent?.includes("CSS") &&
    diagWin.document.getElementById("diag-extensions")?.textContent?.includes("driver@zotero.local") &&
    diagWin.document.getElementById("diag-details")?.checked === false &&
    diagnosticsMarkdown.includes("Yomitan for Zotero — Diagnostics Report") &&
    diagnosticsMarkdown.includes("#### Audio & CSS") &&
    diagnosticsMarkdown.includes("<details><summary>Other Active Zotero Extensions") &&
    diagnosticsMarkdown.includes("<details><summary>Scanning &amp; Popup Settings</summary>") &&
    !diagnosticsMarkdown.includes("<details><summary>Recent Zotero Debug Lines") &&
    !diagnosticsMarkdown.includes("alice") &&
    !diagnosticsMarkdown.includes("secret-test-key"),
  );
  // Clicking the report moves focus there, so Select All covers the report rather than the whole page.
  const reportEl = diagWin.document.getElementById("diag-markdown");
  reportEl.scrollIntoView({block: "start"});
  await sleep(100);
  const reportRect = reportEl.getBoundingClientRect();
  for (const type of ["mousedown", "mouseup"]) {
    const [x, y] = [reportRect.left + 40, reportRect.top + 40];
    // Gecko 144 moved synthetic mouse events from windowUtils to the window.
    if (diagWin.synthesizeMouseEvent) diagWin.synthesizeMouseEvent(type, x, y, {button: 0, clickCount: 1});
    else diagWin.windowUtils.sendMouseEvent(type, x, y, 0, 1, 0);
  }
  const tip = Components.classes["@mozilla.org/text-input-processor;1"].createInstance(
    Components.interfaces.nsITextInputProcessor,
  );
  if (!tip.beginInputTransactionForTests(diagWin)) throw new Error("Cannot send keys to the diagnostics tab");
  const isMac = Zotero.isMac;
  const modifier = new diagWin.KeyboardEvent("", {
    key: isMac ? "Meta" : "Control",
    code: isMac ? "MetaLeft" : "ControlLeft",
  });
  const keyA = new diagWin.KeyboardEvent("", {key: "a", code: "KeyA", keyCode: diagWin.KeyboardEvent.DOM_VK_A});
  tip.keydown(modifier);
  tip.keydown(keyA);
  tip.keyup(keyA);
  tip.keyup(modifier);
  await sleep(100);
  const selected = diagWin.getSelection().toString().trim();
  if (selected !== diagnosticsMarkdown.trim()) {
    throw new Error(`Select All after clicking the report selected ${selected.length} chars: ${selected.slice(0, 80)}`);
  }
  diagWin.getSelection().removeAllRanges();
  for (const id of ["diag-markdown", "diag-apis"]) {
    if (!diagWin.document.querySelector(`#${id} .diag-good`)) throw new Error("No highlighted status in " + id);
  }
  const detailsCheckbox = diagWin.document.getElementById("diag-details");
  const privateValues = ["alice", "secret.pdf", "secret-test-key", "Test Dictionary", "driver@zotero.local"];
  const isPrivate = (markdown) => privateValues.every((value) => !markdown.includes(value));
  if (diagnosticsMarkdown.includes("selftest") || !isPrivate(diagnosticsMarkdown)) {
    throw new Error("Default diagnostics exposed private details");
  }
  detailsCheckbox.click();
  const detailedMarkdown = await waitFor(
    () => {
      const markdown = diagWin.__yomitanDiagnostics.getMarkdown();
      return markdown.includes("selftest") ? markdown : null;
    },
    15000,
    80,
    "Diagnostics opt-in report",
  );
  if (!isPrivate(detailedMarkdown)) throw new Error("Detailed diagnostics exposed private metadata");
  detailsCheckbox.click();
  if (
    diagWin.__yomitanDiagnostics.getMarkdown() !== "" ||
    diagWin.document.getElementById("diag-markdown").textContent !== ""
  ) {
    throw new Error("Diagnostics retained stale opt-in Markdown");
  }
  const summaryMarkdown = await waitFor(
    () => diagWin.__yomitanDiagnostics.getMarkdown(),
    15000,
    80,
    "Diagnostics opt-out report",
  );
  if (summaryMarkdown.includes("selftest") || !isPrivate(summaryMarkdown)) {
    throw new Error("Diagnostics opt-out exposed private details");
  }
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
  const {ankiVersion, ankiDecks, ankiNoteId, ankiRedirectStatus} = await runAnkiContract(backend);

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
  if (typeof imgStream.setByteStringData === "function") {
    imgStream.setByteStringData(pngRaw);
  } else {
    imgStream.setData(pngRaw, pngRaw.length);
  }
  const imgTrans = Components.classes["@mozilla.org/widget/transferable;1"].createInstance(
    Components.interfaces.nsITransferable,
  );
  imgTrans.init(null);
  imgTrans.addDataFlavor("image/png");
  imgTrans.setTransferData("image/png", imgStream);
  const decodedClipboardImage = Zotero.Yomitan._extractClipboardImageFromTransferable(imgTrans);

  await Zotero.Yomitan.storageLocal.set({testPersistence: "日本語"});
  Zotero.Yomitan.storageSession.set({testPersistence: true});

  // Verify native Zotero PreferencePane renders Fluent translations and live-toggles reader toolbar.
  Zotero.Utilities.Internal.openPreferences(Zotero.Yomitan.prefPaneID);
  const prefWin = await waitFor(
    () => {
      const enumerator = Services.wm.getEnumerator(null);
      while (enumerator.hasMoreElements()) {
        const w = enumerator.getNext();
        if (!w.closed && w.document?.getElementById?.("yomitan-prefpane")) return w;
      }
      return null;
    },
    10000,
    80,
    "Yomitan preference pane window",
  );
  const prefDoc = prefWin.document;
  const openSettingsBtn = await waitFor(
    () => {
      const btn = prefDoc.getElementById("yomitan-prefs-open-settings-btn");
      const label = btn?.getAttribute("label") || btn?.label || "";
      return label.trim() ? btn : null;
    },
    5000,
    50,
    "PreferencePane Fluent translation",
  );
  const toolbarCheckbox = await waitFor(
    () => {
      const cb = prefDoc.getElementById("yomitan-prefs-show-toolbar-btn");
      const label = cb?.getAttribute("label") || cb?.label || "";
      return cb && label.trim() && cb.checked === true ? cb : null;
    },
    5000,
    50,
    "PreferencePane toolbar checkbox",
  );
  const versionEl = await waitFor(
    () => {
      const el = prefDoc.getElementById("yomitan-prefs-version");
      return el?.textContent?.includes(Zotero.Yomitan.pluginVersion) ? el : null;
    },
    5000,
    50,
    "PreferencePane version text",
  );
  const statusEl = await waitFor(
    () => {
      const el = prefDoc.getElementById("yomitan-prefs-status");
      const text = el?.textContent?.trim() || "";
      return text && !/Checking Yomitan status|Проверка состояния/i.test(text) ? el : null;
    },
    5000,
    50,
    "PreferencePane status summary",
  );
  const openReadersWithToolbar = () =>
    (Zotero.Reader._readers || []).filter((r) => r?._iframeWindow?.document?.querySelector(".yomitan-toolbar-button"));
  const hadToolbarBeforeToggle = openReadersWithToolbar().length > 0;
  toolbarCheckbox.click();
  await waitFor(
    () =>
      Zotero.Prefs.get("extensions.yomitan.showToolbarButton", true) === false && openReadersWithToolbar().length === 0,
    5000,
    50,
    "hide reader toolbar via PreferencePane",
  );
  toolbarCheckbox.click();
  await waitFor(
    () =>
      Zotero.Prefs.get("extensions.yomitan.showToolbarButton", true) === true &&
      (!hadToolbarBeforeToggle || openReadersWithToolbar().length > 0),
    5000,
    50,
    "restore reader toolbar via PreferencePane",
  );
  const prefPaneCheck = {
    translated: Boolean((openSettingsBtn.getAttribute("label") || openSettingsBtn.label || "").trim()),
    versionText: versionEl.textContent.trim(),
    statusText: statusEl.textContent.trim(),
    toolbarToggled: hadToolbarBeforeToggle,
  };

  // Close any open Settings tab so "Manage Dictionaries..." exercises cold-open + modal auto-open.
  if (
    mainWin.Zotero_Tabs?._tabs?.some((t) => t.id === "yomitan-settings-tab") ||
    mainWin.Zotero_Tabs?.getTabInfo?.("yomitan-settings-tab")?.id === "yomitan-settings-tab"
  ) {
    try {
      mainWin.Zotero_Tabs.close("yomitan-settings-tab");
    } catch {}
    await waitFor(() => !mainWin.document.getElementById("yomitan-settings-iframe"), 5000, 50, "close settings tab");
  }

  const manageDictsBtn = prefDoc.getElementById("yomitan-prefs-open-dicts-btn");
  if (!manageDictsBtn) throw new Error("Missing Manage Dictionaries button in PreferencePane");
  manageDictsBtn.doCommand ? manageDictsBtn.doCommand() : manageDictsBtn.click();
  const settingsFrameForDicts = await waitFor(
    () => {
      const f = mainWin.document.getElementById("yomitan-settings-iframe");
      const doc2 = f?.contentDocument;
      return doc2?.documentElement?.dataset.loaded === "true" && doc2.getElementById("dictionaries-modal") ? f : null;
    },
    12000,
    50,
    "settings loaded from Manage Dictionaries",
  );
  const dictsModal = await waitFor(
    () => {
      const modal = settingsFrameForDicts.contentDocument.getElementById("dictionaries-modal");
      return modal && !modal.hidden ? modal : null;
    },
    5000,
    50,
    "dictionaries modal opened from Manage Dictionaries",
  );
  const manageDictsOpenedModal =
    settingsFrameForDicts.contentWindow.location.hash === "#dictionaries" && !dictsModal.hidden;
  settingsFrameForDicts.contentWindow.__yomitanSettings?.modalController
    ?.getModal?.("dictionaries")
    ?.setVisible?.(false);
  await waitFor(() => dictsModal.hidden === true, 3000, 50, "close dictionaries modal");
  Zotero.Yomitan.openSettings("#dictionaries");
  await waitFor(() => dictsModal.hidden === false, 5000, 50, "reopen dictionaries modal on same hash");
  const manageDictsReopenedSameHash = !dictsModal.hidden;
  settingsFrameForDicts.contentWindow.__yomitanSettings?.modalController
    ?.getModal?.("dictionaries")
    ?.setVisible?.(false);

  // Inspect popup preview frame inside settings.
  const previewFrame = settingsFrameForDicts.contentDocument.getElementById("popup-preview-frame");
  await waitFor(
    () => {
      const d = previewFrame?.contentDocument;
      return d?.documentElement?.dataset?.loaded === "true" || d?.documentElement?.dataset?.error ? true : false;
    },
    8000,
    50,
    "popup preview frame loaded or errored",
  ).catch(() => {});
  const previewDoc = previewFrame?.contentDocument;
  const previewInstance = previewFrame?.contentWindow?.__yomitanPopupPreview;
  await waitFor(
    () => previewInstance?._frontend?.popup?.isVisibleSync?.() === true,
    8000,
    50,
    "popup preview popup visible",
  ).catch(() => {});
  const previewPopup = previewInstance?._frontend?.popup;
  const previewPopupFrame = previewPopup?._frame;
  const previewContainer = previewPopup?._container;
  let lastShowError = null;
  try {
    await previewInstance?._frontend?._lastShowPromise;
  } catch (e) {
    lastShowError = String(e) + (e?.stack ? "\n" + e.stack : "");
  }
  const popupPreviewCheck = {
    frameSrc: previewFrame?.getAttribute("src") || null,
    href: previewFrame?.contentWindow?.location?.href || null,
    loaded: previewDoc?.documentElement?.dataset?.loaded || null,
    error: previewDoc?.documentElement?.dataset?.error || null,
    exampleText: previewDoc?.getElementById("example-text")?.textContent || null,
    placeholderVisible: Boolean(
      previewDoc?.querySelector(".placeholder-info")?.classList?.contains("placeholder-info-visible"),
    ),
    popupVisible: Boolean(previewPopup?.isVisibleSync?.()),
    frameConnected: previewPopup?._frameConnected ?? null,
    lastShowError,
    containerRect: previewContainer ? previewContainer.getBoundingClientRect().toJSON() : null,
    innerFrameRect: previewPopupFrame ? previewPopupFrame.getBoundingClientRect().toJSON() : null,
    innerEntryCount: previewPopupFrame?.contentDocument?.querySelectorAll(".entry")?.length ?? 0,
  };
  try {
    if (!prefWin.closed) prefWin.close();
  } catch {}

  // Test reader toolbar Action Popup (toggle enable, switch profile, open settings).
  const toolbarReader = getLiveReaders().find((r) =>
    r?._iframeWindow?.document?.querySelector(".yomitan-toolbar-button"),
  );
  if (!toolbarReader) throw new Error("Expected an open reader with Yomitan toolbar button");
  const readerTabId =
    mainWin.Zotero_Tabs?.getTabIDByItemID?.(toolbarReader.itemID) ||
    toolbarReader.tabID ||
    mainWin.Zotero_Tabs?._tabs?.find((t) => t.type === "reader")?.id;
  if (readerTabId) mainWin.Zotero_Tabs?.select?.(readerTabId);
  const toolbarBtn = toolbarReader._iframeWindow.document.querySelector(".yomitan-toolbar-button");
  toolbarBtn.click();
  const actionFrame = await waitFor(
    () => {
      const panel = mainWin.document.getElementById("yomitan-action-popup-panel");
      const frame = panel?.querySelector("iframe");
      return panel?.state === "open" && frame?.contentDocument?.body?.dataset.loaded === "true" ? frame : null;
    },
    10000,
    50,
    "action popup opened from toolbar",
  );
  const actionDoc = actionFrame.contentDocument;
  const actionPopupOpened = true;
  const actionPopupLayout = {
    profileVisible: !actionDoc.querySelector(".action-select-profile")?.hidden,
    searchVisible: !actionDoc.querySelector(".action-open-search")?.hidden,
    scrollHeight: actionDoc.documentElement.scrollHeight,
    clientHeight: actionFrame.clientHeight,
    toggleTop: actionDoc.querySelector(".toggle")?.getBoundingClientRect()?.top ?? -1,
  };
  const actionPopupLayoutOk =
    actionPopupLayout.profileVisible &&
    actionPopupLayout.searchVisible &&
    actionPopupLayout.scrollHeight <= actionPopupLayout.clientHeight + 2 &&
    actionPopupLayout.toggleTop >= 0;
  const enableToggle = actionDoc.querySelector(".enable-search");
  if (!enableToggle || !enableToggle.checked) throw new Error("Expected action popup toggle to start checked");
  enableToggle.click();
  await waitFor(
    () => Zotero.Yomitan.getProfileOptionsSync("reader")?.general?.enable === false,
    5000,
    50,
    "disable scanning from action popup",
  );
  enableToggle.click();
  await waitFor(
    () => Zotero.Yomitan.getProfileOptionsSync("reader")?.general?.enable === true,
    5000,
    50,
    "enable scanning from action popup",
  );
  const actionPopupToggledEnable = true;

  // Test profile switching in action popup by temporarily adding a second profile.
  const actionApi = actionFrame.contentWindow.__yomitanActionPopup.api;
  const beforeOptions = await actionApi.optionsGetFull();
  const origProfiles = structuredClone(beforeOptions.profiles);
  const origProfileCurrent = beforeOptions.profileCurrent;
  await actionApi.modifySettings(
    [
      {
        action: "splice",
        path: "profiles",
        start: origProfiles.length,
        deleteCount: 0,
        items: [{name: "Second Profile", options: structuredClone(origProfiles[0].options), conditionGroups: []}],
        scope: "global",
        optionsContext: null,
      },
    ],
    "test",
  );
  await actionFrame.contentWindow.__yomitanActionPopup.refresh();
  const profileSelect = await waitFor(
    () => {
      const container = actionDoc.querySelector(".action-select-profile");
      const sel = actionDoc.getElementById("profile-select");
      return container && !container.hidden && sel && sel.options.length >= 2 ? sel : null;
    },
    5000,
    50,
    "profile selector visible in action popup",
  );
  await pickFromPanelSelect(
    mainWin.document.getElementById("yomitan-action-popup-panel"),
    actionFrame.contentWindow,
    profileSelect,
    1,
  );
  await waitFor(
    async () => (await actionApi.optionsGetFull()).profileCurrent === 1,
    5000,
    50,
    "switch profile from action popup",
  );
  const actionPopupSwitchedProfile = true;
  await actionApi.modifySettings(
    [
      {action: "set", path: "profileCurrent", value: origProfileCurrent, scope: "global", optionsContext: null},
      {action: "set", path: "profiles", value: origProfiles, scope: "global", optionsContext: null},
    ],
    "test",
  );

  actionDoc.querySelector(".action-open-search").click();
  const searchFrame = await waitFor(
    () => {
      const f = mainWin.document.getElementById("yomitan-search-iframe");
      const d = f?.contentDocument;
      return d?.documentElement?.dataset?.loaded === "true" ? f : null;
    },
    12000,
    50,
    "search tab loaded from action popup",
  );
  const searchDoc = searchFrame.contentDocument;
  const searchBox = searchDoc.getElementById("search-textbox");
  searchBox.value = "打ち込む";
  searchBox.dispatchEvent(new searchFrame.contentWindow.Event("input", {bubbles: true}));
  searchDoc.getElementById("search-button").click();
  const searchEntryCount = await waitFor(
    () => {
      const count = searchDoc.querySelectorAll("#dictionary-entries .entry").length;
      return count > 0 ? count : null;
    },
    10000,
    50,
    "search results rendered in search tab",
  );
  const searchTabCheck = {
    loaded: searchDoc.documentElement.dataset.loaded || null,
    error: searchDoc.documentElement.dataset.error || null,
    entryCount: searchEntryCount,
  };

  toolbarBtn.click();
  const actionFrameForInfo = await waitFor(
    () => {
      const panel = mainWin.document.getElementById("yomitan-action-popup-panel");
      const frame = panel?.querySelector("iframe");
      return panel?.state === "open" && frame?.contentDocument?.body?.dataset.loaded === "true" ? frame : null;
    },
    10000,
    50,
    "action popup reopened for info",
  );
  actionFrameForInfo.contentDocument.querySelector(".action-open-info").click();
  const infoFrame = await waitFor(
    () => {
      const f = mainWin.document.getElementById("yomitan-info-iframe");
      const data = f?.contentDocument?.documentElement?.dataset;
      return data?.loaded === "true" || data?.error ? f : null;
    },
    12000,
    50,
    "info tab loaded from action popup",
  );
  const infoDoc = infoFrame.contentDocument;
  const infoTabCheck = {
    loaded: infoDoc.documentElement.dataset.loaded || null,
    error: infoDoc.documentElement.dataset.error || null,
    version: infoDoc.querySelector("#version")?.textContent || "",
  };

  const toolsMenu = mainWin.document.getElementById("menu_ToolsPopup");
  // The submenu cannot be opened reliably on macOS, so fire its lifecycle events directly.
  const searchMenuVisible = (enabled) => {
    Zotero.Prefs.set("extensions.yomitan.showSearchMenu", enabled, true);
    const fire = (popup, type) => popup.dispatchEvent(new mainWin.Event(type));
    const find = (id) => toolsMenu.querySelector(`[data-l10n-id="${id}"]`);
    fire(toolsMenu, "popupshowing");
    const subPopup = find("yomitan-menu-root").querySelector("menupopup");
    fire(subPopup, "popupshowing");
    const item = find("yomitan-menu-search");
    const state = {search: Boolean(item) && !item.hidden, info: Boolean(find("yomitan-menu-info"))};
    fire(subPopup, "popuphidden");
    fire(toolsMenu, "popuphidden");
    return state;
  };
  const searchMenuCheck = {disabled: searchMenuVisible(false), enabled: searchMenuVisible(true)};

  toolbarBtn.click();
  const actionFrameForSettings = await waitFor(
    () => {
      const panel = mainWin.document.getElementById("yomitan-action-popup-panel");
      const frame = panel?.querySelector("iframe");
      return panel?.state === "open" && frame?.contentDocument?.body?.dataset.loaded === "true" ? frame : null;
    },
    10000,
    50,
    "action popup reopened for settings",
  );
  const actionPanel = mainWin.document.getElementById("yomitan-action-popup-panel");
  mainWin.document.documentElement.dispatchEvent(
    new mainWin.PointerEvent("pointerdown", {bubbles: true, screenX: 1, screenY: 1}),
  );
  let actionPopupClosedOutside = true;
  try {
    await waitFor(() => actionPanel.state === "closed", 3000, 50, "outside click");
  } catch {
    actionPopupClosedOutside = false;
  }
  if (!actionPopupClosedOutside) Zotero.Yomitan._actionPopupManager.hideForWindow(mainWin);
  await waitFor(() => actionPanel.state === "closed", 5000, 50, "action popup closed before reopening");
  toolbarBtn.click();
  await waitFor(() => actionPanel.state === "open", 5000, 50, "action popup open again for settings");
  actionFrameForSettings.contentDocument.querySelector(".action-open-settings").click();
  await waitFor(
    () => mainWin.document.getElementById("yomitan-action-popup-panel")?.state === "closed",
    5000,
    50,
    "action popup closed after clicking settings",
  );
  const actionPopupOpenedSettings =
    mainWin.Zotero_Tabs?._tabs?.some((t) => t.id === "yomitan-settings-tab") ||
    mainWin.Zotero_Tabs?.getTabInfo?.("yomitan-settings-tab")?.id === "yomitan-settings-tab";

  const readerLifecycle = await cyclePlugin(mainWin);
  await finish({
    readerLifecycle,
    tabUnloadReattach,
    manageDictsOpenedModal,
    manageDictsReopenedSameHash,
    actionPopupOpened,
    actionPopupLayout,
    actionPopupLayoutOk,
    actionPopupToggledEnable,
    actionPopupSwitchedProfile,
    actionPopupOpenedSettings,
    actionPopupClosedOutside,
    searchTabCheck,
    infoTabCheck,
    searchMenuCheck,
    version: Zotero.version,
    pid: Services.appinfo.processID,
    settingsLoaded: true,
    toolsMenuLabel,
    prefPaneRegistered,
    prefPaneCheck,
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
    diagnosticsLoaded,
    screenshotCaptured,
    contextMenuEnabledDefault,
    popupPreviewCheck,
    ...epubRes,
    ...pdfRes,
    ...verticalEpubRes,
    ...pdfEdgeRes,
    ...snapshotRes,
  });
}

async function finish(result) {
  await IOUtils.writeJSON(PathUtils.join(EXPECTED_PROFILE, "result.json"), result);
  Services.startup.quit(Components.interfaces.nsIAppStartup.eAttemptQuit);
}
