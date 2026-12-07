# iDiscord

A Discord client mod for Windows with macOS-style Liquid Glass themes, a built-in plugin library, and performance controls.

## Features

- **Themes:** Liquid Glass, Midnight Glass (OLED) and Daylight Glass, with wallpapers, accent colors and custom wallpapers.
- **Plugins:** about 200 built in, sorted into Chat, Links, Privacy, Declutter, Appearance, Profile, Tools and Fun. Includes Message Logger, Translate, QuickCSS, View Icons, Custom Rich Presence, Bookmarks, Reminders, embed fixers and more.
- **Marketplace:** community plugins and themes, each checked against a checksum, shown with the access it asks for, and run only after you allow it.
- **Updates:** iDiscord checks this repository for new releases and updates in one click from its settings.
- **Safe mode:** if Discord fails to start twice in a row, the next start runs without plugins.
- **Performance:** a live dashboard (frame rate, hitches, memory), Quality / Balanced / Light levels, background animation pausing, and optional GPU drawing and process priority.
- **Privacy:** No Track blocks Discord's analytics by default. Settings stay on your PC in `%APPDATA%\iDiscord`.

## Install

Requires [Node.js](https://nodejs.org) 18 or newer.

The easy way: download this repository (Code, then Download ZIP), unzip it, and double-click **iDiscord Installer.cmd**. It finds your Discord installs and lets you Install, Repair or Uninstall.

Or from a terminal:

```
git clone https://github.com/ripjoiner/iDiscord
cd iDiscord
npm install
npm run inject -- canary
```

Use `stable`, `ptb` or `canary`. Restart Discord, then open User Settings: iDiscord's sections are above Nitro.

After a Discord update, run the installer again and choose Repair.

## Uninstall

```
npm run uninject -- canary
```

## Development

- `npm test` runs the test suite.
- Themes are generated from one template: edit `tools/themes/template.css`, then run `python tools/themes/build.py`.
- Writing plugins: see [PLUGINS.md](PLUGINS.md).
- Releasing: bump the version in `package.json`, run `npm run release`, and attach `dist/idiscord-update.json` to a GitHub release tagged `vX.Y.Z`.

## Note

iDiscord modifies the Discord client, which is against Discord's Terms of Service. Use it at your own risk.
