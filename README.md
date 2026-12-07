# Stream Pairs Helper

A browser extension for Microsoft Edge and Google Chrome that remembers every card
revealed in a game of [Stream Pairs](https://streampairs.com) and lists the pairs you can
guess. It works on Twitch, YouTube and Kick streams, and on the streampairs.com host screen.

Everything runs on your computer: no account, no analytics, nothing sent to the developer.

It is an unofficial fan-made tool, not made or endorsed by the makers of Stream Pairs.

## Install

**Microsoft Edge:** from Microsoft Edge Add-ons (the store page is in review).

**Google Chrome:** download `stream-pairs-helper-<version>.zip` from the
[latest release](https://github.com/lumbanon/stream-pair/releases/latest), unzip it into a
folder you will keep, open `chrome://extensions`, switch on **Developer mode** and click
**Load unpacked** on that folder. Full steps are in the
[user guide](chrome-extension/docs/USER_GUIDE.md#install).

## Documentation

- [User guide](chrome-extension/docs/USER_GUIDE.md): getting started, settings, auto-play, FAQ, troubleshooting
- [Privacy policy](chrome-extension/PRIVACY_POLICY.md)
- [Changelog](chrome-extension/CHANGELOG.md)
- [Developer notes](chrome-extension/README.md): how it works, tests, building the store package

## Repository

- `chrome-extension/`: the extension itself (Manifest V3), its tests and docs
- `store/`: the build script, smoke test, icons, store images and listing text

## Support

Found a bug or have an idea? [Open an issue](https://github.com/lumbanon/stream-pair/issues).
Never post your Twitch token.
