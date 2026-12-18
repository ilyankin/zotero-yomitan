import {execFileSync} from "node:child_process";
import {existsSync} from "node:fs";
import {cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";

const revision = "93f66dd291bf3ed82a8841ed3cc8bc12c7141f0b";
const vendor = resolve(".build/yomitan");
const run = (cmd, args) => execFileSync(cmd, args, {cwd: vendor, stdio: "inherit"});

async function ensureUpstreamYomitan() {
  await mkdir(vendor, {recursive: true});
  const headPath = join(vendor, ".git", "HEAD");
  const hasCheckout = existsSync(headPath) && (await readFile(headPath, "utf8")).trim() === revision;
  if (!hasCheckout) {
    if (!existsSync(join(vendor, ".git"))) run("git", ["init", "-q"]);
    run("git", ["fetch", "--depth=1", "https://github.com/yomidevs/yomitan.git", revision]);
    run("git", ["checkout", "--detach", revision]);
  }
  if (!existsSync(join(vendor, "node_modules", "esbuild"))) {
    run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
  }
  if (!existsSync(join(vendor, "ext", "lib", "zip.js"))) {
    run("npm", ["run", "build:libs"]);
  }
}

async function rewriteCssRootUrls(cssDir) {
  const entries = await readdir(cssDir, {withFileTypes: true});
  for (const entry of entries) {
    const fullPath = join(cssDir, entry.name);
    if (entry.isDirectory()) {
      await rewriteCssRootUrls(fullPath);
      continue;
    }
    if (!entry.name.endsWith(".css")) continue;
    const raw = await readFile(fullPath, "utf8");
    const rewritten = raw.replace(/url\(\s*(['"]?)\/(images|data|fonts)\//g, "url($1../$2/");
    if (rewritten !== raw) {
      await writeFile(fullPath, rewritten, "utf8");
    }
  }
}

function rewriteHtmlPage(html, {bundleScript, extraCss}) {
  let out = html
    .replace(/(href|src)="\/(css|images|data|fonts)\//g, '$1="$2/')
    .replace(/<script\s+src="\/js\/[^"]+"\s+type="module"><\/script>/, `<script src="${bundleScript}" defer></script>`);
  if (extraCss) {
    out = out.replace("</head>", `    <link rel="stylesheet" type="text/css" href="${extraCss}">\n</head>`);
  }
  return out;
}

await ensureUpstreamYomitan();
const {build} = await import("../.build/yomitan/node_modules/esbuild/lib/main.js");

const stage = await mkdtemp(resolve(".build/package-"));
try {
  await cp("addon", stage, {recursive: true});
  await cp("LICENSE", join(stage, "LICENSE"));
  await writeFile(join(stage, "UPSTREAM"), `https://github.com/yomidevs/yomitan/tree/${revision}\n`);

  // Copy original Yomitan assets needed by popup, settings, and Backend.
  for (const dir of ["css", "fonts", "images", "data"]) {
    await cp(join(vendor, "ext", dir), join(stage, dir), {recursive: true});
  }
  for (const file of ["templates-display.html", "templates-settings.html", "templates-modals.html"]) {
    const raw = await readFile(join(vendor, "ext", file), "utf8");
    const rewritten = raw.replace(/(href|src)="\/(css|images|data|fonts)\//g, '$1="$2/');
    await writeFile(join(stage, file), rewritten, "utf8");
  }

  // Package upstream copyright and third-party dependency license notices.
  const legalHtml = await readFile(join(vendor, "ext", "legal.html"), "utf8");
  await writeFile(
    join(stage, "legal.html"),
    legalHtml
      .replace(/(href|src)="\/(css|images|data|fonts)\//g, '$1="$2/')
      .replace(/\s*<script\s+src="\/js\/[^"]+"\s+type="module"><\/script>/, "")
      .replace("<body hidden>", "<body>"),
    "utf8",
  );
  await cp(join(vendor, "ext", "legal-npm.html"), join(stage, "legal-npm.html"));

  await rewriteCssRootUrls(join(stage, "css"));

  const popupHtml = await readFile(join(vendor, "ext", "popup.html"), "utf8");
  await writeFile(
    join(stage, "popup.html"),
    rewriteHtmlPage(popupHtml, {bundleScript: "popup.js", extraCss: "zotero-popup.css"}),
    "utf8",
  );

  const settingsHtml = (await readFile(join(vendor, "ext", "settings.html"), "utf8")).replace(
    '<a href="/info.html" class="button outline-item"><span class="outline-item-left"><span class="outline-item-icon icon" data-icon="question-mark"></span></span><span class="outline-item-label">About Yomitan</span></a>',
    '<a href="legal.html" class="button outline-item"><span class="outline-item-left"><span class="outline-item-icon icon" data-icon="question-mark"></span></span><span class="outline-item-label">Legal &amp; Licenses</span></a>',
  );
  await writeFile(
    join(stage, "settings.html"),
    rewriteHtmlPage(settingsHtml, {bundleScript: "settings.js", extraCss: "zotero-settings.css"}),
    "utf8",
  );

  const templateRendererHtml = await readFile(join(vendor, "ext", "template-renderer.html"), "utf8");
  await writeFile(
    join(stage, "template-renderer.html"),
    rewriteHtmlPage(templateRendererHtml, {bundleScript: "template-renderer.js"}),
    "utf8",
  );

  // Surgical patches so upstream Yomitan runs in-process inside Zotero without SharedWorker or module workers.
  const zoteroPlatformPlugin = {
    name: "zotero-yomitan-hybrid",
    setup(builder) {
      builder.onLoad({filter: /dictionary-database\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const start = source.indexOf("// when we are not a worker");
        const end = source.indexOf("\n    }", start);
        if (start < 0 || end < 0) throw new Error("Review Yomitan dictionary-database worker patch");
        return {contents: source.slice(0, start) + source.slice(end)};
      });

      builder.onLoad({filter: /dictionary[\\/]dictionary-worker\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const target = "new Worker('/js/dictionary/dictionary-worker-main.js', {type: 'module'})";
        if (!source.includes(target)) throw new Error("Review Yomitan dictionary-worker patch");
        return {
          contents: source.replace(target, "new Worker('chrome://yomitan/content/dictionary-worker.js')"),
        };
      });

      builder.onLoad({filter: /background[\\/]backend\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const marker = "// if this is Firefox and therefore not running in Service Worker";
        const start = source.indexOf(marker);
        const end = source.indexOf("try {\n                await this._dictionaryDatabase.prepare();", start);
        if (start < 0 || end < 0) throw new Error("Review Yomitan backend SharedWorker patch");
        let patched = source.slice(0, start) + source.slice(end);
        const localAudioTarget = "async _onApiFetchLocalAudioData({url}) {\n        const response = await fetch(url);";
        if (!patched.includes(localAudioTarget)) throw new Error("Review Yomitan backend local audio fetch patch");
        patched = patched.replace(
          localAudioTarget,
          "async _onApiFetchLocalAudioData({url}) {\n        const response = typeof globalThis.__yomitanFetch === 'function' ? await globalThis.__yomitanFetch(url, {method: 'GET', headers: {'Accept': 'audio/*, */*;q=0.5'}}, {anon: true, noCache: true, timeout: 15000, userAgent: 'app'}) : await fetch(url);",
        );
        return {contents: patched};
      });

      builder.onLoad({filter: /comm[\\/]anki-connect\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const target = `            response = await fetch(this._server, {
                method: 'POST',
                mode: 'cors',
                cache: 'default',
                credentials: 'omit',
                headers: {
                    'Content-Type': 'application/json',
                },
                redirect: 'follow',
                referrerPolicy: 'no-referrer',
                body: JSON.stringify(body),
            });`;
        if (!source.includes(target)) throw new Error("Review Yomitan AnkiConnect HTTP transport patch");
        return {
          contents: source.replace(
            target,
            `            response = typeof globalThis.__yomitanFetch === 'function' ?
                await globalThis.__yomitanFetch(this._server, {
                    method: 'POST',
                    cache: 'no-store',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                    },
                    redirect: 'manual',
                    body: JSON.stringify(body),
                }, {
                    anon: true,
                    noCache: true,
                    followRedirects: false,
                    timeout: action === 'sync' ? 60000 : 15000,
                    userAgent: 'app',
                }) :
                await fetch(this._server, {
                    method: 'POST',
                    mode: 'cors',
                    cache: 'default',
                    credentials: 'omit',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    redirect: 'follow',
                    referrerPolicy: 'no-referrer',
                    body: JSON.stringify(body),
                });`,
          ),
        };
      });

      builder.onLoad({filter: /background[\\/]request-builder\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const target = "        url = encodeURI(decodeURIComponent(url));";
        if (!source.includes(target)) throw new Error("Review Yomitan RequestBuilder.fetchAnonymous patch");
        return {
          contents: source.replace(
            target,
            `${target}
        if (typeof globalThis.__yomitanFetch === 'function') {
            return await globalThis.__yomitanFetch(url, init, {
                anon: true,
                origin: originUrl,
                timeout: 30000,
                userAgent: 'auto',
            });
        }`,
          ),
        };
      });

      builder.onLoad({filter: /comm[\\/]clipboard-reader\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const textTarget = "    async getText(useRichText) {";
        const imageTarget = "    async getImage() {";
        if (!source.includes(textTarget) || !source.includes(imageTarget)) {
          throw new Error("Review Yomitan ClipboardReader native Zotero patch");
        }
        return {
          contents: source
            .replace(
              textTarget,
              `${textTarget}\n        if (typeof globalThis.__yomitanReadClipboardText === 'function') { return String(globalThis.__yomitanReadClipboardText() ?? ''); }`,
            )
            .replace(
              imageTarget,
              `${imageTarget}\n        if (typeof globalThis.__yomitanReadClipboardImage === 'function') { return globalThis.__yomitanReadClipboardImage() ?? null; }`,
            ),
        };
      });

      builder.onLoad({filter: /display[\\/]structured-content-generator\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const target = "(/** @type {HTMLCanvasElement} */(image)).transferControlToOffscreen()";
        if (!source.includes(target)) throw new Error("Review Yomitan OffscreenCanvas patch");
        return {contents: source.replace(target, "image")};
      });

      builder.onLoad({filter: /pages[\\/]settings[\\/]dictionary-controller\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const target = "        const response = await fetch(indexUrl);";
        if (!source.includes(target)) throw new Error("Review Yomitan dictionary-controller checkForUpdate HTTP patch");
        return {
          contents: source.replace(
            target,
            `        const response = typeof globalThis.__yomitanFetch === 'function' ?
            await globalThis.__yomitanFetch(indexUrl, {
                method: 'GET',
                headers: {'Accept': 'application/json'},
            }, {
                anon: true,
                noCache: false,
                timeout: 30000,
                userAgent: 'app',
            }) :
            await fetch(indexUrl);
        if (!response.ok) {
            throw new Error(\`Failed to fetch dictionary index (\${response.status})\`);
        }`,
          ),
        };
      });

      builder.onLoad({filter: /pages[\\/]settings[\\/]dictionary-import-controller\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const recTarget = "const url = '../../data/recommended-dictionaries.json';";
        if (!source.includes(recTarget)) throw new Error("Review Yomitan recommended-dictionaries URL patch");
        const urlImportTarget = `        for (const url of urls) {
            onProgress({nextStep: true, index: 0, count: 0});

            try {
                const xhr = new XMLHttpRequest();
                xhr.open('GET', url.trim(), true);
                xhr.responseType = 'blob';

                xhr.onprogress = (event) => {
                    if (event.lengthComputable) {
                        onProgress({nextStep: false, index: event.loaded, count: event.total});
                    }
                };

                /** @type {Promise<File>} */
                const blobPromise = new Promise((resolve, reject) => {
                    xhr.onload = () => {
                        if (xhr.status === 200) {
                            if (xhr.response instanceof Blob) {
                                resolve(new File([xhr.response], 'fileFromURL'));
                            } else {
                                reject(new Error(\`Failed to fetch blob from \${url}\`));
                            }
                        } else {
                            reject(new Error(\`Failed to fetch the URL: \${url}\`));
                        }
                    };

                    xhr.onerror = () => {
                        reject(new Error(\`Error fetching URL: \${url}\`));
                    };
                });

                xhr.send();

                const file = await blobPromise;
                yield file;
            } catch (error) {
                log.error(error);
            }
        }`;
        if (!source.includes(urlImportTarget))
          throw new Error("Review Yomitan dictionary-import-controller URL download HTTP patch");
        return {
          contents: source
            .replace(recTarget, "const url = chrome.runtime.getURL('/data/recommended-dictionaries.json');")
            .replace(
              urlImportTarget,
              `        for (const url of urls) {
            const trimmedUrl = url.trim();
            if (!trimmedUrl) { continue; }
            onProgress({nextStep: true, index: 0, count: 0});

            try {
                if (typeof globalThis.__yomitanFetch === 'function') {
                    const response = await globalThis.__yomitanFetch(trimmedUrl, {
                        method: 'GET',
                        headers: {'Accept': 'application/zip, application/octet-stream, */*;q=0.5'},
                    }, {
                        anon: true,
                        noCache: false,
                        timeout: 0,
                        inactivityTimeout: 60000,
                        maxResponseBytes: 512 * 1024 * 1024,
                        userAgent: 'app',
                        onProgress: (loaded, total, lengthComputable) => {
                            if (lengthComputable) {
                                onProgress({nextStep: false, index: loaded, count: total});
                            }
                        },
                    });
                    if (!response.ok) {
                        throw new Error(\`Failed to fetch the URL (\${response.status}): \${trimmedUrl}\`);
                    }
                    const buffer = await response.arrayBuffer();
                    yield new File([buffer], 'fileFromURL');
                    continue;
                }
                const xhr = new XMLHttpRequest();
                xhr.open('GET', trimmedUrl, true);
                xhr.responseType = 'blob';
                xhr.onprogress = (event) => {
                    if (event.lengthComputable) {
                        onProgress({nextStep: false, index: event.loaded, count: event.total});
                    }
                };
                const blobPromise = new Promise((resolve, reject) => {
                    xhr.onload = () => {
                        if (xhr.status === 200 && xhr.response instanceof Blob) {
                            resolve(new File([xhr.response], 'fileFromURL'));
                        } else {
                            reject(new Error(\`Failed to fetch the URL: \${trimmedUrl}\`));
                        }
                    };
                    xhr.onerror = () => reject(new Error(\`Error fetching URL: \${trimmedUrl}\`));
                });
                xhr.send();
                yield await blobPromise;
            } catch (error) {
                log.error(error);
            }
        }`,
            ),
        };
      });

      builder.onLoad({filter: /media[\\/]audio-system\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const clickTarget = "new Audio('/data/audio/fallback-click.mp3')";
        const bloopTarget = "new Audio('/data/audio/fallback-bloop.mp3')";
        if (!source.includes(clickTarget) || !source.includes(bloopTarget)) {
          throw new Error("Review Yomitan audio-system fallback URL patch");
        }
        return {
          contents: source
            .replace(clickTarget, "new Audio(chrome.runtime.getURL('/data/audio/fallback-click.mp3'))")
            .replace(bloopTarget, "new Audio(chrome.runtime.getURL('/data/audio/fallback-bloop.mp3'))"),
        };
      });

      builder.onLoad({filter: /dom[\\/]css-style-applier\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const target = "const response = await fetch(url, {";
        if (!source.includes(target)) throw new Error("Review Yomitan css-style-applier URL patch");
        return {
          contents: source.replace(
            target,
            "const resolvedUrl = (typeof url === 'string' && url.startsWith('/') && typeof chrome !== 'undefined' && chrome.runtime?.getURL) ? chrome.runtime.getURL(url) : url;\n        const response = await fetch(resolvedUrl, {",
          ),
        };
      });

      builder.onLoad(
        {filter: /pages[\\/]settings[\\/](backup-controller|anki-deck-generator-controller)\.js$/},
        async ({path}) => {
          const source = await readFile(path, "utf8");
          const target = "_saveBlob(blob, fileName) {";
          if (!source.includes(target)) throw new Error("Review Yomitan _saveBlob patch in " + path);
          return {
            contents: source.replace(
              target,
              "_saveBlob(blob, fileName) {\n        if (typeof window.__yomitanSaveBlob === 'function') { void window.__yomitanSaveBlob(blob, fileName); return; }",
            ),
          };
        },
      );

      builder.onLoad({filter: /display[\\/]display-content-manager\.js$/}, async ({path}) => {
        const source = await readFile(path, "utf8");
        const target = "window.open(blobUrl, '_blank')?.focus();";
        if (!source.includes(target)) throw new Error("Review Yomitan openMediaInTab patch");
        return {
          contents: source.replace(
            target,
            "if (typeof globalThis.__yomitanOpenMedia === 'function') { globalThis.__yomitanOpenMedia(blobUrl, data[0].mediaType); } else { window.open(blobUrl, '_blank')?.focus(); }",
          ),
        };
      });

      builder.onLoad({filter: /templates[\\/]template-renderer-proxy\.js$/}, async () => {
        return {
          contents: `
export class TemplateRendererProxy {
  constructor() {
    this._frame = null;
    this._frameUrl = chrome.runtime.getURL('/template-renderer.html');
    this._rendererPromise = null;
  }

  async _ensureRenderer() {
    if (this._rendererPromise !== null) return await this._rendererPromise;
    this._rendererPromise = new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'opacity:0;width:0;height:0;position:absolute;border:0;margin:0;padding:0;pointer-events:none;';
      this._frame = frame;
      const deadline = Date.now() + 10000;
      const poll = () => {
        const fw = frame.contentWindow;
        if (fw && fw.__yomitanTemplateRendererReady) {
          fw.__yomitanTemplateRendererReady.then(resolve, reject);
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error('Timeout waiting for template-renderer.html'));
          return;
        }
        setTimeout(poll, 25);
      };
      frame.addEventListener('load', poll, {once: true});
      frame.src = this._frameUrl;
      document.body.appendChild(frame);
      poll();
    }).catch((err) => {
      this._rendererPromise = null;
      throw err;
    });
    return await this._rendererPromise;
  }

  async render(template, data, type) {
    const renderer = await this._ensureRenderer();
    return renderer.render(template, data, type);
  }

  async renderMulti(items) {
    const renderer = await this._ensureRenderer();
    return renderer.renderMulti(items);
  }

  async getModifiedData(data, type) {
    const renderer = await this._ensureRenderer();
    return JSON.parse(JSON.stringify(renderer.getModifiedData(data, type)));
  }
}
`,
        };
      });
    },
  };

  await build({
    entryPoints: [
      "src/background.js",
      "src/popup.js",
      "src/settings.js",
      "src/template-renderer.js",
      "src/dictionary-worker.js",
      "src/reader-scanner.js",
    ],
    outdir: stage,
    bundle: true,
    format: "iife",
    target: "firefox115",
    alias: {yomitan: join(vendor, "ext")},
    plugins: [zoteroPlatformPlugin],
    legalComments: "eof",
  });

  await mkdir("dist", {recursive: true});
  const zipBin = existsSync("/usr/bin/zip") ? "/usr/bin/zip" : "zip";
  execFileSync(zipBin, ["-q", "-r", join(stage, "package.xpi"), "."], {cwd: stage});
  await cp(join(stage, "package.xpi"), "dist/zotero-yomitan.xpi");
} finally {
  await rm(stage, {recursive: true, force: true});
}
