import {
  awaitReaderReadiness,
  collectAllSubWindows,
  getOpenReaders,
  getReaderCandidateWindows,
  getReaderHostWindow,
  getReaderRootWindow,
} from "../reader/reader-adapter.js";
import {LookupHints} from "./lookup-hints.js";
import {CHROME_BASE} from "./constants.js";
import {isDeadObject, isWindowAlive, unwaiveXrays} from "./platform.js";

/** @param {unknown} error @param {(err: unknown) => void} [reportError] */
function logUnexpectedReaderError(error, reportError) {
  const msg = String(error || "");
  if (/dead object|Permission denied|SecurityError|NS_ERROR_NOT_INITIALIZED/i.test(msg)) return;
  if (typeof reportError === "function") {
    reportError(error);
  } else if (typeof Zotero !== "undefined") {
    Zotero.logError(error);
  }
}

/**
 * @typedef {{
 *   observers: MutationObserver[],
 *   cleanups: Array<() => void>,
 *   disposed: boolean,
 * }} AttachedReaderRecord
 */

export class ReaderBridge {
  /** @param {import("./host.js").YomitanHost} host */
  constructor(host) {
    this._host = host;
    this.lookupHints = new LookupHints(host);
    /** @type {WeakMap<object, AttachedReaderRecord>} */
    this._attachedReaders = new WeakMap();
    /** @type {Set<AttachedReaderRecord>} */
    this._attachedReaderRecords = new Set();
    /** @type {WeakSet<Document>} */
    this._attachedReaderDocuments = new WeakSet();
    /** @type {WeakSet<Document>} */
    this._watchedDocuments = new WeakSet();
    /** @type {WeakMap<Window, import("../../types/runtime.js").ReaderHandle>} */
    this._readerHandleByWin = new WeakMap();
    /** @type {WeakMap<Document, import("../../types/runtime.js").ReaderHandle>} */
    this._readerHandleByDoc = new WeakMap();
    /** @type {Set<{win: Window, id: number}>} */
    this._scanTimers = new Set();
  }

  /** @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader */
  attachToReader(reader) {
    if (!reader || isDeadObject(reader)) return;
    const existing = this._attachedReaders.get(reader);
    if (existing) {
      if (!existing.disposed) this._attachReaderTargets(reader, existing);
      return;
    }
    /** @type {AttachedReaderRecord} */
    const record = {observers: [], cleanups: [], disposed: false};
    this._attachedReaders.set(reader, record);
    this._attachedReaderRecords.add(record);

    const attachTargets = () => this._attachReaderTargets(reader, record);

    const attachedNow = attachTargets();

    // Multi-stage deterministic readiness (reader._initPromise -> _lastView.initializedPromise -> PDFViewerApplication).
    void awaitReaderReadiness(reader, {
      isDisposed: () => record.disposed,
      onStage: attachTargets,
    });

    // Short fallback retry only when _iframeWindow is not yet mounted at call time.
    if (!attachedNow) {
      const timerWin = getReaderHostWindow(reader);
      if (isWindowAlive(timerWin)) {
        let attempts = 0;
        const timer = timerWin.setInterval(() => {
          attempts++;
          if (record.disposed || isDeadObject(reader) || !isWindowAlive(timerWin) || attachTargets() || attempts > 40) {
            try {
              timerWin.clearInterval(timer);
            } catch {}
          }
        }, 150);
        record.cleanups.push(() => {
          try {
            if (isWindowAlive(timerWin)) timerWin.clearInterval(timer);
          } catch {}
        });
      }
    }
  }

  /**
   * @param {import("../../types/runtime.js").ZoteroReaderLike} reader
   * @param {AttachedReaderRecord} record
   */
  _attachReaderTargets(reader, record) {
    if (record.disposed || isDeadObject(reader)) return false;
    const candidateWins = getReaderCandidateWindows(reader);
    if (candidateWins.length === 0) return false;
    const hostWindow = getReaderHostWindow(reader);
    if (!isWindowAlive(hostWindow)) return false;
    const readerType = reader.type || "reader";

    for (const targetWin of candidateWins) {
      this._attachToDocumentWindow(targetWin, hostWindow, reader, readerType, record);
      this._watchNestedIframes(targetWin, hostWindow, reader, readerType, record);
    }
    return true;
  }

