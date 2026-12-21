import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {computePopupGeometry} from "../../src/core/popup-geometry.js";

const baseWindow = {screenX: 100, screenY: 50, outerWidth: 1200, outerHeight: 800};
const baseSize = {width: 440, height: 340};

describe("computePopupGeometry", () => {
  it("positions below anchor by default, handles exact boundaries, and flips above when bottom overflows", () => {
    const below = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 200, right: 360, bottom: 220},
      layout: {horizontalOffset: 15, verticalOffset: 10, scale: 2},
    });
    assert.deepEqual(below, {x: 330, y: 240, width: 440, height: 340});

    // Fits exactly at bottom margin (winBottom - margin = 838; y = 498, y + height = 838) -> no flip
    const exactBottom = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 470, right: 360, bottom: 488},
    });
    assert.deepEqual(exactBottom, {x: 300, y: 498, width: 440, height: 340});

    // 1px past bottom margin and top flips cleanly to exact top margin (top - 10 - 340 = 62 = screenTop + margin)
    const flippedAbove = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 412, right: 360, bottom: 489},
    });
    assert.deepEqual(flippedAbove, {x: 300, y: 62, width: 440, height: 340});

    // Overflow below AND cannot fit above -> stays clamped at bottom
    const cannotFlipAbove = computePopupGeometry({
      windowBounds: {screenX: 100, screenY: 50, outerWidth: 1200, outerHeight: 420},
      popupSize: baseSize,
      anchorRect: {left: 300, top: 200, right: 360, bottom: 220},
    });
    assert.deepEqual(cannotFlipAbove, {x: 300, y: 118, width: 440, height: 340});
  });

  it("positions above anchor when horizontalTextPosition is above and respects flip boundaries", () => {
    const above = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 500, right: 360, bottom: 520},
      layout: {horizontalTextPosition: "above", verticalOffset: 10},
    });
    assert.deepEqual(above, {x: 300, y: 150, width: 440, height: 340});

    // Exact top margin (412 - 10 - 340 = 62) -> no flip
    const exactTop = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 412, right: 360, bottom: 430},
      layout: {horizontalTextPosition: "above", verticalOffset: 10},
    });
    assert.deepEqual(exactTop, {x: 300, y: 62, width: 440, height: 340});

    // Overflows top by 1px and fits exactly at bottom margin (488 + 10 + 340 = 838) -> flips below
    const flippedBelow = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 411, right: 360, bottom: 488},
      layout: {horizontalTextPosition: "above", verticalOffset: 10},
    });
    assert.deepEqual(flippedBelow, {x: 300, y: 498, width: 440, height: 340});

    // Overflows top AND cannot fit below (489 + 10 + 340 = 839 > 838) -> clamps to top
    const cannotFlipBelow = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 411, right: 360, bottom: 489},
      layout: {horizontalTextPosition: "above", verticalOffset: 10},
    });
    assert.deepEqual(cannotFlipBelow, {x: 300, y: 62, width: 440, height: 340});
  });

  it("handles vertical writing modes with before/after/left/right/default, scale, and flip boundaries", () => {
    // Horizontal writingMode ignores verticalTextPosition
    const horizontalIgnoresVertical = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 400, top: 200, right: 420, bottom: 260},
      layout: {writingMode: "horizontal-tb", verticalTextPosition: "left"},
    });
    assert.deepEqual(horizontalIgnoresVertical, {x: 400, y: 270, width: 440, height: 340});

    // Vertical writingMode with verticalTextPosition=default uses horizontal layout
    const verticalDefault = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 400, top: 200, right: 420, bottom: 260},
      layout: {writingMode: "vertical-rl", verticalTextPosition: "default"},
    });
    assert.deepEqual(verticalDefault, {x: 400, y: 270, width: 440, height: 340});

    // vertical-rl before -> right, scaled offsets
    const verticalRlBefore = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 400, top: 200, right: 420, bottom: 260},
      layout: {
        writingMode: "vertical-rl",
        verticalTextPosition: "before",
        horizontalOffset2: 12,
        verticalOffset2: 5,
        scale: 2,
      },
    });
    assert.deepEqual(verticalRlBefore, {x: 444, y: 210, width: 440, height: 340});

    // vertical-rl after -> left
    const verticalRlAfter = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 600, top: 200, right: 620, bottom: 260},
      layout: {writingMode: "vertical-rl", verticalTextPosition: "after"},
    });
    assert.deepEqual(verticalRlAfter, {x: 150, y: 200, width: 440, height: 340});

    // vertical-lr before -> left, fits cleanly without flipping
    const verticalLrBeforeFits = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 562, top: 200, right: 582, bottom: 260},
      layout: {writingMode: "vertical-lr", verticalTextPosition: "before"},
    });
    assert.deepEqual(verticalLrBeforeFits, {x: 112, y: 200, width: 440, height: 340});

    // vertical-lr before -> overflows left by 1px and fits right at exact winRight - margin (838 + 10 + 440 = 1288)
    const verticalLrBeforeFlipsRight = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 561, top: 200, right: 838, bottom: 260},
      layout: {writingMode: "vertical-lr", verticalTextPosition: "before"},
    });
    assert.deepEqual(verticalLrBeforeFlipsRight, {x: 848, y: 200, width: 440, height: 340});

    // vertical-lr before -> overflows left AND cannot fit right (839 + 10 + 440 = 1289 > 1288) -> clamps left
    const verticalLeftCannotFlip = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 561, top: 200, right: 839, bottom: 260},
      layout: {writingMode: "vertical-lr", verticalTextPosition: "before"},
    });
    assert.deepEqual(verticalLeftCannotFlip, {x: 112, y: 200, width: 440, height: 340});

    // vertical-lr after -> right, fits at exact right margin (838 + 10 + 440 = 1288)
    const verticalLrAfterExactRight = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 800, top: 200, right: 838, bottom: 260},
      layout: {writingMode: "vertical-lr", verticalTextPosition: "after"},
    });
    assert.deepEqual(verticalLrAfterExactRight, {x: 848, y: 200, width: 440, height: 340});

    // vertical-lr after -> overflows right by 1px, fits left at exact left margin (562 - 10 - 440 = 112)
    const verticalRightFlipsLeft = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 562, top: 200, right: 839, bottom: 260},
      layout: {writingMode: "vertical-lr", verticalTextPosition: "after"},
    });
    assert.deepEqual(verticalRightFlipsLeft, {x: 112, y: 200, width: 440, height: 340});

    // vertical-lr after -> overflows right AND cannot fit left (561 - 10 - 440 = 111 < 112) -> clamps right
    const verticalRightCannotFlip = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 561, top: 200, right: 839, bottom: 260},
      layout: {writingMode: "vertical-lr", verticalTextPosition: "after"},
    });
    assert.deepEqual(verticalRightCannotFlip, {x: 848, y: 200, width: 440, height: 340});

    // explicit left/right in vertical mode
    const verticalExplicitRight = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 400, top: 200, right: 420, bottom: 260},
      layout: {writingMode: "vertical-rl", verticalTextPosition: "right"},
    });
    assert.deepEqual(verticalExplicitRight, {x: 430, y: 200, width: 440, height: 340});
  });

  it("handles full-width display mode for top, bottom, default, and above-cursor boundaries", () => {
    const top = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 400, right: 340, bottom: 420},
      layout: {displayMode: "full-width", fullWidthPosition: "top"},
    });
    assert.deepEqual(top, {x: 112, y: 98, width: 1176, height: 340});

    const bottomDefault = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 400, right: 340, bottom: 420},
      layout: {displayMode: "full-width"},
    });
    assert.deepEqual(bottomDefault, {x: 112, y: 498, width: 1176, height: 340});

    // above-cursor exact top margin (410 - 340 - 8 = 62 === screenTop + margin) -> stays above
    const aboveCursorExact = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 410, right: 340, bottom: 430},
      layout: {displayMode: "full-width", fullWidthPosition: "above-cursor"},
    });
    assert.deepEqual(aboveCursorExact, {x: 112, y: 62, width: 1176, height: 340});

    // above-cursor 1px above top margin -> flips below
    const aboveCursorFlipsDown = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 300, top: 409, right: 340, bottom: 430},
      layout: {displayMode: "full-width", fullWidthPosition: "above-cursor"},
    });
    assert.deepEqual(aboveCursorFlipsDown, {x: 112, y: 438, width: 1176, height: 340});

    // narrow window clamps full-width minimum to 320
    const narrowFullWidth = computePopupGeometry({
      windowBounds: {screenX: 0, screenY: 0, outerWidth: 280, outerHeight: 800},
      popupSize: baseSize,
      anchorRect: {left: 50, top: 400, right: 80, bottom: 420},
      layout: {displayMode: "full-width", fullWidthPosition: "bottom"},
    });
    assert.equal(narrowFullWidth.width, 320);
    assert.equal(narrowFullWidth.x, 12);
  });

  it("handles missing/non-finite window bounds, invalid scale, and tight clamping", () => {
    const defaults = computePopupGeometry({
      windowBounds: null,
      popupSize: baseSize,
      anchorRect: {left: 100, top: 100, right: 120, bottom: 120},
      layout: {scale: NaN, horizontalOffset: 10, verticalOffset: 10},
    });
    assert.deepEqual(defaults, {x: 110, y: 130, width: 440, height: 340});

    const nonFinite = computePopupGeometry({
      windowBounds: {screenX: Infinity, screenY: NaN, outerWidth: -10, outerHeight: Infinity},
      popupSize: baseSize,
      anchorRect: {left: 1100, top: 750, right: 1150, bottom: 770},
      layout: {scale: 0, horizontalOffset: 10, verticalOffset: 10},
    });
    assert.deepEqual(nonFinite, {x: 1200 - 440 - 12, y: 750 - 10 - 340, width: 440, height: 340});

    // Popup larger than window clamps to screenLeft + margin and screenTop + margin
    const tinyWin = computePopupGeometry({
      windowBounds: {screenX: 200, screenY: 100, outerWidth: 300, outerHeight: 200},
      popupSize: baseSize,
      anchorRect: {left: 450, top: 280, right: 460, bottom: 290},
    });
    assert.deepEqual(tinyWin, {x: 212, y: 112, width: 440, height: 340});

    // Popup fits right edge exactly (848 + 440 = 1288 = winRight - margin)
    const exactRight = computePopupGeometry({
      windowBounds: baseWindow,
      popupSize: baseSize,
      anchorRect: {left: 848, top: 200, right: 860, bottom: 220},
    });
    assert.deepEqual(exactRight, {x: 848, y: 230, width: 440, height: 340});
  });
});
