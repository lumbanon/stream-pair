# Microsoft Edge Add-ons: what to enter

Partner Center: https://partner.microsoft.com/dashboard/microsoftedge/overview
(registering as an Edge extension developer is free). Chrome users install from GitHub
releases instead (see `chrome-extension/docs/USER_GUIDE.md`).

## 1. Test, build, upload

```
node --test "chrome-extension/test/*.test.mjs"
node store/build.mjs
node store/smoke-test.mjs
```

`smoke-test.mjs` loads `store/dist/package` into a headless Edge with a throwaway
profile and checks the service worker, the welcome page, the popup, the pair database,
the help page and the content script on streampairs.com.

In Partner Center: **Create new extension** → **Packages** → upload
`store/dist/stream-pairs-helper-<version>.zip`. Name, version, summary and permissions
are read from the package.

For later updates: raise `"version"` in `chrome-extension/manifest.json`, add a
`CHANGELOG.md` entry, build, then **Update** the extension in Partner Center with the new zip.

## 2. Availability

- **Visibility:** Public (or Hidden: only people with the link can find it).
- **Markets:** all markets.

## 3. Properties

- **Category:** Entertainment
- **Privacy policy:** "Does your extension access, collect or transmit personal
  information?" → **Yes** (only the optional Twitch token, sent to Twitch).
  Privacy policy URL:
  `https://github.com/lumbanon/stream-pair/blob/main/chrome-extension/PRIVACY_POLICY.md`
- **Website URL:** `https://github.com/lumbanon/stream-pair`
- **Support contact:** `https://github.com/lumbanon/stream-pair/issues`
- **Mature content:** No

## 4. Store listing (English)

**Description** (at least 250 characters):

```
Playing Stream Pairs in a Twitch, YouTube or Kick chat? Stream Pairs Helper remembers
every card that gets revealed, so you don't have to.

HOW IT WORKS
• Open the stream, click the extension icon, press "Select board area" and drag a box
  around the game board.
• The helper watches the board, reads the card numbers and remembers each picture
  that is revealed.
• The popup and a small panel on the page list the pairs you can guess, for example
  "7 30", with a Copy button. You type the guess in chat yourself.
• Cards on the video are marked with what was under them. The two cards of a pair
  share a colour.
• A new level is detected by itself and the memory starts over.

WORKS WITH
• Identical pairs (two of the same picture) and complementary pairs (two pictures
  that belong together, such as a ball and a hoop). Complementary pairs are learned
  as you play and kept in a pair database you can review, export and import.
• Boards of any size; the grid is detected by itself.
• The streampairs.com host screen, when you host a game yourself. There the board
  is read directly from the page.

AUTO-PLAY (OPTIONAL, FOR HOSTS)
• Hosting a game on streampairs.com? Auto-play can type the guesses for you, so
  the game moves through the levels by itself.
• It posts from your own Twitch account, in your own channel's chat only, and only
  card-number guesses such as "7 30".
• You need a Twitch access token for your own account with the chat:read and
  chat:edit scopes. It is off until you set it up.

PRIVATE BY DESIGN
• Everything runs on your computer. No account, no analytics, nothing sent to the
  developer.
• Your Twitch token is only ever sent to Twitch, and only if you use auto-play.
• Light and dark themes, a built-in help page, and your settings are kept across
  updates.

Stream Pairs Helper is an unofficial fan-made tool. It is not made or endorsed by
the makers of Stream Pairs.
```

**Images** (in `store/assets/`):
- Extension store logo (300×300): `edge-logo-300x300.png`
- Small promotional tile (440×280): `promo-small-440x280.png`
- Screenshots (1280×800): `screenshot-1-stream.png`, `screenshot-2-popup.png`,
  `screenshot-3-pair-database.png`, `screenshot-4-help.png`

The screenshots show the real popup, panel and pages on a made-up stream page with
placeholder emoji pictures instead of the game's card art.

**Search terms:** Stream Pairs, memory game, Twitch, pairs helper, card memory

## 5. Notes for certification

```
The memory aid needs no account: open any Twitch, YouTube or Kick stream of the
Stream Pairs game, click the extension icon, press "Select board area" and drag a box
around the game board. Or host a game at https://streampairs.com/en/system and press
Start in the popup; the board is then read from the page.

Permissions: storage (settings, board areas, auto-play settings); scripting and
activeTab (start the helper in an already open tab, screenshot the visible tab when
the video can't be read); offscreen (runs the bundled Tesseract.js OCR to read card
numbers); host access to twitch.tv, youtube.com, kick.com and streampairs.com (reads
the game board there; runs on no other site). No remote code: Tesseract.js and its
language data are inside the package.

Auto-play is optional and off by default. It needs a Twitch access token for the
tester's own account with the chat:read and chat:edit scopes. It only posts
card-number guesses in that account's own channel, and only on the
streampairs.com host screen.
```

Then **Publish**. Microsoft's review usually takes up to 7 business days.
