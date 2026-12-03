// The streampairs.com host screen: level memory and pairing from page snapshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runScripts, plain } from './helpers.mjs';
const deepEqual = (a, b, m) => assert.deepEqual(plain(a), plain(b), m);

const ctx = runScripts(['src/settings.js', 'src/hash.js', 'src/matcher.js', 'src/hostboard.js']);
const { HostMemory, hostboard } = ctx.SP;

const BOARD = { left: 0, top: 0, width: 252, height: 126 }; // 4 x 2 cards of 63 px

/** A snapshot like hostboard.read() returns. cards: [ind, figure|null, 'up'|'found'|'down'] */
function snap(matrix, cards, deck = 'animals') {
  return {
    matrix, rect: BOARD, rows: 2, cols: 4,
    cards: cards.map(([ind, figure, state = 'down'], k) => ({
      ind, el: {}, rect: { left: (k % 4) * 63, top: Math.floor(k / 4) * 63, width: 60, height: 60 },
      faceUp: state === 'up', found: state === 'found', moving: false,
      figure, url: figure ? `https://streampairs.com/products/memory/images/decks/${deck}/${figure}.png` : null, deck: figure ? deck : '',
    })),
  };
}

const allDown = (n = 8) => Array.from({ length: n }, (_, i) => [i + 1, null]);

test('the first snapshot starts a level without events', () => {
  const m = new HostMemory();
  const r = m.sync(snap({}, allDown()), 1000);
  assert.equal(r.newLevel, true);
  assert.equal(r.reason, 'board found');
  assert.equal(r.events.length, 0);
  assert.equal(m.tiles.length, 8);
  deepEqual(m.tiles.map((t) => t.num), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('reveals, hides and matches become events', () => {
  const matrix = {};
  const m = new HostMemory();
  m.sync(snap(matrix, allDown()), 0);
  const cards = allDown();
  cards[0] = [1, 'cat', 'up'];
  cards[4] = [5, 'dog', 'up'];
  let r = m.sync(snap(matrix, cards), 100);
  deepEqual(r.events.map((e) => [e.type, e.tile]), [['reveal', 0], ['reveal', 4]]);
  cards[0] = [1, 'cat', 'down'];
  cards[4] = [5, 'dog', 'down'];
  r = m.sync(snap(matrix, cards), 200);
  deepEqual(r.events.map((e) => e.type), ['hide', 'hide']);
  // the pictures stay remembered after the cards flip back
  assert.equal(m.tiles[0].figure, 'cat');
  assert.equal(m.rememberedTiles().length, 2);
});

test('identical deck: two cards with the same picture are a known pair', () => {
  const matrix = {};
  const m = new HostMemory();
  m.sync(snap(matrix, allDown()), 0);
  const cards = allDown();
  cards[1] = [2, 'cat', 'down'];
  cards[6] = [7, 'cat', 'up'];
  cards[3] = [4, 'dog', 'down'];
  m.sync(snap(matrix, cards), 100);
  assert.equal(m.identicalDeck, true);
  const res = hostboard.findPairs(m);
  assert.equal(res.known.length, 1);
  deepEqual([res.known[0].a.num, res.known[0].b.num], [2, 7]);
  assert.equal(res.known[0].kind, 'identical');
  assert.ok(res.known[0].color, 'pairs get a colour');
  deepEqual(res.half.map((h) => h.tile.num), [4]);
});

test('complementary deck: <item>-1 pairs with <item>-2, not with other items', () => {
  const matrix = {};
  const m = new HostMemory();
  m.sync(snap(matrix, allDown()), 0);
  const cards = allDown();
  cards[0] = [1, 'ball-1', 'down'];
  cards[5] = [6, 'ball-2', 'down'];
  cards[2] = [3, 'hoop-1', 'down'];
  cards[7] = [8, 'key-2', 'up'];
  m.sync(snap(matrix, cards), 100);
  assert.equal(m.identicalDeck, false);
  assert.equal(m.complementDeck, true);
  const res = hostboard.findPairs(m);
  deepEqual(res.known.map((p) => [p.a.num, p.b.num, p.kind]), [[1, 6, 'complement']]);
  deepEqual(res.half.map((h) => h.tile.num), [3, 8]);
});

test('solved cards are not suggested again', () => {
  const matrix = {};
  const m = new HostMemory();
  m.sync(snap(matrix, allDown()), 0);
  const cards = allDown();
  cards[0] = [1, 'cat', 'found'];
  cards[1] = [2, 'cat', 'found'];
  const r = m.sync(snap(matrix, cards), 100);
  deepEqual(r.events.map((e) => e.type), ['matched', 'matched']);
  assert.equal(hostboard.findPairs(m).known.length, 0);
});

test('a new board, other cards, or solved cards turning back start a new level', () => {
  const m = new HostMemory();
  const a = {};
  m.sync(snap(a, allDown()), 0);
  assert.equal(m.sync(snap({}, allDown()), 1).reason, 'new board');
  const b = m.matrix;
  assert.equal(m.sync(snap(b, allDown(6).concat([[20, null], [21, null]])), 2).reason, 'cards changed');
  const cards = allDown();
  const c = {};
  m.sync(snap(c, cards), 3);
  cards[0] = [1, 'cat', 'found'];
  m.sync(snap(c, cards), 4);
  cards[0] = [1, null, 'down'];
  const r = m.sync(snap(c, cards), 5);
  assert.equal(r.reason, 'board reset');
  assert.equal(r.newLevel, true);
});

test('learnablePairs: only complementary pairs with both fingerprints, once per level', () => {
  const matrix = {};
  const m = new HostMemory();
  m.sync(snap(matrix, allDown()), 0);
  const cards = allDown();
  cards[0] = [1, 'ball-1', 'down'];
  cards[1] = [2, 'ball-2', 'down'];
  m.sync(snap(matrix, cards), 1);
  assert.equal(hostboard.learnablePairs(m).length, 0, 'no fingerprints yet');
  m.tiles[0].fp = { dhash: 'x' };
  m.tiles[1].fp = { dhash: 'y' };
  const pairs = hostboard.learnablePairs(m);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0][2], 'animals/ball');
  m.learnedKeys.add('animals/ball');
  assert.equal(hostboard.learnablePairs(m).length, 0, 'already saved in this level');
});
