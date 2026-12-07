# Stream Pairs Helper (Chrome extension)

A local memory aid for **Stream Pairs** (streampairs.com by Onrizon), played through a
Twitch / YouTube / Kick stream. It watches the board in the video, remembers every tile
that gets flipped, and lists the pairs you can type in chat, e.g. `7 30`.

This README is for developers. For users:
- the in-extension help page (`welcome/welcome.html`, opened after install, and from the
  popup's **Help** link), also as Markdown in [docs/USER_GUIDE.md](docs/USER_GUIDE.md);
- the [privacy policy](PRIVACY_POLICY.md) and the [changelog](CHANGELOG.md).

- Manifest V3, plain JavaScript, no build step. Chrome 116 or newer.
- Everything runs on your machine. No AI/LLM, no paid APIs, no network calls except
  Twitch's, for auto-play. Tesseract.js (OCR) ships inside the extension under `vendor/`.
- By itself it only shows the pairs and gives you copy buttons. The optional
  **auto-play** types the guesses for you, in your own channel's chat only, on your own
  hosted game (see below).

## Install ("Load unpacked")

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and pick the `chrome-extension` folder (the one containing `manifest.json`).
4. Pin "Stream Pairs Helper" from the puzzle-piece menu.
5. Reload any stream tab that was already open. **Do this every time you reload or
   update the extension.** Otherwise the old copy's overlay stays on the page and ends up
   in the screenshots.

## Use

1. Open the stream and wait for the Stream Pairs board, ideally with all tiles face-down.
2. Click the extension icon, then **Select board area**. The popup closes. Drag a rectangle
   around the tile grid (dashed border, live size; Esc cancels). Tight or with a little
   margin both work. Scanning starts on its own, and the area is saved for that site.
   Check that the panel header shows the right rows×cols (e.g. `6×9`). If it doesn't,
   untick **Find rows and columns by itself** (popup, Settings › Grid), enter rows and
   columns, and press **Find again**.
3. The floating panel shows:
   - **Ready pairs (known):** both tiles seen. **Copy** puts `7 30` on the clipboard.
   - **Half-known:** one tile seen, partner not yet. In complement levels the expected
     partner's picture is shown if it has been learned.
4. Tiles on the video get a thumbnail of what was under them. The two tiles of each known
   pair share a colour.
5. On a new level the memory resets by itself when the board turns face-down again or the
   layout changes. **New Level** forces it.

Popup: **Show area** flashes the saved border. **Reset area** clears it for this site.
**Start/Stop** scanning. Under **Settings**: **Teach a pair** (click two tiles to save them
as a pair), **Correct a number** (click a tile to fix its number), the theme, the grid,
and under **Advanced matching** the thresholds, the **Debug** panel and **Restore default
settings**. Buttons that can't be used at the moment are greyed out, and the status line
at the top says what to do next.

## Your own host screen (streampairs.com/en/system)

The extension also runs on `https://streampairs.com/*`, so you can host a game and use
it without a stream. There the board is **read from the page**, not from pixels:

1. Open `https://streampairs.com/en/system` and start a game.
2. Click the extension icon, then **Start**. No area needs to be drawn (the area buttons
   are hidden there): the board is found by itself, and the panel header shows
   `page · 6×9 · N left`.
3. Flip cards from your own chat and watch the overlay and panel fill in.

The host page draws the board as HTML (`src/hostboard.js` has the markup). Each card is
an element with its number, a `found` class when solved, and a `rotate` class while
face-up. Reading those gives:
- **Exact boxes.** The overlay sits on the real card elements and follows them through
  window resizes, zoom and the game's own scaling. Cards that slide to a new place
  mid-level are followed too, because cards are tracked by number, not by position.
- **Exact numbers**, no OCR.
- **Every flip and match the moment it happens**, with no flip-timing guesswork.
- **Exact pairs.** The picture of a face-up card is its image file. Identical decks use
  the same file for both cards. Complementary decks use `<item>-1` and `<item>-2`. Only
  face-up and solved cards are read, the same cards you can see.
- **New levels** are detected when the board leaves the page and a new one appears.

**Teach a pair** and **Correct a number** are not needed here, and the image settings (grid, OCR,
thresholds) don't apply. If the page ever stops matching (a site update), the helper
falls back to the image pipeline with a drawn area, as on a stream.

**Auto-continue** (popup, Settings › Display, "Host screen: go on to the next level by
itself", off by default): on the level-complete screen the
helper presses the game's Continue button 3 s after it appears, so a run goes on level
after level with nobody at the host screen. It only presses that button, never the
lobby's Start or Restart after a game over. Use it on your own host screen only.

**Learning for streams.** Complementary pairs found here are saved to the pair database
(source `host`), so the image pipeline knows them on streams. Each card's picture
fingerprint is drawn from the picture file the page shows on that face-up or solved card,
scaled and rounded the way the game draws it. It's taken the moment the card is shown,
so a pair is saved even when auto-play solves it at once, or the game flips the card back
1.4 s later. A screenshot could miss those cards: on a live complementary level, the
screenshot method saved 18 of 52 pairs.
Against screenshots of rendered cards, the same picture measured 3 to 6 apart, including
after a stream-like blur, and different pictures 35 or more apart (the match limit is 34).
So pairs saved this way are recognised on streams.
A screenshot of the board (`captureVisibleTab`, which needs the `activeTab` grant) is
only a fallback, for a picture file that cannot be drawn. Each saved pair remembers its
deck item, so it isn't learned again in later games. Delete it in the gallery to have it
learned again.

## How it works

| Module | Job |
|---|---|
| `src/capture.js` | Finds the largest `<video>`, maps the saved area onto the rendered picture (letterboxing removed), and crops frames by drawing the video into an `OffscreenCanvas`. If the canvas is tainted, it falls back to `chrome.tabs.captureVisibleTab` (cropped in the service worker). |
| `src/grid.js` | Splits the board into tiles: manual rows × cols, or auto-detection. Auto-detection learns the card lattice from the cards themselves (card size, spacing, rows, cols) at every level, with row/column projections and edge periodicity as fallbacks. |
| `src/ocr.js` + `offscreen.js` | Binarises each face-down tile and reads its number with the bundled Tesseract.js (digits-only whitelist). Falls back to reading order if OCR fails. |
| `src/hash.js` | dHash and pHash (64-bit), a 64-bin colour histogram, thumbnails, and per-tile signatures. |
| `src/memory.js` | Tile state machine `hidden → flipping → revealed → hidden / matched / gone`. Fingerprints an item only after the flip has settled. |
| `src/learner.js` | Pairs up the two reveals of each guess and stores the outcome in IndexedDB (complement pairs and non-pairs). |
| `src/matcher.js` | Identical matching (Hamming distance ≤ threshold and similar histograms), complement matching through learned pairs, and greedy assignment. |
| `src/hostboard.js` | streampairs.com host screen only: reads the board from the page (card boxes, numbers, face-up / solved state, pictures of face-up cards), keeps the level memory by card number, and lists exact pairs. |
| `src/overlay.js` | Shadow-DOM board layer, floating panel and debug panel. |
| `src/selector.js` | The drag-to-select border. |
| `src/content.js` | Controller that wires the modules together. |
| `src/autoplay.js` | Optional auto-play (service worker: token check and Twitch chat; content script: picks the next guess; popup: the token form). |
| `src/settings.js` | Default settings, and the list of content-script files used to re-inject them. |
| `background.js` | Service worker: tab-capture fallback, pair-DB access, the offscreen OCR document, welcome page on install, re-injection into open host screens after an update. Only answers messages from this extension, and checks their contents. |
| `popup/` | The toolbar popup. |
| `gallery/` | Pair database page (the extension's Options page): review, delete, export/import JSON. |
| `welcome/` | Welcome and help page: getting started, user guide, auto-play setup, FAQ, troubleshooting, privacy, support. |
| `ui/` | Shared light/dark theme (`theme.css`) and the Theme setting (`theme.js`) for the extension pages. |

### Area storage
The area is saved as fractions of the **rendered video picture**, not page pixels. So it
lines up after theater mode, fullscreen, window resizes and scrolling, and at any stream
resolution. The video path reads pixels at the video's own resolution, so
`devicePixelRatio` and page zoom don't matter. The screenshot path scales by
`screenshotWidth / innerWidth`, which covers both. If you select an area that isn't on a
video, it is stored relative to the window instead.

### Frame rate
The video path runs at the **fps** setting (default 4). Chrome limits
`captureVisibleTab` to about 2 calls per second, so the screenshot fallback runs at
about 2 fps. A frame is analysed only if a 40×24 grey miniature differs from the last
analysed frame by more than `frameDiff`.

### Level types
- **Identical:** two tiles match when their *picture distance* ≤ **Picture distance**
  (default 34) and their colours are similar (≥ *Colour similarity*). Picture distance
  compares a 16×16 colour thumbnail of each card at small offsets (up to about 12% of the
  card) and keeps the best match. So the same picture still matches when one copy is
  framed differently, for example a face-up card drawn enlarged or caught mid-animation.
  On real Stream Pairs cards, identical items measured 5–29 and different items 42 or
  more. *Hash distance* is only used for pairs saved by older versions of the extension.
- **Every level has its own layout:** the card count, rows and columns change from
  level to level, so nothing is fixed in advance. At each level start the grid is learned
  from the cards: the solid card-shaped blobs are found, the most common blob size is the
  card size, the card centres are clustered into columns and rows, and a least-squares
  fit gives the spacing. Each box is then placed on its own card. It does not split the
  drawn area evenly, so a loose area, or a board that does not fill it, no longer shifts
  the boxes. Mid-level, a board on a different lattice (seen twice, 4 s apart) starts a
  new level.
  Tested on drawn boards in the game's card style, 3×4 up to 10×18, cards from about
  30 to 110 px, with the area drawn loosely, tightly or cutting into the edge cards,
  at level start and mid-level, all 252 cases right. The previous projection method got
  181 of them right.
  Grids up to 20×20 are detected, and analysis runs at up to 1280 px wide. If later
  boards are bigger than the first one, draw the board area with some margin.
- **Complement** (basketball ↔ net): learned from the game itself. Whenever both tiles
  of a guess end up matched (they stay up or are removed) and they look different, the
  pair `{hashA, hashB, thumbA, thumbB, timesSeen}` is saved. When both flip back, they
  can be saved as a non-pair. Remembered tiles X and Y are suggested when some saved pair
  has X≈A and Y≈B (or the reverse).
- **Auto** tries both, preferring identical matches. A level is treated as identical once
  an identical match has been confirmed in it, or once 3 or more identical pairs are on
  the board. From then on, auto-learned complement pairs are ignored in that level
  (pairs you taught still count). Leftover cards that are each other's closest picture
  are offered as **likely** pairs.

Only complement pairs go into the database. Identical levels need no learning, so the
gallery stays empty while you play them. To keep the database clean:
- Nothing is learned in a level once one identical pair has been confirmed, and anything
  learned earlier in that level is undone.
- A guess that overlaps other guesses in time is skipped, because it is unclear which two
  cards belonged together.
- Non-pairs are recorded only in levels already known to be complement levels.

### Level changes
A guess flips two cards. When many cards change at once (the level-complete screen, the
next board), analysis pauses until the screen settles. Then one of two things happens:
- **Same board:** analysis resumes.
- **Something else:** memory is cleared, and the next level starts when a board of
  face-down cards appears. Menu and transition screens are never remembered as cards.

To start on whatever is on screen, press **New level**.

The pair database lives in the extension's IndexedDB, so it is shared across streams,
sites and levels, and grows as you watch. The popup shows "N pairs learned". Open the
gallery (popup footer, or the extension's Options) to review, delete, export or import it.

## Needs teaching
Sometimes every card in play has been seen but some still have no partner the helper
recognises. It can't tell which ones go together, because the pictures differ and no
learned pair covers them. Those cards are:
- listed under **Needs teaching** in the floating panel, with their pictures;
- outlined in orange on the board.

Click the two cards of a pair in that list to save them. You don't need Teach mode or
the board. A saved pair is remembered for good, and it counts in every mode, including
**Identical**.

## Auto-play (your own game only)
For testing, the helper can play **your own hosted game**, so it moves through the
levels and learns each level's pairs. Guesses are posted from your Twitch account to your
own channel. They show up in Chatterino like any other message.

Safeguards built into `src/autoplay.js`:
- Off by default.
- Only runs while the board comes from the **streampairs.com host screen**.
- The token is checked with Twitch, and the helper only ever joins and posts to the
  **token owner's own channel**.
- Only messages shaped like `7 30` can be sent, with at least 0.9 s between messages
  (Twitch allows a broadcaster 100 messages per 30 s in their own channel).

How it picks the next guess, without repeating a combination it already tried in the
level:
1. A known pair.
2. Otherwise two never-seen cards, which reveals the most per guess.
3. Otherwise an unseen card with a half-known one.
4. Otherwise untried combinations of stuck cards (image mode only).

**Pace on the host screen.** A level lasts 110 s, and the game flips the previous guess
back as soon as the next one arrives, so there is nothing to wait for:
- Known pairs go out back to back, about every second, without waiting for each answer.
- A guess with unseen cards waits only until the game shows those cards, because they
  decide the next guess. In complementary decks it also waits up to 2 s for their
  picture, if that pair isn't in the pair database yet.
- A guess the game never answers within 6 s (a lost chat message) is sent again, up to
  3 times, in reversed order (`30 7`), because Twitch can drop a repeated message. Each
  lost guess slows the pace a little.

The interval setting is not used there. In a simulated 6×9 game this clears the board in
about 85–90 s.

**Pace in image mode** (no page board): it waits until the previous guess has flipped
back or been matched, then the interval. When it can't do anything more, it tells you to
use **Needs teaching**.

### Setup
1. Get a Twitch user access token with the scopes `chat:read` and `chat:edit`, the
   official way:
   1. Register an application at <https://dev.twitch.tv/console/apps>, with OAuth
      Redirect URL `http://localhost`.
   2. Open the following URL while logged in as your streaming account. Replace
      `YOUR_CLIENT_ID` with your app's client ID first:
      `https://id.twitch.tv/oauth2/authorize?response_type=token&client_id=YOUR_CLIENT_ID&redirect_uri=http://localhost&scope=chat%3Aread+chat%3Aedit`
   3. Approve the request. The browser then lands on `http://localhost/#access_token=...`
      (the page itself won't load). Copy the `access_token` value.
2. In the extension popup, find **Auto-play** and open **Twitch token**. Paste the token
   and click **Save**. The popup checks it with Twitch and shows which channel it will
   post to. **Remove token** deletes it again and switches auto-play off.
3. Tick **Play my streampairs.com host screen**. The interval (default 5 s) only matters
   in image mode.
4. Start a game on `streampairs.com/en/system` and press **Start** in the popup.

### If it doesn't type
- **Keep the game tab visible.** The host screen is read from the page, so a covered tab
  doesn't blind the helper. But Chrome slows timers in background tabs, and screenshots
  for pair learning need the tab on screen. In image mode a hidden tab stops the helper
  completely (`not watching: tab hidden`). Put Chatterino beside the browser, not on top
  of it.
- Image mode: a card that stays face-up or mid-flip for more than 12 s after a guess no
  longer blocks auto-play. Auto-play just leaves that card out of its next guesses.
- The popup shows **Game tab: …**, the latest auto-play status from the game tab, for
  example `next guess in 1 s · 4 known pairs to send`, `waiting for the game to show 12
  and 40`, or an error. The same text appears in the floating panel.
- **Test chat** connects to your channel's chat and joins it without posting. If it fails,
  the problem is the token or the connection, not the board detection.
- If the popup says there's no status yet, auto-play isn't running in the game tab. Press
  F5 on the tab after reloading the extension, then press Start.

The token is stored only in this browser's extension storage, is only used by the
service worker (the game page's content script keeps just on/off and the interval), and
is only sent to Twitch. To revoke it, go to <https://www.twitch.tv/settings/connections>.

Checking the token (`https://id.twitch.tv/oauth2/validate`) needs no host permission:
Twitch answers it with `Access-Control-Allow-Origin: *`.

### Removing it
1. Delete `src/autoplay.js`.
2. Remove everything marked `AUTOPLAY-TEST`. Search for that word; it appears in
   `background.js`, `src/content.js`, `src/settings.js`, `popup/popup.html` (the
   `<section id="autoplay">` block), `popup/popup.css` and `welcome/welcome.html`
   (`AUTOPLAY-TEST:BEGIN` … `AUTOPLAY-TEST:END`).
3. Remove `"src/autoplay.js"` from `manifest.json`.

`node store/build.mjs --no-autoplay` does this for you (see below).

## Development

**Developer bridge.** In an unpacked install, the streampairs.com host page can drive the
helper: dispatch `stream-pairs-helper:dev` with `{cmd: "reload" | "start" | "stop" |
"status" | "settings" | "autoplay"}` as JSON in `detail`; the answer comes back as
`stream-pairs-helper:dev-reply`. It is off in store installs, and the code sits between
`// DEV-ONLY:BEGIN` and `// DEV-ONLY:END`, which the store build removes.

**Tests** (Node 22 or newer, no dependencies):

```
node --test "chrome-extension/test/*.test.mjs"
```

They run the extension's scripts in a sandbox with a fake `chrome` API and check: the host
screen's level memory and pairing, pair-entry validation and import, the service worker's
message checks and install/update handling, every auto-play lock (own channel only,
`<number> <number>` only, host screen only, 0.9 s apart, also for two guesses at once,
malformed tokens never sent), the manifest and pages (permissions, no remote code or
inline scripts, every element id the scripts use, icons), and both store builds (zip
contents, CRCs, no developer code, no auto-play in `--no-autoplay`).

**Previews and store images.** `store/preview/` shows the real popup, pair database and
help page in an ordinary tab with a fake `chrome` API and sample data (placeholder emoji,
not the game's card art). `node store/preview/shoot.mjs` renders the store screenshots,
the promo tile, and a check image of every popup state into `store/assets/` with headless
Chrome and a temporary profile.

**Icons.** `node store/make-icons.mjs` draws `icons/icon{16,32,48,128}.png` and the 300×300
Edge store logo.

**Smoke test in a real browser.** `node store/smoke-test.mjs` loads the built package
(`store/dist/package`) into headless Microsoft Edge with a throwaway profile and checks
the service worker, welcome page, popup, pair database, help page and the content script
on streampairs.com. (Branded Chrome 137+ no longer accepts `--load-extension`, so Edge is
used.)

## Publishing

The extension is published on **Microsoft Edge Add-ons** (what to enter: `store/EDGE_LISTING.md`).
Chrome users download the zip from the GitHub release and use **Load unpacked**
(`docs/USER_GUIDE.md`). `store/LISTING.md` has the Chrome Web Store answers, if that is
wanted later.

### Building the package

```
node store/build.mjs
```

This makes the store version in `store/dist/`. You get two things:
- `stream-pairs-helper-<version>.zip`, to upload.
- `package/`, the same files unzipped, to try with **Load unpacked** first (turn the
  developer copy off while you do, so the two don't both run).

Every build leaves out what only developers need: the `DEV-ONLY` blocks, Markdown files,
`docs/` and `test/`. Before it zips, it checks that every file a page or the manifest
refers to is there, that the permissions are the expected ones, that every script parses,
that no developer code or token-like string is left, and that `CHANGELOG.md` has an entry
for the version. `--out <folder>` builds somewhere else (only into a new folder, or one
an earlier build made).

`node store/build.mjs --no-autoplay` makes a version without auto-play instead: no
`src/autoplay.js`, no Twitch token form, nothing about it on the help page. That build
stops with an error if any `AUTOPLAY-TEST` hook it removes has changed, so auto-play
can't end up in it by accident.

What to paste into the store dashboard (description, permission reasons, privacy
answers, test instructions) is in `store/EDGE_LISTING.md` (Edge Add-ons) and
`store/LISTING.md` (Chrome Web Store). The privacy policy is
[PRIVACY_POLICY.md](PRIVACY_POLICY.md).

**Releasing a new version**
1. Raise `"version"` in `manifest.json` (semantic versioning: `1.0.1` for fixes, `1.1.0`
   for new features).
2. Add a `## [x.y.z] - YYYY-MM-DD` entry to `CHANGELOG.md`.
3. Run the tests and `node store/build.mjs`, try `store/dist/package` with Load unpacked,
   then upload the zip.

## Tuning (Debug panel)
For every tile, the Debug panel shows the live crop, number (`(o)` = reading-order
guess, `(m)` = typed by you), state, dHash/pHash, and:

- **backΔ**: grey difference from the tile's own face-down look. It rises above
  `revealDiff` when the tile flips.
- **backH**: histogram similarity to the face-down look. It must stay ≥ `backHistMin`
  to count as face-down.
- **Δprev**: change since the previous frame. Below `stableDiff` counts as still.
  `stableFrames` still frames in a row mean the flip has settled.

Usual fixes:
- Reveals missed → lower `revealDiff`.
- Face-down tiles flicker to "flipping" → raise `revealDiff` or `stableDiff`.
- Correct pairs that stay up aren't marked matched → lower `matchPersistMs`.
- Wrong guesses get marked matched → raise `matchPersistMs`.
- Identical items not paired → raise *Hash distance* a little, or lower *Colour similarity*.
- Different items paired → lower *Hash distance*.
- Tile borders or highlight glow confuse things → raise `inset`.

## Permissions
`activeTab`, `scripting`, `storage` and `offscreen`, plus host permissions for twitch.tv,
youtube.com, kick.com and streampairs.com (the pages the helper reads). No optional
permissions, no `externally_connectable`, no `web_accessible_resources`. Two notes:

- **`offscreen`** is the one extra permission. Tesseract.js needs a Web Worker plus
  WebAssembly. A content script can't start a worker from the extension's files, and an
  MV3 service worker can't create workers, so OCR runs in a hidden offscreen document.
- **Screenshot fallback:** `captureVisibleTab` needs the `activeTab` grant. Click the
  extension icon once on the stream tab, then Start. The grant lasts until the tab
  navigates. The normal video path doesn't need it.

## Limitations
- The board must be visible in the tab. Analysis pauses while the tab is hidden.
- Reveal timing is guessed from the video. With slow stream latency or heavy
  compression, tune the thresholds above.
- The grid auto-detector expects a regular grid of cards that stand out from their
  backdrop as separate shapes. If it guesses wrong, press **New level** on a face-down
  board, or untick **Find rows and columns by itself** and set rows × columns.

## Third-party
`vendor/tesseract/` contains [Tesseract.js](https://github.com/naptha/tesseract.js) 5.1.1
and tesseract.js-core 5.1.1 (Apache-2.0, see `vendor/tesseract/LICENSE`), plus the
`eng` LSTM `best_int` traineddata from `@tesseract.js-data/eng`, stored uncompressed
(Edge Add-ons refuses packages that contain compressed files).
