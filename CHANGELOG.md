# Changelog

## 0.9.12
- The account panel and the message box now end on the same line, with the same small gap under each, on every page. Before, the message box sat almost on the window's bottom edge while the panel floated higher.
- In a normal window, the notch is a thin pill under the menu bar while it has nothing to show, instead of a black patch in the chat header. It grows when someone types, messages you, or something's live, and on hover.

## 0.9.11
- Menu bar: macOS window buttons on the left (red close, yellow minimize, green zoom), with the symbols centered and shown while the pointer is over them. Discord's own buttons are hidden; the new ones press them. On a Mac, the system's own buttons are kept.

## 0.9.10
- Menu bar: the Servers menu is replaced by pinned servers. Right-click a server and choose Pin to menu bar; it shows as a small icon in the menu bar (click to open, red dot for mentions). Right-click a pinned icon to unpin it. Up to 10.

## 0.9.9
- Mac menu bar: Discord's title bar works like the macOS menu bar. The iDiscord logo menu (settings, updates, Appearance, Plugins, restart, quit), Discord, Home, Friends (recent DMs), Servers (all your servers), View (zoom, full screen, notch) and Window menus; search, inbox, help and a clock on the right. Frosted glass that follows light and dark themes. Turn it off in Appearance > Mac menu bar.

## 0.9.8
- The account panel (name, mute, deafen, settings) lines up with the message box again. It's lowered by shrinking the space under it, so there's no dark patch in the corner this time.
- In a normal window the notch now hangs just below Discord's title bar, so the bar stays free to drag.

## 0.9.7
- Full screen is no longer forced: Discord opens as a normal window unless you turn on Appearance > Open in full screen. F11 still switches.
- The notch now shows in a normal window too, sitting in Discord's title bar at the bar's height; the title it covers is hidden.

## 0.9.6
- Mac launcher: works with Discord's newer Mac app, where /Applications/Discord.app is only a launcher and the real app is in ~/Library/Application Support/discord. It picks the newest version, and says so when macOS blocks access instead of showing Discord as installed.
- Launcher says Mac instead of PC on a Mac.

## 0.9.5
- iDiscord Badges checks the badge list every time Discord starts (and every hour after), so new badges show up after a restart.

## 0.9.4
- iDiscord Badges: official badges on people's profiles, seen by everyone using iDiscord. The first two are iDeveloper and iDonator, in clear glass. Who has which badge is the list in badges/badges.json, checked about once an hour.
- Removed Custom Badges.

## 0.9.3
- iCord Profiles (Plugins > Profile): show your Custom Profile to other iDiscord users. It's mutual: you see someone's profile only while you both have it on. Sign in with Discord once (account id only). Email and phone are never shared, and turning it off deletes your profile from the server.

## 0.9.2
- The Mac launcher's build is fixed, so iDiscord-Launcher-mac.dmg is attached to the release.

## 0.9.1
- iDiscord Launcher for Mac (iDiscord-Launcher-mac.dmg), for Intel and Apple silicon. It finds Discord, Discord PTB and Discord Canary in Applications and installs, updates and uninstalls iDiscord the same way as on Windows.

