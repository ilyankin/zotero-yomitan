import {ACTION_POPUP_PANEL_ID, CHROME_BASE} from "./constants.js";
import {getTopChromeWindow, isDeadObject, isWindowAlive} from "./platform.js";

/**
 * @typedef {{
 *   panel: XULPopupPanelElement,
 *   frame: XULIFrameElement,
 *   readyPromise: Promise<void>,
 *   lastPanelBounds: {x: number, y: number, width: number, height: number} | null,
 *   cleanupListeners: () => void,
 * }} ActionPopupEntry
 */

/**
 * Manages the toolbar action popup XUL panel (`yomitan-action-popup-panel`)
 * for toggling scanning, switching profiles, and opening settings or diagnostics.
 */
export class ActionPopupManager {
  /**
   * @param {{
   *   getEffectiveTheme: (win: Window) => string,
   * }} callbacks
   */
  constructor({getEffectiveTheme}) {
    this._getEffectiveTheme = getEffectiveTheme;
    /** @type {WeakMap<Window, ActionPopupEntry>} */
    this._byWindow = new WeakMap();
    /** @type {Set<Window>} */
    this._windows = new Set();
    /** @type {WeakMap<Window, Window>} */
    this._hostWindowByFrameWin = new WeakMap();
  }

  /** @param {Window | null | undefined} win */
  removeForWindow(win) {
    if (!win) return;
    const entry = this._byWindow.get(win);
    if (entry) {
      entry.cleanupListeners();
      try {
        if (entry.panel?.state && entry.panel.state !== "closed") {
          entry.panel.hidePopup();
        }
      } catch {}
      try {
        entry.panel?.remove?.();
      } catch {}
      this._byWindow.delete(win);
    }
    this._windows.delete(win);
  }

  /**
   * @param {Window} hostWindow
   * @returns {Promise<ActionPopupEntry>}
   */
  async _ensurePanel(hostWindow) {
    let entry = this._byWindow.get(hostWindow);
    if (entry && entry.panel.isConnected) {
      await entry.readyPromise;
      return entry;
    }
    if (entry) this.removeForWindow(hostWindow);

    const doc = hostWindow.document;
    doc.getElementById(ACTION_POPUP_PANEL_ID)?.remove();

    const panel = doc.createXULElement("panel");
    panel.id = ACTION_POPUP_PANEL_ID;
    panel.setAttribute("noautohide", "true");
    panel.setAttribute("level", "floating");
    panel.style.cssText = [
      "padding: 0",
      "margin: 0",
      "border: 1px solid rgba(128, 128, 128, 0.35)",
      "border-radius: 8px",
      "overflow: hidden",
      "box-shadow: 0 8px 28px rgba(0, 0, 0, 0.25)",
      "background: transparent",
      "color-scheme: light dark",
    ].join(";");

    const frame = doc.createXULElement("iframe");
    frame.style.cssText = "width: 230px; height: 190px; border: none; display: block;";
    frame.setAttribute("src", CHROME_BASE + "action-popup.html?mode=mini");
    panel.append(frame);
    doc.documentElement.append(panel);

    /** @type {Promise<void>} */
    const readyPromise = new Promise((resolve, reject) => {
      const deadline = Date.now() + 15000;
      const poll = () => {
        if (!isWindowAlive(hostWindow) || isDeadObject(frame)) {
          reject(new Error("Host window closed while loading Yomitan action popup"));
          return;
        }
        const fw = frame.contentWindow;
        if (fw?.__yomitanActionPopup) {
          this._hostWindowByFrameWin.set(fw, hostWindow);
          resolve();
          return;
        }
        if (fw?.document?.documentElement?.dataset?.error) {
          reject(new Error(fw.document.documentElement.dataset.error));
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error("Timed out waiting for Yomitan action popup"));
          return;
        }
        (hostWindow.setTimeout || setTimeout)(poll, 30);
      };
      poll();
    });

