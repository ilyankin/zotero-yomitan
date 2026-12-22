var YomitanPrefs = {
  _boundButtons: new WeakSet(),

  init(doc = document) {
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
    ];
    for (const [id, handler] of bindings) {
      const btn = doc.getElementById(id);
      if (btn && !this._boundButtons.has(btn)) {
        this._boundButtons.add(btn);
        btn.addEventListener("command", handler);
      }
    }
  },

  async refreshStatus(doc = document) {
    const statusEl = doc.getElementById("yomitan-prefs-status");
    if (!statusEl) return;
    try {
      const host = Zotero.Yomitan;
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

// Zotero dispatches a non-bubbling load event on the preference pane root; capture it
// instead of relying on inline onload/oncommand handlers blocked by Fx 153 / Zotero 11 CSP.
window.addEventListener(
  "load",
  (event) => {
    const target = event.target;
    if (target instanceof Element && target.id === "yomitan-prefpane") {
      YomitanPrefs.init(target.ownerDocument || document);
    }
  },
  true,
);

if (document.getElementById("yomitan-prefpane")) {
  YomitanPrefs.init(document);
}
