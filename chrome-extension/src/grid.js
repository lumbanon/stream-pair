// Grid geometry: manual rows x cols, or auto-detection from projections.
//
// A grid is { rows, cols, source, cells: [{ i, r, c, x, y, w, h }] } where the
// cell rectangles are FRACTIONS (0..1) of the captured board crop. Storing
// fractions makes the grid independent of the capture resolution (video
// frame vs. screenshot, different stream qualities, window sizes).
(() => {
  const SP = (globalThis.SP = globalThis.SP || {});
  if (SP.grid) return;

  // Largest rows/cols count accepted. Later levels use more, smaller cards.
  const MAX_CELLS = 20;

  function makeCells(colSegs, rowSegs) {
    const cells = [];
    rowSegs.forEach((rs, r) => colSegs.forEach((cs, c) => {
      cells.push({ i: cells.length, r, c, x: cs[0], y: rs[0], w: cs[1] - cs[0], h: rs[1] - rs[0] });
    }));
    return cells;
  }

  /** Evenly split the area into rows x cols (reading order: left->right, top->bottom). */
  function uniform(rows, cols) {
    rows = Math.max(1, rows | 0);
    cols = Math.max(1, cols | 0);
    const cs = Array.from({ length: cols }, (_, c) => [c / cols, (c + 1) / cols]);
    const rs = Array.from({ length: rows }, (_, r) => [r / rows, (r + 1) / rows]);
    return { rows, cols, source: 'manual', cells: makeCells(cs, rs) };
  }

  /**
   * Background colour of the board = per-channel median of a ring of pixels
   * just inside the crop edge. The user draws the border around the board, so
   * the ring is mostly the board's backdrop rather than tiles.
   */
  function estimateBackground(img) {
    const { data, width: W, height: H } = img;
    const rs = [], gs = [], bs = [];
    const push = (x, y) => { const k = (y * W + x) * 4; rs.push(data[k]); gs.push(data[k + 1]); bs.push(data[k + 2]); };
    const mx = Math.max(1, Math.round(W * 0.01));
    const my = Math.max(1, Math.round(H * 0.01));
    const stepX = Math.max(1, (W / 120) | 0);
    const stepY = Math.max(1, (H / 120) | 0);
    for (let x = 0; x < W; x += stepX) { push(x, my); push(x, H - 1 - my); }
    for (let y = 0; y < H; y += stepY) { push(mx, y); push(W - 1 - mx, y); }
    const med = (a) => a.sort((p, q) => p - q)[(a.length / 2) | 0] || 0;
    return [med(rs), med(gs), med(bs)];
  }

  function smooth(p) {
    const o = new Float32Array(p.length);
    for (let i = 0; i < p.length; i++) {
      const a = p[i - 1] ?? p[i], b = p[i + 1] ?? p[i];
      o[i] = (a + 2 * p[i] + b) / 4;
    }
    return o;
  }

  function percentile(arr, q) {
    const s = Array.from(arr).sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(q * s.length))] || 0;
  }

  /**
   * Turn a 1-D "how much tile is in this column (or row)" projection into
   * tile segments.
   *
   *  - Columns that cross a column of tiles have a high foreground fraction;
   *    the gutters between tiles are mostly background, so they dip.
   *  - Threshold at 40% of the robust maximum (95th percentile), collect runs
   *    above it, merge runs split by dips narrower than minGapFrac of the
   *    axis (dark artwork inside a tile), and drop slivers much narrower than
   *    the typical tile. Real gutters can be very thin (Stream Pairs rows are
   *    ~1% of the board apart), so detect() tries several minGapFrac values
   *    and lets scoreGrid() choose.
   *  - The result is validated: tiles in a grid are similar in size, so a
   *    high coefficient of variation means the projection was not a grid.
   *
   * Returns [[start, end], ...] in fractions, or null.
   */
  function segmentsFromProjection(proj, minGapFrac = 0.012) {
    const n = proj.length;
    const p = smooth(proj);
    const top = percentile(p, 0.95);
    if (top < 0.08) return null;
    const thr = top * 0.4;
    let runs = [];
    let start = -1;
    for (let i = 0; i <= n; i++) {
      const on = i < n && p[i] > thr;
      if (on && start < 0) start = i;
      if (!on && start >= 0) { runs.push([start, i]); start = -1; }
    }
    if (!runs.length) return null;
    const minGap = Math.max(1, Math.round(n * minGapFrac));
    const merged = [runs[0]];
    for (let k = 1; k < runs.length; k++) {
      const last = merged[merged.length - 1];
      if (runs[k][0] - last[1] < minGap) last[1] = runs[k][1];
      else merged.push(runs[k]);
    }
    const widths = merged.map((r) => r[1] - r[0]);
    const med = percentile(widths, 0.5);
    runs = merged.filter((r) => r[1] - r[0] >= 0.45 * med);
    if (runs.length < 2 || runs.length > MAX_CELLS) return null;
    const ws = runs.map((r) => r[1] - r[0]);
    const { mean, std } = SP.hash.meanStd(ws);
    if (std / mean > 0.35) return null;
    return runs.map(([a, b]) => [a / n, b / n]);
  }

  /**
   * Fallback when tiles touch each other or have the same colour as the
   * backdrop: tile EDGES are still periodic. Build an edge-energy projection
   * (sum of |dI/dx| per column, or |dI/dy| per row), then find its dominant
   * period with autocorrelation. count = length / period, cells uniform.
   */
  function countFromPeriodicity(edge) {
    const n = edge.length;
    const { mean } = SP.hash.meanStd(edge);
    const e = edge.map((v) => v - mean);
    let best = 0, bestLag = 0;
    const minLag = Math.max(3, Math.floor(n / (MAX_CELLS + 1)));
    const maxLag = Math.floor(n / 2);
    let e0 = 0;
    for (let i = 0; i < n; i++) e0 += e[i] * e[i];
    if (!e0) return 0;
    const ac = new Float32Array(maxLag + 2);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let s = 0;
      for (let i = 0; i + lag < n; i++) s += e[i] * e[i + lag];
      s /= e0 * ((n - lag) / n);
      ac[lag] = s;
      if (s > best) { best = s; bestLag = lag; }
    }
    if (best < 0.25 || !bestLag) return 0;
    // Multiples of the true period correlate as well as the period itself
    // (2x or 3x the tile pitch also lines tiles up). Prefer the SMALLEST lag
    // that is a local peak and nearly as strong as the best one.
    for (let lag = minLag + 1; lag < bestLag; lag++) {
      if (ac[lag] >= 0.85 * best && ac[lag] >= ac[lag - 1] && ac[lag] >= ac[lag + 1]) { bestLag = lag; break; }
    }
    const count = Math.round(n / bestLag);
    return count >= 2 && count <= MAX_CELLS ? count : 0;
  }

  /**
   * The two dominant colours of the crop (2-means on ~4000 sampled pixels,
   * seeded with the darkest and brightest sample). On a Stream Pairs board
   * these are typically "backdrop" and "tile face".
   */
  function dominantColors(img) {
    const { data, width: W, height: H } = img;
    const step = Math.max(1, Math.floor(Math.sqrt((W * H) / 4000)));
    const px = [];
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
      const k = (y * W + x) * 4;
      px.push([data[k], data[k + 1], data[k + 2]]);
    }
    const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    let a = px[0], b = px[0];
    for (const c of px) { if (lum(c) < lum(a)) a = c; if (lum(c) > lum(b)) b = c; }
    let ca = a.slice(), cb = b.slice();
    for (let it = 0; it < 8; it++) {
      const sa = [0, 0, 0, 0], sb = [0, 0, 0, 0];
      for (const c of px) {
        const t = SP.hash.colorDist(c, ca) <= SP.hash.colorDist(c, cb) ? sa : sb;
        t[0] += c[0]; t[1] += c[1]; t[2] += c[2]; t[3]++;
      }
      if (sa[3]) ca = [sa[0] / sa[3], sa[1] / sa[3], sa[2] / sa[3]];
      if (sb[3]) cb = [sb[0] / sb[3], sb[1] / sb[3], sb[2] / sb[3]];
    }
    return [ca, cb];
  }

  /**
   * Plausibility score of a candidate grid. Real boards have:
   *  - tiles covering most of each axis (gutters are thin),
   *  - evenly sized tiles (low coefficient of variation),
   *  - roughly square tiles.
   * The classic failure (backdrop colour mistaken for tile colour) turns the
   * thin gutters into "tiles": coverage collapses and the score with it.
   */
  function scoreGrid(colSegs, rowSegs, W, H, periodic) {
    const axis = (segs) => {
      const w = segs.map((s) => s[1] - s[0]);
      const { mean, std } = SP.hash.meanStd(w);
      const cov = w.reduce((x, v) => x + v, 0);
      return { cov, cv: mean ? std / mean : 1, med: percentile(w, 0.5) };
    };
    const ax = axis(colSegs), ay = axis(rowSegs);
    const aspect = (ax.med * W) / (ay.med * H || 1);
    let score = Math.min(ax.cov, 0.97) + Math.min(ay.cov, 0.97) - ax.cv - ay.cv - 1.5 * Math.abs(Math.log(aspect || 1e-3));
    if (ax.cov < 0.45) score -= 2;
    if (ay.cov < 0.45) score -= 2;
    return score - 0.6 * periodic;
  }

  // ---------------------------------------------------------- card lattice
  //
  // Every level has its own card count, rows and columns, and a stream shows
  // the board at its own scale, so nothing about the layout can be fixed in
  // advance. What does not change is that the cards sit on a regular lattice:
  // one card size, one spacing. So the lattice is learned from the cards
  // themselves each time a level starts:
  //
  //  1. mask = pixels that differ from the backdrop colour, or (when the
  //     area is drawn tight and the backdrop shows only in thin gaps) pixels
  //     close to the card face colour
  //  2. connected blobs of the mask; a card is a solid, roughly square blob
  //  3. the most common blob size is the card size (a stray blob such as a
  //     logo, or two cards joined by a shadow, does not change it)
  //  4. card centres cluster into columns (and rows); the spacing between
  //     neighbouring clusters is the pitch, and a least-squares fit of
  //     centre = origin + index * pitch gives sub-pixel origin and pitch
  //  5. cells = card-sized boxes at every lattice point, so each box hugs its
  //     card. Splitting the drawn area evenly (the projection method below)
  //     shifts every box when the area is drawn loosely or the board does
  //     not fill it.

  /** Connected blobs (4-neighbour) of a 0/1 mask: [{ x0, x1, y0, y1, n }], x1/y1 exclusive. */
  function blobs(mask, nx, ny) {
    const seen = new Uint8Array(nx * ny);
    const stack = new Int32Array(nx * ny);
    const out = [];
    for (let i = 0; i < nx * ny; i++) {
      if (!mask[i] || seen[i]) continue;
      let sp = 0, n = 0, x0 = nx, x1 = 0, y0 = ny, y1 = 0;
      stack[sp++] = i; seen[i] = 1;
      while (sp) {
        const p = stack[--sp];
        const x = p % nx, y = (p - x) / nx;
        n++;
        if (x < x0) x0 = x; if (x >= x1) x1 = x + 1;
        if (y < y0) y0 = y; if (y >= y1) y1 = y + 1;
        if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < nx - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - nx] && !seen[p - nx]) { seen[p - nx] = 1; stack[sp++] = p - nx; }
        if (y < ny - 1 && mask[p + nx] && !seen[p + nx]) { seen[p + nx] = 1; stack[sp++] = p + nx; }
      }
      out.push({ x0, x1, y0, y1, n, w: x1 - x0, h: y1 - y0 });
    }
    return out;
  }

  /** Group sorted 1-D positions closer than `tol`: [{ c: mean, n }]. */
  function clusters(values, tol) {
    const out = [];
    for (const x of values.slice().sort((a, b) => a - b)) {
      const g = out[out.length - 1];
      if (g && x - g.last <= tol) { g.sum += x; g.n++; g.last = x; } else out.push({ sum: x, n: 1, last: x });
    }
    return out.map((g) => ({ c: g.sum / g.n, n: g.n }));
  }

  /**
   * Fit centre = a + index * b to the card centres along one axis.
   * Returns { a, b, count } or null when they are not evenly spaced.
   */
  function fitAxis(centres, size) {
    let cl = clusters(centres, size * 0.35);
    if (!cl.length) return null;
    const maxN = Math.max(...cl.map((g) => g.n));
    cl = cl.filter((g) => g.n >= 0.25 * maxN); // a lone stray blob next to full columns
    for (let attempt = 0; attempt < 4 && cl.length >= 2; attempt++) {
      const xs = cl.map((g) => g.c);
      const d = xs.slice(1).map((x, k) => x - xs[k]);
      const dmin = Math.min(...d);
      if (dmin < size * 0.9) { // closer than one card: not two columns, drop the weaker one
        const k = d.indexOf(dmin);
        cl.splice(cl[k].n < cl[k + 1].n ? k : k + 1, 1);
        continue;
      }
      const p0 = percentile(d.filter((x) => x < dmin * 1.5), 0.5) || dmin;
      const idx = xs.map((x) => Math.round((x - xs[0]) / p0));
      let sw = 0, si = 0, sx = 0, sii = 0, six = 0;
      cl.forEach((g, k) => { sw += g.n; si += g.n * idx[k]; sx += g.n * g.c; sii += g.n * idx[k] * idx[k]; six += g.n * idx[k] * g.c; });
      const den = sw * sii - si * si;
      const b = den > 0 ? (sw * six - si * sx) / den : p0;
      const a = (sx - b * si) / sw;
      const res = cl.map((g, k) => Math.abs(g.c - (a + b * idx[k])));
      const worst = res.indexOf(Math.max(...res));
      if (res[worst] > 0.15 * b) { cl.splice(worst, 1); continue; }
      const count = idx[idx.length - 1] + 1;
      if (b < size * 0.95 || b > size * 2.5 || count < 2 || count > MAX_CELLS) return null;
      return { a, b, count };
    }
    return null;
  }

  /**
   * Learn the card lattice for one colour guess: `color` is the backdrop
   * (cards = pixels that differ from it) or, with `inside`, the card face
   * (cards = pixels close to it).
   * Returns { colSegs, rowSegs, fill, found, support, card: [w, h] } in fractions, or null.
   */
  function latticeFromCards(img, color, inside, s, nx, ny) {
    const { data, width: W } = img;
    const mask = new Uint8Array(nx * ny);
    for (let yi = 0; yi < ny; yi++) for (let xi = 0; xi < nx; xi++) {
      const k = (yi * s * W + xi * s) * 4;
      const d = Math.abs(data[k] - color[0]) + Math.abs(data[k + 1] - color[1]) + Math.abs(data[k + 2] - color[2]);
      mask[yi * nx + xi] = (d > 60) !== inside ? 1 : 0;
    }
    const all = blobs(mask, nx, ny);
    const solid = all.filter((b) => b.w >= 4 && b.h >= 4 && b.n >= 0.45 * b.w * b.h && b.w < 2 * b.h && b.h < 2 * b.w);
    if (solid.length < 4) return null;
    const alike = (p, q) => Math.abs(p.w - q.w) <= 0.2 * Math.max(p.w, q.w) && Math.abs(p.h - q.h) <= 0.2 * Math.max(p.h, q.h);
    let ref = null, refN = 0;
    for (const p of solid) {
      let n = 0;
      for (const q of solid) if (alike(p, q)) n++;
      if (n > refN) { refN = n; ref = p; }
    }
    if (refN < 4) return null;
    const group = solid.filter((q) => alike(ref, q));
    const cw = percentile(group.map((q) => q.w), 0.5), ch = percentile(group.map((q) => q.h), 0.5);

    // Card-sized blobs, including cards cut by the edge of the drawn area:
    // their uncut side is still the card's real edge, so the centre is known.
    const near = (v, size, cut) => Math.abs(v - size) <= 0.2 * size || (cut && v >= 0.35 * size && v < 1.2 * size);
    const cards = [];
    for (const b of all) {
      const cutL = b.x0 === 0, cutR = b.x1 === nx, cutT = b.y0 === 0, cutB = b.y1 === ny;
      if (!near(b.w, cw, cutL !== cutR) || !near(b.h, ch, cutT !== cutB) || b.n < 0.45 * b.w * b.h) continue;
      cards.push({
        cx: cutL && !cutR ? b.x1 - cw / 2 : cutR && !cutL ? b.x0 + cw / 2 : (b.x0 + b.x1) / 2,
        cy: cutT && !cutB ? b.y1 - ch / 2 : cutB && !cutT ? b.y0 + ch / 2 : (b.y0 + b.y1) / 2,
      });
    }
    const fx = fitAxis(cards.map((c) => c.cx), cw);
    const fy = fitAxis(cards.map((c) => c.cy), ch);
    if (!fx || !fy) return null;

    // How many lattice points actually hold a card (all of them at level start).
    const filled = new Set();
    for (const c of cards) {
      const i = Math.round((c.cx - fx.a) / fx.b), j = Math.round((c.cy - fy.a) / fy.b);
      if (i < 0 || j < 0 || i >= fx.count || j >= fy.count) continue;
      if (Math.abs(c.cx - fx.a - i * fx.b) < 0.25 * fx.b && Math.abs(c.cy - fy.a - j * fy.b) < 0.25 * fy.b) filled.add(j * fx.count + i);
    }
    const seg = (f, size, n) => Array.from({ length: f.count }, (_, i) => {
      const c = f.a + i * f.b;
      return [Math.max(0, (c - size / 2) / n), Math.min(1, (c + size / 2) / n)];
    });
    // Cards fill most of their lattice step (the gutters are thin). Blobs
    // that fill little of it are something smaller on a regular grid, such
    // as the printed numbers when the card colour was taken as backdrop.
    const fill = Math.min(1, cw / fx.b) * Math.min(1, ch / fy.b);
    return {
      colSegs: seg(fx, cw, nx), rowSegs: seg(fy, ch, ny), fill,
      found: filled.size, support: filled.size / (fx.count * fy.count), card: [cw * s, ch * s],
    };
  }

  /** Backdrop colour = per-channel median of the pixels between and around the cells. */
  function gutterColor(img, colSegs, rowSegs) {
    const { data, width: W, height: H } = img;
    const inSeg = (v, segs) => segs.some(([a, b]) => v >= a && v < b);
    const step = Math.max(1, Math.floor(Math.sqrt((W * H) / 6000)));
    const rs = [], gs = [], bs = [];
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
      if (inSeg(x / W, colSegs) && inSeg(y / H, rowSegs)) continue;
      const k = (y * W + x) * 4;
      rs.push(data[k]); gs.push(data[k + 1]); bs.push(data[k + 2]);
    }
    return rs.length ? [percentile(rs, 0.5), percentile(gs, 0.5), percentile(bs, 0.5)] : null;
  }

  /**
   * The most common colours of the crop (16 levels per channel, ~4000
   * sampled pixels), most common first. The backdrop is one large flat area,
   * so it is among them even when face-up pictures and dimmed solved cards
   * pull an average (dominantColors) away from it.
   */
  function commonColors(img, count) {
    const { data, width: W, height: H } = img;
    const step = Math.max(1, Math.floor(Math.sqrt((W * H) / 4000)));
    const bins = new Map();
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
      const k = (y * W + x) * 4;
      const key = ((data[k] >> 4) << 8) | ((data[k + 1] >> 4) << 4) | (data[k + 2] >> 4);
      let b = bins.get(key);
      if (!b) bins.set(key, (b = [0, 0, 0, 0]));
      b[0] += data[k]; b[1] += data[k + 1]; b[2] += data[k + 2]; b[3]++;
    }
    return [...bins.values()].sort((p, q) => q[3] - p[3]).slice(0, count).map((b) => [b[0] / b[3], b[1] / b[3], b[2] / b[3]]);
  }

  /**
   * True when grid `b` lies on grid `a`: every cell of `b` sits on a cell of
   * `a` of the same size. A grid read mid-level can miss a few cards (dark
   * face-up pictures), which is not a new layout.
   */
  function sameLayout(a, b) {
    if (!a || !b || !a.cells.length || !b.cells.length) return false;
    return b.cells.every((q) => {
      const qx = q.x + q.w / 2, qy = q.y + q.h / 2;
      return a.cells.some((p) => Math.abs(p.x + p.w / 2 - qx) < 0.3 * p.w && Math.abs(p.y + p.h / 2 - qy) < 0.3 * p.h &&
        Math.abs(p.w - q.w) < 0.25 * p.w && Math.abs(p.h - q.h) < 0.25 * p.h);
    });
  }

  /**
   * Auto-detect the tile grid from an ImageData of the board crop.
   *
   * 0. Card lattice (latticeFromCards), learned from the cards themselves.
   *    Used when at least 60% of its lattice points hold a card. The steps
   *    below are the fallback for boards whose cards do not stand out from
   *    the backdrop as separate blobs.
   * 1. Background candidates: the colour of a ring just inside the crop edge,
   *    plus the two dominant colours of the crop. The ring alone is NOT
   *    enough: when the border is drawn tightly around the tiles, the ring
   *    lies on the tiles and "background" would be the tile colour, which
   *    inverts everything (gutters detected as tiles).
   * 2. For each candidate: foreground mask = pixel differs from it by > 60
   *    (sum of |dR|+|dG|+|dB|); column projection = fraction of foreground
   *    pixels per column, row projection likewise. Tile columns/rows show up
   *    as plateaus separated by gutter dips.
   * 3. Segment each projection (segmentsFromProjection). If that fails for an
   *    axis, fall back to edge periodicity (countFromPeriodicity) and split
   *    that axis evenly.
   * 4. Keep the candidate with the best scoreGrid().
   *
   * Works at a reduced resolution (~320 px wide) because only coarse
   * structure matters.
   */
  function detect(img) {
    const { data, width: W, height: H } = img;
    if (W < 20 || H < 20) return null;
    // ~640 samples across: later levels have smaller cards and gutters only a
    // pixel or two wide at analysis resolution.
    const s = Math.max(1, Math.floor(W / 640));
    const nx = Math.floor(W / s), ny = Math.floor(H / s);

    // Edge-energy projections (independent of the background guess).
    const lum = new Float32Array(nx * ny);
    for (let yi = 0; yi < ny; yi++) for (let xi = 0; xi < nx; xi++) {
      const k = (yi * s * W + xi * s) * 4;
      lum[yi * nx + xi] = 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2];
    }
    const colEdge = new Float32Array(nx), rowEdge = new Float32Array(ny);
    for (let yi = 1; yi < ny; yi++) for (let xi = 1; xi < nx; xi++) {
      const v = lum[yi * nx + xi];
      colEdge[xi] += Math.abs(v - lum[yi * nx + xi - 1]);
      rowEdge[yi] += Math.abs(v - lum[(yi - 1) * nx + xi]);
    }
    const periodicSegs = (edge) => {
      const n = countFromPeriodicity(edge);
      return n ? Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]) : null;
    };

    const candidates = [estimateBackground(img), ...dominantColors(img)]
      .filter((c, i, arr) => arr.findIndex((o) => SP.hash.colorDist(o, c) < 30) === i);

    // 0. The card lattice, when the cards can be told apart. Every colour
    //    guess is tried as backdrop and as card face; the best lattice finds
    //    the most cards, weighted by how much of their lattice step they fill.
    const colours = [...candidates, ...commonColors(img, 3)]
      .filter((c, i, arr) => arr.findIndex((o) => SP.hash.colorDist(o, c) < 30) === i);
    let lat = null;
    for (const colour of colours) for (const inside of [false, true]) {
      const L = latticeFromCards(img, colour, inside, s, nx, ny);
      if (!L || L.support < 0.6) continue;
      L.score = L.found * L.fill;
      if (!lat || L.score > lat.score) lat = L;
    }
    if (lat) {
      const bg = gutterColor(img, lat.colSegs, lat.rowSegs) || estimateBackground(img);
      return {
        rows: lat.rowSegs.length, cols: lat.colSegs.length, source: 'auto-cards',
        cells: makeCells(lat.colSegs, lat.rowSegs), bg: bg.map((v) => Math.round(v)),
        score: Math.round(lat.support * 100) / 100, card: lat.card.map((v) => Math.round(v)),
      };
    }

    let best = null;
    for (const bg of candidates) {
      const col = new Float32Array(nx), row = new Float32Array(ny);
      for (let yi = 0; yi < ny; yi++) {
        for (let xi = 0; xi < nx; xi++) {
          const k = (yi * s * W + xi * s) * 4;
          if (Math.abs(data[k] - bg[0]) + Math.abs(data[k + 1] - bg[1]) + Math.abs(data[k + 2] - bg[2]) > 60) { col[xi]++; row[yi]++; }
        }
      }
      for (let i = 0; i < nx; i++) col[i] /= ny;
      for (let i = 0; i < ny; i++) row[i] /= nx;
      // Each axis: try several gutter widths, plus the periodicity fallback.
      const options = (proj, edge) => {
        const out = [];
        for (const g of [0.003, 0.008, 0.015, 0.025]) {
          const segs = segmentsFromProjection(proj, g);
          if (segs && !out.some((o) => o.segs.length === segs.length)) out.push({ segs, periodic: 0 });
        }
        const per = periodicSegs(edge);
        if (per) out.push({ segs: per, periodic: 1 });
        return out;
      };
      for (const cx of options(col, colEdge)) {
        for (const ry of options(row, rowEdge)) {
          const periodic = cx.periodic + ry.periodic;
          const score = scoreGrid(cx.segs, ry.segs, W, H, periodic);
          if (!best || score > best.score) {
            best = { score, colSegs: cx.segs, rowSegs: ry.segs, bg: bg.map((v) => Math.round(v)), source: periodic ? 'auto-periodic' : 'auto-projection' };
          }
        }
      }
    }
    if (!best) return null;
    return {
      rows: best.rowSegs.length, cols: best.colSegs.length, source: best.source,
      cells: makeCells(best.colSegs, best.rowSegs), bg: best.bg, score: Math.round(best.score * 100) / 100,
    };
  }

  /** Cell fraction rect -> pixel rect inside a W x H crop, shrunk by `inset`. */
  function cellToPx(cell, W, H, inset = 0) {
    const ix = cell.w * inset, iy = cell.h * inset;
    return {
      x: Math.round((cell.x + ix) * W),
      y: Math.round((cell.y + iy) * H),
      w: Math.max(1, Math.round((cell.w - 2 * ix) * W)),
      h: Math.max(1, Math.round((cell.h - 2 * iy) * H)),
    };
  }

  SP.grid = { uniform, detect, estimateBackground, cellToPx, sameLayout };
})();
