// Pair database page: review, delete, export and import learned pairs.
const SP = globalThis.SP;
const db = new SP.PairDB();
const $ = (id) => document.getElementById(id);
const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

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

const bump = () => chrome.storage.local.set({ dbVersion: Date.now() });

/** tone: '' | 'ok' | 'error' */
function msg(text, tone = '') {
  $('msg').hidden = !text;
  $('msg').textContent = text;
  $('msg').dataset.tone = tone;
}

/** A confirmation dialog; resolves true when the user confirms. */
function ask(title, text, okLabel) {
  const d = $('confirm');
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmOk').textContent = okLabel;
  d.returnValue = '';
  d.showModal();
  return new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
}

function img(side) {
  return side && side.thumb ? el('img', { src: side.thumb, alt: '' }) : el('div', { class: 'noimg', text: '?', 'aria-hidden': 'true' });
}

const SOURCE = { auto: 'learned', teach: 'taught by you', import: 'imported', host: 'learned on host screen' };

function card(store, e) {
  const del = el('button', { class: 'small danger', text: 'Delete', 'aria-label': `Delete ${store === 'pairs' ? 'pair' : 'non-pair'} seen ${e.timesSeen || 1} times` });
  del.addEventListener('click', async () => {
    try {
      await db.remove(store, e.id);
      await bump();
    } catch (err) {
      msg(`Could not delete: ${err.message || err}`, 'error');
    }
    render();
  });
  const when = new Date(e.updated || e.created || Date.now()).toLocaleString();
  return el('div', { class: 'pair-card' }, [
    el('div', { class: 'imgs' }, [img(e.a), el('span', { text: '↔', 'aria-hidden': 'true' }), img(e.b)]),
    el('div', { class: 'meta' }, [el('span', { text: `seen ${e.timesSeen || 1}×` }), el('span', { text: SOURCE[e.source] || 'learned' })]),
    el('div', { class: 'meta' }, [el('span', { text: when })]),
    el('div', { class: 'hash', text: `${e.a.dhash} ↔ ${e.b.dhash}` }),
    del,
  ]);
}

function emptyState(title, text) {
  return el('div', { class: 'empty-state' }, [el('strong', { text: title }), el('span', { text })]);
}

async function render() {
  let pairs, nonPairs;
  try {
    [pairs, nonPairs] = await Promise.all([db.all('pairs'), db.all('nonpairs')]);
  } catch (e) {
    $('pairs').textContent = '';
    $('pairs').append(emptyState('The pair database could not be opened.', String((e && e.message) || e)));
    $('pairs').removeAttribute('aria-busy');
    return;
  }
  const sort = $('sort').value;
  const key = { updated: (e) => -(e.updated || 0), times: (e) => -(e.timesSeen || 0), created: (e) => e.created || 0 }[sort];
  pairs.sort((a, b) => key(a) - key(b));
  $('pairCount').textContent = String(pairs.length);
  $('nonCount').textContent = String(nonPairs.length);
  const pg = $('pairs');
  pg.textContent = '';
  pg.removeAttribute('aria-busy');
  if (!pairs.length) {
    pg.append(emptyState('No pairs learned yet.',
      'Pairs of pictures that belong together are added while you watch levels with them, or when you teach a pair.'));
  }
  pairs.forEach((e) => pg.append(card('pairs', e)));
  const ng = $('nonpairs');
  ng.textContent = '';
  if (!nonPairs.length) ng.append(emptyState('No non-pairs recorded.', ''));
  nonPairs.sort((a, b) => (b.updated || 0) - (a.updated || 0)).forEach((e) => ng.append(card('nonpairs', e)));
  $('clearNon').disabled = !nonPairs.length;
  $('clearAll').disabled = !pairs.length && !nonPairs.length;
  $('export').disabled = !pairs.length && !nonPairs.length;
}

$('sort').addEventListener('change', render);
$('help').addEventListener('click', (e) => { e.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') }); });

$('export').addEventListener('click', async () => {
  try {
    const data = await db.exportJSON();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: `stream-pairs-db-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    msg(`Exported ${data.pairs.length} pairs and ${data.nonPairs.length} non-pairs.`, 'ok');
  } catch (e) {
    msg(`Export failed: ${(e && e.message) || e}`, 'error');
  }
});

$('import').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) { msg('Import failed: the file is too big to be a pair database export.', 'error'); return; }
  msg('Importing…');
  try {
    let obj;
    try { obj = JSON.parse(await file.text()); } catch (e) { throw new Error('the file is not valid JSON.'); }
    const S = await SP.loadSettings();
    const r = await db.importJSON(obj, S);
    await bump();
    const skipped = r.skipped ? ` ${r.skipped} damaged ${r.skipped === 1 ? 'entry was' : 'entries were'} skipped.` : '';
    msg(`Imported ${r.pairs} pairs and ${r.nonPairs} non-pairs. Pairs you already had were merged.${skipped}`, 'ok');
  } catch (e) {
    msg(`Import failed: ${(e && e.message) || e}`, 'error');
  }
  render();
});

$('clearNon').addEventListener('click', async () => {
  if (!(await ask('Clear all non-pairs?', 'The recorded wrong guesses are deleted. This cannot be undone.', 'Clear non-pairs'))) return;
  await db.clear('nonpairs');
  await bump();
  msg('Non-pairs cleared.', 'ok');
  render();
});

$('clearAll').addEventListener('click', async () => {
  if (!(await ask('Delete the whole pair database?',
    'Every learned pair and non-pair is deleted from this browser. This cannot be undone. Export first if you want a copy.',
    'Delete everything'))) return;
  await db.clear('pairs');
  await db.clear('nonpairs');
  await bump();
  msg('The pair database is empty.', 'ok');
  render();
});

chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.dbVersion) render(); });
render();
