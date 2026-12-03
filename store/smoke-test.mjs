// Smoke test of a built package in a real browser (Edge or Chrome), headless,
// with a temporary profile that is deleted afterwards.
//
//   node store/smoke-test.mjs [package folder] [--browser <path to msedge.exe or chrome.exe>]
//
// Loads the package, then checks: the service worker starts, the welcome page
// opens on install, the popup / pair database / help pages render without
// errors, and the content script answers on the streampairs.com host page.
// Screenshots go to store/assets/checks/smoke-*.png.
// Note: branded Chrome 137+ ignores --load-extension; Edge still accepts it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const bAt = args.indexOf('--browser');
const BROWSER = bAt >= 0 ? args.splice(bAt, 2)[1] : [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find((p) => fs.existsSync(p));
const PKG = path.resolve(args[0] || path.join(here, 'dist', 'package'));
const SHOTS = path.join(here, 'assets', 'checks');
if (!BROWSER) { console.error('browser not found: pass --browser <path>'); process.exit(1); }
if (!fs.existsSync(path.join(PKG, 'manifest.json'))) { console.error(`no manifest.json in ${PKG}`); process.exit(1); }

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sph-smoke-'));
const proc = spawn(BROWSER, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
  '--no-default-browser-check', `--load-extension=${PKG}`, `--disable-extensions-except=${PKG}`,
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

async function main() {
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) {
    try { port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch (e) { await sleep(100); }
  }
  if (!port) throw new Error('browser did not start');
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  console.log(`${version.Browser}, package ${PKG}`);

  // ---- one CDP connection to the browser, with sessions per page
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let nextId = 1;
  const pending = new Map();
  const events = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } else events.push(msg);
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, (msg) => (msg.error ? rej(new Error(`${method}: ${msg.error.message}`)) : res(msg.result)));
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  // ---- service worker and extension id (other built-in extensions run workers too: match by name)
  let sw = null;
  for (let i = 0; i < 50 && !sw; i++) {
    const { targetInfos } = await send('Target.getTargets');
    for (const t of targetInfos.filter((x) => x.type === 'service_worker' && x.url.endsWith('/background.js'))) {
      const { sessionId } = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
      const r = await send('Runtime.evaluate', { expression: 'chrome.runtime.getManifest().name', returnByValue: true }, sessionId).catch(() => null);
      if (r && r.result && r.result.value === 'Stream Pairs Helper') { sw = t; break; }
    }
    if (!sw) await sleep(200);
  }
  check('service worker started', !!sw, sw ? sw.url : 'no service worker');
  if (!sw) return;
  const id = new URL(sw.url).host;
  await sleep(1500);
  const { targetInfos } = await send('Target.getTargets');
  check('welcome page opened on install', targetInfos.some((t) => t.url.startsWith(`chrome-extension://${id}/welcome/welcome.html`)),
    targetInfos.map((t) => `${t.type} ${t.url}`).join(', '));

  async function open(url, w = 1280, h = 800) {
    const { targetId } = await send('Target.createTarget', { url });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Runtime.enable', {}, sessionId);
    await send('Log.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
    await send('Page.enable', {}, sessionId);
    await sleep(2500);
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
      return r.result.value;
    };
    const errors = () => events.filter((e) => e.sessionId === sessionId && (
      (e.method === 'Runtime.exceptionThrown') ||
      (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') ||
      (e.method === 'Log.entryAdded' && e.params.entry.level === 'error'))).map((e) => JSON.stringify(e.params).slice(0, 300));
    const shot = async (name) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, `smoke-${name}.png`), Buffer.from(data, 'base64'));
    };
    return { targetId, sessionId, evaluate, errors, shot };
  }

  // ---- the host page: content script present?
  const host = await open('https://streampairs.com/en/system');
  await sleep(2500);

  // ---- popup (opened as a page; it then talks to the host tab like the real popup does)
  const popup = await open(`chrome-extension://${id}/popup/popup.html`, 368, 700);
  const tabs = await popup.evaluate(`chrome.tabs.query({}).then((t) => t.map((x) => ({ id: x.id, url: x.url })))`);
  const hostTab = tabs.find((t) => /streampairs\.com/.test(t.url || ''));
  check('host page tab found', !!hostTab, tabs.map((t) => t.url).join(', '));
  if (hostTab) {
    const st = await popup.evaluate(`chrome.tabs.sendMessage(${hostTab.id}, { to: 'content', type: 'getStatus' }).then((r) => r, (e) => ({ error: String(e) }))`);
    check('content script answers on streampairs.com', !!(st && st.hostSite === true && !st.error), JSON.stringify(st).slice(0, 160));
    const started = await popup.evaluate(`chrome.tabs.sendMessage(${hostTab.id}, { to: 'content', type: 'start' })`);
    await sleep(1500);
    const running = await popup.evaluate(`chrome.tabs.sendMessage(${hostTab.id}, { to: 'content', type: 'getStatus' })`);
    check('helper starts on the host page', !!(started && started.ok && running && running.running), running && running.status);
    const overlay = await host.evaluate(`document.querySelectorAll('#stream-pairs-helper-root').length`);
    check('overlay added to the page', overlay === 1);
    await popup.evaluate(`chrome.tabs.sendMessage(${hostTab.id}, { to: 'content', type: 'stop' })`);
    await host.shot('host-page');
  }
  const popupText = await popup.evaluate(`({ title: document.querySelector('h1').textContent, version: document.getElementById('version').textContent,
    learned: document.getElementById('learned').textContent, theme: document.documentElement.dataset.theme,
    autoplay: !!document.getElementById('apToken') })`);
  check('popup renders', popupText.title === 'Stream Pairs Helper' && /^v\d/.test(popupText.version), JSON.stringify(popupText));
  await popup.shot('popup');
  check('popup: no errors', popup.errors().length === 0, popup.errors().join(' | '));

  // ---- OCR: the bundled Tesseract reads a drawn number (service worker -> offscreen document)
  const ocr = await popup.evaluate(`(async () => {
    const c = document.createElement('canvas'); c.width = 120; c.height = 64;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 120, 64);
    g.fillStyle = '#000'; g.font = 'bold 44px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('27', 60, 34);
    return chrome.runtime.sendMessage({ type: 'ocr', images: [c.toDataURL('image/png')] });
  })()`);
  const read = ocr && ocr.results && ocr.results[0] ? ocr.results[0].text : '';
  check('OCR reads a card number', read === '27', JSON.stringify(ocr).slice(0, 160));

  // ---- pair database and help pages
  for (const [name, rel, probe] of [
    ['pair-database', 'gallery/gallery.html', `document.getElementById('pairCount').textContent`],
    ['help', 'welcome/welcome.html', `document.getElementById('version').textContent`],
  ]) {
    const p = await open(`chrome-extension://${id}/${rel}`);
    const v = await p.evaluate(probe);
    check(`${name} renders`, v !== '' && v != null, `${v}`);
    await p.shot(name);
    check(`${name}: no errors`, p.errors().length === 0, p.errors().join(' | '));
  }
  check('host page: no extension errors', host.errors().filter((e) => /chrome-extension:|Stream Pairs Helper/.test(e)).length === 0);
  ws.close();
}

main().catch((e) => check('smoke test ran', false, e.message)).finally(async () => {
  proc.kill();
  await sleep(1000);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { /* the browser still holds a file */ }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
