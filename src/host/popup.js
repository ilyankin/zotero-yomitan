import {computePopupGeometry} from "../core/popup-geometry.js";
import {normalizeLookupText} from "../core/text-normalization.js";
import {CHROME_BASE, POPUP_PANEL_ID} from "./constants.js";
import {isDeadObject, isWindowAlive} from "./platform.js";

/**
 * @typedef {{
 *   panel: XULPopupPanelElement,
 *   frame: XULIFrameElement,
 *   readyPromise: Promise<import("../../types/runtime.js").PopupController>,
 *   width: number,
 *   height: number,
 *   lastAnchorRect: import("../../types/runtime.js").AnchorRect | null,
 *   lastLayout: import("../../types/runtime.js").PopupLayoutOptions,
 *   lastPanelBounds: {x: number, y: number, width: number, height: number} | null,
 *   cleanupListeners?: () => void,
 *   onUnload?: () => void,
 * }} PopupEntry
 */

export class PopupManager {
  /**
   * @param {{
   *   getEffectiveTheme: (win: Window) => string,
   *   clearActiveHighlight: () => void,
   *   setActiveHighlight: (clearer: (() => void) | null) => void,
   *   onActiveWindow: (win: Window) => void,
   * }} callbacks
   */
  constructor({getEffectiveTheme, clearActiveHighlight, setActiveHighlight, onActiveWindow}) {
    this._getEffectiveTheme = getEffectiveTheme;
    this._clearActiveHighlight = clearActiveHighlight;
    this._setActiveHighlight = setActiveHighlight;
    this._onActiveWindow = onActiveWindow;
    /** @type {WeakMap<Window, PopupEntry>} */
    this._popupByWindow = new WeakMap();
    /** @type {Set<Window>} */
    this._popupWindows = new Set();
    /** @type {WeakMap<Window, Window>} */
    this._popupHostWindowByFrameWin = new WeakMap();
    /** @type {WeakMap<Window, import("../../types/runtime.js").PopupController>} */
    this._popupControllerByFrameWin = new WeakMap();
  }

  /**
   * @param {Window} frameWin
   * @param {import("../../types/runtime.js").PopupController} controller
   */
  registerPopupController(frameWin, controller) {
    this._popupControllerByFrameWin.set(frameWin, controller);
  }

  /** @param {Window | null | undefined} win */
  removePopupForWindow(win) {
    if (!win) return;
    const entry = this._popupByWindow.get(win);
    if (entry) {
      if (typeof entry.cleanupListeners === "function") {
        entry.cleanupListeners();
      } else if (entry.onUnload && isWindowAlive(win)) {
        win.removeEventListener("unload", entry.onUnload);
      }
      try {
        entry.frame?.contentWindow?.__yomitanPopup?.clear?.();
      } catch {}
      try {
        if (entry.panel?.state && entry.panel.state !== "closed") {
          entry.panel.hidePopup();
        }
      } catch {}
      try {
        entry.panel?.remove?.();
      } catch {}
      this._popupByWindow.delete(win);
    }
    this._popupWindows.delete(win);
  }

  /**
   * @param {Window} hostWindow
   * @returns {Promise<PopupEntry>}
   */
  async _ensurePopup(hostWindow) {
    let entry = this._popupByWindow.get(hostWindow);
    if (entry && entry.panel.isConnected) {
      await entry.readyPromise;
      return entry;
    }

    if (entry) this.removePopupForWindow(hostWindow);
    const doc = hostWindow.document;
    doc.getElementById(POPUP_PANEL_ID)?.remove();

    const panel = doc.createXULElement("panel");
    panel.id = POPUP_PANEL_ID;
    panel.setAttribute("noautohide", "true");
    panel.setAttribute("noautofocus", "true");
    panel.setAttribute("level", "floating");
    panel.style.cssText = [
      "padding: 0",
      "margin: 0",
      "border: 1px solid var(--material-border, rgba(128, 128, 128, 0.35))",
      "border-radius: 8px",
      "overflow: hidden",
      "box-shadow: 0 8px 28px rgba(0, 0, 0, 0.25)",
      "background: transparent",
      "color-scheme: light dark",
    ].join(";");

    const frame = doc.createXULElement("iframe");
    frame.style.cssText = "width: 440px; height: 340px; border: none; display: block;";
    frame.setAttribute("src", CHROME_BASE + "popup.html");
    panel.append(frame);
    doc.documentElement.append(panel);

    panel.addEventListener("popuphidden", (event) => {
      // A select menu is a child of the panel; closing it must not count as closing the popup.
      if (event.target !== panel) return;
      try {
        frame.contentWindow?.__yomitanPopup?.onVisibilityChange?.(false);
      } catch {}
      this._clearActiveHighlight();
    });

    /** @type {Promise<import("../../types/runtime.js").PopupController>} */
    const readyPromise = new Promise((resolve, reject) => {
      const deadline = Date.now() + 15000;
      const poll = () => {
        if (!isWindowAlive(hostWindow) || isDeadObject(frame)) {
          reject(new Error("Host window closed while loading Yomitan popup"));
          return;
        }
        const fw = frame.contentWindow;
        if (fw?.__yomitanPopup) {
          this._popupHostWindowByFrameWin.set(fw, hostWindow);
          resolve(fw.__yomitanPopup);
          return;
        }
        if (fw?.document?.documentElement?.dataset?.error) {
          reject(new Error(fw.document.documentElement.dataset.error));
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error("Timed out waiting for Yomitan popup"));
          return;
        }
        hostWindow.setTimeout(poll, 30);
      };
      poll();
    });

