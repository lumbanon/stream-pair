// Renders the store images into store/assets/ with headless Chrome.
//
//   node store/preview/shoot.mjs            all images
//   node store/preview/shoot.mjs popup      only the ones whose name contains "popup"
//
// Serves the repository on 127.0.0.1 (a random free port) for the preview
// pages, and runs Chrome with a temporary profile that is deleted afterwards,
// so your own Chrome profile is never touched. Set CHROME to the path of
// chrome.exe if it is not in the usual place.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');
const OUT = path.resolve(here, '..', 'assets');

const SHOTS = [
  // name, page, width, height
  ['screenshot-1-stream', 'store/preview/stream.html', 1280, 800],
  ['screenshot-2-popup', 'store/preview/popup-shot.html', 1280, 800],
  ['screenshot-3-pair-database', 'store/preview/page.html?page=gallery/gallery.html&theme=light', 1280, 800],
  ['screenshot-4-help', 'store/preview/page.html?page=welcome/welcome.html&theme=dark', 1280, 800],
  ['promo-small-440x280', 'store/preview/promo.html', 440, 280],
  // single popups, for checking every state by eye (not for the store)
  ['check-popup-running-dark', 'store/preview/page.html?page=popup/popup.html&scenario=running&theme=dark', 368, 760],
  ['check-popup-host-light', 'store/preview/page.html?page=popup/popup.html&scenario=host&theme=light', 368, 760],
  ['check-popup-setup-light', 'store/preview/page.html?page=popup/popup.html&scenario=setup&theme=light', 368, 560],
  ['check-popup-reload-dark', 'store/preview/page.html?page=popup/popup.html&scenario=reload&theme=dark', 368, 560],
  ['check-popup-unsupported-light', 'store/preview/page.html?page=popup/popup.html&scenario=unsupported&theme=light', 368, 560],
  ['check-gallery-empty-dark', 'store/preview/page.html?page=gallery/gallery.html&scenario=empty&theme=dark', 1280, 700],
];

const CHROME = process.env.CHROME || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => fs.existsSync(p));
if (!CHROME) { console.error('Chrome not found: set CHROME=/path/to/chrome'); process.exit(1); }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const file = path.resolve(ROOT, `.${decodeURIComponent(url.pathname)}`);
  const allowed = [path.join(ROOT, 'chrome-extension'), path.join(ROOT, 'store')].some((d) => file.startsWith(d + path.sep));
  if (!allowed || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

function shoot(url, file, w, h, profile) {
  return new Promise((resolve, reject) => {
    execFile(CHROME, [
      '--headless', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, `--window-size=${w},${h}`, '--force-device-scale-factor=1',
      '--virtual-time-budget=6000', `--screenshot=${file}`, url,
    ], { timeout: 60000 }, (err) => (err ? reject(err) : resolve()));
  });
}

const only = process.argv[2] || '';
fs.mkdirSync(OUT, { recursive: true });
server.listen(0, '127.0.0.1', async () => {
  const { port } = server.address();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sph-shots-'));
  try {
    for (const [name, page, w, h] of SHOTS.filter((s) => s[0].includes(only))) {
      const dir = name.startsWith('check-') ? path.join(OUT, 'checks') : OUT;
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${name}.png`);
      await shoot(`http://127.0.0.1:${port}/${page}`, file, w, h, profile);
      console.log(`wrote ${path.relative(process.cwd(), file)}`);
    }
  } finally {
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
