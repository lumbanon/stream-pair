// Auto-play in the service worker: token check, and the locks on what may be
// posted, where, from where and how often. Twitch is faked: nothing goes out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runScripts, fakeChrome, deliver, plain } from './helpers.mjs';
const deepEqual = (a, b, m) => assert.deepEqual(plain(a), plain(b), m);

const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123';
const HOST_TAB = { id: 1, url: 'https://streampairs.com/en/system', active: true };

/** A fake Twitch chat socket: answers JOIN, records everything sent. */
function fakeSockets() {
  const sockets = [];
  class FakeWebSocket {
    static OPEN = 1;
    constructor(url) {
      this.url = url; this.sent = []; this.readyState = 0;
      sockets.push(this);
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 1);
    }
    send(line) {
      this.sent.push(line);
      const m = /^JOIN (#\w+)$/.exec(line);
      if (m) setTimeout(() => this.onmessage && this.onmessage({ data: `:me!me@me.tmi.twitch.tv JOIN ${m[1]}\r\n` }), 1);
    }
    close() { this.readyState = 3; this.onclose && this.onclose(); }
  }
  return { FakeWebSocket, sockets };
}

function worker({ autoplay = { enabled: true, intervalSec: 5, token: TOKEN, login: 'owner' }, fetchImpl } = {}) {
  const fc = fakeChrome({ storage: { autoplay } });
  const ws = fakeSockets();
  const fetches = [];
  const fetch = async (url, opts) => {
    fetches.push({ url, opts });
    if (fetchImpl) return fetchImpl(url, opts);
    return { ok: true, status: 200, json: async () => ({ login: 'Owner', scopes: ['chat:read', 'chat:edit'], expires_in: 3600 }) };
  };
  runScripts(['src/autoplay.js'], { chrome: fc.chrome, WebSocket: ws.FakeWebSocket, fetch, importScripts: () => {} });
  const listener = fc.listeners.message[0];
  const me = { id: fc.chrome.runtime.id };
  return { ...fc, ...ws, fetches, listener, me, send: (msg, sender) => deliver(listener, msg, sender) };
}

const allPrivmsg = (sockets) => sockets.flatMap((s) => s.sent).filter((l) => l.startsWith('PRIVMSG'));

test('validate: a good token gives the account name', async () => {
  const w = worker();
  const r = await w.send({ type: 'autoplay:validate', token: `oauth:${TOKEN}` }, w.me);
  assert.equal(r.ok, true);
  assert.equal(r.login, 'owner');
  assert.equal(w.fetches.length, 1);
  assert.equal(w.fetches[0].url, 'https://id.twitch.tv/oauth2/validate');
  assert.equal(w.fetches[0].opts.headers.Authorization, `OAuth ${TOKEN}`);
});

test('validate: malformed tokens never reach Twitch', async () => {
  const w = worker();
  for (const token of ['', 'short', `${TOKEN}\r\nJOIN #other`, `${TOKEN} x`]) {
    const r = await w.send({ type: 'autoplay:validate', token }, w.me);
    assert.equal(r.ok, false, JSON.stringify(token));
  }
  assert.equal(w.fetches.length, 0);
});