    const onHostKeyDown = (/** @type {KeyboardEvent} */ event) => {
      if (event.key !== "Escape" || panel.state !== "open") return;
      event.preventDefault();
      event.stopPropagation();
      this.hidePopupForWindow(hostWindow);
    };
    const onHostPointerDown = (/** @type {PointerEvent} */ event) => {
      if (panel.state !== "open") return;
      const frameDoc = frame.contentWindow?.document;
      if (frameDoc?.documentElement?.dataset?.isResizing === "true") return;
      const target = /** @type {Node | null} */ (event.target);
      if (
        target &&
        typeof target.nodeType === "number" &&
        (panel.contains(target) || (frameDoc && target.ownerDocument === frameDoc))
      ) {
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
      this.hidePopupForWindow(hostWindow);
    };
    const onHostTabSelect = () => {
      if (panel.state === "open") {
        this.hidePopupForWindow(hostWindow);
      }
    };
    const onHostResize = () => {
      if (panel.state !== "open" || !entry?.lastAnchorRect) return;
      this._positionPopup(hostWindow, entry, entry.lastAnchorRect, entry.lastLayout);
    };
    const cleanupListeners = () => {
      if (!isWindowAlive(hostWindow)) return;
      hostWindow.removeEventListener("unload", onUnload);
      hostWindow.removeEventListener("keydown", onHostKeyDown, true);
      hostWindow.removeEventListener("pointerdown", onHostPointerDown, true);
      hostWindow.removeEventListener("resize", onHostResize);
      doc.removeEventListener("TabSelect", onHostTabSelect, true);
    };
    const onUnload = () => this.removePopupForWindow(hostWindow);
    entry = {
      panel,
      frame,
      readyPromise,
      width: 440,
      height: 340,
      lastAnchorRect: null,
      lastLayout: {},
      lastPanelBounds: null,
      cleanupListeners,
    };
    this._popupByWindow.set(hostWindow, entry);
    this._popupWindows.add(hostWindow);
    // Clean up automatically if hostWindow is a detached reader window.
    hostWindow.addEventListener("unload", onUnload, {once: true});
    hostWindow.addEventListener("keydown", onHostKeyDown, true);
    hostWindow.addEventListener("pointerdown", onHostPointerDown, true);
    hostWindow.addEventListener("resize", onHostResize);
    doc.addEventListener("TabSelect", onHostTabSelect, true);
    await readyPromise;
    return entry;
  }