    const onHostKeyDown = (/** @type {KeyboardEvent} */ event) => {
      if (event.key !== "Escape" || panel.state !== "open") return;
      event.preventDefault();
      event.stopPropagation();
      this.hideForWindow(hostWindow);
    };
    const onHostPointerDown = (/** @type {PointerEvent} */ event) => {
      if (panel.state !== "open") return;
      const frameDoc = frame.contentWindow?.document;
      const target = /** @type {Node | null} */ (event.target);
      if (
        target &&
        typeof target.nodeType === "number" &&
        (panel.contains(target) || (frameDoc && target.ownerDocument === frameDoc))
      ) {
        return;
      }
      // `Element` is not defined in the bootstrap scope.
      if (/** @type {Element | null} */ (target)?.closest?.(".yomitan-toolbar-button")) {
        return;
      }
      const bounds = entry?.lastPanelBounds;
      if (
        bounds &&
        typeof event.screenX === "number" &&
        typeof event.screenY === "number" &&
        event.screenX >= bounds.x - 6 &&
        event.screenX <= bounds.x + bounds.width + 6 &&
        event.screenY >= bounds.y - 6 &&
        event.screenY <= bounds.y + bounds.height + 6
      ) {
        return;
      }
      this.hideForWindow(hostWindow);
    };
    const onHostTabSelect = () => {
      if (panel.state === "open") {
        this.hideForWindow(hostWindow);
      }
    };
    const onUnload = () => this.removeForWindow(hostWindow);

    const cleanupListeners = () => {
      if (!isWindowAlive(hostWindow)) return;
      try {
        hostWindow.removeEventListener("unload", onUnload);
        hostWindow.removeEventListener("keydown", onHostKeyDown, true);
        hostWindow.removeEventListener("pointerdown", onHostPointerDown, true);
        doc.removeEventListener("TabSelect", onHostTabSelect, true);
      } catch {}
    };

    hostWindow.addEventListener("unload", onUnload, {once: true});
    hostWindow.addEventListener("keydown", onHostKeyDown, true);
    hostWindow.addEventListener("pointerdown", onHostPointerDown, true);
    doc.addEventListener("TabSelect", onHostTabSelect, true);

    entry = {panel, frame, readyPromise, lastPanelBounds: null, cleanupListeners};
    this._byWindow.set(hostWindow, entry);
    this._windows.add(hostWindow);

