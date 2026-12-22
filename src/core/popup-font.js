/** @param {string} fontFamily */
export function withJapaneseFallback(fontFamily) {
  const preferred = fontFamily.trim() || '"Helvetica Neue", Helvetica, Arial, sans-serif';
  return `${preferred}, "Zotero Yomitan Japanese"`;
}
