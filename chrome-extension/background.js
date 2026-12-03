// Service worker: tab screenshots (fallback capture), the pair database, the
// offscreen document that hosts Tesseract.js, and install/update handling.
importScripts('src/settings.js', 'src/hash.js', 'src/learner.js');
try { importScripts('src/autoplay.js'); } catch (e) { /* AUTOPLAY-TEST: optional, removable */ }

const SP = globalThis.SP;
const db = new SP.PairDB();

// Only messages from this extension's own scripts are handled (content
// scripts and extension pages); web pages cannot message the worker because
// the manifest declares no externally_connectable.
const fromUs = (sender) => !!sender && sender.id === chrome.runtime.id;
const num = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : null);

// ------------------------------------------------------------ tab capture

function bytesToB64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}

/**
 * Screenshot the visible tab and crop it to the board.
 * rect/viewport are CSS pixels; the screenshot is in device pixels. The ratio
 * image.width / viewport.w covers devicePixelRatio AND page zoom at once.
 * Only the tab that asks, and only while it is the visible tab.
 */
async function captureCrop(msg, sender) {
  const tab = sender.tab;
  if (!tab) return { error: 'no tab' };
  if (!tab.active) return { error: 'tab not active' };
  const r = msg.rect || {}, v = msg.viewport || {};
  const rect = { x: num(r.x, -1e5, 1e5), y: num(r.y, -1e5, 1e5), w: num(r.w, 1, 1e5), h: num(r.h, 1, 1e5) };
  const vw = num(v.w, 1, 1e5);
  if (Object.values(rect).includes(null) || vw === null) return { error: 'bad capture area' };
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 90 });
  const blob = await (await fetch(dataUrl)).blob();
  const full = await createImageBitmap(blob);
  const k = full.width / vw;
  const sx = Math.max(0, Math.min(full.width - 1, Math.round(rect.x * k)));
  const sy = Math.max(0, Math.min(full.height - 1, Math.round(rect.y * k)));
  const sw = Math.max(1, Math.min(full.width - sx, Math.round(rect.w * k)));
  const sh = Math.max(1, Math.min(full.height - sy, Math.round(rect.h * k)));
  const scale = Math.min(1, (num(msg.maxW, 64, 4096) || 1280) / sw);
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(full, sx, sy, sw, sh, 0, 0, w, h);
  full.close();
  const img = ctx.getImageData(0, 0, w, h);
  return { w, h, data: bytesToB64(new Uint8Array(img.data.buffer)) };
}

// ------------------------------------------------------------ OCR (offscreen)

let creating = null;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL('offscreen.html');
  const ctxs = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (ctxs.length) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Run the bundled Tesseract.js OCR worker to read tile numbers locally.',
    }).finally(() => { creating = null; });
  }
  await creating;
}

const OCR_IMAGE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;
const OCR_MAX_IMAGES = 160; // a board has at most 104 cards
const OCR_MAX_CHARS = 200000;

async function ocr(images) {
  if (!Array.isArray(images) || !images.length || images.length > OCR_MAX_IMAGES ||
      !images.every((s) => typeof s === 'string' && s.length <= OCR_MAX_CHARS && OCR_IMAGE.test(s))) {
    return { error: 'bad OCR request' };
  }
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ocr', images });
  return res || { error: 'no response from OCR document' };
}

// ------------------------------------------------------------ pair database

async function dedupeSettings() {
  const S = await SP.loadSettings();
  return { hashType: S.hashType, hashThreshold: S.hashThreshold, histMin: S.histMin, pictureMax: S.pictureMax };
}

function bump() { return chrome.storage.local.set({ dbVersion: Date.now() }); }

// Writes run one at a time: add() reads all entries to de-duplicate, so two
// overlapping adds of the same pair would otherwise both insert it.
let writeQueue = Promise.resolve();
function serial(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => {});
  return run;
}

const STORE = (s) => (s === 'nonpairs' ? 'nonpairs' : 'pairs');

async function handle(msg, sender) {
  switch (msg.type) {
    case 'captureCrop': return captureCrop(msg, sender);
    case 'ocr': return ocr(msg.images);
    case 'db:all': return { pairs: await db.all('pairs'), nonPairs: await db.all('nonpairs') };
    case 'db:add': return serial(async () => {
      const r = await db.add(STORE(msg.store), msg.entry, await dedupeSettings());
      await bump();
      return r;
    });
    case 'db:unlearn': return serial(async () => {
      if (!Number.isInteger(msg.id) || msg.id < 0) return { error: 'bad id' };
      await db.unlearn(STORE(msg.store), msg.id);
      await bump();
      return { ok: true };
    });
    default: return undefined;
  }
}

const KNOWN = new Set(['captureCrop', 'ocr', 'db:all', 'db:add', 'db:unlearn']);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen' || msg.to === 'content' || !KNOWN.has(msg.type) || !fromUs(sender)) return false;
  handle(msg, sender).then(sendResponse, (e) => sendResponse({ error: String((e && e.message) || e) }));
  return true;
});

// ------------------------------------------------------------ install & update

const HOST_PAGES = ['https://streampairs.com/*', 'https://*.streampairs.com/*'];

/**
 * Put the content scripts into an open tab. The old copy's modules are
 * dropped first: each file skips loading when its module already exists, and
 * a copy left over from before an update would otherwise stay in use.
 */
async function injectInto(tabId) {
  const target = { tabId };
  await chrome.scripting.executeScript({
    target,
    func: () => {
      window.dispatchEvent(new CustomEvent('stream-pairs-helper:shutdown'));
      try { delete globalThis.SP; } catch (e) { globalThis.SP = undefined; }
    },
  });
  await chrome.scripting.executeScript({ target, files: SP.CONTENT_FILES });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  // First install: show the welcome guide once.
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') }).catch(() => {});
  // Chrome does not put content scripts back into tabs that were already
  // open: refresh open host screens so a running game keeps going without a
  // page reload (which would end the level). Stream tabs get theirs when the
  // popup is opened there.
  try {
    const tabs = await chrome.tabs.query({ url: HOST_PAGES });
    for (const tab of tabs) injectInto(tab.id).catch(() => {});
  } catch (e) { /* no access */ }
});

// DEV-ONLY:BEGIN
// Unpacked (developer) installs only, and removed from release builds by
// store/build.mjs: the host screen's developer bridge in content.js can ask for
// an extension reload.
const DEV_BUILD = !('update_url' in chrome.runtime.getManifest());
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'dev:reload' || !DEV_BUILD || !fromUs(sender)) return false;
  const from = sender.tab && sender.tab.url ? new URL(sender.tab.url).hostname : '';
  if (/(^|\.)streampairs\.com$/.test(from)) setTimeout(() => chrome.runtime.reload(), 100);
  return false;
});
// DEV-ONLY:END
