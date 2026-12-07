# Security

## Reporting a vulnerability

Please don't open a public issue for security problems. Use GitHub's private reporting instead: **Security, then Report a vulnerability** on [the repository](https://github.com/ripjoiner/iDiscord/security/advisories/new). You'll get a reply as soon as possible, and a fix will be released through the in-app updater.

## How iDiscord protects you

- **No credentials.** iDiscord never reads, stores or sends your Discord token or password.
- **Local settings.** Everything iDiscord stores is in `%APPDATA%\iDiscord` on your PC.
- **Few connections.** iDiscord itself only connects to this GitHub repository (updates and the Marketplace) and to Google Translate when you use Translate. The list is enforced in code (`src/loader/preload.js`).
- **Safe updates.** Updates come from this repository's releases, can only replace iDiscord's own files, and are written all at once so a failure can't leave a half-installed version.
- **Community plugins.** Nothing runs until you allow it, approval is tied to the file's checksum, Marketplace downloads are checked against the registry's checksum, and community plugins can't patch Discord's code. Permissions describe what a plugin intends; they are not a sandbox, so only allow plugins you trust.