## 0.9.0
- Live Activities in the notch: voice calls (timer, who's in the call with speaking rings, mute, deafen, share screen, leave), streams you're watching or giving, file uploads with progress, and your Spotify song with a progress bar. Click the notch for a Now tab next to Friends and Servers; with several things live at once, dots switch between them.

## 0.8.5
- Reverted: the account panel is back where it was before 0.7.1, which removes the dark corner under it.
- Removed the layer inspector from the About page.

## 0.8.4
- Developer mode: the About page shows what paints the bottom-left corner, the area under the account panel and the channel list, to track down colour problems.

## 0.8.3
- Smoother startup. iDiscord finds Discord's data stores with one index built as Discord loads, instead of scanning all of Discord's code for each one, which used to stall the page while Discord was drawing.
- iDiscord's own extras (the notch, liquid glass lenses, panel alignment) wait until Discord has finished drawing.
- The startup screen shows "Getting things ready" until Discord is fully drawn, then "Press Space to continue", so you unlock into a finished Discord. With the startup screen off, Discord fades in once it's drawn instead of appearing in pieces.

## 0.8.2
- Fixed: the launcher saw every Discord as not installed and couldn't install. It now reads Discord's files correctly.

## 0.8.1
- iDiscord Launcher: a Windows app to install, update, repair and uninstall iDiscord on Discord, Discord PTB and Discord Canary. Download iDiscord-Launcher.exe from the release.

## 0.8.0
- Startup screen: each time Discord opens, a Mac-style lock screen with a large clock over your wallpaper, a hello written out in twenty languages, and your account. Press Space, Enter or click to unlock into Discord. Turn it off or preview it in Appearance > Startup.

## 0.7.1
- The account panel lines up with the bottom of the message box again, like in Discord.

## 0.7.0
- The notch: a MacBook-style notch at the top of the screen in full screen. It shows who's typing to you and your unread DMs, and pops out with new direct messages. Click it for quick DMs with a reply box, or switch to Servers to jump to a server.
- The dock is gone, and your servers are back in Discord's own column on the left.
- In full screen, the title bar slides down from the top edge either side of the notch.

## 0.6.0
- The dock hides and shows itself, like the Mac's "Automatically hide and show the Dock". It rests below the bottom edge, so the message box stays where Discord puts it; move the pointer to the bottom of the screen to bring it up. A mention pops it up for a moment and bounces the server.
- Turn it off in Appearance > Dock to keep the dock always visible.

## 0.5.10
- Fixed: a dark band behind the dock on pages like Friends. The dock no longer reserves a strip; it floats over each page, message boxes move up so it never covers them, and lists get room at their end.

## 0.5.9
- Full screen: the space Discord kept for its hidden title bar is given back to the app.

## 0.5.8
- Finds Discord's title bar in more layouts for full screen. Developer mode shows full screen details on the About page.

## 0.5.7
- Fixed: the title bar didn't hide in full screen when Discord's zoom level wasn't 100%. iDiscord now asks Discord's window directly.
- Release notes show headings and bullet lists properly.

## 0.5.6
- In full screen, Discord's title bar hides like a Mac app's and slides down when you move the pointer to the top edge.

## 0.5.5
- Fixed: Discord still didn't open in full screen. Discord turns full screen off for its window and restores its saved size while starting; iDiscord now allows full screen and re-applies it if Discord undoes it.

## 0.5.4
- The dock floats over the bottom of the chat pane, like the Mac dock over a window, with the pane's own themed background behind it. No more dark strip.
- The dock is centred over the chat, so it never covers the channel list.
- Full screen now applies however Discord opens its window.
- The dock shows Discord's own logo as soon as Discord draws it.

## 0.5.3
- The dock's strip now shows your theme behind it (Liquid Glass wallpapers, Discord colour themes, light or dark mode) instead of black.

## 0.5.2
- Fixed: the dock still appeared at the top of the window. Discord rewrites the page's root style, which erased the dock's sizes; they now live in iDiscord's own stylesheet.

## 0.5.1
- Discord opens in full screen. Press F11 to switch, or turn it off in Appearance > Window.
- The dock sits at the bottom of the window with its own space, instead of in the title bar.
- Tooltips are readable again over busy content.

## 0.5.0
- Dock: Discord and your servers sit in a macOS-style dock along the bottom, replacing the server column. Icons magnify under the pointer, names appear above them, a dot marks the server you're in and servers with unread messages, and a red badge counts mentions.
- Servers bounce when you open them, and bounce once when a server mentions you, using the Mac dock's own bounce curve.
- Server folders become stacks that open into a grid, like folders in the Mac dock.
- Icons shrink to fit when you're in a lot of servers. Settings in Appearance > Dock.

## 0.4.1
- Liquid glass is much clearer: far less blur and a lighter tint, so you can see what's behind it.
- Removed the fixed highlight bar along the top edge; light now glints only at the corners.

## 0.4.0
- Real liquid glass. Menus, popouts, tooltips, the account panel and the sidebar are now lenses with a curved edge: what's behind them bends inward at the rim, splits slightly into colour, and the edge catches light from above. The centre stays clear, with only a light blur.
- Each lens is built to the exact size and corner radius of its surface and runs on the GPU. Quality level only; Balanced and Light are unchanged.

## 0.3.1
- Restart Discord button after an update.
- Release notes in the Updates section show as a clean list.

## 0.3.0
- Live-event plugins (Message Logger, Ghost Ping Alerts, Keyword Alerts, Mention Log, friend, voice and reaction alerts, Custom Rich Presence) now connect to Discord's event system.
- The automatic performance level measures only while Discord is idle and uses the median of three samples.
- Redesigned Plugins page header and About page; open your iDiscord folder and log in one click.
- Licensed under GPL-3.0. Added CONTRIBUTING, SECURITY and issue forms.

## 0.2.4
- Updates, the Marketplace, Translate and image downloads work inside Discord (they go through Node's network module instead of the page's fetch, which Discord blocks).

## 0.2.3
- Installs as `app.asar`, which Discord's newest builds require, and follows Discord's own updates automatically.
- The installer upgrades older installs, and Uninstall restores Discord exactly.

## 0.2.2
- First version of following Discord's updates.

## 0.2.1
- Update checks fall back to GitHub's website when its API limits requests.

## 0.2.0
- One-click updates from GitHub releases, safe mode, settings import and export, theme import and export.
- Community plugins and a Marketplace with checksums, approvals and permissions; developer guide.
- View Icons, Character Counter, QuickCSS, Translate, Custom Rich Presence, Copy Raw Message, Bookmarks, Message Reminders, Confirm Before Sending.
- iDiscord Installer.cmd.

## 0.1.0
- Liquid Glass, Midnight Glass and Daylight Glass themes; about 190 plugins; performance dashboard and levels.
