// A fake `chrome` API and pair database for previewing the extension pages in
// an ordinary tab (store/preview/page.html). Nothing here ships in the extension.
//
// URL parameters:
//   scenario = running | host | setup | unsupported | reload | empty
//   theme    = dark | light | system
(() => {
  if (globalThis.chrome && globalThis.chrome.__preview) return;
  const q = new URLSearchParams(location.search);
  const scenario = q.get('scenario') || 'running';
  const theme = q.get('theme') || 'dark';
  const ROOT = '/chrome-extension/';
  const getSync = (url) => { const x = new XMLHttpRequest(); x.open('GET', url, false); x.send(); return x.responseText; };
  const manifest = JSON.parse(getSync(`${ROOT}manifest.json`));
  const ART = window.PREVIEW_ART;
  const pic = (ch, s) => ART.picture(ch, s);

  // ---------------------------------------------------------------- storage
  const store = {
    settings: { theme },
    autoplay: scenario === 'host'
      ? { enabled: true, intervalSec: 5, token: 'preview', login: 'your_channel' }
      : { enabled: false, intervalSec: 5, token: 'preview', login: 'your_channel' },
    autoplayNote: scenario === 'host' ? 'sent 14 27 · next known pair in 1 s' : '',
    dbVersion: 1,
  };
  const storageListeners = [];
  const storage = {
    get: async (key) => {
      if (key == null) return structuredClone(store);
      const keys = Array.isArray(key) ? key : [key];
      return Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
    },
    set: async (obj) => {
      const changes = {};
      for (const [k, v] of Object.entries(obj)) { changes[k] = { oldValue: store[k], newValue: v }; store[k] = structuredClone(v); }
      storageListeners.forEach((f) => f(changes, 'local'));
    },
  };

  // ---------------------------------------------------------------- pairs
  const side = (ch, n) => ({ dhash: ART.hex(n), phash: ART.hex(n + 5), hist: [], thumb: pic(ch, 64) });
  const DAY = 864e5, now = Date.now();
  let pairs = scenario === 'empty' ? [] : ART.COMPLEMENT.map(([a, b], i) => ({
    id: i + 1, a: side(a, i * 2), b: side(b, i * 2 + 1), timesSeen: 1 + ((i * 5) % 7),
    source: i === 3 ? 'teach' : i % 3 === 0 ? 'host' : 'auto', created: now - (i + 2) * DAY, updated: now - i * 3600e3,
  }));
  let nonPairs = scenario === 'empty' ? [] : [
    { id: 1, a: side('⚽', 40), b: side('🍯', 41), timesSeen: 1, source: 'auto', created: now - DAY, updated: now - DAY },
  ];
  class PairDB {
    async all(s = 'pairs') { return structuredClone(s === 'pairs' ? pairs : nonPairs); }
    async count(s = 'pairs') { return (s === 'pairs' ? pairs : nonPairs).length; }
    async remove(s, id) { if (s === 'pairs') pairs = pairs.filter((e) => e.id !== id); else nonPairs = nonPairs.filter((e) => e.id !== id); }
    async clear(s) { if (s === 'pairs') pairs = []; else nonPairs = []; }
    async exportJSON() { return { format: 'stream-pairs-helper-db', version: 1, pairs, nonPairs }; }
    async importJSON() { return { pairs: 0, nonPairs: 0, skipped: 0 }; }
  }
  globalThis.SP = { PairDB };

  // ---------------------------------------------------------------- the tab
  const tabUrl = {
    running: 'https://www.twitch.tv/your_favourite_streamer', setup: 'https://www.twitch.tv/your_favourite_streamer',
    reload: 'https://www.youtube.com/watch?v=preview', host: 'https://streampairs.com/en/system', unsupported: 'https://example.com/',
    empty: 'https://www.twitch.tv/your_favourite_streamer',
  }[scenario];
  const known = [[3, 17, '⚽', '🥅', 'complement'], [8, 21, '🐝', '🍯', 'complement'], [12, 27, '🔑', '🔒', 'complement']];
  const COLORS = ['#ff4d4f', '#40a9ff', '#73d13d', '#ffc53d', '#b37feb', '#36cfc9'];
  const summary = {
    known: known.map(([a, b, ca, cb, kind], i) => ({ a, b, kind, color: COLORS[i], thumbA: pic(ca, 48), thumbB: pic(cb, 48) })),
    half: [{ num: 5, thumb: pic('🐶', 48), partnerThumb: pic('🦴', 48) }, { num: 30, thumb: pic('🍪', 48), partnerThumb: null }],
  };
  function status() {
    switch (scenario) {
      case 'running': return { host: 'www.twitch.tv', hasArea: true, running: true, status: 'watching · 8×4 board · 14 cards seen', summary, hasVideo: true };
      case 'host': return { host: 'streampairs.com', hostSite: true, hasArea: false, running: true, status: 'board read from the page · level 23', summary, hasVideo: false };
      case 'setup': case 'empty': return { host: 'www.twitch.tv', hasArea: false, running: false, status: '', summary: { known: [], half: [] }, hasVideo: true };
      default: return null;
    }
  }

  // ---------------------------------------------------------------- chrome.*
  const noop = () => {};
  globalThis.chrome = {
    __preview: true,
    runtime: {
      id: 'preview',
      getManifest: () => manifest,
      getURL: (p) => `${ROOT}${p}`,
      sendMessage: async (msg) => (msg && msg.type === 'autoplay:test' ? { ok: true, login: 'your_channel' } : { ok: false, error: 'preview' }),
      onMessage: { addListener: noop },
      openOptionsPage: noop,
    },
    storage: { local: storage, onChanged: { addListener: (f) => storageListeners.push(f) } },
    tabs: {
      query: async () => [{ id: 1, url: tabUrl, active: true }],
      sendMessage: async (id, msg) => {
        const st = status();
        if (!st) throw new Error('Could not establish connection. Receiving end does not exist.');
        if (msg.type === 'ping') return { ok: true };
        if (msg.type === 'getStatus') return st;
        return { ok: true };
      },
      create: noop,
      reload: noop,
    },
    scripting: { executeScript: async () => { throw new Error('preview'); } },
    permissions: { request: async () => true, remove: async () => true },
  };
})();
