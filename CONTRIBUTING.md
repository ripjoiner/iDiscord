# Contributing to iDiscord

Thanks for helping. A few things keep iDiscord reliable and pleasant to use.

## Getting set up

```
git clone https://github.com/ripjoiner/iDiscord
cd iDiscord
npm install
npm test
npm run inject -- canary
```

Work against Discord Canary: it's where Discord changes land first. After editing, press Ctrl+R in Discord to reload; changes to `src/loader` need a full restart.

## Principles

- **Prefer stable hooks.** Network rules, Discord's event bus, accessible labels and element ids survive Discord updates far better than code patches and class names. Use code patches only when nothing else works.
- **Fail safe.** A plugin that can't find what it needs should do nothing, not break Discord. Wrap risky code and let iDiscord's error capture log it.
- **Clean UI.** Match the macOS-style settings: grouped rows, sentence case, short plain-English descriptions. No emoji in the interface.
- **Private by default.** Don't send anything off the PC unless the user turned on a feature that clearly says so.
- **Off by default.** New plugins start off, especially anything that changes messages you send.

## Pull requests

- One change per pull request, with a short description of what and why.
- Add or update tests in `test/`. `test/packs.test.js` shows how to test against a fake Discord.
- Run `npm test` before opening the pull request.
- Community plugins go in `marketplace/`; see [PLUGINS.md](PLUGINS.md).

## Reporting problems

Use [the issue forms](https://github.com/ripjoiner/iDiscord/issues/new/choose) and attach the log (Settings, then iDiscord, then About, then Log, then Open). The log is about iDiscord itself and never includes your token.
