# iDiscord

**A calmer, faster Discord for Windows.** Liquid Glass themes inspired by macOS, about 200 built-in plugins, and performance controls that make Discord run well on any PC.

![iDiscord's appearance settings](docs/screenshots/appearance.jpg)

## Why iDiscord

- **Looks native.** Three Liquid Glass themes (dark, OLED and light) with real lens refraction, a MacBook-style notch with quick DMs and Live Activities (calls, streams, uploads, music) in full screen, macOS accent colors and wallpapers, or your own picture.
- **Runs smoothly.** A live performance dashboard, automatic Quality / Balanced / Light levels measured on your PC, animations that pause in the background, and optional GPU drawing and process priority.
- **Does more.** About 200 plugins: Message Logger, Translate, QuickCSS, View Icons, Custom Rich Presence, Bookmarks, Reminders, embed fixers, privacy tools and dozens of things to hide.
- **Stays out of your way.** Updates in one click, survives Discord's own updates, and starts without plugins if something ever goes wrong.
- **Respects you.** Settings live on your PC only. No Track blocks Discord's analytics by default. iDiscord only ever connects to GitHub, for updates and the Marketplace, and to Google Translate when you use Translate.

| Plugins | Performance |
|---|---|
| ![Plugins](docs/screenshots/plugins.jpg) | ![Performance](docs/screenshots/performance.jpg) |

## Install

1. Download **iDiscord-Launcher.exe** from the [latest release](https://github.com/ripjoiner/iDiscord/releases/latest).
2. Open it. It finds Discord, Discord PTB and Discord Canary on your PC.
3. Click **Install iDiscord**. The launcher closes Discord, sets it up and opens it again.

Use the same launcher to update, repair or uninstall. Windows may say "Windows protected your PC" the first time, because the launcher isn't signed yet: choose **More info**, then **Run anyway**.

<details>
<summary>Install without the launcher</summary>

1. Install [Node.js](https://nodejs.org) (the LTS version).
2. [Download iDiscord](https://github.com/ripjoiner/iDiscord/archive/refs/heads/main.zip) and unzip it somewhere permanent, such as your Documents folder.
3. Double-click **iDiscord Installer.cmd**, pick your Discord (Stable, PTB or Canary), and choose **Install**.

Discord restarts with iDiscord. Its settings are in User Settings, above Nitro.

From a terminal instead:

```
git clone https://github.com/ripjoiner/iDiscord
cd iDiscord
npm install
npm run inject -- canary
```

Use `stable`, `ptb` or `canary`.

</details>

## Updating

iDiscord checks for new versions a few times a day. When one is ready, open **Settings, then iDiscord** and click **Update now**. When Discord updates itself, iDiscord moves along with it automatically.

## Uninstall

Run **iDiscord Installer.cmd** and choose **Uninstall**, or `npm run uninject -- canary`. Discord is restored exactly as it was.

## Plugins and themes from the community

The Marketplace (bottom of the Plugins page) lists community plugins and themes. Every download is checked against a checksum, each plugin shows what it can access, and nothing runs until you allow it. Want to build one? See [PLUGINS.md](PLUGINS.md).

## Troubleshooting

- **iDiscord didn't load after a Discord update:** run the installer and choose **Repair**.
- **Discord won't start:** after two failed starts, iDiscord starts without plugins. Turn off the plugin you changed last.
- **Something else:** Settings, then iDiscord, then About has **Open** for the log. [Report a problem](https://github.com/ripjoiner/iDiscord/issues/new/choose) and attach it.

## Development

- `npm test` runs the test suite.
- Themes are generated from one template: edit `tools/themes/template.css`, then run `python tools/themes/build.py`.
- Releases publish automatically when the version in `package.json` changes. Notes come from `RELEASE_NOTES.md`.
- See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[GPL-3.0](LICENSE). iDiscord isn't made by or affiliated with Discord. Modifying the Discord client is against Discord's Terms of Service; use it at your own risk.
