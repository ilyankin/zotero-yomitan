/**
 * @param {{
 *   windowBounds?: import("../../types/runtime.js").WindowBounds | null,
 *   popupSize: import("../../types/runtime.js").PopupSize,
 *   anchorRect: import("../../types/runtime.js").AnchorRect,
 *   layout?: import("../../types/runtime.js").PopupLayoutOptions,
 *   margin?: number,
 * }} params
 * @returns {import("../../types/runtime.js").PopupGeometry}
 */
export function computePopupGeometry({windowBounds, popupSize, anchorRect, layout = {}, margin = 12}) {
  const screenLeft =
    typeof windowBounds?.screenX === "number" && Number.isFinite(windowBounds.screenX) ? windowBounds.screenX : 0;
  const screenTop =
    typeof windowBounds?.screenY === "number" && Number.isFinite(windowBounds.screenY) ? windowBounds.screenY : 0;
  const winWidth =
    typeof windowBounds?.outerWidth === "number" &&
    Number.isFinite(windowBounds.outerWidth) &&
    windowBounds.outerWidth > 0
      ? windowBounds.outerWidth
      : 1200;
  const winHeight =
    typeof windowBounds?.outerHeight === "number" &&
    Number.isFinite(windowBounds.outerHeight) &&
    windowBounds.outerHeight > 0
      ? windowBounds.outerHeight
      : 800;
  const winRight = screenLeft + winWidth;
  const winBottom = screenTop + winHeight;

  let width = popupSize.width;
  const height = popupSize.height;
  let x;
  let y;

  if (layout.displayMode === "full-width") {
    width = Math.max(320, winWidth - margin * 2);
    x = screenLeft + margin;
    const pos = layout.fullWidthPosition || "bottom";
    if (pos === "top") {
      y = screenTop + 48;
    } else if (pos === "above-cursor") {
      y = Math.round(anchorRect.top - height - 8);
      if (y < screenTop + margin) {
        y = Math.round(anchorRect.bottom + 8);
      }
    } else {
      y = winBottom - height - margin;
    }
  } else {
    const scale =
      typeof layout.scale === "number" && Number.isFinite(layout.scale) && layout.scale > 0 ? layout.scale : 1;
    const writingMode = layout.writingMode || "horizontal-tb";
    const isVertical = writingMode === "vertical-rl" || writingMode === "vertical-lr";
    const verticalPos = layout.verticalTextPosition || "default";

    if (isVertical && verticalPos !== "default") {
      const ox = Math.round((layout.horizontalOffset2 ?? 10) * scale);
      const oy = Math.round((layout.verticalOffset2 ?? 0) * scale);
      let side = verticalPos;
      if (side === "before") side = writingMode === "vertical-rl" ? "right" : "left";
      if (side === "after") side = writingMode === "vertical-rl" ? "left" : "right";

      if (side === "left") {
        x = Math.round(anchorRect.left - ox - width);
        if (x < screenLeft + margin && anchorRect.right + ox + width <= winRight - margin) {
          x = Math.round(anchorRect.right + ox);
        }
      } else {
        x = Math.round(anchorRect.right + ox);
        if (x + width > winRight - margin && anchorRect.left - ox - width >= screenLeft + margin) {
          x = Math.round(anchorRect.left - ox - width);
        }
      }
      y = Math.round(anchorRect.top + oy);
    } else {
      const ox = Math.round((layout.horizontalOffset ?? 0) * scale);
      const oy = Math.round((layout.verticalOffset ?? 10) * scale);
      x = Math.round(anchorRect.left + ox);
      if (layout.horizontalTextPosition === "above") {
        y = Math.round(anchorRect.top - oy - height);
        if (y < screenTop + margin && anchorRect.bottom + oy + height <= winBottom - margin) {
          y = Math.round(anchorRect.bottom + oy);
        }
      } else {
        y = Math.round(anchorRect.bottom + oy);
        if (y + height > winBottom - margin && anchorRect.top - oy - height >= screenTop + margin) {
          y = Math.round(anchorRect.top - oy - height);
        }
      }
    }
  }

  if (x + width > winRight - margin) {
    x = Math.max(screenLeft + margin, Math.round(winRight - width - margin));
  }
  if (y + height > winBottom - margin) {
    y = Math.max(screenTop + margin, Math.round(winBottom - height - margin));
  }
  if (x < screenLeft + margin) x = screenLeft + margin;
  if (y < screenTop + margin) y = screenTop + margin;

  return {x, y, width, height};
}
