# Stream Pairs Helper: user guide

Stream Pairs Helper is a browser extension for Microsoft Edge and Google Chrome that remembers every card revealed in a game of
Stream Pairs and tells you which pairs you can guess. It is an unofficial fan-made tool,
not made or endorsed by the makers of Stream Pairs.

The same guide is inside the extension: click the helper's icon, then **Help**.

- [Install](#install)
- [Get started](#get-started)
- [User guide](#user-guide)
- [Auto-play (for hosts, optional)](#auto-play-for-hosts-optional)
- [FAQ](#faq)
- [Troubleshooting](#troubleshooting)
- [Privacy and your data](#privacy-and-your-data)
- [Support](#support)

## Install

You need Microsoft Edge or Google Chrome, version 116 or newer, on a computer.

**Microsoft Edge:** install it from the Microsoft Edge Add-ons store: open the helper's
page there and click **Get**. A welcome page opens with these instructions. Edge keeps it
up to date by itself.

**Google Chrome (from GitHub):**
1. Go to <https://github.com/lumbanon/stream-pair/releases/latest> and download
   `stream-pairs-helper-<version>.zip` under **Assets**.
2. Unzip it into a folder you will keep (for example `Documents/Stream Pairs Helper`).
   Chrome loads the extension from that folder, so don't delete or move it.
3. Open `chrome://extensions` and switch on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder (the one with `manifest.json` in it).

Installed this way, Chrome doesn't update the helper by itself. To update: download the
new zip, unzip it over the same folder, and press the reload button on the helper's card
in `chrome://extensions`. Your settings and pair database are kept. Chrome may show a
notice about developer-mode extensions when it starts; that is normal for extensions not
installed from the Chrome Web Store.

Then pin the helper: click the puzzle-piece icon next to the address bar, then the pin
next to **Stream Pairs Helper**.

## Get started

**Watching a stream.** Open a Twitch, YouTube or Kick stream that is playing Stream
Pairs. Click the helper's icon, press **Select board area** and drag a box around the
game board in the video. Then press **Start**. The area is saved for that site, so next
time you only press Start.

**Hosting your own game.** Open your game's host screen on streampairs.com and press
**Start** in the popup. The board is read straight from the page, so you don't select an
area.

**Guessing.** Pairs ready to guess appear in the popup and in a small panel on the page,
for example **7 30**. Press **Copy** and paste the guess into chat, or type it yourself.

## User guide

### What you see on the board
- Every card the helper has seen gets its picture in the corner, so you can see what was
  under it.
- The two cards of a known pair are outlined in the same colour.
- A dashed outline is a card whose partner has not been seen yet.
- The floating panel lists the same pairs as the popup. Drag it by its title bar. Hide it
  with **×**, or under **Settings › Show the floating pairs panel**.

### New levels
When the board changes, the helper notices the new level by itself and starts over. If it
ever keeps cards from the last level, press **New level**.

### Identical and complementary pairs
Some levels pair identical pictures; others pair pictures that belong together, such as
a ball and a hoop. The helper learns those as they are matched in the game and keeps them
in your **pair database**, so it recognises them in later games. Open it from the popup's
**Pair database** link, or right-click the icon and choose **Options**. There you can
review, delete, export and import pairs.

### Fixing mistakes
- **Correct a number** (Settings): click a card on the page and type its right number.
- **Teach a pair** (Settings): click the two cards of a pair to save them.
- A wrong pair in the pair database makes the helper suggest wrong guesses: delete it there.

### Settings
Settings are saved in your browser and kept across restarts and updates.
- **Theme:** light, dark, or the same as your system.
- **Grid:** the helper finds the rows and columns by itself. If it gets them wrong, press
  **Find again**, or switch it off and enter them.
- **Read card numbers (OCR):** reads the numbers on the cards. Leave it on.
- **Advanced matching:** how alike two pictures must be. The defaults suit almost every
  game. **Restore default settings** undoes any change.

## Auto-play (for hosts, optional)

Auto-play plays **your own** hosted game: it types the guesses into your own Twitch
channel's chat, so the game moves through the levels by itself. It is off until you set it up.

**What it will and won't do**
- It only runs while your streampairs.com host screen is open and the helper is running there.
- It posts from the Twitch account the token belongs to, in that account's own channel,
  and nowhere else.
- It only ever posts card-number guesses such as `7 30`, at most about one a second.

**Setting it up**
1. Get a Twitch user access token for your own account with the `chat:read` and
   `chat:edit` scopes. Twitch explains how in its
   [authentication guide](https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/):
   register an application in the Twitch developer console, then use the implicit grant
   flow. Websites that make tokens for you also exist; only use one you trust, because a
   token lets anyone who has it post as you.
2. In the popup, open **Twitch token** under Auto-play, paste the token and press
   **Save**. The helper checks it with Twitch and shows which account it belongs to.
3. Press **Test chat**. It joins your channel and posts nothing.
4. Tick **Play my streampairs.com host screen**, open your host screen and press Start.

**Your token** is kept in this browser only and is only ever sent to Twitch. Never share
it. **Remove token** in the popup deletes it from the helper. To cancel it everywhere,
disconnect the app it was made with at <https://www.twitch.tv/settings/connections>.

## FAQ

**Does the helper type in chat for me?**
No, you type or paste the guesses yourself. The only exception is auto-play, which posts
in your own channel only, while you host your own game.

**Is it fair to use it?**
It is a memory aid. Some streamers may not want helpers in their games, so follow the
rules of the channel you play in.

**Does it collect or send my data?**
No. The board is read and processed on your computer, and nothing is sent to the
developer. The only thing that ever leaves your computer is your Twitch token, to Twitch,
if you set up auto-play.

**Why does it need access to Twitch, YouTube, Kick and streampairs.com?**
To read the game board on those pages. It does not run on any other site.

**Does it work in theatre mode or fullscreen?**
Yes. If you change the player size a lot, select the board area again.

**Does it work in other browsers?**
It works in Microsoft Edge and Google Chrome, version 116 or newer. Other Chromium
browsers such as Brave may work, but are not tested.

**Will updates delete my pair database or settings?**
No. Only removing the extension deletes them. Export the pair database first if you want
to keep a copy.

## Troubleshooting

**The popup says the helper is not running in this tab.**
Press **Reload tab** in the popup. This happens with tabs that were open before the
helper was installed. On your host screen, reloading takes the game back to the lobby.

**Numbers on the cards are wrong or missing.**
Make sure the selected area covers the whole board and nothing else, then select it
again. A bigger video (theatre mode) reads better. Fix single cards with **Correct a number**.

**The grid lines don't match the cards.**
Press **Find again** under Settings › Grid. If that doesn't help, switch off **Find rows
and columns by itself** and enter the rows and columns.

**It suggests pairs that are wrong.**
Open the pair database and delete the wrong pair. Press **New level** if it still has
cards from the last level.

**Nothing happens while the tab is in the background.**
The helper reads what is on screen, so keep the stream (or your host screen) as the
visible tab while you play. Browsers also slow down pages in background tabs.

**Auto-play doesn't post.**
Check the line under Auto-play in the popup and press **Test chat**. If Twitch says the
token is invalid or expired, make a new token and save it. Auto-play only runs on your
streampairs.com host screen.

**Something stopped working after an update.**
Reload the tab. If that doesn't help, open `edge://extensions` (or `chrome://extensions`),
switch the helper off and on again, and reload the tab.

## Privacy and your data

The full policy is in [PRIVACY_POLICY.md](../PRIVACY_POLICY.md). In short: everything
runs on your computer, there are no accounts, analytics, ads or tracking, and nothing is
sent to the developer.

To delete your data:
- **Pair database:** open it and press **Delete everything**.
- **Twitch token:** **Remove token** under Auto-play in the popup.
- **Everything:** remove the extension from your browser, which deletes all of its data.

## Support

Found a bug or have an idea? Open an issue at
<https://github.com/lumbanon/stream-pair/issues>. Include the helper's version (shown at
the bottom of the popup), your browser and its version, the site, and what you saw. Never post
your Twitch token.
