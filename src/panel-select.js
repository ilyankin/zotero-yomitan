/**
 * Replace the native list of every <select> in a frame that lives in a XUL panel with a menu shown by the host.
 * @param {(select: HTMLSelectElement, labels: string[], selected: number, onPick: (index: number) => void) => void} openMenu
 */
export function useHostMenuForSelects(openMenu) {
  const open = (/** @type {Event} */ event) => {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement) || select.disabled) return;
    event.preventDefault();
    const labels = Array.from(select.options, (option) => option.text);
    openMenu(select, labels, select.selectedIndex, (index) => {
      select.selectedIndex = index;
      select.dispatchEvent(new Event("change", {bubbles: true}));
    });
  };
  document.addEventListener(
    "mousedown",
    (event) => {
      if (event.button === 0) open(event);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if ([" ", "Enter", "ArrowDown", "ArrowUp"].includes(event.key)) open(event);
    },
    true,
  );
}
