import {AnkiTemplateRenderer} from "yomitan/js/templates/anki-template-renderer.js";
import {TemplateRendererFrameApi} from "yomitan/js/templates/template-renderer-frame-api.js";

const CHROME_BASE = "chrome://yomitan/content/";

if (typeof globalThis.chrome === "undefined" || !(/** @type {any} */ (globalThis.chrome)?.runtime?.getURL)) {
  globalThis.chrome = {
    runtime: {
      /** @param {unknown} path */
      getURL(path) {
        return CHROME_BASE + String(path ?? "").replace(/^\/+/, "");
      },
    },
  };
}

async function main() {
  const ankiTemplateRenderer = new AnkiTemplateRenderer(document, window);
  await ankiTemplateRenderer.prepare();
  const templateRendererFrameApi = new TemplateRendererFrameApi(ankiTemplateRenderer.templateRenderer);
  templateRendererFrameApi.prepare();
  window.__yomitanTemplateRenderer = ankiTemplateRenderer.templateRenderer;
  document.documentElement.dataset.ready = "true";
  return ankiTemplateRenderer.templateRenderer;
}

window.__yomitanTemplateRendererReady = main().catch((error) => {
  console.error("[Yomitan] Template renderer init failed:", error);
  document.documentElement.dataset.error = String(error) + "\n" + (error?.stack || "");
  throw error;
});
