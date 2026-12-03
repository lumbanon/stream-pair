// Host-screen board, read from the page (streampairs.com/en/system).
//
// The host screen draws the board as React DOM, not as a picture:
//
//   div.matrix                      width 63*cols px, height 63*rows px
//     div.card[.found][.up]         transform: translate(63*col px, 63*row px)
//       div.inner[.rotate]          .rotate = face-up
//         div.front  "<number>"
//         div.back   background-image: url(/products/memory/images/decks/<deck>/<figure>.<ext>)
//
//   .found  the card is solved (it stays face-up, dimmed)
//   .up     the card is sliding to a new place (cards can move during a level;
//           they keep their number, so cards are tracked by number, not place)
//
// Identical decks name both cards <item>.<ext>. Complementary decks name them
// <item>-1.<ext> and <item>-2.<ext>. A new guess flips the previous guess back
// at once, so there is no "wait for the flip to settle" on this screen.
//
// Reading the page gives exact card boxes, numbers and states, so the image
// pipeline (grid detection, OCR, flip timing) is not needed here. Only what
// the host can see is read: a card's picture is taken only while the card is
// face-up or solved.
(() => {
  const SP = (globalThis.SP = globalThis.SP || {});
  if (SP.hostboard) return;

  const PITCH = 63; // px between card origins in the game's own layout
  const SUFFIX = /-[12]$/;
  const stem = (figure) => figure.replace(SUFFIX, '');

  function figureOf(back) {
    const bg = back ? back.style.backgroundImage : '';
    const m = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(bg || '');
    if (!m) return null;
    let url;
    try { url = new URL(m[1], location.href).href; } catch (e) { return null; }
    const parts = url.split(/[?#]/)[0].split('/');
    const file = parts.pop() || '';
    let name = file.replace(/\.[^.]+$/, '');
    try { name = decodeURIComponent(name); } catch (e) { /* keep raw */ }
    return name ? { figure: name, url, deck: parts.pop() || '' } : null;
  }

  /** How many distinct positions along one axis (cards share rows/columns). */
  function distinct(values, tol) {
    const v = values.slice().sort((a, b) => a - b);
    let n = 0, last = -Infinity;
    for (const x of v) { if (x - last > tol) { n++; last = x; } }
    return n;
  }

  /**
   * Snapshot of the board, or null when no board is on the page (menus,
   * level-complete screen, or the site changed its markup).
   * { matrix, rect, rows, cols, cards: [{ ind, el, rect, faceUp, found, moving, figure, url }] }
   */
  function read() {
    const fronts = document.querySelectorAll('div.card > div.inner > div.front');
    if (!fronts.length) return null;
    const groups = new Map();
    for (const front of fronts) {
      const inner = front.parentElement;
      const card = inner && inner.parentElement;
      const matrix = card && card.parentElement;
      if (!matrix) continue;
      if (!groups.has(matrix)) groups.set(matrix, []);
      groups.get(matrix).push({ card, inner, front });
    }
    let matrix = null, items = [];
    for (const [m, g] of groups) if (g.length > items.length) { matrix = m; items = g; }
    if (items.length < 4) return null;
    const rect = matrix.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return null;

    const cards = [];
    const seen = new Set();
    for (const { card, inner, front } of items) {
      const ind = parseInt(front.textContent.trim(), 10);
      if (!Number.isFinite(ind) || seen.has(ind)) continue;
      seen.add(ind);
      const faceUp = inner.classList.contains('rotate');
      const found = card.classList.contains('found');
      const pic = faceUp || found ? figureOf(inner.querySelector(':scope > .back')) : null;
      cards.push({
        ind, el: card, rect: card.getBoundingClientRect(), faceUp, found,
        moving: card.classList.contains('up'),
        figure: pic ? pic.figure : null, url: pic ? pic.url : null, deck: pic ? pic.deck : '',
      });
    }
    if (cards.length < 4) return null;

    // The matrix is sized 63*cols x 63*rows in the game's own pixels.
    let cols = Math.round(parseFloat(matrix.style.width) / PITCH);
    let rows = Math.round(parseFloat(matrix.style.height) / PITCH);
    if (!(cols > 0 && rows > 0)) {
      const w = cards[0].rect.width || 1, h = cards[0].rect.height || 1;
      cols = distinct(cards.map((c) => c.rect.left - rect.left), w * 0.5);
      rows = distinct(cards.map((c) => c.rect.top - rect.top), h * 0.5);
    }
    return { matrix, rect, rows, cols, cards };
  }

  function cellOf(r, board) {
    return {
      x: (r.left - board.left) / board.width,
      y: (r.top - board.top) / board.height,
      w: r.width / board.width,
      h: r.height / board.height,
    };
  }

  /**
   * Per-level memory for the host screen. Same surface as LevelMemory where
   * the controller, overlay and auto-play use it (levelId, tiles, frozen,
   * rememberedTiles), but fed from the page instead of from pixels.
   *
   * Tile: { i, num, numSource: 'page', cell, state: 'hidden'|'revealed'|'matched',
   *         figure, thumb (picture URL), seenAt, revealedAt, matchedAt, moving,
   *         fp / pixThumb (picture fingerprint from a screenshot, for the pair DB) }
   */
  class HostMemory {
    constructor() {
      this.levelId = 0;
      this.tiles = [];
      this.byInd = new Map();
      this.matrix = null;
      this.grid = null;
      this.frozen = false; // never: the page tells us exactly what changed
      this.forceReset = false;
      this.identicalDeck = false;
      this.complementDeck = false;
      this.anyMoving = false;
      this.learnedKeys = new Set();
    }

    reset(snap, now) {
      this.levelId++;
      this.forceReset = false;
      this.matrix = snap.matrix;
      this.identicalDeck = false;
      this.complementDeck = false;
      this.learnedKeys = new Set();
      const sorted = snap.cards.slice().sort((a, b) => a.ind - b.ind);
      this.tiles = sorted.map((c, i) => ({
        i, num: c.ind, numSource: 'page', cell: cellOf(c.rect, snap.rect), state: 'hidden',
        figure: null, deck: '', thumb: null, seenAt: 0, revealedAt: 0, matchedAt: 0, moving: false,
        fp: null, pixThumb: null, startedAt: now,
        debug: { backDiff: 0, backHist: 0, prevDiff: 255, cover: 0 },
      }));
      this.byInd = new Map(this.tiles.map((t) => [t.num, t]));
      this.grid = { rows: snap.rows, cols: snap.cols, source: 'page', cells: [] };
    }

    matrixRect() {
      return this.matrix && this.matrix.isConnected ? this.matrix.getBoundingClientRect() : null;
    }

    /**
     * Apply a snapshot. Returns { events, newLevel, reason }. Events have the
     * same shape as LevelMemory's ('reveal' | 'hide' | 'matched'). No events
     * are emitted for the snapshot that starts a level.
     */
    sync(snap, now) {
      const events = [];
      let reason = '';
      if (this.forceReset) reason = 'started manually';
      else if (snap.matrix !== this.matrix) reason = this.matrix ? 'new board' : 'board found';
      else if (snap.cards.length !== this.tiles.length || snap.cards.some((c) => !this.byInd.has(c.ind))) reason = 'cards changed';
      else if (snap.cards.some((c) => !c.found && this.byInd.get(c.ind).state === 'matched')) reason = 'board reset';
      if (reason) this.reset(snap, now);

      this.grid.rows = snap.rows;
      this.grid.cols = snap.cols;
      let moving = false;
      for (const c of snap.cards) {
        const t = this.byInd.get(c.ind);
        t.el = c.el;
        t.cell = cellOf(c.rect, snap.rect);
        t.moving = c.moving;
        if (c.moving) moving = true;
        if (c.figure && c.figure !== t.figure) {
          if (t.figure) { t.fp = null; t.pixThumb = null; } // a different picture than before: start over
          t.figure = c.figure;
          t.deck = c.deck;
          t.thumb = c.url;
          t.seenAt = now;
        }
        const st = c.found ? 'matched' : c.faceUp ? 'revealed' : 'hidden';
        if (st === t.state) continue;
        if (st === 'revealed') {
          t.revealedAt = now;
          if (!reason) events.push({ type: 'reveal', tile: t.i, t: now });
        } else if (st === 'matched') {
          t.matchedAt = now;
          if (!reason) events.push({ type: 'matched', tile: t.i, t: now });
        } else if (t.state === 'revealed') {
          events.push({ type: 'hide', tile: t.i, t: now });
        }
        t.state = st;
      }
      this.anyMoving = moving;

      // Deck type. Complementary pictures are always named <item>-1 / <item>-2;
      // a picture without that suffix, or the same picture twice, means identical.
      const figs = this.tiles.filter((t) => t.figure).map((t) => t.figure);
      if (!this.identicalDeck) {
        this.identicalDeck = figs.some((f) => !SUFFIX.test(f)) || new Set(figs).size < figs.length;
      }
      this.complementDeck = !this.identicalDeck && figs.length > 0;
      return { events, newLevel: !!reason, reason };
    }

    /** Re-read card boxes only (cards sliding to a new place). */
    refreshCells() {
      const board = this.matrixRect();
      if (!board || !board.width) return false;
      let changed = false;
      for (const t of this.tiles) {
        if (!t.el || !t.el.isConnected) continue;
        const cell = cellOf(t.el.getBoundingClientRect(), board);
        if (Math.abs(cell.x - t.cell.x) > 1e-4 || Math.abs(cell.y - t.cell.y) > 1e-4) { t.cell = cell; changed = true; }
      }
      return changed;
    }

    /** Pairing key: identical decks pair equal pictures, complementary ones <item>-1 with <item>-2. */
    keyOf(t) { return this.identicalDeck ? t.figure : stem(t.figure); }

    rememberedTiles() { return this.tiles.filter((t) => t.figure && t.state !== 'matched'); }
  }

  /**
   * Exact pairs from the pictures seen so far. Same result shape as
   * SP.matcher.findPairs, so the panel, overlay and auto-play need no changes.
   */
  function findPairs(mem) {
    const groups = new Map();
    for (const t of mem.rememberedTiles()) {
      const k = mem.keyOf(t);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    const known = [], half = [];
    for (const g of groups.values()) {
      g.sort((a, b) => a.num - b.num);
      if (g.length >= 2) known.push({ a: g[0], b: g[1], kind: g[0].figure === g[1].figure ? 'identical' : 'complement', score: 0 });
      for (const t of g.slice(g.length >= 2 ? 2 : 0)) half.push({ tile: t, partnerThumb: null, kind: 'unknown' });
    }
    known.sort((p, q) => Math.min(p.a.num, p.b.num) - Math.min(q.a.num, q.b.num));
    const colors = (SP.matcher && SP.matcher.COLORS) || ['#ff4d4f'];
    known.forEach((p, k) => { p.color = colors[k % colors.length]; });
    half.sort((p, q) => p.tile.num - q.tile.num);
    return { known, half, stuck: [] };
  }

  /** "deck/item" of a complementary card: names the pair across games. */
  const hostKey = (t) => (t.figure ? `${t.deck || ''}/${stem(t.figure)}` : null);

  /**
   * Complementary pairs whose two cards both have a picture fingerprint and
   * were not saved yet in this level. Returns [[tileA, tileB, hostKey], ...].
   */
  function learnablePairs(mem) {
    if (!mem.complementDeck) return [];
    const byKey = new Map();
    for (const t of mem.tiles) {
      if (!t.figure || !t.fp || !SUFFIX.test(t.figure)) continue;
      const k = hostKey(t);
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(t);
    }
    const out = [];
    for (const [k, ts] of byKey) {
      if (mem.learnedKeys.has(k)) continue;
      const a = ts.find((t) => t.figure.endsWith('-1'));
      const b = ts.find((t) => t.figure.endsWith('-2'));
      if (a && b) out.push([a, b, k]);
    }
    return out;
  }

  /**
   * Draw a card's picture the way the game shows it: the picture file
   * scaled to cover a w x h card (background-size: cover, centred), with the
   * card's rounded corners, over `backdrop` where the file is transparent.
   * Returns the canvas.
   */
  function cardCanvas(img, w, h, backdrop) {
    const W = Math.max(32, Math.round(w)), H = Math.max(32, Math.round(h));
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = `rgb(${backdrop.join(',')})`;
    ctx.fillRect(0, 0, W, H);
    const iw = img.naturalWidth || W, ih = img.naturalHeight || H;
    const k = Math.max(W / iw, H / ih);
    const dw = iw * k, dh = ih * k;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, (14 / 55) * W);
    ctx.clip();
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
    return cv;
  }

  /** Background colour behind a card (first opaque ancestor background), as [r, g, b]. */
  function backdropOf(el) {
    for (let e = el && el.parentElement; e; e = e.parentElement) {
      const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(e).backgroundColor || '');
      if (!m) continue;
      const v = m[1].split(',').map((x) => parseFloat(x));
      if (v.length < 4 || v[3] > 0.5) return v.slice(0, 3);
    }
    return [30, 33, 65]; // the game's navy backdrop
  }

  SP.hostboard = { read, findPairs, learnablePairs, stem, hostKey, cardCanvas, backdropOf };
  SP.HostMemory = HostMemory;
})();
