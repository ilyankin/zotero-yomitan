// Yomitan pages live at the extension root. Ours live under chrome://yomitan/content/, so a
// root-relative asset URL would drop the "content" segment. Rewriting these at build time keeps
// them out of the reviewed patch.

const CSS_URL = /(url\(\s*['"]?)\/(?=(?:images|data|fonts)\/)/g;
const HTML_ASSET = /\b(href|src)="\/(?=(?:images|css|data|fonts)\/)/g;
const MODULE_SCRIPT = /^([ \t]*)<script src="\/([^"]+)" type="module"><\/script>[ \t]*\n/gm;
const LEFTOVER = /url\(\s*['"]?\/|<(?:link|script|img)\b[^>]*\s(?:href|src)="\/|<script\b[^>]*type="module"/;

/**
 * @param {string} file package path, used to pick the rules
 * @param {string} contents
 * @param {Record<string, string|null>} scripts upstream module entry -> bundled script, null to drop it
 */
export function rewriteAssetPaths(file, contents, scripts) {
  let result = contents;
  if (file.endsWith(".css")) {
    result = result.replace(CSS_URL, "$1../");
  } else if (file.endsWith(".html")) {
    result = result
      .replace(MODULE_SCRIPT, (_tag, indent, entry) => {
        if (!Object.hasOwn(scripts, entry)) throw new Error(`${file}: no bundle for module script ${entry}`);
        return scripts[entry] === null ? "" : `${indent}<script src="${scripts[entry]}" defer></script>\n`;
      })
      .replace(HTML_ASSET, '$1="');
  } else {
    return result;
  }
  const leftover = result.match(LEFTOVER);
  if (leftover) throw new Error(`${file}: unrewritten asset reference ${leftover[0]}`);
  return result;
}