  /**
   * @param {Window} win
   * @param {import("../../types/runtime.js").ReaderHandle} handle
   */
  registerReaderHandle(win, handle) {
    const canonicalWin = unwaiveXrays(win);
    if (!canonicalWin) return;
    this._readerHandleByWin.set(canonicalWin, handle);
    try {
      const doc = unwaiveXrays(canonicalWin.document);
      if (doc && !isDeadObject(doc)) {
        this._readerHandleByDoc.set(doc, handle);
      }
    } catch {}
  }

  /**
   * @param {Window | null | undefined} win
   * @returns {import("../../types/runtime.js").ReaderHandle | null}
   */
  getReaderHandle(win) {
    const canonicalWin = unwaiveXrays(win);
    if (!isWindowAlive(canonicalWin)) return null;
    try {
      const doc = unwaiveXrays(canonicalWin.document);
      if (doc && !isDeadObject(doc)) {
        const byDoc = this._readerHandleByDoc.get(doc);
        if (byDoc && !isDeadObject(byDoc)) return byDoc;
      }
    } catch {}
    const registered = this._readerHandleByWin.get(canonicalWin);
    if (registered && !isDeadObject(registered)) return registered;
    try {
      const attached = canonicalWin.__yomitanReaderAttached;
      if (attached && !isDeadObject(attached)) return attached;
    } catch {}
    return null;
  }

  /** @param {Window | null | undefined} win */
  onWindowFocusLost(win) {
    for (const reader of getOpenReaders()) {
      if (isDeadObject(reader)) continue;
      const hostWin = getReaderHostWindow(reader);
      if (win && hostWin !== win) continue;
      const rootWin = getReaderRootWindow(reader);
      if (!rootWin) continue;
      for (const subWin of collectAllSubWindows(rootWin)) {
        try {
          this.getReaderHandle(subWin)?.resetTransientState?.();
        } catch {}
      }
    }
  }

  /** @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader */
  getActiveSelectionText(reader) {
    const rootWin = getReaderRootWindow(reader);
    if (!rootWin) return "";
    for (const subWin of collectAllSubWindows(rootWin)) {
      try {
        const text = subWin.getSelection?.()?.toString?.() || "";
        if (text) return text;
      } catch {}
    }
    return "";
  }

  /** @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader */
  lookupSelectionInReader(reader) {
    const rootWin = getReaderRootWindow(reader);
    if (!rootWin) return false;
    for (const w of collectAllSubWindows(rootWin)) {
      if (this.getReaderHandle(w)?.lookupCurrentSelection?.()) return true;
    }
    if (reader?.type === "pdf") {
      const win = getReaderHostWindow(reader);
      if (win) {
        void this.lookupHints.check(win, {depth: 0, url: this._host.getReaderMetadata(reader).url}, reader, {
          emptySelection: true,
        });
        return true;
      }
    }
    return false;
  }

  /**
   * @param {import("../../types/runtime.js").ZoteroReaderLike | null | undefined} reader
   * @returns {import("../../types/runtime.js").SentenceInfo | null}
   */
  getActiveSelectionSentence(reader) {
    const rootWin = getReaderRootWindow(reader);
    if (!rootWin) return null;
    for (const subWin of collectAllSubWindows(rootWin)) {
      try {
        const sel = subWin.getSelection?.();
        if (sel && sel.rangeCount > 0 && sel.toString().trim()) {
          const sentence = this.getReaderHandle(subWin)?.extractSelectionSentence?.();
          if (sentence && typeof sentence.text === "string" && sentence.text.trim()) {
            return sentence;
          }
        }
      } catch {}
    }
    return null;
  }

