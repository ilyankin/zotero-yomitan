import {getTopChromeWindow, isDeadObject, isWindowAlive} from "../host/platform.js";

// Compatibility adapter isolating Zotero 7-10 internal Reader properties
// (_readers, _window, _iframeWindow, _internalReader, _primaryView, _lastView, _initPromise, _state).

function defaultZotero() {
  return typeof Zotero !== "undefined" ? Zotero : null;
}

export function getOpenReaders(zotero = defaultZotero()) {
  const readers = zotero?.Reader?._readers;
  return Array.isArray(readers) ? readers : [];
}

function getReaderByTabID(tabId, zotero = defaultZotero()) {
  if (!tabId) return null;
  return zotero?.Reader?.getByTabID?.(tabId) || null;
}

export function getReaderRootWindow(reader) {
  if (!reader || isDeadObject(reader)) return null;
  const win = reader._iframeWindow;
  return isWindowAlive(win) ? win : null;
}

export function getReaderHostWindow(reader, fallbackDoc = null, zotero = defaultZotero()) {
  if (!reader || isDeadObject(reader)) {
    return fallbackDoc ? getTopChromeWindow(fallbackDoc, zotero) : null;
  }
  return getTopChromeWindow(reader._window || fallbackDoc || reader._iframeWindow, zotero);
}

export function getReaderCandidateWindows(reader) {
  if (!reader || isDeadObject(reader)) return [];
  const rootWin = getReaderRootWindow(reader);
  if (!rootWin) return [];

  const candidateWins = [rootWin];
  try {
    const primaryWin = !isDeadObject(reader._internalReader)
      ? reader._internalReader?._primaryView?._iframeWindow
      : null;
    if (isWindowAlive(primaryWin) && !candidateWins.includes(primaryWin)) {
      candidateWins.push(primaryWin);
    }
  } catch {}
  try {
    const lastViewWin = !isDeadObject(reader._lastView) ? reader._lastView?._iframeWindow : null;
    if (isWindowAlive(lastViewWin) && !candidateWins.includes(lastViewWin)) {
      candidateWins.push(lastViewWin);
    }
  } catch {}
  return candidateWins;
}

export function getReaderPageIndex(reader) {
  if (!reader || isDeadObject(reader)) return null;
  try {
    const pageIndex =
      reader._internalReader?._state?.primaryViewStats?.pageIndex ?? reader._state?.primaryViewStats?.pageIndex;
    return typeof pageIndex === "number" && Number.isFinite(pageIndex) && pageIndex >= 0 ? pageIndex : null;
  } catch {
    return null;
  }
}

export async function awaitReaderReadiness(reader, {isDisposed, onStage}) {
  try {
    if (!isDeadObject(reader) && reader._initPromise) {
      await reader._initPromise;
    }
    if (isDisposed() || isDeadObject(reader)) return;
    onStage();

    const lastView = !isDeadObject(reader._lastView) ? reader._lastView : null;
    if (lastView?.initializedPromise) {
      await lastView.initializedPromise;
    }
    if (isDisposed() || isDeadObject(reader)) return;
    onStage();

    if (reader.type === "pdf") {
      const pdfWin = !isDeadObject(reader._lastView) ? reader._lastView?._iframeWindow : null;
      if (isWindowAlive(pdfWin) && pdfWin.PDFViewerApplication?.initializedPromise) {
        await pdfWin.PDFViewerApplication.initializedPromise;
      }
      if (isDisposed() || isDeadObject(reader)) return;
      onStage();
    }
  } catch {}
}

export function collectAllSubWindows(rootWin, out = []) {
  if (!isWindowAlive(rootWin)) return out;
  out.push(rootWin);
  const doc = rootWin.document;
  if (!doc || isDeadObject(doc)) return out;
  const visitRoot = (root) => {
    if (!root || isDeadObject(root)) return;
    for (const el of root.querySelectorAll("*")) {
      if (el.tagName === "IFRAME" || el.localName === "iframe") {
        try {
          if (isWindowAlive(el.contentWindow)) {
            collectAllSubWindows(el.contentWindow, out);
          }
        } catch {}
      }
      if (el.shadowRoot) {
        visitRoot(el.shadowRoot);
      }
    }
  };
  visitRoot(doc);
  return out;
}

export function findActiveReaderInWindow(hostWin, zotero = defaultZotero()) {
  if (!isWindowAlive(hostWin)) return null;
  if (hostWin.Zotero_Tabs?.selectedID) {
    const byTab = getReaderByTabID(hostWin.Zotero_Tabs.selectedID, zotero);
    if (byTab) return byTab;
  }
  return (
    getOpenReaders(zotero).find(
      (r) =>
        !isDeadObject(r) &&
        (r._window === hostWin || getTopChromeWindow(r._iframeWindow, zotero) === hostWin) &&
        isWindowAlive(r._iframeWindow),
    ) || null
  );
}

