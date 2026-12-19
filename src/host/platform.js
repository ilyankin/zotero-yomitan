export function isDeadObject(obj) {
  if (!obj) return true;
  try {
    return Boolean(typeof Components !== "undefined" && Components.utils?.isDeadWrapper?.(obj));
  } catch {
    return true;
  }
}

export function isWindowAlive(win) {
  if (!win || isDeadObject(win)) return false;
  try {
    return !win.closed;
  } catch {
    return false;
  }
}

export function getTopChromeWindow(docOrWin, zotero = typeof Zotero !== "undefined" ? Zotero : null) {
  try {
    const win = docOrWin?.defaultView || docOrWin;
    if (isWindowAlive(win)) {
      const top = win.browsingContext?.topChromeWindow;
      if (isWindowAlive(top)) return top;
      if (win.Zotero_Tabs || win.document?.documentElement?.localName === "window") {
        return win;
      }
    }
  } catch {}
  const main = zotero?.getMainWindow?.();
  return isWindowAlive(main) ? main : null;
}

export function detectPlatformInfo(services = typeof Services !== "undefined" ? Services : null) {
  let os = "mac";
  let arch = "x86-64";
  try {
    const rawOs = String(services?.appinfo?.OS || "");
    if (/Darwin/i.test(rawOs)) os = "mac";
    else if (/WINNT/i.test(rawOs)) os = "win";
    else if (/Linux/i.test(rawOs)) os = "linux";

    const abi = String(services?.appinfo?.XPCOMABI || "");
    if (/aarch64|arm64/i.test(abi)) arch = "arm64";
    else if (/x86_64|amd64/i.test(abi)) arch = "x86-64";
    else if (/x86|i[3-6]86/i.test(abi)) arch = "x86-32";
    else if (/arm/i.test(abi)) arch = "arm";
  } catch {}
  return {os, arch};
}
