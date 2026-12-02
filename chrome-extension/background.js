// Service worker: tab screenshots (fallback capture), the pair database, and
// the offscreen document that hosts Tesseract.js.
importScripts('src/settings.js', 'src/hash.js', 'src/learner.js');
try { importScripts('src/autoplay.js'); } catch (e) { /* AUTOPLAY-TEST: optional, removable */ }

const SP = globalThis.SP;
const db = new SP.PairDB();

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
 */
async function captureCrop(msg, sender) {
  const tab = sender.tab;
  if (!tab) return { error: 'no tab' };
  if (!tab.active) return { error: 'tab not active' };
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 90 });
  const blob = await (await fetch(dataUrl)).blob();
  const full = await createImageBitmap(blob);
  const k = full.width / msg.viewport.w;
  const sx = Math.max(0, Math.round(msg.rect.x * k));
  const sy = Math.max(0, Math.round(msg.rect.y * k));
  const sw = Math.max(1, Math.min(full.width - sx, Math.round(msg.rect.w * k)));
  const sh = Math.max(1, Math.min(full.height - sy, Math.round(msg.rect.h * k)));
  const scale = Math.min(1, (msg.maxW || 1280) / sw);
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

async function ocr(images) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ocr', images });
  return res || { error: 'no response from OCR document' };
}

// ------------------------------------------------------------ messages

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

async function handle(msg, sender) {
  switch (msg.type) {
    case 'captureCrop': return captureCrop(msg, sender);
    case 'ocr': return ocr(msg.images);
    case 'db:all': return { pairs: await db.all('pairs'), nonPairs: await db.all('nonpairs') };
    case 'db:count': return { pairs: await db.count('pairs'), nonPairs: await db.count('nonpairs') };
    case 'db:add': return serial(async () => {
      const r = await db.add(msg.store === 'nonpairs' ? 'nonpairs' : 'pairs', msg.entry, await dedupeSettings());
      await bump();
      return r;
    });
    case 'db:unlearn': return serial(async () => { await db.unlearn(msg.store || 'pairs', msg.id); await bump(); return { ok: true }; });
    case 'db:remove': return serial(async () => { await db.remove(msg.store || 'pairs', msg.id); await bump(); return { ok: true }; });
    default: return undefined;
  }
}

// ------------------------------------------------------------ reload & re-inject

// Unpacked (developer) installs only: the host screen's developer bridge in
// content.js can ask for an extension reload.
const DEV_BUILD = !('update_url' in chrome.runtime.getManifest());
const HOST_PAGES = ['https://streampairs.com/*', 'https://*.streampairs.com/*'];

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'dev:reload' || !DEV_BUILD) return false;
  const from = sender && sender.tab && sender.tab.url ? new URL(sender.tab.url).hostname : '';
  if (/(^|\.)streampairs\.com$/.test(from)) setTimeout(() => chrome.runtime.reload(), 100);
  return false;
});

// After an install, update or reload, Chrome does not put the content scripts
// back into tabs that are already open: inject them into open host screens so
// the game keeps going without refreshing the page (and losing the level).
// The old copy's modules are dropped first: each file skips loading when its
// module already exists, and the old ones would otherwise stay in use.
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const tabs = await chrome.tabs.query({ url: HOST_PAGES });
    for (const tab of tabs) {
      const target = { tabId: tab.id };
      chrome.scripting.executeScript({
        target,
        func: () => {
          window.dispatchEvent(new CustomEvent('stream-pairs-helper:shutdown'));
          try { delete globalThis.SP; } catch (e) { globalThis.SP = undefined; }
        },
      })
        .then(() => chrome.scripting.executeScript({ target, files: SP.CONTENT_FILES }))
        .catch(() => {});
    }
  } catch (e) { /* no matching tabs or no access */ }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen' || msg.to === 'content') return false;
  const known = ['captureCrop', 'ocr', 'db:all', 'db:count', 'db:add', 'db:unlearn', 'db:remove'];
  if (!known.includes(msg.type)) return false;
  handle(msg, sender).then(sendResponse, (e) => sendResponse({ error: String((e && e.message) || e) }));
  return true;
});
