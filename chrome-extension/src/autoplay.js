// Auto-play (optional). This file and the lines marked AUTOPLAY-TEST elsewhere
// make up the whole feature; `node store/build.mjs --no-autoplay` builds the
// extension without them.
//
// Plays YOUR OWN hosted game: guesses are sent as chat messages from your own
// Twitch account to your own channel, so the game moves through the levels by
// itself.
//
// Safeguards, enforced in code:
//  - off by default; must be switched on in the popup
//  - only runs while the board comes from the streampairs.com host screen
//    (that screen exists only for the host of the game)
//  - the token is validated with Twitch; we only ever JOIN and post to the
//    token owner's own channel, never any other
//  - only messages of the form "<number> <number>" can be sent
//  - at least 0.9 s between messages, whatever the interval setting
//  - only the service worker uses the token; the content script on the game
//    page keeps just "on/off" and the interval
//
// One file, three contexts:
//  - service worker (importScripts): Twitch chat connection + token check
//  - content script: picks the next guess from the helper's memory
//  - popup: token / enable / interval form
(() => {
  const SP = (globalThis.SP = globalThis.SP || {});
  if (SP.autoplay) return;

  const KEY = 'autoplay';
  const NOTE_KEY = 'autoplayNote'; // last status from the game tab, shown in the popup
  const GUESS_RE = /^\d{1,3} \d{1,3}$/;
  // Twitch allows the broadcaster 100 messages per 30 s in their own channel
  // (the only channel this posts to): 0.9 s apart is about a third of that.
  // From level 43 every pair is needed, and 1.5 s apart could not send them
  // all before the time ran out.
  const MIN_GAP_MS = 900;
  // Cards that stay "face-up / flipping" this long after the last guess no
  // longer block auto-play (a solved card drawn differently, a misread tile).
  const BUSY_MAX_MS = 12000;
  const isWorker = typeof document === 'undefined' && typeof importScripts === 'function';
  // (chrome.__preview: the store/preview pages, which show the popup in an ordinary tab)
  const extensionPage = !isWorker && (location.protocol === 'chrome-extension:' || !!(globalThis.chrome && chrome.__preview));
  const isPopup = extensionPage && !!document.getElementById('autoplay');
  const isContent = !isWorker && !isPopup && location.protocol === 'https:';

  const loadCfg = async () => ({ enabled: false, intervalSec: 5, token: '', login: '', ...((await chrome.storage.local.get(KEY))[KEY] || {}) });
  const saveCfg = async (patch) => {
    const cfg = { ...(await loadCfg()), ...patch };
    await chrome.storage.local.set({ [KEY]: cfg });
    return cfg;
  };
  const cleanToken = (t) => String(t || '').trim().replace(/^oauth:/i, '');
  // Both end up in IRC commands: anything else (a line break, a space) is refused.
  const TOKEN_RE = /^[a-z0-9]{20,64}$/i;
  const LOGIN_RE = /^[a-z0-9_]{1,25}$/;

  // ------------------------------------------------------------------ worker
  if (isWorker) {
    /** Ask Twitch who owns the token and what it may do. */
    async function validate(token) {
      const t = cleanToken(token);
      if (!TOKEN_RE.test(t)) return { ok: false, error: 'That doesn\'t look like a Twitch access token (letters and digits only).' };
      let r;
      try {
        r = await fetch('https://id.twitch.tv/oauth2/validate', { headers: { Authorization: `OAuth ${t}` }, signal: AbortSignal.timeout(10000) });
      } catch (e) {
        return { ok: false, error: e && e.name === 'TimeoutError' ? 'Twitch did not answer in time. Check your connection and try again.' : 'Could not reach Twitch. Check your connection and try again.' };
      }
      if (r.status === 401) return { ok: false, error: 'Twitch says this token is invalid or has expired. Create a new one.' };
      if (r.status === 429) return { ok: false, error: 'Twitch is limiting requests right now. Wait a minute and try again.' };
      if (!r.ok) return { ok: false, error: `Twitch could not check the token (error ${r.status}). Try again later.` };
      const j = await r.json().catch(() => ({}));
      const scopes = Array.isArray(j.scopes) ? j.scopes : [];
      const missing = ['chat:read', 'chat:edit'].filter((s) => !scopes.includes(s));
      if (missing.length) return { ok: false, error: `This token can't use chat. It is missing: ${missing.join(', ')}.` };
      const login = String(j.login || '').toLowerCase();
      if (!LOGIN_RE.test(login)) return { ok: false, error: 'Twitch did not say which account this token belongs to.' };
      return { ok: true, login, expiresIn: j.expires_in };
    }

    // Minimal Twitch IRC-over-WebSocket client.
    let ws = null, joined = null, wsLogin = '', lastSentAt = 0;
    function connect(token, login) {
      if (!TOKEN_RE.test(token) || !LOGIN_RE.test(login)) return Promise.reject(new Error('Saved token is not valid. Save it again.'));
      if (ws && ws.readyState === WebSocket.OPEN && wsLogin === login && joined) return joined;
      if (ws) { try { ws.close(); } catch (e) { /* ignore */ } }
      wsLogin = login;
      joined = new Promise((resolve, reject) => {
        const sock = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
        ws = sock;
        const timer = setTimeout(() => reject(new Error('Twitch chat: connection timed out')), 10000);
        sock.onopen = () => {
          sock.send(`PASS oauth:${token}`);
          sock.send(`NICK ${login}`);
          sock.send(`JOIN #${login}`);
        };
        sock.onmessage = (ev) => {
          for (const line of String(ev.data).split('\r\n')) {
            if (!line) continue;
            if (line.startsWith('PING')) sock.send(`PONG${line.slice(4)}`);
            else if (line.includes(` JOIN #${login}`)) { clearTimeout(timer); resolve(); }
            else if (/NOTICE \* :(Login authentication failed|Improperly formatted auth)/.test(line)) {
              clearTimeout(timer);
              reject(new Error('Twitch rejected the token'));
            }
          }
        };
        sock.onerror = () => { clearTimeout(timer); reject(new Error('Twitch chat connection failed')); };
        sock.onclose = () => { if (ws === sock) { ws = null; joined = null; } };
      });
      joined.catch(() => { joined = null; });
      return joined;
    }

    /** Connect and join the own channel, without posting anything. */
    async function testConnection() {
      const cfg = await loadCfg();
      if (!cfg.token || !cfg.login) return { ok: false, error: 'No validated token. Save one first.' };
      const v = await validate(cfg.token);
      if (!v.ok) return v;
      await connect(cleanToken(cfg.token), cfg.login);
      return { ok: true, login: cfg.login };
    }

    async function say(text, sender) {
      const cfg = await loadCfg();
      if (!cfg.enabled) return { ok: false, error: 'Auto-play is switched off.' };
      if (!cfg.token || !cfg.login) return { ok: false, error: 'No validated token. Save one in the popup.' };
      if (!GUESS_RE.test(text)) return { ok: false, error: 'Only "<number> <number>" guesses can be sent.' };
      const from = sender && sender.tab && sender.tab.url ? new URL(sender.tab.url).hostname : '';
      if (!/(^|\.)streampairs\.com$/.test(from)) return { ok: false, error: 'Auto-play only works from the streampairs.com host screen.' };
      const now = Date.now();
      const wait = lastSentAt + MIN_GAP_MS - now;
      if (wait > 0) return { ok: false, error: 'Too soon after the previous message.', retryInMs: wait };
      lastSentAt = now; // taken before any await, so two guesses at once can't both get through
      await connect(cleanToken(cfg.token), cfg.login);
      if (!ws || ws.readyState !== WebSocket.OPEN) return { ok: false, error: 'Twitch chat connection dropped, retrying.' };
      ws.send(`PRIVMSG #${cfg.login} :${text}`);
      lastSentAt = Date.now();
      return { ok: true };
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || !['autoplay:validate', 'autoplay:say', 'autoplay:test'].includes(msg.type)) return false;
      if (!sender || sender.id !== chrome.runtime.id) return false;
      // Checking a token or testing chat is for the popup only, not for a game page.
      if (msg.type !== 'autoplay:say' && sender.tab) return false;
      const job = msg.type === 'autoplay:validate' ? validate(msg.token)
        : msg.type === 'autoplay:test' ? testConnection()
        : say(String(msg.text || ''), sender);
      job.then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
      return true;
    });
    SP.autoplay = { worker: true };
    return;
  }

  // ------------------------------------------------------------------ popup
  if (isPopup) {
    const $ = (id) => document.getElementById(id);
    const show = (cfg, note, tone) => {
      $('apEnabled').checked = !!cfg.enabled;
      $('apInterval').value = cfg.intervalSec;
      $('apForget').hidden = !cfg.login;
      $('apTest').disabled = !cfg.login;
      const msg = note || (cfg.login
        ? `Connected as ${cfg.login}. Guesses go to #${cfg.login} only.`
        : 'Not set up. Paste a Twitch access token for your own account (see Help).');
      $('apStatus').textContent = msg;
      $('apStatus').dataset.tone = tone || (note ? '' : cfg.login ? 'ok' : '');
    };
    // Not set up yet: open the token box straight away.
    loadCfg().then((cfg) => { show(cfg); if (!cfg.login) $('apSetup').open = true; });
    const showLast = (v) => { $('apLast').textContent = v ? `Game tab: ${v}` : ''; };
    $('apHelp').addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html#autoplay') });
    });
    chrome.storage.local.get(NOTE_KEY).then((r) => showLast(r[NOTE_KEY]));
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[NOTE_KEY]) showLast(ch[NOTE_KEY].newValue); });
    const busy = (btn, on) => { btn.disabled = on; btn.setAttribute('aria-busy', on ? 'true' : 'false'); };
    $('apTest').addEventListener('click', async () => {
      busy($('apTest'), true);
      show(await loadCfg(), 'Connecting to Twitch chat…');
      let r = null;
      try { r = await chrome.runtime.sendMessage({ type: 'autoplay:test' }); } catch (e) { r = null; }
      busy($('apTest'), false);
      show(await loadCfg(), r && r.ok
        ? `Chat works: joined #${r.login}. Nothing was posted.`
        : `Chat test failed: ${(r && r.error) || 'the extension did not answer. Reload it in chrome://extensions.'}`, r && r.ok ? 'ok' : 'error');
    });
    $('apSave').addEventListener('click', async () => {
      const token = cleanToken($('apToken').value);
      if (!token) { show(await loadCfg(), 'Paste a token first.', 'error'); return; }
      busy($('apSave'), true);
      show(await loadCfg(), 'Checking the token with Twitch…');
      let r = null;
      try { r = await chrome.runtime.sendMessage({ type: 'autoplay:validate', token }); } catch (e) { r = null; }
      busy($('apSave'), false);
      if (!r || !r.ok) { show(await loadCfg(), (r && r.error) || 'Could not check the token. Try again.', 'error'); return; }
      $('apToken').value = '';
      show(await saveCfg({ token, login: r.login }));
    });
    $('apForget').addEventListener('click', async () => {
      await saveCfg({ token: '', login: '', enabled: false });
      show(await loadCfg(), 'Token removed from this browser. Auto-play is off.', 'ok');
    });
    $('apEnabled').addEventListener('change', async (e) => {
      const cfg = await loadCfg();
      if (e.target.checked && !cfg.login) { e.target.checked = false; show(cfg, 'Save a valid token first.', 'error'); return; }
      show(await saveCfg({ enabled: e.target.checked }));
    });
    $('apInterval').addEventListener('change', async (e) => {
      show(await saveCfg({ intervalSec: Math.max(2, Math.min(60, Number(e.target.value) || 5)) }));
    });
    SP.autoplay = { popup: true };
    return;
  }

  // ------------------------------------------------------------------ content
  if (!isContent) return;
  const onHostScreen = /(^|\.)streampairs\.com$/.test(location.hostname);

  // Host screen (board read from the page, see hostboard.js). The page shows
  // every reveal and match the moment it happens, and the game flips the
  // previous guess back as soon as the next one arrives. So:
  //  - known pairs go out back to back, without waiting for each answer;
  //  - an exploring guess (cards not seen yet) waits for its answer, because
  //    what those cards show decides the next guess;
  //  - a guess the game never answered (chat message lost) is sent again,
  //    reversed ("b a", Twitch can drop a repeated message), and the pace
  //    slows down a little each time that happens.
  const GAP_MIN = MIN_GAP_MS + 100; // the worker enforces MIN_GAP_MS; it measures from an earlier moment
  const GAP_MAX = 5000;
  // No reveal or match this long after sending = not answered. On the live
  // host screen a known pair is matched 0.1-0.3 s after it is sent.
  const ANSWER_MS = 3500;
  const MAX_ATTEMPTS = 3;
  // Host screen: a known pair is never given up (from level 43 every pair is
  // needed). After MAX_ATTEMPTS unanswered tries it rests this long, then is
  // tried again.
  const RETRY_AFTER_MS = 8000;
  const FP_WAIT_MS = 2000; // complementary decks: time to fingerprint shown cards for the pair database
  // The live game ignores guesses of unseen cards from the channel's own
  // account and reveals cards by itself. After this many ignored exploring
  // guesses in a row, only one is sent every PROBE_MS (no chat spam).
  const IGNORED_MAX = 3;
  const PROBE_MS = 30000;

  const st = {
    cfg: null, level: '', tried: new Set(), lastSent: 0, lastBusy: 0, busySince: 0, sending: false, backoffUntil: 0, note: '',
    pending: new Map(), attempts: new Map(), resting: new Map(), gap: GAP_MIN, ignored: 0, lastProbe: 0, // host screen
  };
  // Only the switch and the interval: the token stays out of the game page's process.
  const publicCfg = (c) => ({ enabled: !!(c && c.enabled && c.login), intervalSec: Number(c && c.intervalSec) || 5 });
  loadCfg().then((c) => { st.cfg = publicCfg(c); });
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[KEY]) st.cfg = publicCfg(ch[KEY].newValue); });

  const pairKey = (a, b) => (a.i < b.i ? `${a.i}/${b.i}` : `${b.i}/${a.i}`);
  const shuffle = (arr) => { for (let i = arr.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };

  /**
   * Next guess, from the helper's memory:
   *  1. a known pair (both cards seen and matching)
   *  2. two never-seen cards (reveals the most per guess)
   *  3. the last unseen card with a half-known one
   *  4. two half-known cards that were not tried together yet
   * Never repeats a combination already tried in this level.
   */
  function choose(C, skip) {
    const fresh = (a, b) => a && b && a !== b && !skip.has(a) && !skip.has(b) && !st.tried.has(pairKey(a, b));
    for (const p of C.result.known) if (fresh(p.a, p.b)) return [p.a, p.b];
    const tiles = C.memory.tiles;
    const unseen = shuffle(tiles.filter((t) => t.state === 'hidden' && !t.fp));
    const half = C.result.half.map((h) => h.tile);
    for (let i = 0; i < unseen.length; i++) for (let j = i + 1; j < unseen.length; j++) if (fresh(unseen[i], unseen[j])) return [unseen[i], unseen[j]];
    for (const u of unseen) for (const h of half) if (fresh(u, h)) return [u, h];
    for (let i = 0; i < half.length; i++) for (let j = i + 1; j < half.length; j++) if (fresh(half[i], half[j])) return [half[i], half[j]];
    return null;
  }

  let published = null;
  const publish = (note) => {
    if (note === published) return note;
    published = note;
    try { Promise.resolve(chrome.storage.local.set({ [NOTE_KEY]: note || '' })).catch(() => {}); } catch (e) { /* page closing */ }
    return note;
  };

  /** Called by content.js after each analysed frame. Returns a status note for the panel. */
  async function tick(C) {
    try { return publish(await step(C)); } catch (e) {
      return publish(`Auto-play error: ${String((e && e.message) || e).slice(0, 120)}`);
    }
  }

  async function step(C) {
    const cfg = st.cfg;
    if (!cfg || !cfg.enabled) return '';
    if (!onHostScreen) return 'Auto-play: only on the streampairs.com host screen';
    if (!C.running || !C.grid || C.memory.frozen) return 'Auto-play: waiting for a board';
    const now = Date.now();
    const level = `${C.hostActive ? 'page' : 'image'}:${C.memory.levelId}`;
    if (level !== st.level) { st.level = level; st.tried.clear(); st.pending.clear(); st.attempts.clear(); st.resting.clear(); st.gap = GAP_MIN; }
    const last = st.note ? ` (last: ${st.note.replace(/^Auto-play /, '')})` : '';
    const g = C.hostActive ? pickHost(C, now, last) : pickImage(C, now, last, cfg);
    return typeof g === 'string' ? g : send(C, g);
  }

  /**
   * Board from pixels (no page board found): let the previous guess finish
   * (nothing face-up or flipping), then one guess per interval.
   * Returns a guess { a, b, known } or a status string.
   */
  function pickImage(C, now, last, cfg) {
    const busy = C.memory.tiles.filter((t) => t.state === 'flipping' || t.state === 'revealed');
    if (busy.length) st.busySince = st.busySince || now;
    else if (st.busySince) { st.busySince = 0; st.lastBusy = now; }
    const waited = busy.length ? now - Math.max(st.busySince, st.lastSent) : 0;
    if (busy.length && waited < BUSY_MAX_MS) {
      return `Auto-play: waiting for card${busy.length > 1 ? 's' : ''} ${busy.slice(0, 4).map((t) => t.num).join(', ')} to settle` +
        ` (${Math.ceil((BUSY_MAX_MS - waited) / 1000)} s)${last}`;
    }
    if (st.sending) return 'Auto-play: sending…';
    if (now < st.backoffUntil) return `${st.note} · retry in ${Math.ceil((st.backoffUntil - now) / 1000)} s`;
    const due = Math.max(st.lastBusy + 1500, st.lastSent + (cfg.intervalSec || 5) * 1000);
    if (now < due) return `Auto-play: next guess in ${Math.ceil((due - now) / 1000)} s${last}`;
    const g = choose(C, new Set(busy));
    if (!g) {
      return C.result.stuck && C.result.stuck.length
        ? 'Auto-play stuck: teach the cards under "Needs teaching"'
        : 'Auto-play: nothing left to try in this level';
    }
    return { a: g[0], b: g[1], known: false };
  }

  /** Run again exactly when the next guess is due, not on the next page poll. */
  let wakeTimer = null;
  function wake(C, ms) {
    if (!C.apTick) return;
    clearTimeout(wakeTimer);
    wakeTimer = setTimeout(() => { wakeTimer = null; C.apTick(); }, Math.max(0, ms) + 5);
  }

  /**
   * Complementary deck: a card just shown still waits for its picture
   * fingerprint, and its pair is not in the pair database yet.
   */
  function fingerprintWait(C, now) {
    if (!C.needsPicture || C.captureOk === false || document.visibilityState !== 'visible') return null;
    return C.memory.tiles.find((t) => C.needsPicture(t) && now - t.revealedAt < FP_WAIT_MS) || null;
  }

  /**
   * Board read from the page. Returns a guess { a, b, known } or a status string.
   *  1. known pairs, back to back
   *  2. otherwise, once the previous exploring guess has been answered:
   *     two never-seen cards, else a never-seen card with a half-known one
   */
  function pickHost(C, now, last) {
    for (const [k, p] of st.pending) {
      // Answered: a card turned up (or was solved) after we sent, and the other
      // is up too. A card that was already face-up stays up without a new flip.
      const fresh = (t) => t.state === 'matched' || t.revealedAt >= p.sentAt;
      const shown = (t) => fresh(t) || t.state !== 'hidden';
      if ((fresh(p.a) || fresh(p.b)) && shown(p.a) && shown(p.b)) {
        st.pending.delete(k);
        st.gap = Math.max(GAP_MIN, st.gap - 100);
        if (!p.known) st.ignored = 0;
      } else if (now - p.sentAt > ANSWER_MS) {
        st.pending.delete(k);
        // Only a lost KNOWN pair means messages are being dropped (pace down,
        // send it again). The live game ignores wrong guesses from the
        // channel's own account and reveals cards by itself (two every
        // 1.4 s), so an unanswered exploring guess is normal: not resent, and
        // the pace stays.
        if (!p.known) { st.ignored++; continue; }
        st.gap = Math.min(GAP_MAX, st.gap + 500);
        const n = (st.attempts.get(k) || 0) + 1;
        st.attempts.set(k, n);
        if (C.S && C.S.debug) console.warn('[Stream Pairs Helper] auto-play: no answer to known pair', p.a.num, p.b.num,
          `(try ${n}; states ${p.a.state}/${p.b.state}${p.a.moving || p.b.moving ? ', moving' : ''})`);
        if (p.a.state === 'matched' || p.b.state === 'matched') continue;
        if (n < MAX_ATTEMPTS) st.tried.delete(k); // send it again
        else st.resting.set(k, now);           // rest, then try again
      }
    }
    for (const [k, since] of st.resting) {
      if (now - since < RETRY_AFTER_MS) continue;
      st.resting.delete(k); st.attempts.set(k, 0); st.tried.delete(k);
    }
    if (st.sending) return 'Auto-play: sending…';
    if (now < st.backoffUntil) return `${st.note} · retry in ${Math.ceil((st.backoffUntil - now) / 1000)} s`;

    const busy = new Set();
    for (const p of st.pending.values()) { busy.add(p.a); busy.add(p.b); }
    // Not while a card slides to a new place (later levels move cards): the
    // game may not take a guess for a moving card.
    const ok = (a, b) => a && b && a !== b && a.state !== 'matched' && b.state !== 'matched' && !a.moving && !b.moving &&
      !busy.has(a) && !busy.has(b) && !st.tried.has(pairKey(a, b));
    const known = C.result.known.filter((p) => ok(p.a, p.b));
    const queue = known.length ? ` · ${known.length} known pair${known.length > 1 ? 's' : ''} to send` : '';
    const wait = st.lastSent + st.gap - now;
    if (wait > 0) {
      wake(C, wait);
      return `Auto-play: next guess in ${Math.ceil(wait / 1000)} s${queue}${last}`;
    }
    if (known.length) return { a: known[0].a, b: known[0].b, known: true };
    if (st.resting.size) {
      const next = Math.min(...st.resting.values()) + RETRY_AFTER_MS - now;
      wake(C, Math.max(200, next));
      const nextNote = `Auto-play: ${st.resting.size} known pair${st.resting.size > 1 ? 's' : ''} got no answer, trying again in ${Math.max(1, Math.ceil(next / 1000))} s${last}`;
      if (!C.result.half.length && !C.memory.tiles.some((t) => t.state === 'hidden' && !t.figure)) return nextNote;
    }

    const exploring = [...st.pending.values()].find((p) => !p.known);
    if (exploring) return `Auto-play: waiting for the game to show ${exploring.a.num} and ${exploring.b.num}${last}`;
    const fp = fingerprintWait(C, now);
    if (fp) return `Auto-play: saving the picture of card ${fp.num} for the pair database${last}`;
    const tiles = C.memory.tiles;
    if (st.ignored >= IGNORED_MAX && now - st.lastProbe < PROBE_MS && !tiles.every((t) => t.state === 'matched')) {
      return `Auto-play: waiting for the game to reveal cards (it ignored ${st.ignored} guesses of unseen cards)${last}`;
    }
    const unseen = shuffle(tiles.filter((t) => t.state === 'hidden' && !t.figure));
    const half = C.result.half.map((h) => h.tile);
    for (let i = 0; i < unseen.length; i++) for (let j = i + 1; j < unseen.length; j++) if (ok(unseen[i], unseen[j])) return { a: unseen[i], b: unseen[j], known: false };
    for (const u of unseen) for (const h of half) if (ok(u, h)) return { a: u, b: h, known: false };
    if (st.pending.size) return `Auto-play: waiting for the game to answer${last}`;
    return tiles.every((t) => t.state === 'matched') ? 'Auto-play: board cleared' : 'Auto-play: nothing left to try in this level';
  }

  async function send(C, g) {
    const k = pairKey(g.a, g.b);
    // A resend goes out reversed: Twitch may drop a message identical to the previous one.
    const text = (st.attempts.get(k) || 0) % 2 ? `${g.b.num} ${g.a.num}` : `${g.a.num} ${g.b.num}`;
    const pause = C.hostActive ? 4000 : 15000;
    st.sending = true;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'autoplay:say', text });
      if (r && r.ok) {
        const sentAt = Date.now();
        st.tried.add(k);
        st.lastSent = sentAt;
        st.busySince = 0;
        if (C.hostActive) { st.pending.set(k, { a: g.a, b: g.b, known: g.known, sentAt }); if (!g.known) st.lastProbe = sentAt; }
        st.note = `Auto-play sent "${text}"${g.known ? ' (known pair)' : ''}`;
      } else if (r && r.retryInMs) {
        st.backoffUntil = Date.now() + r.retryInMs; // just a little early: no pause
      } else {
        st.backoffUntil = Date.now() + pause;
        st.note = `Auto-play paused: ${(r && r.error) || 'send failed'}`;
      }
    } catch (e) {
      st.backoffUntil = Date.now() + pause;
      st.note = `Auto-play paused: ${String((e && e.message) || e)}`;
    } finally {
      st.sending = false;
    }
    return st.note;
  }

  /** The game tab stopped delivering frames: say so instead of a stale note. */
  function paused(reason) {
    if (!st.cfg || !st.cfg.enabled) return '';
    return publish(`Auto-play paused: ${reason}`);
  }

  SP.autoplay = { tick, paused };
})();
