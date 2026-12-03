// Pair entries are validated before they are stored: they come from content
// scripts on third-party pages and from files the user imports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runScripts, side, plain } from './helpers.mjs';
const deepEqual = (a, b, m) => assert.deepEqual(plain(a), plain(b), m);

const ctx = runScripts(['src/settings.js', 'src/hash.js', 'src/learner.js']);
const { pairEntry, PairDB } = ctx.SP;
const clean = (e) => pairEntry.clean(e);
const entry = (extra = {}) => ({ a: side(1), b: side(2), timesSeen: 3, source: 'host', created: 1700000000000, hostKey: 'animals/ball', ...extra });

test('a valid entry is kept, with only known fields', () => {
  const out = clean({ ...entry(), id: 5, evil: '<script>', updated: 1 });
  assert.ok(out);
  deepEqual(Object.keys(out).sort(), ['a', 'b', 'created', 'hostKey', 'source', 'timesSeen']);
  assert.equal(out.source, 'host');
  assert.equal(out.timesSeen, 3);
  assert.equal(out.a.dhash, side(1).dhash);
  assert.equal(out.a.hist.length, 64);
  assert.equal(out.a.tiny.length, 768);
});

test('hashes must be hex', () => {
  assert.equal(clean(entry({ a: { ...side(1), dhash: 'not-hex!' } })), null);
  assert.equal(clean(entry({ b: { ...side(2), phash: 12345 } })), null);
  assert.equal(clean(entry({ a: null })), null);
  assert.equal(clean('a string'), null);
  // upper case is accepted and stored in lower case
  assert.equal(clean(entry({ a: { ...side(1), dhash: 'ABCDEF0123456789' } })).a.dhash, 'abcdef0123456789');
});

test('number arrays are bounded', () => {
  assert.equal(clean(entry({ a: { ...side(1), hist: [2, 0.5] } })), null, 'histogram values are 0..1');
  assert.equal(clean(entry({ a: { ...side(1), hist: new Array(65).fill(0.1) } })), null, 'at most 64 bins');
  assert.equal(clean(entry({ a: { ...side(1), hist: ['x'] } })), null);
  // a bad optional "tiny" picture is dropped, the entry stays
  const out = clean(entry({ a: { ...side(1), tiny: [999] } }));
  assert.ok(out);
  assert.equal(out.a.tiny, null);
});

test('thumbnails must be small raster data URLs', () => {
  const t = (thumb) => clean(entry({ a: { ...side(1), thumb } })).a.thumb;
  assert.equal(t('javascript:alert(1)'), null);
  assert.equal(t('https://example.com/x.png'), null);
  assert.equal(t('data:image/svg+xml;base64,PHN2Zz4='), null, 'SVG can carry script');
  assert.equal(t(`data:image/png;base64,${'A'.repeat(300000)}`), null, 'too big');
  assert.equal(t('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
});

test('source, timesSeen, created and hostKey are normalised', () => {
  assert.equal(clean(entry({ source: 'evil' })).source, 'auto');
  assert.equal(clean(entry({ timesSeen: -4 })).timesSeen, 1);
  assert.equal(clean(entry({ timesSeen: 1e12 })).timesSeen, 1e6);
  assert.equal(clean(entry({ created: Date.now() + 1e10 })).created, undefined, 'no dates far in the future');
  assert.equal(clean(entry({ hostKey: '../../etc' })).hostKey, undefined);
  assert.equal(clean(entry({ hostKey: 'deck/item-name' })).hostKey, 'deck/item-name');
});

test('PairDB.add refuses unknown stores and invalid entries before touching the database', async () => {
  const db = new PairDB();
  db.all = async () => { throw new Error('database must not be read'); };
  await assert.rejects(db.add('settings', entry()), /Unknown store/);
  await assert.rejects(db.add('pairs', { a: 1, b: 2 }), /Not a valid pair entry/);
});

test('importJSON: checks the format, counts and skips damaged entries', async () => {
  const db = new PairDB();
  const added = [];
  db.add = async (store, e) => { added.push([store, e.source]); return { id: added.length, merged: false }; };
  await assert.rejects(db.importJSON({ pairs: [] }), /not a Stream Pairs Helper export/);
  await assert.rejects(db.importJSON({ format: 'stream-pairs-helper-db', pairs: 'nope' }), /damaged/);
  const r = await db.importJSON({
    format: 'stream-pairs-helper-db',
    pairs: [entry({ source: undefined }), { a: 'bad' }, entry({ source: 'teach' })],
    nonPairs: [entry()],
  });
  deepEqual({ ...r }, { pairs: 2, nonPairs: 1, skipped: 1 });
  deepEqual(added, [['pairs', 'import'], ['pairs', 'teach'], ['nonpairs', 'host']]);
});
