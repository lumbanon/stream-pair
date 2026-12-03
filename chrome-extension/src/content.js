// Controller: wires capture -> grid/OCR -> memory -> learner -> matcher -> overlay,
// and answers popup messages. Typing guesses into chat is the job of the optional
// auto-play module (own channel only); this file only reads the board.
(() => {
  const SP = globalThis.SP;
  if (!SP) return;

  // When the extension is reloaded/updated, Chrome leaves the OLD copy of this
  // script running in open tabs, disconnected from the extension, with its
  // overlay still on the page. That stale overlay would also end up inside
  // our tab screenshots. So: stop any previous controller we can reach, tell
  // other copies to shut down, and remove any UI they left behind.
  if (SP.controller) { try { SP.controller.shutdown && SP.controller.shutdown(); } catch (e) { /* dead */ } }
  window.dispatchEvent(new CustomEvent('stream-pairs-helper:shutdown'));
  document.querySelectorAll('#stream-pairs-helper-root').forEach((n) => n.remove());

  /** False once this copy has been disconnected from the extension. */
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };

  const host = location.hostname.replace(/^www\./, '');
  const AREA_KEY = `area:${host}`;
  // The streampairs.com host screen draws the board as HTML: read it from the
  // page (hostboard.js) instead of analysing pixels.
  const onHostSite = /(^|\.)streampairs\.com$/.test(host);

  const C = {
    S: { ...SP.DEFAULT_SETTINGS },
    area: null,
    running: false,
    grid: null,
    pixMem: new SP.LevelMemory(),  // image pipeline (streams)
    hostMem: new SP.HostMemory(),  // board read from the page (host screen)
    hostActive: false,             // a board is on the page right now and drives everything
    hostSeen: false,               // a page board was found in this session: image pipeline off
    lastSyncAt: 0,
    captureOk: null,               // host screen: last screenshot worked (null = not tried yet)
    captureNote: '',
    get memory() { return this.hostActive ? this.hostMem : this.pixMem; },
    learner: new SP.Learner(),
    lastMini: null,
    lastFrame: null,
    result: { known: [], half: [] },
    summary: { known: [], half: [] },
    status: 'idle',
    info: '',
    interactive: null, // null | 'teach' | 'edit'
    selected: [],
    ocrLevel: -1,
    layoutVotes: 0,
    lastLayoutCheck: 0,
    forceStart: false,     // "New level" button: start even if the board is not face-down
    lastStartTry: 0,
    waitReason: 'first frame',
    lastError: '',
    rafOn: false,
    dead: false,
    cleanup: [],           // listeners to remove when this copy shuts down
  };
  SP.controller = C;

  function shutdown() {
    if (C.dead) return;
    C.dead = true;
    C.running = false;
    C.rafOn = false;
    capturer.stop();
    hostStop();
    overlay.destroy();
    for (const fn of C.cleanup.splice(0)) { try { fn(); } catch (e) { /* already gone */ } }
  }
  C.shutdown = () => shutdown();

  const overlay = new SP.Overlay({
    onTileClick: (i) => onTileClick(i),
    // "Needs teaching" list: click two cards there to save them as a pair.
    onTeachPick: async (i) => {
      const prev = C.interactive;
      C.interactive = 'teach';
      try { await onTileClick(i); } finally { if (prev !== 'teach') C.interactive = prev; }
      renderUI();
    },
    onAction: (name) => onAction(name),
    onSetting: (k, v) => SP.saveSettings({ [k]: v }),
  });

  const capturer = new SP.capture.Capturer({
    // Host screen: screenshots only while a complementary card waits for its
    // picture fingerprint (pair database); none at all otherwise.
    getArea: () => (hostMode() ? (hostNeedsFrames() ? HOST_AREA : null) : C.area),
    getFps: () => C.S.fps,
    onFrame: (f) => onFrame(f),
    onError: (e) => {
      const msg = String((e && e.message) || e);
      if (hostMode()) {
        // Not fatal here: the board comes from the page. Only pair learning needs screenshots.
        C.captureOk = false;
        C.captureNote = /activeTab|permission|Cannot access/i.test(msg)
          ? 'Pair learning needs screenshots: click the extension icon once on this tab.'
          : `Screenshots failing (${msg.slice(0, 50)}), pair learning paused.`;
        return;
      }
      if (msg !== C.lastError) {
        C.lastError = msg;
        if (C.S.debug) console.warn('[Stream Pairs Helper]', msg);
        if (/activeTab|permission|Cannot access/i.test(msg)) setStatus('capture blocked: click the extension icon once, then Start');
        else setStatus(`capture error: ${msg.slice(0, 60)}`);
      }
    },
    // Our own overlay must not end up inside a tab screenshot.
    beforeTabCapture: () => new Promise((res) => {
      overlay.setCaptureHidden(true);
      requestAnimationFrame(() => requestAnimationFrame(res));
    }),
    afterTabCapture: () => overlay.setCaptureHidden(false),
  });

  function setStatus(s) { C.status = s; renderUI(); }

  // ---------------------------------------------------------------- frames

  async function onFrame(frame) {
    C.lastError = '';
    C.lastFrameAt = Date.now();
    if (hostMode()) {
      C.captureOk = true;
      C.captureNote = '';
      if (C.hostActive) hostFingerprints(frame);
      return;
    }
    // Cheap change test on a 40x24 miniature against the last PROCESSED frame,
    // so slow drifts still accumulate into a change eventually.
    const mini = SP.capture.miniature(frame.imageData);
    const diff = C.lastMini ? SP.hash.mad(mini, C.lastMini) : Infinity;
    const changed = diff > C.S.frameDiff;
    if (changed) { C.lastMini = mini; C.lastFrame = frame; }

    const t = Date.now();
    if (!C.grid) { await tryStartLevel(frame, t); apTick(); return; }

    const events = C.memory.update(changed ? frame : C.lastFrame, t, C.S, !changed);
    if (events.some((e) => e.type === 'levelReset')) {
      await startLevel(frame, null, 'board reset detected');
      return;
    }
    if (events.some((e) => e.type === 'boardReplaced')) {
      waitForBoard('level finished or board changed');
      return;
    }
    if (C.memory.frozen) {
      C.status = 'board changing… (paused)';
      renderUI(frame);
      apTick();
      return;
    }
    if (events.length) {
      C.learner.onEvents(events, C.memory, C.S);
      recompute(); // matches only change when a tile changes state
    }

    // Layout change check (auto grid only): cards on a different lattice, seen
    // twice (each level has its own card count and layout). A lattice that
    // lies on the current one is the same board with a few cards not picked
    // up (dark face-up pictures). Once the grid was learned from the cards,
    // only another card lattice counts: face-up pictures mid-level can fool
    // the fallback methods.
    if (changed && C.S.autoGrid && t - C.lastLayoutCheck > 4000) {
      C.lastLayoutCheck = t;
      const g = SP.grid.detect(frame.imageData);
      const anyGone = C.memory.tiles.some((x) => x.state === 'gone');
      const trusted = g && (g.source === 'auto-cards' || C.grid.source !== 'auto-cards');
      const differs = trusted && !SP.grid.sameLayout(C.grid, g);
      if (differs && (!anyGone || g.cells.length > C.grid.cells.length)) {
        if (++C.layoutVotes >= 2) { waitForBoard('new layout detected'); return; }
      } else C.layoutVotes = 0;
    }

    const tilesInPlay = C.memory.tiles.filter((x) => x.state !== 'matched' && x.state !== 'gone').length;
    C.status = `${frame.source === 'video' ? 'video' : 'tab'} · ${C.grid.rows}×${C.grid.cols} · ${tilesInPlay} left`;
    renderUI(frame);
    apTick();
  }

  // Watchdog: no frames means the helper is blind (tab hidden/covered,
  // capture failing). Say so in the panel instead of a frozen status.
  const watchdog = setInterval(() => {
    // Host screen: the page itself is read, frames are optional.
    if (C.dead || !C.running || hostMode() || Date.now() - (C.lastFrameAt || 0) < 3000) return;
    const hidden = document.visibilityState !== 'visible';
    const why = hidden
      ? 'the game tab is hidden or fully covered by another window. Keep it visible (e.g. Chatterino beside it, not on top).'
      : C.lastError ? `capture failing (${C.lastError.slice(0, 60)})` : 'no frames from the game tab';
    C.status = hidden ? 'not watching: tab hidden' : 'not watching: no frames';
    // AUTOPLAY-TEST
    if (SP.autoplay && SP.autoplay.paused) C.apNote = SP.autoplay.paused(why);
    renderUI();
  }, 1000);
  C.cleanup.push(() => clearInterval(watchdog));

  // AUTOPLAY-TEST: optional auto-play of your own hosted game (does nothing without the auto-play module)
  function apTick() {
    if (!SP.autoplay || !SP.autoplay.tick) return;
    SP.autoplay.tick(C).then((note) => { if (note !== C.apNote) { C.apNote = note; renderUI(); } });
  }
  C.apTick = apTick; // AUTOPLAY-TEST: lets auto-play wake itself when the next guess is due

  // ------------------------------------------------- host screen (page board)
  // On streampairs.com the board is read from the page (hostboard.js): exact
  // card boxes and numbers, every flip and match the moment it happens, and
  // cards are followed when they move. No area, grid detection or OCR.
  // Screenshots are only used to fingerprint complementary cards for the pair
  // database (which the image pipeline uses on streams).

  const HOST_AREA = { anchor: 'host', x: 0, y: 0, w: 1, h: 1, getRect: () => C.hostMem.matrixRect() };
  const FLIP_MS = 900; // the game's card flip takes 0.8 s
  let hostTimer = null, hostObs = null, hostObsTarget = null, hostQueued = false;

  function hostMode() { return onHostSite && C.hostSeen; }

  /** "deck/item" keys of the pairs already learned on the host screen (pair database). */
  let dbKeysFor = null, dbKeys = new Set();
  function learnedHostKeys() {
    if (dbKeysFor !== C.learner.pairs) {
      dbKeysFor = C.learner.pairs;
      dbKeys = new Set(C.learner.pairs.map((e) => e.hostKey).filter(Boolean));
    }
    return dbKeys;
  }

  /**
   * A face-up card of a complementary deck whose pair is not in the pair
   * database yet: worth a screenshot to fingerprint it.
   */
  function needsPicture(t) {
    // Only when the picture file could not be drawn (hostPictures).
    return C.hostActive && C.hostMem.complementDeck && t.state === 'revealed' && !!t.figure && !t.fp && t.picFailed &&
      !learnedHostKeys().has(SP.hostboard.hostKey(t));
  }
  C.needsPicture = needsPicture; // auto-play gives these cards a moment before the next guess

  function hostNeedsFrames() {
    return C.hostActive && C.hostMem.tiles.some(needsPicture);
  }

  function hostStart() {
    if (!onHostSite || hostTimer) return;
    hostTimer = setInterval(hostSync, 200);
    hostSync();
  }

  function hostStop() {
    clearInterval(hostTimer);
    hostTimer = null;
    if (hostObs) hostObs.disconnect();
    hostObsTarget = null;
  }

  /**
   * React to page changes right away (a flip can be on screen for well under
   * a second), at most every 50 ms: found cards play an animation that
   * mutates the board many times a second.
   */
  function queueHostSync() {
    if (hostQueued) return;
    hostQueued = true;
    const wait = 50 - (Date.now() - C.lastSyncAt);
    const run = () => { hostQueued = false; hostSync(); };
    if (wait <= 0) queueMicrotask(run); else setTimeout(run, wait);
  }

  function watchBoard(matrix) {
    if (hostObsTarget === matrix) return;
    if (!hostObs) hostObs = new MutationObserver(queueHostSync);
    hostObs.disconnect();
    hostObs.observe(matrix, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    hostObsTarget = matrix;
  }

  function hostSync() {
    if (C.dead || !C.running || !onHostSite) return;
    const now = Date.now();
    C.lastSyncAt = now;
    const snap = SP.hostboard.read();
    if (!snap) {
      const cont = autoContinue(now);
      if (C.hostActive) {
        // Level-complete / menu screen: the board left the page.
        C.hostActive = false;
        C.grid = null;
        C.result = { known: [], half: [] };
        C.summary = { known: [], half: [] };
        overlay.renderTiles([], C.result, {});
      }
      if (C.hostSeen || cont) {
        C.status = 'waiting for the next board…' + cont;
        renderUI();
        apTick();
      } else if (!C.area) {
        C.status = 'waiting for the game board…';
        C.info = 'Start a game on this page. The board is read from the page, no area needed.';
        renderUI();
      }
      return;
    }
    if (!C.hostSeen) {
      C.hostSeen = true;
      C.lastMini = null; // the image pipeline is off from now on
    }
    C.hostActive = true;
    watchBoard(snap.matrix);
    const m = C.hostMem;
    const { events, newLevel, reason } = m.sync(snap, now);
    if (newLevel) {
      C.learner.resetLevel();
      C.selected = [];
      C.interactive = null;
      C.info = 'Host screen: cards, numbers and pictures are read from the page.';
      overlay.toast(`New level (${reason}): ${snap.rows}×${snap.cols} board read from the page`);
    }
    C.grid = m.grid;
    overlay.place(m.matrixRect()); // also kept in place every animation frame (rafLoop)
    if (newLevel || events.length) recompute();
    hostPictures();
    const left = m.tiles.filter((t) => t.state !== 'matched').length;
    C.status = `page · ${snap.rows}×${snap.cols} · ${left} left`;
    renderUI();
    apTick();
  }

  /**
   * Optional (popup: "Auto-continue"): press the game's Continue button on
   * the level-complete screen, CONTINUE_AFTER_MS after it appears, so a run
   * goes on without anyone at the host screen. Only that button (div.interval,
   * the play icon): never the lobby's Start or the game-over Restart.
   * Returns a note for the status line.
   */
  const CONTINUE_AFTER_MS = 3000;
  const continued = new WeakSet();
  let continueBtn = null, continueSeenAt = 0;
  function autoContinue(now) {
    if (!C.S.autoContinue) return '';
    const icon = document.querySelector('div.interval button i.ic_play');
    const btn = icon && icon.closest('button');
    if (!btn || btn.disabled) { continueBtn = null; return ''; }
    if (btn !== continueBtn) { continueBtn = btn; continueSeenAt = now; }
    const wait = continueSeenAt + CONTINUE_AFTER_MS - now;
    if (wait > 0) return ` · auto-continue in ${Math.ceil(wait / 1000)} s`;
    if (!continued.has(btn)) { continued.add(btn); btn.click(); }
    return ' · continuing…';
  }

  /**
   * Fingerprint the cards of a complementary deck for the pair database,
   * from the picture file the page shows on each face-up or solved card,
   * drawn the way the game draws it (cover, rounded corners, backdrop).
   * Measured against screenshots of rendered cards: same picture 3-6 apart
   * (also after a blur like a stream's), different pictures 35 or more, so
   * pairs saved this way are recognised on streams. Unlike a screenshot it
   * works the moment a card is shown, even when auto-play solves the pair
   * at once or the game flips the card back 1.4 s later.
   */
  const pictureFiles = new Map(); // url -> Promise<HTMLImageElement|null>
  function loadPicture(url) {
    if (!pictureFiles.has(url)) {
      pictureFiles.set(url, new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = url;
      }));
    }
    return pictureFiles.get(url);
  }

  function hostPictures() {
    const m = C.hostMem;
    if (!m.complementDeck) return;
    for (const t of m.tiles) {
      if (!t.thumb || !t.figure || t.fp || t.picPending || t.picFailed) continue; // t.thumb = picture file URL
      const key = SP.hostboard.hostKey(t);
      if (m.learnedKeys.has(key) || learnedHostKeys().has(key)) continue;
      t.picPending = true;
      loadPicture(t.thumb).then((img) => {
        t.picPending = false;
        if (C.hostMem !== m || !m.tiles.includes(t) || t.fp) return;
        try {
          if (!img) throw new Error('picture did not load');
          const r = t.el.getBoundingClientRect();
          const cv = SP.hostboard.cardCanvas(img, r.width, r.height, SP.hostboard.backdropOf(t.el));
          const px = SP.grid.cellToPx({ x: 0, y: 0, w: 1, h: 1 }, cv.width, cv.height, C.S.insetFrac);
          t.fp = SP.hash.fingerprint(cv.getContext('2d').getImageData(0, 0, cv.width, cv.height), px);
          t.pixThumb = SP.hash.thumbnail(cv, px, 48);
        } catch (e) {
          t.picFailed = true; // fall back to a screenshot while it is face-up (hostFingerprints)
          return;
        }
        hostLearn();
        renderUI();
      });
    }
  }

  /**
   * Fallback when a picture file cannot be drawn: fingerprint the face-up
   * card from a screenshot of the board, the way the image pipeline does on
   * a stream.
   */
  function hostFingerprints(frame) {
    const m = C.hostMem;
    let added = 0;
    for (const t of m.tiles) {
      if (!needsPicture(t) || t.moving) continue;
      // Face-up since before the screenshot was taken, with the flip finished.
      if (frame.requestedAt - t.revealedAt < FLIP_MS) continue;
      const r = SP.grid.cellToPx(t.cell, frame.width, frame.height, C.S.insetFrac);
      t.fp = SP.hash.fingerprint(frame.imageData, r);
      t.pixThumb = SP.hash.thumbnail(frame.canvas, r, 48);
      added++;
    }
    if (added) hostLearn();
  }

  /** Save complementary pairs (both cards fingerprinted) to the pair database. */
  function hostLearn() {
    const m = C.hostMem;
    for (const [a, b, key] of SP.hostboard.learnablePairs(m)) {
      if (m.learnedKeys.has(key)) continue;
      m.learnedKeys.add(key);
      if (learnedHostKeys().has(key)) continue; // already in the database from an earlier game
      C.learner.save('pairs', { i: a.i, fp: a.fp, thumb: a.pixThumb }, { i: b.i, fp: b.fp, thumb: b.pixThumb }, 'host', { hostKey: key })
        .then(() => renderUI());
    }
  }

  /** Forget the current board and wait until a new face-down board is visible. */
  function waitForBoard(reason) {
    C.grid = null;
    C.waitReason = reason;
    C.lastStartTry = 0;
    C.result = { known: [], half: [] };
    C.summary = { known: [], half: [] };
    C.learner.resetLevel();
    overlay.renderTiles([], C.result, {});
    C.status = 'waiting for the next board…';
    renderUI();
  }

  /**
   * Start a level only on a board of mostly face-down cards, so a
   * level-complete / menu screen is never taken for a board (its graphics
   * would otherwise be "revealed" and remembered). Checked at most once a
   * second. "New level" (forceStart) skips the check.
   */
  async function tryStartLevel(frame, t) {
    if (!C.forceStart && t - C.lastStartTry < 1000) return;
    C.lastStartTry = t;
    let g = C.S.autoGrid ? SP.grid.detect(frame.imageData) : null;
    if (!g && !C.S.autoGrid) g = SP.grid.uniform(C.S.rows, C.S.cols);
    if (!C.forceStart && !(g && SP.LevelMemory.looksFaceDown(frame, g, C.S))) {
      overlay.renderTiles([], { known: [], half: [] }, {});
      C.status = 'waiting for a face-down board…';
      C.info = 'Waiting for a board of face-down cards. Press "New level" to start on the current screen anyway.';
      renderUI(frame);
      return;
    }
    const reason = C.forceStart ? 'started manually' : C.waitReason;
    C.forceStart = false;
    C.waitReason = 'board reset detected';
    await startLevel(frame, g, reason);
  }

  async function startLevel(frame, grid, reason) {
    let g = grid;
    if (!g && C.S.autoGrid) g = SP.grid.detect(frame.imageData);
    if (!g) {
      g = SP.grid.uniform(C.S.rows, C.S.cols);
      if (C.S.autoGrid) C.info = 'Auto grid failed, using rows × cols from the popup.';
    } else C.info = '';
    C.grid = g;
    C.layoutVotes = 0;
    C.memory.reset(g, frame, C.S);
    C.learner.resetLevel();
    C.selected = [];
    recompute();
    overlay.toast(`New level (${reason}): ${g.rows}×${g.cols} grid`);
    renderUI(frame);
    if (C.S.ocrEnabled) runOcr(frame);
  }

  /**
   * Read the printed number of every face-down tile once per level.
   * Crops are prepared synchronously (the capture canvas is reused by the
   * next frame), then recognised in the offscreen document.
   */
  async function runOcr(frame) {
    const level = C.memory.levelId;
    const tiles = C.memory.tiles;
    const images = tiles.map((t) => (t.state === 'hidden'
      ? SP.ocr.prepareTile(frame.canvas, SP.grid.cellToPx(t.cell, frame.width, frame.height, 0.06))
      : null));
    const jobs = images.map((img, i) => ({ img, i })).filter((j) => j.img);
    if (!jobs.length) return;
    C.info = 'Reading tile numbers (OCR)…';
    renderUI();
    try {
      const res = await SP.ocr.recognize(jobs.map((j) => j.img));
      if (C.memory.levelId !== level) return;
      const raw = tiles.map(() => null);
      jobs.forEach((j, k) => { raw[j.i] = res[k]; });
      const nums = SP.ocr.assignNumbers(raw);
      tiles.forEach((t, i) => { if (t.numSource !== 'manual') { t.num = nums[i].num; t.numSource = nums[i].source; } });
      const ocrd = nums.filter((n) => n.source === 'ocr').length;
      C.info = ocrd ? `OCR read ${ocrd}/${tiles.length} numbers. Use "Edit #" to fix any.` : 'OCR failed, using reading order (1..N). Use "Edit #" to fix.';
    } catch (e) {
      C.info = `OCR unavailable (${String(e.message || e).slice(0, 50)}), using reading order.`;
    }
    recompute();
    renderUI();
  }

  function recompute() {
    if (!C.grid) { C.result = { known: [], half: [] }; C.summary = { known: [], half: [] }; return; }
    if (C.hostActive) {
      C.result = SP.hostboard.findPairs(C.hostMem);
      C.summary = SP.matcher.summarize(C.result);
      return;
    }
    C.result = SP.matcher.findPairs(C.memory.rememberedTiles(),
      { pairs: C.learner.pairs, nonPairs: C.learner.nonPairs, levelIdentical: C.learner.stats.identical > 0 }, C.S, C.memory.tiles);
    C.summary = SP.matcher.summarize(C.result);
  }

  function renderUI(frame) {
    const learnNote = C.hostActive && C.hostMem.complementDeck ? C.captureNote : '';
    overlay.renderPanel({
      status: C.status, running: C.running, mode: C.S.mode, interactive: C.interactive,
      debug: C.S.debug, info: [C.info, learnNote, C.apNote].filter(Boolean).join(' · '), // apNote: AUTOPLAY-TEST
      summary: C.summary, selected: C.selected,
    });
    if (C.grid) overlay.renderTiles(C.memory.tiles, C.result, { interactive: !!C.interactive, selected: C.selected });
    if (C.S.debug && C.grid) {
      const m = C.memory;
      const info = C.hostActive
        ? `board read from the page ${C.grid.rows}×${C.grid.cols} · deck ${m.identicalDeck ? 'identical' : m.complementDeck ? 'complementary' : 'not known yet'}` +
          ` · screenshots ${C.captureOk === false ? 'blocked' : C.captureOk ? 'ok' : 'not needed yet'}` +
          ` · pairs saved this level ${m.learnedKeys.size} · learned pairs ${C.learner.pairs.length}`
        : `grid ${C.grid.rows}×${C.grid.cols} (${C.grid.source}) · bg rgb(${(m.bg || []).map((v) => v | 0).join(',')}) · ` +
          `capture: ${capturer.source || '-'}${capturer.videoTainted ? ' (video tainted)' : ''} · learned pairs ${C.learner.pairs.length}` +
          ` · this level: ${C.learner.stats.identical} identical / ${C.learner.stats.complement} complement matches`;
      overlay.renderDebug(m.tiles, frame || C.lastFrame, C.S, info);
    }
  }

  // Keep the board layer glued to the video every animation frame.
  function rafLoop() {
    if (!C.rafOn) return;
    if (!alive()) { shutdown(); return; }
    const now = performance.now();
    if (now - (C.lastForeignCheck || 0) > 2000) {
      C.lastForeignCheck = now;
      if (overlay.foreignRoots().length) {
        // A pre-update copy that cannot be shut down from here. Its overlay
        // would pollute our screenshots, so make the user reload the tab.
        if (!C.staleWarned) overlay.toast('An old copy of the extension is still on this page. Press F5 to reload the tab.', 8000);
        C.staleWarned = true;
        C.info = 'Old extension copy detected on this page: reload the tab (F5), otherwise detection will be wrong.';
        renderUI();
      } else if (C.staleWarned) {
        C.staleWarned = false;
        if (C.info.startsWith('Old extension copy')) { C.info = ''; renderUI(); }
      }
    }
    if (hostMode()) {
      // Cards slide to new places now and then: follow them smoothly.
      if (C.hostActive && C.hostMem.anyMoving && C.hostMem.refreshCells()) {
        overlay.renderTiles(C.hostMem.tiles, C.result, { interactive: false, selected: [] });
      }
      overlay.place(C.hostActive ? C.hostMem.matrixRect() : null);
    } else overlay.place(SP.capture.areaViewportRect(C.area));
    requestAnimationFrame(rafLoop);
  }
  function ensureRaf() { if (!C.rafOn) { C.rafOn = true; requestAnimationFrame(rafLoop); } }

  // ---------------------------------------------------------------- actions

  function start() {
    // The host screen needs no area: the board is found on the page.
    if (!C.area && !onHostSite) { overlay.toast('Select the board area first'); return false; }
    C.running = true;
    C.lastFrameAt = Date.now(); // grace period for the watchdog
    // Load the pair database now, not on every page load: most pages these
    // scripts run on (any Twitch/YouTube/Kick page) never start scanning.
    C.learner.refresh().then(() => { recompute(); renderUI(); });
    overlay.setPanelVisible(C.S.showPanel);
    overlay.setDebugVisible(C.S.debug);
    ensureRaf();
    capturer.start();
    setStatus('starting…');
    hostStart();
    return true;
  }

  function stop() {
    C.running = false;
    capturer.stop();
    hostStop();
    setStatus('stopped');
  }

  function newLevel() {
    if (hostMode()) {
      C.hostMem.forceReset = true;
      if (!C.running) start(); else hostSync();
      return;
    }
    C.grid = null; // next frame calls tryStartLevel()
    C.forceStart = true;
    C.lastMini = null;
    if (!C.running) start();
  }

  async function selectArea() {
    overlay.ensure();
    if (onHostSite && SP.hostboard.read()) {
      overlay.toast('Board found on the page: no area needed. Scanning started.', 3500);
      start();
      return;
    }
    const r = await SP.selectArea(overlay.root);
    if (!r) { overlay.toast('Selection cancelled'); return; }
    C.area = SP.capture.rectToArea(r);
    await chrome.storage.local.set({ [AREA_KEY]: C.area });
    overlay.toast(`Board area saved for ${host} (${{ video: 'relative to video', element: 'relative to the board element' }[C.area.anchor] || 'relative to window'})`);
    showArea(2500);
    C.grid = null;
    start();
  }

  function showArea(ms = 3000) {
    if (!C.area && !C.hostActive) { overlay.toast('No board area saved for this site'); return; }
    ensureRaf();
    overlay.showArea(true);
    clearTimeout(C.areaTimer);
    C.areaTimer = setTimeout(() => overlay.showArea(false), ms);
  }

  async function resetArea() {
    stop();
    C.area = null;
    C.grid = null;
    await chrome.storage.local.remove(AREA_KEY);
    overlay.place(null);
    overlay.toast('Board area cleared');
  }

  /** Download exactly what the analyser sees (for tuning / bug reports). */
  async function saveCrop() {
    const f = C.lastFrame;
    if (!f) { overlay.toast('No frame captured yet'); return; }
    const blob = await f.canvas.convertToBlob({ type: 'image/png' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const g = C.grid ? `${C.grid.rows}x${C.grid.cols}` : 'nogrid';
    a.href = url;
    a.download = `stream-pairs-crop-${f.source}-${f.width}x${f.height}-${g}.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function onAction(name) {
    if (name === 'toggleRun') C.running ? stop() : start();
    else if (name === 'newLevel') newLevel();
    else if (name === 'teach' || name === 'edit') {
      if (C.hostActive) { overlay.toast('Not needed here: numbers and pairs are read from the page.'); return; }
      C.interactive = C.interactive === name ? null : name;
      C.selected = [];
      if (C.interactive === 'teach') overlay.toast('Teach: click the two tiles of a pair (they must be face-up or remembered)');
      if (C.interactive === 'edit') overlay.toast('Edit #: click a tile to type its number');
      renderUI();
    } else if (name === 'debug') SP.saveSettings({ debug: !C.S.debug });
    else if (name === 'hidePanel') SP.saveSettings({ showPanel: false });
    else if (name === 'saveCrop') saveCrop();
  }

  async function onTileClick(i) {
    const t = C.memory.tiles[i];
    if (!t) return;
    if (C.interactive === 'edit') {
      const v = prompt(`Number printed on this tile (currently ${t.num}):`, String(t.num));
      if (v == null) return;
      const n = parseInt(v, 10);
      if (!Number.isFinite(n)) return;
      const clash = C.memory.tiles.find((x) => x !== t && x.num === n);
      if (clash) { clash.num = t.num; clash.numSource = 'manual'; }
      t.num = n;
      t.numSource = 'manual';
      recompute();
      renderUI();
      return;
    }
    if (C.interactive === 'teach') {
      if (!t.fp || t.state === 'revealed' || t.state === 'matched') {
        if (!t.lastBack && C.lastFrame) C.memory.captureNow(i, C.lastFrame, C.S);
      }
      if (!t.fp) { overlay.toast(`Tile ${t.num}: no picture captured yet (wait until it is face-up)`); return; }
      if (C.selected.includes(i)) C.selected = C.selected.filter((x) => x !== i);
      else C.selected.push(i);
      if (C.selected.length === 2) {
        const [a, b] = C.selected.map((k) => C.memory.tiles[k]);
        const r = await C.learner.teach(a, b);
        overlay.toast(r && !r.error ? `Saved pair ${a.num} ↔ ${b.num}${r.merged ? ' (already known, +1)' : ''}` : 'Could not save pair');
        C.selected = [];
        recompute();
      }
      renderUI();
    }
  }

  // ---------------------------------------------------------------- messaging

  // Popup -> this tab. Removed again on shutdown, so a copy left over from
  // before an extension update can't answer in the new copy's place.
  function onRuntimeMessage(msg, sender, sendResponse) {
    if (!msg || msg.to !== 'content' || C.dead) return false;
    if (!sender || sender.id !== chrome.runtime.id) return false;
    (async () => {
      switch (msg.type) {
        case 'ping': return { ok: true };
        case 'getStatus': return {
          host, hasArea: !!C.area, area: C.area, running: C.running, status: C.status, info: C.info,
          hostSite: onHostSite, hostMode: C.hostActive,
          grid: C.grid ? { rows: C.grid.rows, cols: C.grid.cols, source: C.grid.source } : null,
          summary: C.summary, interactive: C.interactive, hasVideo: !!SP.capture.findVideo(),
        };
        case 'selectArea': selectArea(); return { ok: true };
        case 'showArea': showArea(); return { ok: !!C.area || C.hostActive };
        case 'resetArea': await resetArea(); return { ok: true };
        case 'start': return { ok: start() };
        case 'stop': stop(); return { ok: true };
        case 'newLevel': newLevel(); return { ok: true };
        case 'regrid':
          if (hostMode()) { C.hostMem.forceReset = true; hostSync(); } else { C.grid = null; C.forceStart = true; }
          return { ok: true };
        case 'action': onAction(String(msg.name || '')); return { ok: true };
        default: return { error: 'unknown message' };
      }
    })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }

  function onStorageChanged(changes, areaName) {
    if (areaName !== 'local' || C.dead) return;
    if (changes.settings) {
      const prev = C.S;
      C.S = { ...SP.DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      overlay.setPanelVisible(C.S.showPanel && (C.running || prev.showPanel !== C.S.showPanel));
      overlay.setDebugVisible(C.S.debug);
      const gridChanged = prev.autoGrid !== C.S.autoGrid || (!C.S.autoGrid && (prev.rows !== C.S.rows || prev.cols !== C.S.cols));
      if (gridChanged) { C.grid = null; C.forceStart = true; }
      recompute();
      renderUI();
    }
    // The pair database is only loaded while scanning (see start()).
    if (changes.dbVersion && C.running) C.learner.refresh().then(() => { recompute(); renderUI(); });
    if (changes[AREA_KEY]) { C.area = changes[AREA_KEY].newValue || null; C.grid = null; }
  }

  // Forget the last frame when the tab comes back, so the next one is analysed in full.
  function onVisibility() { if (document.visibilityState === 'visible') C.lastMini = null; }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  chrome.storage.onChanged.addListener(onStorageChanged);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('stream-pairs-helper:shutdown', shutdown);
  C.cleanup.push(() => {
    try { chrome.runtime.onMessage.removeListener(onRuntimeMessage); } catch (e) { /* disconnected */ }
    try { chrome.storage.onChanged.removeListener(onStorageChanged); } catch (e) { /* disconnected */ }
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('stream-pairs-helper:shutdown', shutdown);
  });

  // DEV-ONLY:BEGIN
  // ------------------------------------------------------------ developer bridge
  // Unpacked (developer) installs only, on the host screen only, and removed
  // from release builds by store/build.mjs: a test driver running in the page
  // can reload the extension and start or stop scanning without the toolbar
  // popup. The page dispatches
  //   new CustomEvent('stream-pairs-helper:dev', { detail: '{"cmd":"reload"}' })
  // and gets the answer as a JSON string in 'stream-pairs-helper:dev-reply'.
  const DEV_RESUME_KEY = 'devResumeAt';
  const devBuild = (() => { try { return !('update_url' in chrome.runtime.getManifest()); } catch (e) { return false; } })();
  if (devBuild && onHostSite) {
    const reply = (o) => window.dispatchEvent(new CustomEvent('stream-pairs-helper:dev-reply', { detail: JSON.stringify(o) }));
    const onDev = async (e) => {
      if (C.dead || !alive()) return;
      let m = {};
      try { m = JSON.parse(String(e.detail || '{}')); } catch (err) { return; }
      try {
        switch (m.cmd) {
          case 'reload':
            await chrome.storage.local.set({ [DEV_RESUME_KEY]: C.running ? Date.now() : 0 });
            reply({ ok: true, reloading: true });
            chrome.runtime.sendMessage({ type: 'dev:reload' }).catch(() => {});
            return;
          case 'start': reply({ ok: start() }); return;
          case 'stop': stop(); reply({ ok: true }); return;
          case 'settings': {
            const patch = {};
            for (const [k, v] of Object.entries(m.patch || {})) if (k in SP.DEFAULT_SETTINGS) patch[k] = v;
            reply({ ok: true, settings: await SP.saveSettings(patch) });
            return;
          }
          case 'autoplay': { // switch auto-play on/off (the token stays as it is)
            const cur = (await chrome.storage.local.get('autoplay')).autoplay || {};
            await chrome.storage.local.set({ autoplay: { ...cur, enabled: !!m.enabled } });
            reply({ ok: true, enabled: !!m.enabled });
            return;
          }
          case 'status': {
            const hm = C.hostMem;
            const figs = hm.tiles.filter((t) => t.figure && t.state !== 'matched').map((t) => t.figure);
            const memory = {
              level: hm.levelId, tiles: hm.tiles.length, identical: hm.identicalDeck, complement: hm.complementDeck,
              seen: hm.tiles.filter((t) => t.figure).length, matched: hm.tiles.filter((t) => t.state === 'matched').length,
              faceUp: hm.tiles.filter((t) => t.state === 'revealed').length, moving: hm.tiles.filter((t) => t.moving).length,
              known: C.result.known.length, half: C.result.half.length, dupFigures: figs.length - new Set(figs).size,
              sample: figs.slice(0, 6),
            };
            reply({ ok: true, running: C.running, hostMode: C.hostActive, status: C.status, info: C.info, pairs: C.learner.pairs.length, memory, settings: C.S });
            return;
          }
          default: reply({ ok: false, error: 'unknown command' });
        }
      } catch (err) { reply({ ok: false, error: String(err) }); }
    };
    window.addEventListener('stream-pairs-helper:dev', onDev);
    C.cleanup.push(() => window.removeEventListener('stream-pairs-helper:dev', onDev));
  }
  // DEV-ONLY:END

  (async () => {
    C.S = await SP.loadSettings();
    C.area = (await chrome.storage.local.get(AREA_KEY))[AREA_KEY] || null;
    // DEV-ONLY:BEGIN
    // Scanning was running when the developer bridge reloaded the extension: carry on.
    const resumeAt = (await chrome.storage.local.get(DEV_RESUME_KEY))[DEV_RESUME_KEY];
    if (devBuild && onHostSite && resumeAt && Date.now() - resumeAt < 60000) {
      await chrome.storage.local.remove(DEV_RESUME_KEY);
      if (!C.dead && !C.running) start();
    }
    // DEV-ONLY:END
  })();
})();
