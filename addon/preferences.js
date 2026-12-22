var YomitanPrefs = {
  _boundButtons: new WeakSet(),
  _initializedDocs: new WeakSet(),

  init(doc = document) {
    if (!doc || this._initializedDocs.has(doc)) return;
    this._initializedDocs.add(doc);
    const win = doc?.defaultView || window;
    try {
      win.MozXULElement?.insertFTLIfNeeded?.("yomitan.ftl");
    } catch {}
    this._bindButtons(doc);
    void this.refreshStatus(doc);
  },

  /** @param {Document} doc */
  _bindButtons(doc) {
    /** @type {Array<[string, () => void]>} */
    const bindings = [
      ["yomitan-prefs-open-settings-btn", () => this.openSettings("")],
      ["yomitan-prefs-open-dicts-btn", () => this.openSettings("#dictionaries")],
      ["yomitan-prefs-open-diagnostics-btn", () => this.openDiagnostics()],
      ["yomitan-prefs-open-legal-btn", () => this.openLegal()],
      ["yomitan-prefs-show-toolbar-btn", () => setTimeout(() => Zotero.Yomitan?.syncReaderToolbars?.(), 0)],
    ];
    for (const [id, handler] of bindings) {
      const btn = doc.getElementById(id);
      if (btn && !this._boundButtons.has(btn)) {
        this._boundButtons.add(btn);
        btn.addEventListener("command", handler);
      }
    }
    for (const id of ["yomitan-prefs-github-link", "yomitan-prefs-issues-link"]) {
      const link = doc.getElementById(id);
      if (link && !this._boundButtons.has(link)) {
        this._boundButtons.add(link);
        link.addEventListener("click", (event) => {
          event.preventDefault();
          const href = link.getAttribute("href");
          if (href) Zotero.launchURL(href);
        });
      }
    }
  },

  async refreshStatus(doc = document) {
    const versionEl = doc.getElementById("yomitan-prefs-version");
    const host = Zotero.Yomitan;
    if (versionEl && host?.pluginVersion) {
      doc.l10n?.setAttributes?.(versionEl, "yomitan-prefs-version-value", {
        version: host.pluginVersion,
      });
    }
    const statusEl = doc.getElementById("yomitan-prefs-status");
    if (!statusEl) return;
    try {
      if (!host) return;
      const backend = await host.waitForBackendReady();
      const dicts = (await backend?._dictionaryDatabase?.getDictionaryInfo?.()) || [];
      const opts = host.getProfileOptionsSync?.("reader");
      const enabled = opts?.general?.enable !== false;
      doc.l10n?.setAttributes?.(statusEl, "yomitan-prefs-status-summary", {
        enabled: enabled ? "true" : "false",
        count: dicts.length,
      });
    } catch (error) {
      Zotero.logError(error);
    }
  },

  openSettings(hash = "") {
    Zotero.Yomitan?.openSettings?.(hash);
    try {
      window.close();
    } catch {}
  },

  openDiagnostics() {
    Zotero.Yomitan?.openDiagnostics?.();
    try {
      window.close();
    } catch {}
  },

  openLegal() {
    Zotero.Yomitan?.openLegal?.();
    try {
      window.close();
    } catch {}
  },
};

// Zotero dispatches a non-bubbling load event on the outer plugin-pane wrapper (or pane root);
// capture it instead of relying on inline onload/oncommand handlers blocked by Fx 153 / Zotero 11 CSP.
/** @param {Document} doc */
const tryInitPrefPane = (doc) => {
  if (doc?.getElementById?.("yomitan-prefpane")) {
    YomitanPrefs.init(doc);
    return true;
  }
  return false;
};

window.YomitanPrefs = YomitanPrefs;
window.addEventListener(
  "load",
  (event) => {
    const target = event.target;
    if (
      target instanceof Element &&
      (target.id === "yomitan-prefpane" || target.querySelector?.("#yomitan-prefpane"))
    ) {
      YomitanPrefs.init(target.ownerDocument || document);
    } else {
      tryInitPrefPane(document);
    }
  },
  true,
);

if (!tryInitPrefPane(document) && typeof MutationObserver === "function" && document.documentElement) {
  const observer = new MutationObserver(() => {
    if (tryInitPrefPane(document)) {
      observer.disconnect();
    }
  });
  observer.observe(document.documentElement, {childList: true, subtree: true});
}
