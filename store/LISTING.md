# Chrome Web Store listing: what to enter

Copy and paste into the Developer Dashboard (https://chrome.google.com/webstore/devconsole).
Publishing is your decision: nothing here has been submitted.

## 1. Test, build and upload

```
node --test "chrome-extension/test/*.test.mjs"
node store/build.mjs
```

Upload `store/dist/stream-pairs-helper-<version>.zip`. Before uploading, try
`store/dist/package` once with **Load unpacked** (turn off your developer copy first so
the two don't both run).

For every later update: raise `"version"` in `chrome-extension/manifest.json` (for example
`1.0.1`), add an entry to `chrome-extension/CHANGELOG.md`, build again and upload the new zip.

If the review rejects the version with auto-play, `node store/build.mjs --no-autoplay`
makes one without it (`…-no-autoplay.zip`). Its answers are simpler: no data types to tick.

## 2. Store listing tab

**Name** (taken from the manifest): Stream Pairs Helper

**Summary** (taken from the manifest): Memory aid for Stream Pairs: remembers revealed
cards, lists the pairs ready to guess and can auto-play your own hosted game.

**Category:** Entertainment

**Language:** English

**Description:**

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

**Graphics** (made by `node store/preview/shoot.mjs`, in `store/assets/`):
- Icon: `chrome-extension/icons/icon128.png` (already in the zip).
- Screenshots, 1280×800, in this order:
  1. `screenshot-1-stream.png`: a stream with the card marks and the floating panel.
  2. `screenshot-2-popup.png`: the popup with pairs ready to type.
  3. `screenshot-3-pair-database.png`: the pair database (light theme).
  4. `screenshot-4-help.png`: the help page (dark theme).
- Small promo tile, 440×280: `promo-small-440x280.png`.

The screenshots show the real popup, panel and pages, but on a made-up stream page with
placeholder emoji pictures instead of the game's own card art. If you prefer, replace
screenshot 1 with a real capture of your own stream (1280×800).

## 3. Privacy practices tab

**Single purpose:**

```
Helps people play the Stream Pairs game: it reads the game board on the stream or
host page, remembers the revealed cards and lists the pairs that can be guessed.
Hosts can optionally let it type those guesses in their own Twitch channel's chat.
```

**Permission justifications:**

| Permission | Justification |
|---|---|
| `storage` | Saves the user's settings, the board area they selected for each site, the optional auto-play settings, and a change counter for the pair database. |
| `scripting` | Adds the helper to a tab that was already open before the extension was installed or updated, so the user doesn't have to reload the page: when the user opens the popup on that tab, and in open streampairs.com host screens after an update. |
| `activeTab` | Lets the popup start the helper on the tab the user is looking at, and take a screenshot of that tab when the video itself can't be read. |
| `offscreen` | Runs the bundled Tesseract.js text recogniser in an offscreen document to read the card numbers on the board. |
| Host permissions (twitch.tv, youtube.com, kick.com, streampairs.com) | Stream Pairs is played on streams on these sites and hosted on streampairs.com. The helper must read the game board on these pages. It runs on no other site. |

**Are you using remote code?** No. All code, including Tesseract.js and its language data,
is inside the package.

**Data usage:** tick **Authentication information** only. Auto-play stores the user's
Twitch access token and sends it to Twitch, only to check it and to sign in to the user's
own channel's chat. Everything else stays on the user's computer. Then tick the three
certifications:
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

If a reviewer asks about other data:
- **Website content:** the extension reads the game board on the page and in the video,
  processes it in memory on the user's computer, and never transmits it.
- **Chat messages:** auto-play only posts card-number guesses such as "7 30", in the
  user's own channel. It doesn't read or store anyone's messages.

**Test instructions** (for the reviewer):

```
The memory aid needs no account: open any Twitch, YouTube or Kick stream of the
Stream Pairs game, click the extension icon, press "Select board area" and drag a box
around the game board. Or host a game at https://streampairs.com/en/system and press
Start in the popup; the board is then read from the page.

Auto-play is optional and off by default. It needs a Twitch access token for the
tester's own account with the chat:read and chat:edit scopes. It only posts
card-number guesses in that account's own channel, and only on the
streampairs.com host screen.
```

**Privacy policy URL:**

```
https://github.com/lumbanon/stream-pair/blob/main/chrome-extension/PRIVACY_POLICY.md
```

This link only works once `chrome-extension/PRIVACY_POLICY.md` is on the `main` branch.
Until then, use
`https://github.com/lumbanon/stream-pair/blob/feature/chrome-extension/chrome-extension/PRIVACY_POLICY.md`
(after pushing the branch). The help page inside the extension links to the `main` address.

## 4. Distribution tab

- **Visibility:** Public, or Unlisted (only people with the link can find it).
- **Regions:** All regions.
- **Pricing:** Free.

Then press **Submit for review**. Review usually takes from a few days to a couple of weeks.
