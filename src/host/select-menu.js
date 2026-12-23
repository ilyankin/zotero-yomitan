/**
 * Show the options of a control inside a XUL panel as a menu. A native <select> list cannot be used there, because
 * Gecko places it as if the panel's frame were laid out in the main window.
 * @param {XULPopupPanelElement} panel
 * @param {Window} frameWin
 * @param {HTMLElement} anchorEl
 * @param {string[]} labels
 * @param {number} selected
 * @param {(index: number) => void} onPick
 */
export function openSelectMenu(panel, frameWin, anchorEl, labels, selected, onPick) {
  const doc = panel.ownerDocument;
  // Removed on the next opening: `command` can arrive after `popuphidden`.
  panel.querySelector("menupopup")?.remove();
  const menu = /** @type {XULPopupPanelElement} */ (doc.createXULElement("menupopup"));
  labels.forEach((label, index) => {
    const item = doc.createXULElement("menuitem");
    item.setAttribute("label", label);
    item.setAttribute("type", "radio");
    if (index === selected) item.setAttribute("checked", "true");
    item.addEventListener("command", () => onPick(index));
    menu.append(item);
  });
  panel.append(menu);
  const rect = anchorEl.getBoundingClientRect();
  menu.style.minWidth = `${rect.width}px`;
  menu.openPopupAtScreen(frameWin.mozInnerScreenX + rect.left, frameWin.mozInnerScreenY + rect.bottom, false);
}
