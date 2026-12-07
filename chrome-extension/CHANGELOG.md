# Changelog

All notable changes to Stream Pairs Helper. Versions follow [semantic versioning](https://semver.org):
the version in `manifest.json` must have an entry here, or `node store/build.mjs` stops.

## [1.0.0] - 2026-12-03

First release: on Microsoft Edge Add-ons, and as a GitHub release for Chrome.

### Added
- Published for Microsoft Edge (Edge Add-ons store); Chrome users install the release zip from GitHub.
- Welcome and help page, opened once after installing: getting started, user guide, auto-play setup, FAQ,
  troubleshooting, privacy summary and support. Linked from the popup and the pair database.
- Light and dark themes for the popup, the pair database and the help page. They follow the system, or the
  new **Theme** setting.
- Popup: a status line that says what to do next, with a **Reload tab** button when the tab needs one; buttons
  that can't be used right now are greyed out; **Restore default settings**.
- Auto-play: **Remove token** deletes the Twitch token from the browser and switches auto-play off.
- Pair database: confirmation dialogs, loading, empty and error states; import reports damaged entries it skipped.
- New icons in 16, 32, 48 and 128 px.

### Changed
- The `id.twitch.tv` host permission is gone: Twitch's token check works without it.
- Auto-play guesses go out at least 0.9 s apart (was 1.5 s), well inside Twitch's limit for a broadcaster in their
  own channel.
- The floating panel shows guesses the way they are typed, for example `7 30`.

### Security
- The service worker, the OCR document and the content scripts only accept messages from the extension itself,
  and check what they get: capture areas, OCR images, pair entries and database ids.
- Pair entries are validated before they are stored, including imported files.
- The Twitch token is checked for its format before use, and Twitch's account name before it is used in a chat
  command. The game page's content script only keeps the auto-play switch and interval, not the token.
- Developer-only code (the host page bridge) is left out of store builds.

### Fixed
- Content scripts left listeners behind when the extension was updated or reloaded on an open tab.
- The pair database page expected the old import result.

## Development history (before 1.0.0)

Not released. Highlights:
- 2026-12-02: faster auto-play; known pairs are never given up; moving cards are not guessed.
- 2026-12-01: the host screen's board is read from the page; every complementary pair is learned there;
  optional auto-continue to the next level.
- 2026-11-12: first version: board area selection, grid detection, OCR of card numbers, reveal tracking,
  identical and complementary pair matching, the pair database, teach mode, and auto-play for your own game.