    await readyPromise;
    return entry;
  }

  /**
   * Compute screen coordinates for an anchor element (possibly inside a nested iframe).
   * @param {Element} anchorEl
   * @param {Window} hostWindow
   * @returns {{left: number, top: number, right: number, bottom: number}}
   */
  _getAnchorScreenRect(anchorEl, hostWindow) {
    const rect = anchorEl.getBoundingClientRect();
    const anchorWin = anchorEl.ownerDocument?.defaultView;
    const screenX =
      typeof anchorWin?.mozInnerScreenX === "number" ? anchorWin.mozInnerScreenX : hostWindow.screenX || 0;
    const screenY =
      typeof anchorWin?.mozInnerScreenY === "number" ? anchorWin.mozInnerScreenY : hostWindow.screenY || 0;
    return {
      left: screenX + rect.left,
      top: screenY + rect.top,
      right: screenX + rect.right,
      bottom: screenY + rect.bottom,
    };
  }

  /**
   * Toggle the action popup anchored to the reader toolbar button.
   * @param {Element | null | undefined} anchorEl
   * @returns {Promise<boolean>} true if opened, false if closed or unavailable
   */
  async toggle(anchorEl) {
    const anchorWin = anchorEl?.ownerDocument?.defaultView ?? null;
    const hostWindow =
      getTopChromeWindow(anchorWin) || (typeof Zotero !== "undefined" ? Zotero.getMainWindow?.() : null);
    if (!isWindowAlive(hostWindow)) return false;

    const existing = this._byWindow.get(hostWindow);
    if (existing?.panel?.isConnected && (existing.panel.state === "open" || existing.panel.state === "showing")) {
      try {
        existing.panel.hidePopup();
      } catch {}
      return false;
    }

    const entry = await this._ensurePanel(hostWindow);
    const controller = entry.frame.contentWindow?.__yomitanActionPopup;
    await controller?.refresh?.();

    const isDark = this._getEffectiveTheme(hostWindow) === "dark";
    entry.panel.style.borderColor = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.18)";

    const initialSize = controller?.getSize?.() || {width: 230, height: 185};
    let width = Math.max(210, Math.min(360, initialSize.width));
    let height = Math.max(175, Math.min(360, initialSize.height));
    entry.frame.style.width = `${width}px`;
    entry.frame.style.height = `${height}px`;

    /** @param {number} w */
    const computePosition = (w) => {
      let x = Math.round((hostWindow.screenX || 0) + Math.max(16, (hostWindow.outerWidth || 800) - w - 24));
      let y = Math.round((hostWindow.screenY || 0) + 72);
      if (anchorEl) {
        const anchorRect = this._getAnchorScreenRect(anchorEl, hostWindow);
        const minX = (hostWindow.screenX || 0) + 8;
        const maxX = (hostWindow.screenX || 0) + Math.max(w + 16, (hostWindow.outerWidth || 800) - w - 8);
        x = Math.round(Math.max(minX, Math.min(maxX, anchorRect.right - w)));
        y = Math.round(anchorRect.bottom + 4);
      }
      return {x, y};
    };

    let {x, y} = computePosition(width);
    entry.lastPanelBounds = {x, y, width, height};
    entry.panel.openPopupAtScreen(x, y, false);

    // Measure again once the XUL panel is open so Gecko computes real CSS layout dimensions.
    await new Promise((resolve) => {
      if (typeof hostWindow.requestAnimationFrame === "function") {
        hostWindow.requestAnimationFrame(() => resolve(undefined));
      } else {
        setTimeout(() => resolve(undefined), 0);
      }
    });
    const measured = controller?.getSize?.();
    if (measured) {
      const nextWidth = Math.max(210, Math.min(360, measured.width));
      const nextHeight = Math.max(140, Math.min(360, measured.height));
      if (nextWidth !== width || nextHeight !== height) {
        width = nextWidth;
        height = nextHeight;
        entry.frame.style.width = `${width}px`;
        entry.frame.style.height = `${height}px`;
        ({x, y} = computePosition(width));
        entry.lastPanelBounds = {x, y, width, height};
        try {
          entry.panel.moveTo?.(x, y);
        } catch {}
      }
    }
    return true;
  }

  /**
   * @param {Window} frameWin
   * @returns {XULPopupPanelElement | null}
   */
  getPanelForFrame(frameWin) {
    const hostWindow = this._hostWindowByFrameWin.get(frameWin);
    return (hostWindow && this._byWindow.get(hostWindow)?.panel) || null;
  }

  /** @param {Window | null | undefined} hostWindow */
  hideForWindow(hostWindow) {
    if (!hostWindow) return;
    const entry = this._byWindow.get(hostWindow);
    try {
      if (entry?.panel?.state && entry.panel.state !== "closed") {
        entry.panel.hidePopup();
      }
    } catch {}
  }

  /** @param {Window | null | undefined} frameWin */
  hideByFrame(frameWin) {
    if (!frameWin) return;
    const hostWindow = this._hostWindowByFrameWin.get(frameWin);
    if (hostWindow) this.hideForWindow(hostWindow);
  }

  hideAll() {
    for (const win of [...this._windows]) {
      this.hideForWindow(win);
    }
  }

  cleanupAll() {
    for (const win of [...this._windows]) {
      this.removeForWindow(win);
    }
  }
}