export function buildReaderMetadata(reader, fallbackType = "reader", fallbackTitle = "", zotero = defaultZotero()) {
  const readerType = reader?.type || fallbackType || "reader";
  let item = null;
  try {
    if (reader?.itemID && zotero?.Items?.get) {
      item = zotero.Items.get(reader.itemID);
    }
  } catch {}

  let parentItem = null;
  try {
    parentItem = item?.parentItem || null;
  } catch {}

  let documentTitle;
  try {
    documentTitle = parentItem?.getField?.("title") || item?.getField?.("title") || fallbackTitle || "";
  } catch {
    documentTitle = fallbackTitle || "";
  }

  let url = `zotero://${readerType}`;
  try {
    if (item?.key) {
      let libPrefix = "library";
      if (item.libraryID && item.libraryID !== zotero?.Libraries?.userLibraryID) {
        const groupID = zotero?.Groups?.getGroupIDFromLibraryID?.(item.libraryID);
        if (groupID) libPrefix = `groups/${groupID}`;
      }
      if (readerType === "pdf") {
        const pageIndex = getReaderPageIndex(reader);
        const pageQuery = pageIndex !== null ? `?page=${pageIndex + 1}` : "";
        url = `zotero://open-pdf/${libPrefix}/items/${item.key}${pageQuery}`;
      } else {
        url = `zotero://select/${libPrefix}/items/${item.key}`;
      }
    }
  } catch {}

  return {
    url,
    documentTitle,
    itemKey: item?.key || null,
    readerType,
  };
}

export function getSelectionAnchorRect(reader, doc, zotero = defaultZotero()) {
  const hostWindow = getReaderHostWindow(reader, doc, zotero);
  const rootWin = getReaderRootWindow(reader) || doc?.defaultView || null;
  let win = doc?.defaultView || rootWin;
  let rect = null;

  // Prefer the actual non-empty Selection inside any nested reader iframe (e.g. EPUB chapter in Shadow DOM).
  if (rootWin) {
    const subWindows = collectAllSubWindows(rootWin);
    for (const subWin of subWindows) {
      try {
        const sel = subWin.getSelection?.();
        if (sel && sel.rangeCount > 0 && sel.toString().trim()) {
          const candidate = sel.getRangeAt(0).getBoundingClientRect();
          if (candidate && (candidate.width > 0 || candidate.height > 0)) {
            win = subWin;
            rect = candidate;
            break;
          }
        }
      } catch {}
    }
  }

  if (!rect && doc) {
    try {
      const popupEl = doc.querySelector(".selection-popup, .popup");
      if (popupEl) {
        const candidate = popupEl.getBoundingClientRect();
        if (candidate && (candidate.width > 0 || candidate.height > 0)) {
          win = doc.defaultView || rootWin;
          rect = candidate;
        }
      }
    } catch {}
  }

  if (win && rect && hostWindow) {
    let offsetX = 0;
    let offsetY = 0;
    let cur = win;
    while (cur && cur !== hostWindow) {
      let frameEl;
      try {
        frameEl = cur.frameElement;
      } catch {
        break;
      }
      if (!frameEl) break;
      const fr = frameEl.getBoundingClientRect();
      offsetX += fr.left;
      offsetY += fr.top;
      cur = cur.parent;
    }
    const bx = hostWindow.mozInnerScreenX || 0;
    const by = hostWindow.mozInnerScreenY || 0;
    return {
      left: bx + offsetX + rect.left,
      top: by + offsetY + rect.top,
      right: bx + offsetX + rect.right,
      bottom: by + offsetY + rect.bottom,
    };
  }
  return {
    left: (hostWindow?.screenX || 0) + 160,
    top: (hostWindow?.screenY || 0) + 160,
    right: (hostWindow?.screenX || 0) + 220,
    bottom: (hostWindow?.screenY || 0) + 190,
  };
}

export function registerReaderEventListener(type, handler, pluginId, zotero = defaultZotero()) {
  if (!zotero?.Reader?.registerEventListener) return false;
  zotero.Reader.registerEventListener(type, handler, pluginId);
  return true;
}

export function unregisterReaderEventListener(type, handler, zotero = defaultZotero()) {
  if (!zotero?.Reader?.unregisterEventListener) return;
  zotero.Reader.unregisterEventListener(type, handler);
}

// renderToolbar is synchronous and is not replayed when enabling a plugin in an existing reader.
export function restoreReaderToolbar(reader, createButton) {
  const doc = getReaderRootWindow(reader)?.document;
  const slot = doc?.getElementById("appearance")?.parentElement?.querySelector(":scope > .custom-sections");
  if (!slot || slot.querySelector(".yomitan-toolbar-button")) return;
  const section = doc.createElement("div");
  section.className = "section";
  section.append(createButton(doc));
  slot.append(section);
}

export function clearReaderButtons(reader) {
  const doc = getReaderRootWindow(reader)?.document;
  for (const button of doc?.querySelectorAll(".yomitan-toolbar-button, .yomitan-selection-lookup-button") || []) {
    const section = button.parentElement;
    button.remove();
    if (section?.matches(".custom-sections > .section:empty")) section.remove();
  }
}
