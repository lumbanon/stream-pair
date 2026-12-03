// Popup: board tools, settings, and the ready-to-type pair list.
// Talks to the content script of the active tab.
const SP = globalThis.SP;
const $ = (id) => document.getElementById(id);
const SUPPORTED = /^https:\/\/([^/]+\.)?(twitch\.tv|youtube\.com|kick\.com|streampairs\.com)\//;
const HOST_SCREEN = /^https:\/\/([^/]+\.)?streampairs\.com\//;

let tab = null;
let settings = null;
const db = new SP.PairDB();

const supported = () => SUPPORTED.test((tab && tab.url) || '');

async function sendToTab(msg) {
  if (!tab) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, { to: 'content', ...msg });
  } catch (e) {
    return null;
  }
}

/**
 * Content scripts are declared in the manifest; a tab that was open before the
 * extension was installed or updated gets them here. Any old copy is shut down
 * first: each file skips loading when its module already exists.
 */
async function ensureContent() {
  const pong = await sendToTab({ type: 'ping' });
  if (pong && pong.ok) return true;
  if (!supported()) return false;
  try {
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({
      target,
      func: () => {
        window.dispatchEvent(new CustomEvent('stream-pairs-helper:shutdown'));
        try { delete globalThis.SP; } catch (e) { globalThis.SP = undefined; }
      },
    });
    await chrome.scripting.executeScript({ target, files: SP.CONTENT_FILES });
    const again = await sendToTab({ type: 'ping' });
    return !!(again && again.ok);
  } catch (e) {
    return false;
  }
}

function el(tag, attrs = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v);
  }
  for (const k of kids) if (k) e.append(k);
  return e;
}

/** tone: '' | 'ok' | 'warn' | 'error'. extra: an optional button. */
let lastStatus = '';
function setStatus(text, tone = '', extra = null) {
  const key = `${tone}|${text}|${extra ? extra.textContent : ''}`;
  if (key === lastStatus) return;
  lastStatus = key;
  const box = $('status');
  box.dataset.tone = tone;
  box.textContent = '';
  box.append(el('span', { class: 'grow', text }));
  if (extra) box.append(extra);
}

function reloadTabButton() {
  const b = el('button', { class: 'small', text: 'Reload tab' });
  b.addEventListener('click', async () => { await chrome.tabs.reload(tab.id); window.close(); });
  return b;
}

async function copy(text, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; }
  btn.textContent = ok ? 'Copied' : 'Copy failed';
  setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
}

let lastKey = '';
function renderPairs(summary, emptyText) {
  const key = JSON.stringify([summary, emptyText]);
  if (key === lastKey) return;
  lastKey = key;
  const pairs = $('pairs');
  const half = $('half');
  pairs.textContent = '';
  half.textContent = '';
  const known = (summary && summary.known) || [];
  const halves = (summary && summary.half) || [];
  if (!known.length) pairs.append(el('div', { class: 'empty', text: emptyText }));
  for (const p of known) {
    const guess = `${p.a} ${p.b}`;
    const btn = el('button', { class: 'small', text: 'Copy', 'aria-label': `Copy ${guess}` });
    btn.addEventListener('click', () => copy(guess, btn));
    const sw = el('span', { class: 'sw', 'aria-hidden': 'true' });
    sw.style.background = p.color;
    pairs.append(el('div', { class: 'pair' }, [sw, el('span', { class: 'lbl', text: guess }),
      p.thumbA ? el('img', { src: p.thumbA, alt: '' }) : null, p.thumbB ? el('img', { src: p.thumbB, alt: '' }) : null,
      el('span', { class: 'kind', text: p.kind }), btn]));
  }
  if (!halves.length) half.append(el('div', { class: 'empty', text: 'None.' }));
  for (const h of halves) {
    half.append(el('div', { class: 'pair' }, [el('span', { class: 'lbl', text: `${h.num} ?` }),
      h.thumb ? el('img', { src: h.thumb, alt: '' }) : null,
      h.partnerThumb ? el('img', { src: h.partnerThumb, alt: 'Expected partner', title: 'Expected partner (learned)' }) : null,
      el('span', { class: 'kind', text: h.partnerThumb ? 'partner known' : 'partner not seen yet' })]));
  }
}

function setButtons({ ready, running = false, hostSite = false, hasArea = false, interactive = null }) {
  const canStart = ready && !running && (hostSite || hasArea);
  $('select').disabled = !ready;
  $('start').disabled = !canStart;
  $('stop').disabled = !ready || !running;
  $('newLevel').disabled = !ready || !running;
  $('show').disabled = !ready || !hasArea;
  $('reset').disabled = !ready || !hasArea;
  // The host screen is read from the page: no board area to select there.
  for (const id of ['select', 'show', 'reset']) $(id).hidden = hostSite;
  $('regrid').disabled = !ready || !running;
  $('teach').disabled = !ready || !running;
  $('edit').disabled = !ready || !running;
  // The obvious next step gets the accent colour.
  $('start').classList.toggle('primary', canStart);
  $('select').classList.toggle('primary', ready && !running && !hostSite && !hasArea);
  $('teach').classList.toggle('on', interactive === 'teach');
  $('edit').classList.toggle('on', interactive === 'edit');
}

async function refreshLearned() {
  try {
    const n = await db.count('pairs');
    $('learned').textContent = `${n} ${n === 1 ? 'pair' : 'pairs'} learned`;
  } catch (e) {
    $('learned').textContent = 'database unavailable';
  }
}