  /**
   * @param {PopupEntry} entry
   * @param {string} theme
   */
  _applyPanelTheme(entry, theme) {
    const isDark = theme === "dark" || theme === "zotero-dark";
    entry.panel.style.colorScheme = isDark ? "dark" : "light";
    entry.panel.style.borderColor = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.18)";
  }

  /**
   * @param {Window} hostWindow
   * @param {PopupEntry} entry
   * @param {import("../../types/runtime.js").AnchorRect} anchorRect
   * @param {import("../../types/runtime.js").PopupLayoutOptions} [layout]
   */
  _positionPopup(hostWindow, entry, anchorRect, layout = {}) {
    entry.lastAnchorRect = anchorRect;
    entry.lastLayout = layout;
    const {panel, frame} = entry;
    const {x, y, width, height} = computePopupGeometry({
      windowBounds: {
        screenX: hostWindow.screenX,
        screenY: hostWindow.screenY,
        outerWidth: hostWindow.outerWidth,
        outerHeight: hostWindow.outerHeight,
      },
      popupSize: {width: entry.width, height: entry.height},
      anchorRect,
      layout,
    });
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    entry.lastPanelBounds = {x, y, width, height};

    if (panel.state === "open") {
      panel.moveTo(x, y);
    } else {
      panel.openPopupAtScreen(x, y, false);
    }
  }

  /**
   * @param {Window} hostWindow
   * @param {import("../../types/runtime.js").PopupContentDetails} details
   * @param {import("../../types/runtime.js").AnchorRect} anchorRect
   * @param {(() => void) | null} [onHideClearHighlight]
   * @param {{writingMode?: string}} [meta]
   */
  async showPopupContent(hostWindow, details, anchorRect, onHideClearHighlight = null, meta = {}) {
    if (!isWindowAlive(hostWindow)) return;
    this._setActiveHighlight(onHideClearHighlight);
    this._onActiveWindow(hostWindow);

    const entry = await this._ensurePopup(hostWindow);
    const controller = await entry.readyPromise;
    const effectiveTheme = details?.state?.pageTheme || this._getEffectiveTheme(hostWindow);
    if (details?.state && !details.state.pageTheme) {
      details.state.pageTheme = effectiveTheme;
    }
    this._applyPanelTheme(entry, effectiveTheme);
    const layout = await controller.showContent(details);
    this._positionPopup(hostWindow, entry, anchorRect, {...layout, writingMode: meta.writingMode});
    controller.onVisibilityChange?.(true);
  }

  /**
   * @param {Window} hostWindow
   * @param {unknown} text
   * @param {import("../../types/runtime.js").AnchorRect} anchorRect
   * @param {import("../../types/runtime.js").PopupLookupExtra} [extra]
   */
  async lookupTextInPopup(hostWindow, text, anchorRect, extra = {}) {
    if (!isWindowAlive(hostWindow)) return;
    const normalized = normalizeLookupText(text);
    if (!normalized) return;
    this._onActiveWindow(hostWindow);
    const entry = await this._ensurePopup(hostWindow);
    const controller = await entry.readyPromise;
    const effectiveTheme = extra.pageTheme || this._getEffectiveTheme(hostWindow);
    this._applyPanelTheme(entry, effectiveTheme);
    const layout = await controller.lookupText(normalized, {
      ...extra,
      pageTheme: effectiveTheme,
    });
    this._positionPopup(hostWindow, entry, anchorRect, {...layout, writingMode: extra.writingMode});
    controller.onVisibilityChange?.(true);
  }

  /** @param {Window | null | undefined} hostWindow */
  hidePopupForWindow(hostWindow) {
    if (isWindowAlive(hostWindow)) {
      const entry = this._popupByWindow.get(hostWindow);
      if (entry?.panel && !isDeadObject(entry.panel) && entry.panel.state !== "closed") {
        entry.panel.hidePopup();
      }
    }
    this._clearActiveHighlight();
  }

  hideAllPopups() {
    for (const win of [...this._popupWindows]) {
      this.hidePopupForWindow(win);
    }
    this._clearActiveHighlight();
  }

  /**
   * @param {Window | null | undefined} frameWin
   * @returns {Window | null}
   */
  resolveHostWindowForPopupFrame(frameWin) {
    if (!frameWin || isDeadObject(frameWin)) return null;
    const mapped = this._popupHostWindowByFrameWin.get(frameWin);
    if (isWindowAlive(mapped)) return mapped;
    for (const win of this._popupWindows) {
      if (!isWindowAlive(win)) continue;
      const entry = this._popupByWindow.get(win);
      if (entry && !isDeadObject(entry.frame) && entry.frame.contentWindow === frameWin) {
        this._popupHostWindowByFrameWin.set(frameWin, win);
        return win;
      }
    }
    for (const win of (typeof Zotero !== "undefined" ? Zotero.getMainWindows?.() : null) || []) {
      if (!isWindowAlive(win)) continue;
      const entry = this._popupByWindow.get(win);
      if (entry && !isDeadObject(entry.frame) && entry.frame.contentWindow === frameWin) {
        this._popupHostWindowByFrameWin.set(frameWin, win);
        return win;
      }
    }
    return null;
  }

  /**
   * @param {Window} frameWin
   * @returns {XULPopupPanelElement | null}
   */
  getPanelForFrame(frameWin) {
    const win = this.resolveHostWindowForPopupFrame(frameWin);
    return (win && this._popupByWindow.get(win)?.panel) || null;
  }

  /** @param {Window | null | undefined} frameWin */
  hidePopup(frameWin) {
    const win = this.resolveHostWindowForPopupFrame(frameWin);
    if (win) this.hidePopupForWindow(win);
  }

  /** @param {Window | null | undefined} frameWin @param {number} width @param {number} height */
  resizePopup(frameWin, width, height) {
    const win = this.resolveHostWindowForPopupFrame(frameWin);
    if (!win) return;
    const entry = this._popupByWindow.get(win);
    if (!entry) return;
    entry.width = width;
    entry.height = height;
    entry.frame.style.width = `${width}px`;
    entry.frame.style.height = `${height}px`;
    if (entry.panel.state === "open" && entry.lastAnchorRect) {
      this._positionPopup(win, entry, entry.lastAnchorRect, entry.lastLayout);
    }
  }

  cleanupAll() {
    for (const win of [...this._popupWindows]) {
      this.removePopupForWindow(win);
    }
    for (const win of (typeof Zotero !== "undefined" ? Zotero.getMainWindows?.() : null) || []) {
      this.removePopupForWindow(win);
      win.document.getElementById(POPUP_PANEL_ID)?.remove();
    }
  }
}