  /**
   * @param {Window} rawTargetWin
   * @param {Window} hostWindow
   * @param {import("../../types/runtime.js").ZoteroReaderLike} reader
   * @param {string} readerType
   * @param {AttachedReaderRecord} record
   */
  _attachToDocumentWindow(rawTargetWin, hostWindow, reader, readerType, record) {
    const targetWin = unwaiveXrays(rawTargetWin);
    if (!isWindowAlive(targetWin)) return;
    const doc = unwaiveXrays(targetWin.document);
    if (!doc || isDeadObject(doc)) return;
    if (this._attachedReaderDocuments.has(doc)) return;

    const inject = () => {
      if (record.disposed || !isWindowAlive(targetWin)) return;
      const curDoc = unwaiveXrays(targetWin.document);
      if (!curDoc || isDeadObject(curDoc) || this._attachedReaderDocuments.has(curDoc)) return;
      if (curDoc.documentElement?.dataset?.yomitanAttached === "1") return;
      const href = String(targetWin.location?.href || "");
      if (!curDoc?.body) return;
      if (href === "about:blank" && curDoc.body.childNodes.length === 0) return;
      this._attachedReaderDocuments.add(curDoc);
      if (curDoc.documentElement?.dataset) {
        curDoc.documentElement.dataset.yomitanAttached = "1";
        curDoc.documentElement.dataset.yomitanStage = "sandbox";
      }
      /** @type {(() => void) | null} */
      let cleanupAttempt = null;
      try {
        /** @type {Record<string, unknown> & {__yomitanAttachReader?: (bridge: import("../../types/runtime.js").ReaderAttachBridge) => Promise<unknown>}} */
        const sandbox = /** @type {any} */ (
          Components.utils.Sandbox(Services.scriptSecurityManager.getSystemPrincipal(), {
            sandboxPrototype: targetWin,
            wantXrays: false,
          })
        );
        let nuked = false;
        /** @type {import("../../types/runtime.js").ReaderHandle | null} */
        let attachedHandle = null;
        const nuke = () => {
          if (nuked) return;
          nuked = true;
          if (isWindowAlive(targetWin)) targetWin.removeEventListener("unload", nuke);
          /** @type {import("../../types/runtime.js").ReaderHandle | null} */
          let ownHandle = attachedHandle;
          if (!ownHandle) {
            try {
              ownHandle = this._readerHandleByDoc.get(curDoc) || null;
            } catch {}
          }
          try {
            ownHandle?.cleanup?.();
          } catch {}
          try {
            this._readerHandleByDoc.delete(curDoc);
          } catch {}
          if (ownHandle && this._readerHandleByWin.get(targetWin) === ownHandle) {
            this._readerHandleByWin.delete(targetWin);
          }
          try {
            this._attachedReaderDocuments.delete(curDoc);
          } catch {}
          try {
            if (isWindowAlive(targetWin)) {
              if (ownHandle && targetWin.__yomitanReaderAttached === ownHandle) {
                delete targetWin.__yomitanReaderAttached;
              }
              delete targetWin.__yomitanAttachReader;
            }
          } catch {}
          try {
            if (!isDeadObject(curDoc) && curDoc.documentElement?.dataset) {
              delete curDoc.documentElement.dataset.yomitanAttached;
              delete curDoc.documentElement.dataset.yomitanStage;
            }
          } catch {}
          try {
            Components.utils.nukeSandbox(sandbox);
          } catch {}
        };
        cleanupAttempt = nuke;
        record.cleanups.push(nuke);
        targetWin.addEventListener("unload", nuke, {once: true});
        Services.scriptloader.loadSubScript(CHROME_BASE + "reader-scanner.js", sandbox);
        if (curDoc.documentElement?.dataset) {
          curDoc.documentElement.dataset.yomitanStage = "loaded";
        }
        if (typeof sandbox.__yomitanAttachReader !== "function") {
          nuke();
          this._host.logError("reader-attach", new Error("Missing __yomitanAttachReader after loadSubScript"));
          return;
        }
        if (curDoc.documentElement?.dataset) {
          curDoc.documentElement.dataset.yomitanStage = "calling";
        }
        void Promise.resolve(
          sandbox.__yomitanAttachReader({
            host: this._host,
            mainWindow: hostWindow,
            reader,
            readerType,
          }),
        )
          .then((handle) => {
            const typed = /** @type {import("../../types/runtime.js").ReaderHandle | null} */ (handle || null);
            if (nuked) {
              try {
                typed?.cleanup?.();
              } catch {}
              return;
            }
            attachedHandle = typed;
            if (typed && isWindowAlive(targetWin)) {
              this._readerHandleByWin.set(targetWin, typed);
            }
            if (typed && !isDeadObject(curDoc)) {
              this._readerHandleByDoc.set(curDoc, typed);
            }
          })
          .catch((error) => {
            nuke();
            this._host.logError("reader-attach", error);
          });
      } catch (error) {
        if (cleanupAttempt) {
          cleanupAttempt();
        } else {
          try {
            this._attachedReaderDocuments.delete(curDoc);
          } catch {}
          try {
            if (!isDeadObject(curDoc) && curDoc.documentElement?.dataset) {
              delete curDoc.documentElement.dataset.yomitanAttached;
              delete curDoc.documentElement.dataset.yomitanStage;
            }
          } catch {}
        }
        this._host.logError("reader-attach", error);
      }
    };

    if (doc.readyState === "complete" || doc.readyState === "interactive") {
      inject();
    }
    const onLoad = () => inject();
    targetWin.addEventListener("DOMContentLoaded", onLoad);
    targetWin.addEventListener("load", onLoad);
    record.cleanups.push(() => {
      try {
        if (isWindowAlive(targetWin)) {
          targetWin.removeEventListener("DOMContentLoaded", onLoad);
          targetWin.removeEventListener("load", onLoad);
        }
      } catch {}
    });
  }

