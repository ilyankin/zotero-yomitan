import {
  awaitReaderReadiness,
  collectAllSubWindows,
  getOpenReaders,
  getReaderCandidateWindows,
  getReaderHostWindow,
  getReaderRootWindow,
} from "../reader/reader-adapter.js";
import {CHROME_BASE} from "./constants.js";
import {isDeadObject, isWindowAlive} from "./platform.js";

export class ReaderBridge {
  constructor(host) {
    this._host = host;
    this._attachedReaders = new WeakMap();
    this._attachedReaderRecords = new Set();
    this._attachedReaderWindows = new WeakSet();
    this._attachedReaderDocuments = new WeakSet();
    this._watchedParentWindows = new WeakSet();
    this._readerHandleByWin = new WeakMap();
  }

  attachToReader(reader) {
    if (!reader || isDeadObject(reader) || this._attachedReaders.has(reader)) return;
    const record = {observers: [], cleanups: [], disposed: false};
    this._attachedReaders.set(reader, record);
    this._attachedReaderRecords.add(record);

    const attachTargets = () => {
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
    };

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

  registerReaderHandle(win, handle) {
    this._readerHandleByWin.set(win, handle);
  }

  getReaderHandle(win) {
    return this._readerHandleByWin.get(win) || win?.__yomitanReaderAttached || null;
  }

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

  lookupSelectionInReader(reader) {
    const rootWin = getReaderRootWindow(reader);
    if (!rootWin) return false;
    for (const w of collectAllSubWindows(rootWin)) {
      if (this.getReaderHandle(w)?.lookupCurrentSelection?.()) return true;
    }
    return false;
  }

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

  _attachToDocumentWindow(targetWin, hostWindow, reader, readerType, record) {
    if (!isWindowAlive(targetWin) || this._attachedReaderWindows.has(targetWin)) return;
    const doc = targetWin.document;
    if (!doc || isDeadObject(doc)) return;
    if (this._attachedReaderDocuments.has(doc)) return;

    const inject = () => {
      if (record.disposed || !isWindowAlive(targetWin) || this._attachedReaderWindows.has(targetWin)) return;
      const curDoc = targetWin.document;
      if (!curDoc || isDeadObject(curDoc) || this._attachedReaderDocuments.has(curDoc)) return;
      if (curDoc.documentElement?.dataset?.yomitanAttached === "1") return;
      const href = String(targetWin.location?.href || "");
      if (href === "about:blank" && (!curDoc?.body || curDoc.body.childNodes.length === 0)) return;
      this._attachedReaderWindows.add(targetWin);
      this._attachedReaderDocuments.add(curDoc);
      if (curDoc.documentElement?.dataset) {
        curDoc.documentElement.dataset.yomitanAttached = "1";
      }
      try {
        const sandbox = Components.utils.Sandbox(Services.scriptSecurityManager.getSystemPrincipal(), {
          sandboxPrototype: targetWin,
          wantXrays: false,
        });
        let nuked = false;
        const nuke = () => {
          if (nuked) return;
          nuked = true;
          if (isWindowAlive(targetWin)) targetWin.removeEventListener("unload", nuke);
          try {
            this._readerHandleByWin.get(targetWin)?.cleanup?.();
          } catch {}
          try {
            if (!isDeadObject(curDoc) && curDoc.documentElement?.dataset) {
              delete curDoc.documentElement.dataset.yomitanAttached;
            }
          } catch {}
          try {
            Components.utils.nukeSandbox(sandbox);
          } catch {}
        };
        record.cleanups.push(nuke);
        targetWin.addEventListener("unload", nuke, {once: true});
        Services.scriptloader.loadSubScript(CHROME_BASE + "reader-scanner.js", sandbox);
        if (typeof sandbox.__yomitanAttachReader === "function") {
          void sandbox.__yomitanAttachReader({
            host: this._host,
            mainWindow: hostWindow,
            reader,
            readerType,
          });
        }
      } catch (error) {
        Zotero.logError(error);
      }
    };

    if (doc.readyState === "complete" || doc.readyState === "interactive") {
      inject();
    }
    const onLoad = () => inject();
    targetWin.addEventListener("load", onLoad);
    record.cleanups.push(() => {
      try {
        if (isWindowAlive(targetWin)) targetWin.removeEventListener("load", onLoad);
      } catch {}
    });
  }

  _watchNestedIframes(parentWin, hostWindow, reader, readerType, record) {
    if (!isWindowAlive(parentWin) || this._watchedParentWindows.has(parentWin)) return;
    const doc = parentWin.document;
    if (!doc || isDeadObject(doc) || !doc.documentElement) return;
    this._watchedParentWindows.add(parentWin);
    const observedIframes = new WeakSet();
    const observedRoots = new WeakSet();

    const hookIframe = (iframe) => {
      if (!iframe || isDeadObject(iframe) || observedIframes.has(iframe)) return;
      observedIframes.add(iframe);

      const attachChild = () => {
        try {
          if (record.disposed || isDeadObject(iframe)) return;
          const cw = iframe.contentWindow;
          if (!isWindowAlive(cw)) return;
          this._attachToDocumentWindow(cw, hostWindow, reader, readerType, record);
          this._watchNestedIframes(cw, hostWindow, reader, readerType, record);
        } catch {}
      };

      attachChild();
      iframe.addEventListener("load", attachChild);
      record.cleanups.push(() => {
        try {
          if (!isDeadObject(iframe)) iframe.removeEventListener("load", attachChild);
        } catch {}
      });
    };

    const observeRoot = (root) => {
      if (!root || isDeadObject(root) || observedRoots.has(root)) return;
      observedRoots.add(root);

      const scanRoot = (node) => {
        if (!node || isDeadObject(node)) return;
        if (node.tagName === "IFRAME" || node.localName === "iframe") {
          hookIframe(node);
        }
        if (node.shadowRoot) {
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
      const observer = new parentWin.MutationObserver((mutations) => {
        if (record.disposed || !isWindowAlive(parentWin)) return;
        const customCandidates = [];
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) {
              scanRoot(node);
              if (node.localName?.includes("-") && !node.shadowRoot) {
                customCandidates.push(node);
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
            if ((el.tagName === "IFRAME" || el.localName === "iframe") && !observedIframes.has(el)) {
              hookIframe(el);
            }
          }
        } catch {}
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

  cleanupAll() {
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