async function refresh() {
  const st = await sendToTab({ type: 'getStatus' });
  if (!st) {
    setButtons({ ready: false });
    if (!supported()) {
      setStatus('Open a Twitch, YouTube or Kick stream of Stream Pairs, or your streampairs.com host screen.', 'warn');
      renderPairs(null, 'Pairs show up here while the helper is running.');
    } else {
      const host = HOST_SCREEN.test(tab.url || '');
      setStatus(host
        ? 'The helper is not running in this tab. Reload it (the game goes back to the lobby).'
        : 'The helper is not running in this tab yet. Reload the tab.', 'warn', reloadTabButton());
      renderPairs(null, 'Pairs show up here while the helper is running.');
    }
    return;
  }
  setButtons({ ready: true, running: st.running, hostSite: st.hostSite, hasArea: st.hasArea, interactive: st.interactive });
  let text, tone = '';
  if (st.running) { text = `Running · ${st.status}`; tone = 'ok'; }
  else if (st.hostSite) text = 'Host screen found. Press Start: the board is read from the page, no area needed.';
  else if (st.hasArea) text = `Board area saved for ${st.host}. Press Start.`;
  else text = 'Press "Select board area", then drag a box around the game board in the video.';
  if (st.hasArea && st.area && st.area.anchor === 'video' && !st.hasVideo) { text += ' The video was not found.'; tone = 'warn'; }
  if (st.info) text += ` · ${st.info}`;
  setStatus(text, tone);
  renderPairs(st.summary, st.running ? 'No pairs known yet. They appear as cards are revealed.' : 'Start the helper to see pairs here.');
}

function bindSettings() {
  const checks = ['autoGrid', 'ocrEnabled', 'recordNonPairs', 'showPanel', 'debug', 'autoContinue'];
  const nums = ['rows', 'cols'];
  const selects = ['mode', 'hashType', 'theme'];
  const ranges = ['pictureMax', 'hashThreshold', 'histMin'];
  const show = () => {
    checks.forEach((k) => { $(k).checked = !!settings[k]; });
    nums.forEach((k) => { $(k).value = settings[k]; });
    selects.forEach((k) => { $(k).value = settings[k]; });
    ranges.forEach((k) => { $(k).value = settings[k]; $(`${k}V`).textContent = settings[k]; });
    $('rows').disabled = $('cols').disabled = !!settings.autoGrid;
  };
  show();
  const save = async (patch) => { settings = await SP.saveSettings(patch); show(); };
  checks.forEach((k) => $(k).addEventListener('change', (e) => save({ [k]: e.target.checked })));
  nums.forEach((k) => $(k).addEventListener('change', (e) => save({ [k]: Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)) })));
  selects.forEach((k) => $(k).addEventListener('change', (e) => save({ [k]: e.target.value })));
  ranges.forEach((k) => {
    $(k).addEventListener('input', (e) => { $(`${k}V`).textContent = e.target.value; });
    $(k).addEventListener('change', (e) => save({ [k]: Number(e.target.value) }));
  });
  // Two clicks, so a stray one changes nothing.
  let armed = null;
  $('resetSettings').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!armed) {
      b.textContent = 'Click again to restore';
      armed = setTimeout(() => { armed = null; b.textContent = 'Restore default settings'; }, 3000);
      return;
    }
    clearTimeout(armed);
    armed = null;
    await chrome.storage.local.set({ settings: { ...SP.DEFAULT_SETTINGS } });
    settings = await SP.loadSettings();
    show();
    b.textContent = 'Defaults restored';
    setTimeout(() => { b.textContent = 'Restore default settings'; }, 1500);
  });
}

function openPage(path) {
  chrome.tabs.create({ url: chrome.runtime.getURL(path) });
  window.close();
}

async function main() {
  $('version').textContent = `v${chrome.runtime.getManifest().version}`;
  $('gallery').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
  $('help').addEventListener('click', (e) => { e.preventDefault(); openPage('welcome/welcome.html'); });
  $('privacy').addEventListener('click', (e) => { e.preventDefault(); openPage('welcome/welcome.html#privacy'); });

  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  settings = await SP.loadSettings();
  bindSettings();
  refreshLearned();
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.dbVersion) refreshLearned(); });
  await ensureContent();

  $('select').addEventListener('click', async () => {
    if (!(await ensureContent())) { setStatus('The helper cannot run on this page.', 'error'); return; }
    await sendToTab({ type: 'selectArea' });
    window.close(); // get out of the way so the board can be dragged
  });
  $('show').addEventListener('click', async () => {
    const r = await sendToTab({ type: 'showArea' });
    if (!r || !r.ok) setStatus('No board area is saved for this site.', 'warn');
  });
  $('reset').addEventListener('click', async () => { await sendToTab({ type: 'resetArea' }); refresh(); });
  $('start').addEventListener('click', async () => {
    const r = await sendToTab({ type: 'start' });
    if (!r || !r.ok) setStatus('Select the board area first.', 'warn');
    else refresh();
  });
  $('stop').addEventListener('click', async () => { await sendToTab({ type: 'stop' }); refresh(); });
  $('newLevel').addEventListener('click', async () => { await sendToTab({ type: 'newLevel' }); refresh(); });
  $('regrid').addEventListener('click', async () => { await sendToTab({ type: 'regrid' }); refresh(); });
  $('teach').addEventListener('click', async () => { await sendToTab({ type: 'action', name: 'teach' }); window.close(); });
  $('edit').addEventListener('click', async () => { await sendToTab({ type: 'action', name: 'edit' }); window.close(); });

  await refresh();
  setInterval(refresh, 1000);
}

main().catch((e) => setStatus(`Something went wrong: ${(e && e.message) || e}`, 'error'));