  /**
   * @param {Window} rawParentWin
   * @param {Window} hostWindow
   * @param {import("../../types/runtime.js").ZoteroReaderLike} reader
   * @param {string} readerType
   * @param {AttachedReaderRecord} record
   */
  _watchNestedIframes(rawParentWin, hostWindow, reader, readerType, record) {
    const parentWin = unwaiveXrays(rawParentWin);
    if (!isWindowAlive(parentWin)) return;
    const doc = unwaiveXrays(parentWin.document);
    if (!doc || isDeadObject(doc) || !doc.documentElement || this._watchedDocuments.has(doc)) return;
    this._watchedDocuments.add(doc);
    /** @type {WeakSet<Element>} */
    const observedIframes = new WeakSet();
    /** @type {WeakSet<Node>} */
    const observedRoots = new WeakSet();

    /** @param {Element} iframe */
    const hookIframe = (iframe) => {
      if (!iframe || isDeadObject(iframe) || observedIframes.has(iframe)) return;
      observedIframes.add(iframe);

      const attachChild = () => {
        try {
          if (record.disposed || isDeadObject(iframe)) return;
          const cw = /** @type {HTMLIFrameElement} */ (iframe).contentWindow;
          if (!isWindowAlive(cw)) return;
          this._attachToDocumentWindow(cw, hostWindow, reader, readerType, record);
          this._watchNestedIframes(cw, hostWindow, reader, readerType, record);
        } catch (error) {
          logUnexpectedReaderError(error, (err) => this._host.logError("reader-iframe", err));
        }
      };

      attachChild();
      iframe.addEventListener("load", attachChild);
      record.cleanups.push(() => {
        try {
          if (!isDeadObject(iframe)) iframe.removeEventListener("load", attachChild);
        } catch {}
      });
    };

    /** @param {Element | ShadowRoot} root */
    const observeRoot = (root) => {
      if (!root || isDeadObject(root) || observedRoots.has(root)) return;
      observedRoots.add(root);

      /** @param {Element | ShadowRoot} node */
      const scanRoot = (node) => {
        if (!node || isDeadObject(node)) return;
        if ("tagName" in node && (node.tagName === "IFRAME" || node.localName === "iframe")) {
          hookIframe(node);
        }
        if ("shadowRoot" in node && node.shadowRoot) {
          observeRoot(node.shadowRoot);
        }
        if (typeof node.querySelectorAll === "function") {
          for (const el of node.querySelectorAll("*")) {
            if (el.tagName === "IFRAME" || el.localName === "iframe") {
              hookIframe(el);
            }
            if (el.shadowRoot) {
              observeRoot(el.shadowRoot);
            }
          }
        }
      };

      scanRoot(root);
      const observer = new parentWin.MutationObserver((/** @type {MutationRecord[]} */ mutations) => {
        if (record.disposed || !isWindowAlive(parentWin)) return;
        /** @type {Element[]} */
        const customCandidates = [];
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) {
              const el = /** @type {Element} */ (node);
              scanRoot(el);
              if (el.localName?.includes("-") && !el.shadowRoot) {
                customCandidates.push(el);
              }
            }
          }
        }
        // Custom elements inserted later (e.g., new EPUB chapters) may attach shadowRoot asynchronously.
        if (customCandidates.length > 0 && isWindowAlive(parentWin) && isWindowAlive(hostWindow)) {
          hostWindow.setTimeout(() => {
            if (record.disposed || !isWindowAlive(parentWin)) return;
            for (const el of customCandidates) {
              if (!isDeadObject(el) && el.isConnected && el.shadowRoot && !observedRoots.has(el.shadowRoot)) {
                observeRoot(el.shadowRoot);
              }
            }
          }, 250);
        }
      });
      // On re-enable Gecko can hide dictionary members across the existing reader's compartment.
      const options = Components.utils.cloneInto({childList: true, subtree: true}, parentWin);
      observer.observe(root, options);
      record.observers.push(observer);
    };

    observeRoot(doc.documentElement);

    // Custom elements (e.g. EPUB paginator) may attach their shadowRoot after insertion; re-scan briefly.
    if (isWindowAlive(hostWindow)) {
      let ticks = 0;
      const interval = hostWindow.setInterval(() => {
        ticks++;
        if (record.disposed || !isWindowAlive(parentWin) || !isWindowAlive(hostWindow) || ticks > 25) {
          try {
            if (isWindowAlive(hostWindow)) hostWindow.clearInterval(interval);
          } catch {}
          return;
        }
        try {
          for (const el of doc.querySelectorAll("*")) {
            if (el.shadowRoot && !observedRoots.has(el.shadowRoot)) {
              observeRoot(el.shadowRoot);
            }
            if (el.tagName === "IFRAME" || el.localName === "iframe") {
              if (!observedIframes.has(el)) {
                hookIframe(el);
              } else {
                const cw = /** @type {HTMLIFrameElement} */ (el).contentWindow;
                if (isWindowAlive(cw)) {
                  this._attachToDocumentWindow(cw, hostWindow, reader, readerType, record);
                  this._watchNestedIframes(cw, hostWindow, reader, readerType, record);
                }
              }
            }
          }
        } catch (error) {
          logUnexpectedReaderError(error, (err) => this._host.logError("reader-iframe", err));
        }
      }, 250);
      record.cleanups.push(() => {
        try {
          if (isWindowAlive(hostWindow)) hostWindow.clearInterval(interval);
        } catch {}
      });
    }
  }

  scanAllOpenReaders() {
    for (const reader of getOpenReaders()) {
      this.attachToReader(reader);
    }
  }

  /** @param {Window | null | undefined} [preferredWin] */
  scheduleScanAllOpenReaders(preferredWin = null) {
    this.scanAllOpenReaders();
    const timerWin = isWindowAlive(preferredWin) ? preferredWin : Zotero.getMainWindow?.();
    if (!isWindowAlive(timerWin)) return;
    for (const delay of [150, 500, 1200]) {
      /** @type {{win: Window, id: number}} */
      const entry = {
        win: timerWin,
        id: 0,
      };
      entry.id = timerWin.setTimeout(() => {
        this._scanTimers.delete(entry);
        this.scanAllOpenReaders();
      }, delay);
      this._scanTimers.add(entry);
    }
  }

  cleanupAll() {
    this.lookupHints.cleanup();
    for (const entry of this._scanTimers) {
      try {
        if (isWindowAlive(entry.win)) entry.win.clearTimeout(entry.id);
      } catch {}
    }
    this._scanTimers.clear();
    for (const record of this._attachedReaderRecords) {
      record.disposed = true;
      for (const observer of record.observers) {
        try {
          observer.disconnect();
        } catch {}
      }
      for (const cleanup of record.cleanups) {
        try {
          cleanup();
        } catch {}
      }
    }
    this._attachedReaderRecords.clear();
  }
}