test('validate: Twitch errors and missing scopes are explained', async () => {
  const answers = [
    [{ ok: false, status: 401 }, /invalid or has expired/],
    [{ ok: false, status: 429 }, /limiting requests/],
    [{ ok: false, status: 500 }, /error 500/],
    [{ ok: true, status: 200, json: async () => ({ login: 'owner', scopes: ['chat:read'] }) }, /missing: chat:edit/],
    [{ ok: true, status: 200, json: async () => ({ login: 'bad name\r\n', scopes: ['chat:read', 'chat:edit'] }) }, /which account/],
  ];
  for (const [res, re] of answers) {
    const w = worker({ fetchImpl: async () => res });
    const r = await w.send({ type: 'autoplay:validate', token: TOKEN }, w.me);
    assert.equal(r.ok, false);
    assert.match(r.error, re);
  }
  const offline = worker({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  const r = await offline.send({ type: 'autoplay:validate', token: TOKEN }, offline.me);
  assert.match(r.error, /Could not reach Twitch/);
});

test('messages from other extensions are ignored', async () => {
  const w = worker();
  const r = await w.send({ type: 'autoplay:say', text: '1 2' }, { id: 'someone-else', tab: HOST_TAB });
  assert.equal(r, 'no-answer');
  assert.equal(w.sockets.length, 0);
});

test('token check and chat test are refused from a web page tab', async () => {
  const w = worker();
  assert.equal(await w.send({ type: 'autoplay:validate', token: TOKEN }, { ...w.me, tab: HOST_TAB }), 'no-answer');
  assert.equal(await w.send({ type: 'autoplay:test' }, { ...w.me, tab: HOST_TAB }), 'no-answer');
  assert.equal(w.fetches.length, 0);
});

test('a guess from the host screen is posted to the own channel only', async () => {
  const w = worker();
  const r = await w.send({ type: 'autoplay:say', text: '7 30' }, { ...w.me, tab: HOST_TAB });
  deepEqual({ ...r }, { ok: true });
  assert.equal(w.sockets.length, 1);
  assert.equal(w.sockets[0].url, 'wss://irc-ws.chat.twitch.tv:443');
  deepEqual(w.sockets[0].sent, [`PASS oauth:${TOKEN}`, 'NICK owner', 'JOIN #owner', 'PRIVMSG #owner :7 30']);
});

test('only "<number> <number>" can be posted', async () => {
  const w = worker();
  for (const text of ['hello', '7 30\r\nPRIVMSG #other :hi', '7  30', '1234 5', '7 30 ', '/ban someone']) {
    const r = await w.send({ type: 'autoplay:say', text }, { ...w.me, tab: HOST_TAB });
    assert.equal(r.ok, false, JSON.stringify(text));
  }
  assert.equal(allPrivmsg(w.sockets).length, 0);
});

test('nothing is posted from other sites, or when auto-play is off', async () => {
  const w = worker();
  for (const url of ['https://www.twitch.tv/somechannel', 'https://streampairs.com.evil.example/x', 'http://localhost/']) {
    const r = await w.send({ type: 'autoplay:say', text: '1 2' }, { ...w.me, tab: { id: 2, url } });
    assert.equal(r.ok, false, url);
  }
  const off = worker({ autoplay: { enabled: false, intervalSec: 5, token: TOKEN, login: 'owner' } });
  const r = await off.send({ type: 'autoplay:say', text: '1 2' }, { ...off.me, tab: HOST_TAB });
  assert.match(r.error, /switched off/);
  assert.equal(allPrivmsg([...w.sockets, ...off.sockets]).length, 0);
});

test('a tampered stored account name is never used in a chat command', async () => {
  const w = worker({ autoplay: { enabled: true, intervalSec: 5, token: TOKEN, login: 'owner\r\nJOIN #other' } });
  const r = await w.send({ type: 'autoplay:say', text: '1 2' }, { ...w.me, tab: HOST_TAB });
  assert.equal(r.ok, false);
  assert.equal(w.sockets.length, 0);
});

test('guesses are at least 0.9 s apart, also when two arrive at once', async () => {
  const w = worker();
  const sender = { ...w.me, tab: HOST_TAB };
  const [a, b] = await Promise.all([
    w.send({ type: 'autoplay:say', text: '1 2' }, sender),
    w.send({ type: 'autoplay:say', text: '3 4' }, sender),
  ]);
  assert.equal([a, b].filter((r) => r.ok).length, 1, 'only one of two simultaneous guesses goes out');
  const late = [a, b].find((r) => !r.ok);
  assert.ok(late.retryInMs > 0 && late.retryInMs <= 900);
  assert.equal(allPrivmsg(w.sockets).length, 1);
});
