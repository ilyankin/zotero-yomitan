import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {PopupManager} from "../../src/host/popup.js";

function createEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture?.capture ?? capture)}`;
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture?.capture ?? capture)}`;
      listeners.get(key)?.delete(fn);
    },
    dispatch(type, event = {}, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      for (const fn of [...(listeners.get(key) || [])]) {
        fn(event);
      }
    },
    listenerCount(type, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      return listeners.get(key)?.size || 0;
    },
  };
}

function createFakeHostWindow({theme = "zotero-light", outerWidth = 1000, outerHeight = 700} = {}) {
  const winEvents = createEventTarget();
  const docEvents = createEventTarget();
  const movedTo = [];
  const openedAt = [];
  let hiddenCount = 0;

  const controller = {
    async showContent() {
      return {displayMode: "default"};
    },
    async lookupText() {
      return {displayMode: "default"};
    },
    onVisibilityChange() {},
    clear() {},
  };

  const frameWin = {__yomitanPopup: controller};
  const panelEvents = createEventTarget();
  const panel = {
    id: "",
    nodeType: 1,
    isConnected: true,
    state: "closed",
    style: {cssText: "", colorScheme: "", borderColor: ""},
    attributes: new Map(),
    children: [],
    setAttribute(name, value) {
      this.attributes.set(name, value);
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
    addEventListener: panelEvents.addEventListener.bind(panelEvents),
    removeEventListener: panelEvents.removeEventListener.bind(panelEvents),
    contains(node) {
      return node === this || this.children.includes(node);
    },
    openPopupAtScreen(x, y) {
      this.state = "open";
      openedAt.push({x, y});
    },
    moveTo(x, y) {
      movedTo.push({x, y});
    },
    hidePopup() {
      this.state = "closed";
      hiddenCount += 1;
      panelEvents.dispatch("popuphidden", {}, false);
    },
    remove() {
      this.isConnected = false;
    },
  };

  const frame = {
    style: {cssText: "", width: "", height: ""},
    attributes: new Map(),
    setAttribute(name, value) {
      this.attributes.set(name, value);
    },
    contentWindow: frameWin,
  };

  const hostWindow = {
    closed: false,
    screenX: 0,
    screenY: 0,
    outerWidth,
    outerHeight,
    setTimeout,
    addEventListener: winEvents.addEventListener.bind(winEvents),
    removeEventListener: winEvents.removeEventListener.bind(winEvents),
    document: {
      addEventListener: docEvents.addEventListener.bind(docEvents),
      removeEventListener: docEvents.removeEventListener.bind(docEvents),
      getElementById() {
        return null;
      },
      createXULElement(tag) {
        if (tag === "panel") return panel;
        if (tag === "iframe") return frame;
        throw new Error(`Unexpected tag ${tag}`);
      },
      documentElement: {
        append() {},
      },
    },
  };

  return {
    hostWindow,
    winEvents,
    docEvents,
    panel,
    frame,
    frameWin,
    movedTo,
    openedAt,
    getHiddenCount: () => hiddenCount,
    theme,
  };
}

describe("PopupManager", () => {
  it("hides open popup on Escape, outside pointerdown, and TabSelect on hostWindow", async () => {
    const fake = createFakeHostWindow({theme: "zotero-dark"});
    let cleared = 0;
    const manager = new PopupManager({
      getEffectiveTheme: () => fake.theme,
      clearActiveHighlight: () => {
        cleared += 1;
      },
      setActiveHighlight: () => {},
      onActiveWindow: () => {},
    });

    const anchor = {left: 100, top: 100, right: 150, bottom: 120};
    await manager.showPopupContent(fake.hostWindow, {state: {}}, anchor);
    assert.equal(fake.panel.state, "open");
    assert.equal(fake.panel.style.colorScheme, "dark");

    // Pointerdown inside panel or within panel screen bounds (e.g. rounded corner) does not hide it
    fake.winEvents.dispatch("pointerdown", {target: fake.panel}, true);
    assert.equal(fake.panel.state, "open");
    fake.winEvents.dispatch("pointerdown", {target: {nodeType: 1}, screenX: 102, screenY: 132}, true);
    assert.equal(fake.panel.state, "open");

    // Escape on hostWindow closes popup and prevents default
    let prevented = false;
    let stopped = false;
    fake.winEvents.dispatch(
      "keydown",
      {
        key: "Escape",
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      },
      true,
    );
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(fake.panel.state, "closed");
    assert.equal(cleared >= 1, true);

    // Outside pointerdown closes popup
    await manager.showPopupContent(fake.hostWindow, {state: {}}, anchor);
    assert.equal(fake.panel.state, "open");
    fake.winEvents.dispatch("pointerdown", {target: {nodeType: 1}}, true);
    assert.equal(fake.panel.state, "closed");

    // TabSelect closes popup
    await manager.showPopupContent(fake.hostWindow, {state: {}}, anchor);
    assert.equal(fake.panel.state, "open");
    fake.docEvents.dispatch("TabSelect", {}, true);
    assert.equal(fake.panel.state, "closed");

    // Cleanup removes listeners without recursion
    manager.removePopupForWindow(fake.hostWindow);
    assert.equal(fake.winEvents.listenerCount("keydown", true), 0);
    assert.equal(fake.winEvents.listenerCount("pointerdown", true), 0);
    assert.equal(fake.winEvents.listenerCount("resize", false), 0);
    assert.equal(fake.docEvents.listenerCount("TabSelect", true), 0);
  });

  it("re-clamps open popup position on resizePopup and hostWindow resize", async () => {
    const fake = createFakeHostWindow({outerWidth: 900, outerHeight: 600});
    const manager = new PopupManager({
      getEffectiveTheme: () => "zotero-light",
      clearActiveHighlight: () => {},
      setActiveHighlight: () => {},
      onActiveWindow: () => {},
    });

    await manager.lookupTextInPopup(fake.hostWindow, "日本語", {left: 600, top: 400, right: 660, bottom: 420});
    assert.equal(fake.panel.state, "open");
    assert.equal(fake.panel.style.colorScheme, "light");

    manager.resizePopup(fake.frameWin, 700, 500);
    assert.equal(fake.frame.style.width, "700px");
    assert.equal(fake.frame.style.height, "500px");
    assert.equal(fake.movedTo.length, 1);
    assert.equal(fake.movedTo[0].x <= 900 - 700 - 12, true);
    assert.equal(fake.movedTo[0].y <= 600 - 500 - 12, true);

    fake.hostWindow.outerWidth = 800;
    fake.hostWindow.outerHeight = 550;
    fake.winEvents.dispatch("resize", {}, false);
    assert.equal(fake.movedTo.length, 2);
    assert.equal(fake.movedTo[1].x <= 800 - 700 - 12, true);
    assert.equal(fake.movedTo[1].y <= 550 - 500 - 12, true);
  });
});
