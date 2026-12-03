// The service worker: who may message it, what it checks, and install/update handling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runScripts, fakeChrome, ask, side, read, plain } from './helpers.mjs';
const deepEqual = (a, b, m) => assert.deepEqual(plain(a), plain(b), m);

function worker({ manifest = {}, tabs = [] } = {}) {
  const fc = fakeChrome({ manifest });
  fc.chrome.tabs.query = async () => tabs;
  const ctx = runScripts(['background.js'], {
    chrome: fc.chrome, fetch: async () => { throw new Error('offline'); }, WebSocket: class {},
    OffscreenCanvas: class {}, createImageBitmap: async () => ({}),
  });
  const me = { id: fc.chrome.runtime.id, tab: { id: 1, url: 'https://www.twitch.tv/x', active: true, windowId: 1 } };
  return { ...fc, ctx, me, send: (msg, sender = me) => ask(fc.listeners.message, msg, sender) };
}

test('messages from other extensions get no answer', async () => {
  const w = worker();
  for (const type of ['db:all', 'db:add', 'db:unlearn', 'ocr', 'captureCrop']) {
    assert.equal(await w.send({ type }, { id: 'another-extension', tab: w.me.tab }), 'no-answer', type);
  }
});

test('removed and unknown message types get no answer', async () => {
  const w = worker();
  for (const type of ['db:remove', 'db:count', 'db:clear', 'eval', undefined]) {
    assert.equal(await w.send({ type }), 'no-answer', String(type));
  }
});

test('OCR jobs must be a short list of PNG data URLs', async () => {
  const w = worker();
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const bad = [
    undefined, [], 'x', [png, 42], ['data:image/svg+xml;base64,PHN2Zz4='], ['https://example.com/a.png'],
    new Array(161).fill(png), [`data:image/png;base64,${'A'.repeat(200001)}`],
  ];
  for (const images of bad) deepEqual({ ...(await w.send({ type: 'ocr', images })) }, { error: 'bad OCR request' });
  assert.equal(w.calls.sendMessage.length, 0, 'nothing reached the OCR document');
});

test('screenshots: only for the visible tab that asks, and a sane area', async () => {
  const w = worker();
  const rect = { x: 0, y: 0, w: 100, h: 100 }, viewport = { w: 1280, h: 720 };
  assert.match((await w.send({ type: 'captureCrop', rect, viewport }, { id: w.me.id })).error, /no tab/);
  assert.match((await w.send({ type: 'captureCrop', rect, viewport }, { id: w.me.id, tab: { ...w.me.tab, active: false } })).error, /not active/);
  assert.match((await w.send({ type: 'captureCrop', rect: { x: 'a', y: 0, w: 1, h: 1 }, viewport })).error, /bad capture area/);
  assert.match((await w.send({ type: 'captureCrop', rect, viewport: {} })).error, /bad capture area/);
});

test('pair database: invalid entries and ids are refused', async () => {
  const w = worker();
  assert.match((await w.send({ type: 'db:add', store: 'pairs', entry: { a: 'x', b: 'y' } })).error, /Not a valid pair entry/);
  for (const id of ['1', -1, 1.5, null]) deepEqual({ ...(await w.send({ type: 'db:unlearn', store: 'pairs', id })) }, { error: 'bad id' });
  assert.ok(side(1)); // the helper builds valid entries for other tests
});

test('first install opens the welcome page; updates do not', async () => {
  const w = worker();
  const onInstalled = w.listeners.installed[0];
  await onInstalled({ reason: 'update' });
  assert.equal(w.calls.tabsCreate.length, 0);
  await onInstalled({ reason: 'install' });
  deepEqual(w.calls.tabsCreate.map((o) => o.url), [`chrome-extension://${w.me.id}/welcome/welcome.html`]);
});

test('install and update put the helper back into open host screens', async () => {
  const w = worker({ tabs: [{ id: 7, url: 'https://streampairs.com/en/system' }] });
  await w.listeners.installed[0]({ reason: 'update' });
  await new Promise((r) => setTimeout(r, 10));
  const scripted = w.calls.executeScript;
  assert.equal(scripted.length, 2, 'old copy shut down, then the files injected');
  assert.equal(typeof scripted[0].func, 'function');
  deepEqual(scripted[1].files, [...w.ctx.SP.CONTENT_FILES]);
  deepEqual(scripted[1].target, { tabId: 7 });
});

test('the developer reload only exists between DEV-ONLY markers', () => {
  const src = read('background.js');
  const start = src.indexOf('// DEV-ONLY:BEGIN'), end = src.indexOf('// DEV-ONLY:END');
  assert.ok(start > 0 && end > start);
  const outside = src.slice(0, start) + src.slice(end);
  assert.ok(!outside.includes('dev:reload'));
  assert.ok(!outside.includes('chrome.runtime.reload'));
});
