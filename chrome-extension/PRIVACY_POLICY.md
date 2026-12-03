# Privacy policy: Stream Pairs Helper

*Effective 3 December 2026*

Stream Pairs Helper is a browser extension for Microsoft Edge and Google Chrome that helps you remember the cards revealed in a
game of Stream Pairs, and can play your own hosted game for you. It is an unofficial tool
and is not made or endorsed by the makers of Stream Pairs.

**In short: the extension works on your own computer and sends nothing to the developer.
It has no accounts of its own, no analytics, no advertising and no tracking. The only data
that leaves your computer is for the optional auto-play: your Twitch token goes to Twitch,
so the extension can post your guesses in your own channel's chat.**

## What the extension reads

The extension only works on these sites: twitch.tv, youtube.com, kick.com and
streampairs.com. On those pages, and only after you start it, it reads:

- **The game board in the video or page.** It looks at the area of the board you select,
  using the video picture or, if that is not available, a screenshot of the visible tab.
  It uses this to find the cards, read their numbers and see which pictures are revealed.
  Frames and screenshots are processed in memory and are not saved or sent anywhere.
- **The card pictures on the streampairs.com host screen.** When you host a game yourself,
  the extension reads the board from the page and loads the card picture files from
  streampairs.com, the same files the game page shows.

Card numbers are read with Tesseract.js, which is bundled inside the extension and runs on
your computer.

## What the extension stores

All of this is kept in your own browser's storage:

- **Your settings**, and the position of the board area you selected for each site.
- **The pair database.** It holds small picture fingerprints and thumbnails of card pairs,
  so the extension can recognise matching cards in later games. It contains game card
  pictures only, nothing about you.
- **If you set up auto-play:** your Twitch access token, your Twitch username, whether
  auto-play is switched on, and its interval setting.
- **A short auto-play status line** (for example the last guess sent), shown in the popup.

## Auto-play and your Twitch token

Auto-play is optional and switched off until you set it up. It types the guesses for you
when you host a game on streampairs.com. To use it, you paste a Twitch access token for
your own account into the extension.

- **When you save the token**, the extension sends it to Twitch
  (`https://id.twitch.tv/oauth2/validate`) to check that it is valid, which account it
  belongs to, and that it allows reading and sending chat messages.
- **While auto-play is switched on and you are on your streampairs.com host screen**, the
  extension signs in to Twitch chat with the token (`wss://irc-ws.chat.twitch.tv`), joins
  **your own channel only**, and posts guesses there. A guess is always two card numbers,
  for example `7 30`. It never posts anything else, and never in any other channel.
- **"Test chat"** signs in and joins your channel the same way, without posting anything.

The token is sent only to Twitch, never to the developer or to anyone else. What Twitch does
with it is covered by Twitch's own privacy policy.

To stop auto-play, untick it in the extension popup. To delete the token, press **Remove
token** under Auto-play in the popup, or remove the extension. You can also cancel the token
at any time at https://www.twitch.tv/settings/connections, and then it stops working
everywhere.

## What the extension sends

- To the developer: nothing.
- To streampairs.com: requests for the game's own card pictures, as described above.
- To Twitch: only for auto-play, as described above.

## Export and import

The pair database page has **Export** and **Import** buttons. Export saves a file to your
computer only when you click it. Import reads only the file you choose. Nothing is
uploaded. The export contains the pair database only, never your Twitch token.

## Deleting your data

- To delete the pair database, open the extension's pair database page (right-click the
  extension icon, then **Options**) and click **Delete everything**.
- To delete your Twitch token, press **Remove token** under Auto-play in the popup.
- To put your settings back to their defaults, press **Restore default settings** in the
  popup's settings.
- To delete everything, including your settings, board areas and Twitch token, remove the
  extension from your browser, which deletes all of its stored data.

## Permissions

- **Access to twitch.tv, youtube.com, kick.com and streampairs.com:** to read the game board
  on those pages. The extension does not run on any other website.
- **Storage:** to keep your settings, board areas and the pair database on your computer.
- **Scripting and active tab:** to start the helper in a tab that was already open when the
  extension was installed or updated.
- **Offscreen document:** to run the bundled number reader (Tesseract.js) in the background.

## Children

The extension does not collect personal information from anyone, including children.

## Changes to this policy

If this policy changes, the new version will be published at this address with a new
effective date.

## Contact

For questions, open an issue at https://github.com/lumbanon/stream-pair/issues.
