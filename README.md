# iDiscord

A Discord client mod for Windows with macOS-style Liquid Glass themes, a built-in plugin library, and performance controls.

## Features

- **Themes:** Liquid Glass, Midnight Glass (OLED) and Daylight Glass, with wallpapers, accent colors and custom wallpapers.
- **Plugins:** around 190 built in, sorted into Chat, Links, Privacy, Declutter, Appearance, Tools and Fun. Includes Message Logger, embed fixers, Send Timestamps, Text Replace, Custom CSS and more.
- **Performance:** a live dashboard (frame rate, hitches, memory), Quality / Balanced / Light levels, background animation pausing, and optional GPU drawing and process priority.
- **Privacy:** No Track blocks Discord's analytics by default. Settings stay on your PC in `%APPDATA%\iDiscord`.

## Install

Requires [Node.js](https://nodejs.org) 18 or newer.

```
git clone https://github.com/ripjoiner/iDiscord
cd iDiscord
npm install
npm run inject -- canary
```

Use `stable`, `ptb` or `canary`. Restart Discord, then open User Settings: iDiscord's sections are above Nitro.

After a Discord update, run the inject command again (or double-click `inject-canary.bat`).

## Uninstall

```
npm run uninject -- canary
```

## Development

- `npm test` runs the test suite.
- Themes are generated from one template: edit `tools/themes/template.css`, then run `python tools/themes/build.py`.
- Plugins live in `src/plugins`. See the `pack-*.js` files for the helpers (`defineSendPlugin`, `defineLinkPlugin`, `defineCssPlugin`, `defineTextCommand`).

## Note

iDiscord modifies the Discord client, which is against Discord's Terms of Service. Use it at your own risk.
