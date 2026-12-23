/*
 * Copyright (C) 2023-2026  Yomitan Authors
 * Copyright (C) 2020-2022  Yomichan Authors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// Replaces Yomitan's module of the same name (see scripts/yomitan.json). Upstream talks to the
// sandbox frame over postMessage; here the frame is same-origin, so its renderer is called directly.

/**
 * @typedef {{
 *   render: (template: string, data: unknown, type: string) => unknown,
 *   renderMulti: (items: unknown[]) => unknown,
 *   getModifiedData: (data: unknown, type: string) => unknown,
 * }} Renderer
 */

export class TemplateRendererProxy {
  constructor() {
    /** @type {?HTMLIFrameElement} */
    this._frame = null;
    this._frameUrl = /** @type {any} */ (chrome).runtime.getURL("/template-renderer.html");
    /** @type {?Promise<Renderer>} */
    this._rendererPromise = null;
  }

  /** @returns {Promise<Renderer>} */
  async _ensureRenderer() {
    if (this._rendererPromise !== null) return await this._rendererPromise;
    this._rendererPromise = new Promise((resolve, reject) => {
      const frame = document.createElement("iframe");
      frame.style.cssText =
        "opacity:0;width:0;height:0;position:absolute;border:0;margin:0;padding:0;pointer-events:none;";
      this._frame = frame;
      const deadline = Date.now() + 10000;
      const poll = () => {
        const frameWindow = /** @type {any} */ (frame.contentWindow);
        if (frameWindow && frameWindow.__yomitanTemplateRendererReady) {
          frameWindow.__yomitanTemplateRendererReady.then(resolve, reject);
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error("Timeout waiting for template-renderer.html"));
          return;
        }
        setTimeout(poll, 25);
      };
      frame.addEventListener("load", poll, {once: true});
      frame.src = this._frameUrl;
      document.body.appendChild(frame);
      poll();
    }).catch((err) => {
      this._rendererPromise = null;
      throw err;
    });
    return await this._rendererPromise;
  }

  /**
   * @param {string} template
   * @param {unknown} data
   * @param {string} type
   */
  async render(template, data, type) {
    const renderer = await this._ensureRenderer();
    return renderer.render(template, data, type);
  }

  /** @param {unknown[]} items */
  async renderMulti(items) {
    const renderer = await this._ensureRenderer();
    return renderer.renderMulti(items);
  }

  /**
   * @param {unknown} data
   * @param {string} type
   */
  async getModifiedData(data, type) {
    const renderer = await this._ensureRenderer();
    return JSON.parse(JSON.stringify(renderer.getModifiedData(data, type)));
  }
}
