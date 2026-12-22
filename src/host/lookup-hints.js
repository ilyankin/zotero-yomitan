import {getReaderCandidateWindows, getReaderPageIndex} from "../reader/reader-adapter.js";
import {isWindowAlive} from "./platform.js";

/** Only a successfully extracted, empty PDF page is evidence of missing selectable text. */
/** @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader */
export async function hasEmptyPdfPage(reader) {
  if (reader?.type !== "pdf") return false;
  const pageIndex = getReaderPageIndex(reader);
  if (pageIndex === null) return false;
  for (const win of getReaderCandidateWindows(reader)) {
    try {
      const targetWin = /** @type {Window & {wrappedJSObject?: Window}} */ (win).wrappedJSObject || win;
      const app =
        /** @type {{pdfDocument?: {getPage(n: number): Promise<{getTextContent(): Promise<{items: Array<{str?: string}>}>}>}} | undefined} */ (
          targetWin.PDFViewerApplication
        );
      if (!app?.pdfDocument) continue;
      const page = await app.pdfDocument.getPage(pageIndex + 1);
      const targetPage = /** @type {typeof page & {wrappedJSObject?: typeof page}} */ (page)?.wrappedJSObject || page;
      const content = await targetPage.getTextContent();
      const targetContent =
        /** @type {typeof content & {wrappedJSObject?: typeof content}} */ (content)?.wrappedJSObject || content;
      // Do not confuse malformed/failed extraction or a changed page with an empty page.
      if (getReaderPageIndex(reader) !== pageIndex || !Array.isArray(targetContent?.items)) return false;
      for (let i = 0; i < targetContent.items.length; i++) {
        const str = targetContent.items[i]?.str;
        if (typeof str === "string" && str.trim()) return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export class LookupHints {
  /** @param {import("./host.js").YomitanHost} host */
  constructor(host) {
    this._host = host;
    this._disposed = false;
    this._dictionaryHintShown = false;
    /** @type {WeakSet<object>} */
    this._pdfHints = new WeakSet();
    /** @type {WeakSet<object>} */
    this._pending = new WeakSet();
    /** @type {WeakMap<object, number>} */
    this._lastPdfCheck = new WeakMap();
    /** @type {Map<Window, () => void>} */
    this._notices = new Map();
  }

  /**
   * @param {Window} win
   * @param {import("../../types/runtime.js").OptionsContext} context
   * @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader
   * @param {{emptySelection?: boolean, checkPdf?: boolean}} [options]
   */
  async check(win, context, reader, {emptySelection = false, checkPdf = false} = {}) {
    if (this._disposed || !isWindowAlive(win)) return;
    if (this._host.getUiPref?.("showLookupHints") === false) {
      if (emptySelection) this._host.showToast(this._host.l10n("yomitan-toast-no-selection"));
      return;
    }
    const opts = this._host.getProfileOptionsSync(context);
    if (opts?.general?.enable === false) return;
    if (
      !this._dictionaryHintShown &&
      Array.isArray(opts?.dictionaries) &&
      !opts.dictionaries.some((entry) => entry.enabled)
    ) {
      this._dictionaryHintShown = true;
      this._show(win, "yomitan-hint-no-dictionaries", true);
      return;
    }
    if (reader?.type === "pdf" && (checkPdf || emptySelection) && !this._pdfHints.has(reader)) {
      if (this._pending.has(reader)) return;
      // A failed hover scan can fire on every pointer movement, including page margins.
      if (!emptySelection && Date.now() - (this._lastPdfCheck.get(reader) || 0) < 3000) return;
      this._lastPdfCheck.set(reader, Date.now());
      this._pending.add(reader);
      try {
        if (await hasEmptyPdfPage(reader)) {
          if (this._disposed || !isWindowAlive(win)) return;
          // Extraction can finish after switching tabs or moving a detached reader.
          if (
            typeof this._host._resolveActiveReader === "function" &&
            this._host._resolveActiveReader(win).reader !== reader
          )
            return;
          this._pdfHints.add(reader);
          this._show(win, "yomitan-hint-pdf-no-text");
          return;
        }
      } finally {
        this._pending.delete(reader);
      }
      if (this._disposed || !isWindowAlive(win)) return;
    }
    if (emptySelection) this._host.showToast(this._host.l10n("yomitan-toast-no-selection"));
  }

  /** @param {Window} win @param {string} key @param {boolean} [withAction] */
  _show(win, key, withAction = false) {
    this._notices.get(win)?.();
    const doc = win.document;
    const notice = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    notice.setAttribute("role", "status");
    notice.setAttribute("data-yomitan-lookup-hint", key);
    notice.style.cssText =
      "position:fixed;bottom:24px;right:24px;z-index:2147483647;max-width:420px;padding:14px;border:1px solid GrayText;border-radius:8px;background:Canvas;color:CanvasText;box-shadow:0 4px 16px #0003;font:menu;";
    const text = doc.createElementNS("http://www.w3.org/1999/xhtml", "p");
    text.textContent = this._host.l10n(key);
    notice.append(text);
    const close = () => {
      notice.remove();
      win.removeEventListener("unload", close);
      this._notices.delete(win);
    };
    /** @param {string} label @param {() => void} action */
    const addButton = (label, action) => {
      const button = doc.createElementNS("http://www.w3.org/1999/xhtml", "button");
      button.textContent = this._host.l10n(label);
      button.style.marginInlineEnd = "8px";
      button.addEventListener("click", action);
      notice.append(button);
    };
    if (withAction) {
      addButton("yomitan-hint-open-dictionaries", () => {
        close();
        this._host.openSettings("#dictionaries");
      });
    }
    addButton("yomitan-hint-dismiss", close);
    doc.documentElement.append(notice);
    win.addEventListener("unload", close, {once: true});
    this._notices.set(win, close);
  }

  cleanup() {
    this._disposed = true;
    for (const close of this._notices.values()) close();
  }
}
