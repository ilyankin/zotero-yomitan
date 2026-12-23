import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {ActionPopupManager} from "../../src/host/action-popup.js";

function makeActionPopupEnv() {
  const elementsById = new Map();
  let refreshCalls = 0;
  const openCalls = [];
  let hideCalls = 0;
  let removed = 0;

  const frameWin = {
    __yomitanActionPopupReady: Promise.resolve(),
    __yomitanActionPopup: {
      async refresh() {
        refreshCalls += 1;
      },
      getSize() {
        return {width: 220, height: 180};
      },
    },
  };

  const doc = {
    documentElement: {
      append(el) {
        if (el.id) elementsById.set(el.id, el);
      },
    },
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    addEventListener() {},
    removeEventListener() {},
    createXULElement(tag) {
      const listeners = new Map();
      const el = {
        tagName: tag,
        id: "",
        style: {cssText: "", borderColor: "", width: "", height: ""},
        state: "closed",
        isConnected: true,
        children: [],
        contentWindow: tag === "iframe" ? frameWin : null,
        setAttribute() {},
        append(child) {
          this.children.push(child);
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
          if (tag === "iframe" && type === "load") {
            queueMicrotask(() => fn());
          }
        },
        openPopupAtScreen(x, y, isContextMenu) {
          openCalls.push({x, y, isContextMenu});
          this.state = "open";
        },
        hidePopup() {
          hideCalls += 1;
          this.state = "closed";
        },
        remove() {
          removed += 1;
          this.isConnected = false;
          if (this.id) elementsById.delete(this.id);
        },
      };
      return el;
    },
  };

  const hostWindow = {
    closed: false,
    screenX: 100,
    screenY: 50,
    outerWidth: 1200,
    outerHeight: 800,
    document: doc,
    setTimeout: (fn) => queueMicrotask(fn),
    addEventListener() {},
    removeEventListener() {},
  };

  const anchorEl = {
    ownerDocument: {
      defaultView: {
        closed: false,
        browsingContext: {topChromeWindow: hostWindow},
        mozInnerScreenX: 120,
        mozInnerScreenY: 80,
      },
    },
    getBoundingClientRect() {
      return {left: 900, top: 10, right: 928, bottom: 38};
    },
  };

  return {
    hostWindow,
    frameWin,
    anchorEl,
    elementsById,
    openCalls,
    get refreshCalls() {
      return refreshCalls;
    },
    get hideCalls() {
      return hideCalls;
    },
    get removed() {
      return removed;
    },
  };
}

describe("host/action-popup", () => {
  it("opens, toggles closed, hides by frame, and cleans up the action popup panel", async () => {
    const env = makeActionPopupEnv();
    const manager = new ActionPopupManager({
      getEffectiveTheme: () => "dark",
    });

    const opened = await manager.toggle(env.anchorEl);
    assert.equal(opened, true);
    assert.equal(env.refreshCalls, 1);
    assert.equal(env.openCalls.length, 1);
    assert.deepEqual(env.openCalls[0], {x: 828, y: 122, isContextMenu: false});

    const panel = env.elementsById.get("yomitan-action-popup-panel");
    assert.ok(panel);
    assert.equal(panel.state, "open");

    const toggledOff = await manager.toggle(env.anchorEl);
    assert.equal(toggledOff, false);
    assert.equal(env.hideCalls, 1);
    assert.equal(panel.state, "closed");

    await manager.toggle(env.anchorEl);
    assert.equal(panel.state, "open");
    manager.hideByFrame(env.frameWin);
    assert.equal(panel.state, "closed");

    manager.cleanupAll();
    assert.equal(env.removed, 1);
    assert.equal(env.elementsById.get("yomitan-action-popup-panel"), undefined);
  });
});
