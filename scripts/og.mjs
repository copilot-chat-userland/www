// Open Graph images in the site's dark theme: Inter, the handwritten wordmark,
// and the project glyph. Rendered with a locally installed Chrome, one
// 1200x630 PNG per page.
//
//   node scripts/og.mjs   render public/og/index.png for the landing page
//
// sync.mjs calls renderOgImages() for every synced page when run with --og.

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

/**
 * @typedef {object} OgEntry
 * @property {string} file Output path relative to the output directory, for example `grok/setup.png`.
 * @property {"page" | "home"} [layout] `home` shows only the glyph and the wordmark side by side. Defaults to `page`.
 * @property {string} [title] Page title, the largest text on the image.
 * @property {string} [label] Project name shown beside the glyph. Omitted when the title already is the project.
 * @property {string} [description] One or two lines under the title.
 * @property {string} icon Path of a `currentColor` SVG under `public/`, for example `/icons/grok.svg`.
 */

/**
 * Locate a Chrome or Chromium executable. `CHROME_PATH` wins.
 * @returns {string | undefined}
 */
export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (path.isAbsolute(candidate)) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    const found = spawnSync("which", [candidate], { encoding: "utf8" });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim().split("\n")[0];
  }
  return undefined;
}

/** @param {string} text */
const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char] ?? char);

/** @param {string} file @param {string} type */
async function dataUri(file, type) {
  return `data:${type};base64,${(await readFile(file)).toString("base64")}`;
}

/** @param {string} title */
function titleSize(title) {
  if (title.length <= 22) return 84;
  if (title.length <= 34) return 70;
  if (title.length <= 48) return 58;
  return 50;
}

/**
 * Build the self-contained HTML document for one image.
 * @param {OgEntry} entry
 * @param {{ font: string | undefined, wordmark: string, icon: string }} assets
 * @returns {string}
 */
export function ogHtml(entry, assets) {
  const fontFace = assets.font
    ? `@font-face{font-family:"Inter";font-weight:100 900;font-style:normal;src:url(${assets.font}) format("woff2");}`
    : "";
  // Colors are the site's dark tokens. The wordmark is a black-on-white JPEG,
  // so it is inverted and screened onto the page the way the site does it.
  // The blend needs a painted element behind it, hence the .bg layer, and the
  // extra contrast pushes the JPEG's off-white background to pure black so no
  // box shows around the lettering.
  const base = `${fontFace}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${OG_WIDTH}px;height:${OG_HEIGHT}px;overflow:hidden;background:oklch(0.16 0.006 285.885)}
body{font-family:"Inter",system-ui,-apple-system,"Segoe UI",sans-serif;color:oklch(0.985 0 0);position:relative;-webkit-font-smoothing:antialiased}
.bg{position:absolute;inset:0;background:oklch(0.16 0.006 285.885)}
.wordmark{width:auto;filter:invert(1) contrast(1.3);mix-blend-mode:screen}
svg{display:block}`;

  if (entry.layout === "home") {
    return `<!doctype html>
<html><head><meta charset="utf-8"><style>
${base}
.pair{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:56px}
.glyph{width:200px;height:200px}
.glyph svg{width:100%;height:100%}
.wordmark{height:176px}
</style></head><body>
<div class="bg"></div>
<div class="pair"><div class="glyph">${assets.icon}</div><img class="wordmark" src="${assets.wordmark}" alt=""></div>
</body></html>
`;
  }

  const title = entry.title ?? "";
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
${base}
.rule{position:absolute;background:rgba(255,255,255,.12)}
.v{top:0;bottom:0;width:1px}.h{left:0;right:0;height:1px}
.head{position:absolute;left:72px;right:72px;top:0;height:112px;display:flex;align-items:center;justify-content:space-between}
.wordmark{height:62px}
.project{display:flex;align-items:center;gap:14px;font-size:27px;font-weight:540;color:rgba(255,255,255,.66)}
.project svg{width:34px;height:34px;color:oklch(0.985 0 0)}
/* The bottom inset keeps the title block where it sat when a footer row was there. */
.main{position:absolute;left:72px;right:72px;top:112px;bottom:92px;display:flex;align-items:center;gap:56px}
.glyph{flex:none;width:188px;height:188px}
.glyph svg{width:100%;height:100%}
.text{min-width:0}
h1{font-size:${titleSize(title)}px;line-height:1.08;font-weight:620;letter-spacing:-0.025em;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
p{margin-top:22px;font-size:30px;line-height:1.38;font-weight:440;color:rgba(255,255,255,.55);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
</style></head><body>
<div class="bg"></div>
<div class="rule v" style="left:40px"></div><div class="rule v" style="right:40px"></div>
<div class="rule h" style="top:112px"></div>
<div class="head"><img class="wordmark" src="${assets.wordmark}" alt="">${entry.label ? `<div class="project">${assets.icon}<span>${escapeHtml(entry.label)}</span></div>` : ""}</div>
<div class="main"><div class="glyph">${assets.icon}</div><div class="text"><h1>${escapeHtml(title)}</h1>${entry.description ? `<p>${escapeHtml(entry.description)}</p>` : ""}</div></div>
</body></html>
`;
}

/**
 * @param {string} chrome
 * @param {string} htmlFile
 * @param {string} outFile
 * @param {string} profileDir
 * @returns {Promise<void>}
 */
function screenshot(chrome, htmlFile, outFile, profileDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      chrome,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        `--user-data-dir=${profileDir}`,
        `--window-size=${OG_WIDTH},${OG_HEIGHT}`,
        "--virtual-time-budget=3000",
        `--screenshot=${outFile}`,
        pathToFileURL(htmlFile).href,
      ],
      { stdio: "ignore" },
    );
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 && existsSync(outFile) ? resolve() : reject(new Error(`Chrome exited with ${code} for ${outFile}`))));
  });
}

/**
 * Render every entry to a PNG under `outDir`.
 * @param {OgEntry[]} entries
 * @param {{ chrome: string, outDir: string, concurrency?: number }} options
 * @returns {Promise<void>}
 */
export async function renderOgImages(entries, { chrome, outDir, concurrency = 6 }) {
  const fontFile = path.join(root, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
  const font = existsSync(fontFile) ? await dataUri(fontFile, "font/woff2") : undefined;
  const wordmark = await dataUri(path.join(root, "scripts/assets/wordmark.jpeg"), "image/jpeg");
  /** @type {Map<string, string>} */
  const icons = new Map();
  const work = await mkdtemp(path.join(os.tmpdir(), "og-"));
  try {
    const queue = entries.map((entry, index) => ({ entry, index }));
    const worker = async (/** @type {number} */ id) => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const { entry, index } = job;
        if (!icons.has(entry.icon)) icons.set(entry.icon, await readFile(path.join(root, "public", entry.icon), "utf8"));
        const htmlFile = path.join(work, `${index}.html`);
        const outFile = path.join(outDir, entry.file);
        await mkdir(path.dirname(outFile), { recursive: true });
        await writeFile(htmlFile, ogHtml(entry, { font, wordmark, icon: /** @type {string} */ (icons.get(entry.icon)) }));
        await screenshot(chrome, htmlFile, outFile, path.join(work, `profile-${id}`));
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, (_, id) => worker(id)));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const chrome = findChrome();
  if (!chrome) {
    console.error("No Chrome or Chromium found. Set CHROME_PATH.");
    process.exit(1);
  }
  await renderOgImages([{ file: "index.png", layout: "home", icon: "/icons/userland.svg" }], { chrome, outDir: path.join(root, "public/og") });
  console.log("rendered public/og/index.png");
}
