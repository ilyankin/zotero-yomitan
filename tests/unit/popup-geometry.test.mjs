import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {computePopupGeometry} from "../../src/core/popup-geometry.js";

const baseWindow = {screenX: 100, screenY: 50, outerWidth: 1200, outerHeight: 800};
const baseSize = {width: 440, height: 340};

describe("computePopupGeometry", () => {
  it("positions below anchor by default and flips above when bottom overflows", () => {
    const below = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 200, right: 360, bottom: 220},
    });
    assert.deepEqual(below, {x: 300, y: 230, width: 440, height: 340});

    const flippedAbove = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 700, right: 360, bottom: 720},
    });
    assert.deepEqual(flippedAbove, {x: 300, y: 350, width: 440, height: 340});
  });

  it("positions above anchor when horizontalTextPosition is above and flips below if needed", () => {
    const above = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 500, right: 360, bottom: 520},
      layout: {horizontalTextPosition: "above", verticalOffset: 10},
    });
    assert.deepEqual(above, {x: 300, y: 150, width: 440, height: 340});

    const flippedBelow = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 120, right: 360, bottom: 140},
      layout: {horizontalTextPosition: "above", verticalOffset: 10},
    });
    assert.deepEqual(flippedBelow, {x: 300, y: 150, width: 440, height: 340});
  });

  it("handles vertical writing modes with before/after/left/right and flip fallback", () => {
    const verticalRlBefore = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 400, top: 200, right: 420, bottom: 260},
      layout: {writingMode: "vertical-rl", verticalTextPosition: "before", horizontalOffset2: 12, verticalOffset2: 5},
    });
    assert.deepEqual(verticalRlBefore, {x: 432, y: 205, width: 440, height: 340});

    const verticalRlAfter = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 600, top: 200, right: 620, bottom: 260},
      layout: {writingMode: "vertical-rl", verticalTextPosition: "after"},
    });
    assert.deepEqual(verticalRlAfter, {x: 150, y: 200, width: 440, height: 340});

    const verticalLrBeforeFlipsRight = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 200, top: 200, right: 220, bottom: 260},
      layout: {writingMode: "vertical-lr", verticalTextPosition: "before"},
    });
    assert.deepEqual(verticalLrBeforeFlipsRight, {x: 230, y: 200, width: 440, height: 340});

    const verticalRightFlipsLeft = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 1100, top: 200, right: 1120, bottom: 260},
      layout: {writingMode: "vertical-lr", verticalTextPosition: "after"},
    });
    assert.deepEqual(verticalRightFlipsLeft, {x: 650, y: 200, width: 440, height: 340});
  });

  it("handles full-width display mode for top, bottom, and above-cursor positions", () => {
    const top = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 400, right: 340, bottom: 420},
      layout: {displayMode: "full-width", fullWidthPosition: "top"},
    });
    assert.deepEqual(top, {x: 112, y: 98, width: 1176, height: 340});

    const bottom = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 400, right: 340, bottom: 420},
      layout: {displayMode: "full-width", fullWidthPosition: "bottom"},
    });
    assert.deepEqual(bottom, {x: 112, y: 498, width: 1176, height: 340});

    const aboveCursorFits = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 500, right: 340, bottom: 520},
      layout: {displayMode: "full-width", fullWidthPosition: "above-cursor"},
    });
    assert.deepEqual(aboveCursorFits, {x: 112, y: 152, width: 1176, height: 340});

    const aboveCursorFlipsDown = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 100, right: 340, bottom: 120},
      layout: {displayMode: "full-width", fullWidthPosition: "above-cursor"},
    });
    assert.deepEqual(aboveCursorFlipsDown, {x: 112, y: 128, width: 1176, height: 340});
  });

  it("clamps popup coordinates into the host window and applies scale", () => {
    const scaledFlip = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 1280, top: 820, right: 1295, bottom: 840},
      layout: {scale: 1.5, horizontalOffset: 20, verticalOffset: 10},
    });
    assert.equal(scaledFlip.x, 100 + 1200 - 440 - 12);
    assert.equal(scaledFlip.y, 820 - 15 - 340);

    const clampedBottom = computePopupGeometry({
      windowBounds: {screenX: 100, screenY: 50, outerWidth: 1200, outerHeight: 420},
      popupSize: baseSize,
      anchorRect: {left: 300, top: 240, right: 340, bottom: 260},
    });
    assert.equal(clampedBottom.y, 50 + 420 - 340 - 12);

    const clampedLeftTop = computePopupGeometry({
      windowBounds: {screenX: 0, screenY: 0, outerWidth: 0, outerHeight: 0},
      popupSize: baseSize,
      anchorRect: {left: -50, top: -50, right: -40, bottom: -30},
    });
    assert.equal(clampedLeftTop.x, 12);
    assert.equal(clampedLeftTop.y, 12);
  });
});
