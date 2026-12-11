# iCord Profiles server

Stores the Custom Profile of everyone who turns on **iCord Profiles** and only hands profiles to people who have it on themselves. Runs on Cloudflare Workers with a D1 database (both free).

## What it keeps

- Your Discord account id and your Custom Profile (everything except email and phone), plus your avatar and banner images.
- Nothing else. Signing in uses Discord's `identify` permission only to learn your account id; Discord's token is handed back right after.
- Turning iCord Profiles off (or signing out) deletes your profile and images.

## Setting it up (once)

1. **Cloudflare:** make a free account at dash.cloudflare.com. Open **Workers & Pages** once so it gives you a `workers.dev` subdomain.
2. **Cloudflare API token:** My Profile > API Tokens > Create Token > "Edit Cloudflare Workers" template, then add the permission **Account > D1 > Edit**. Copy the token. Copy your **Account ID** from the Workers & Pages page.
3. **Discord app:** discord.com/developers/applications > New Application (name it "iCord Profiles"). Under **OAuth2**, add the redirect `http://127.0.0.1:53134/callback`, then copy the **Client ID** and **Client Secret**.
4. **GitHub secrets:** in this repo, Settings > Secrets and variables > Actions, add `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`.
5. **Deploy:** Actions > **Profiles server** > Run workflow. The run's summary shows the server address; put it in `PROFILES_SERVER` in `src/loader/preload.js`.

## API

| | |
|---|---|
| `GET /config` | Discord client id and the sign-in return address |
| `POST /auth/token` `{ code }` | Discord sign-in code -> iDiscord token (180 days) |
| `GET/PUT/DELETE /me` | Your sharing state / share your profile / stop sharing |
| `GET /members` | Who shares (only if you share) |
| `GET /profile/:id` | Someone's profile (only if you share) |
| `GET /image/:id/:sha256` | One of their images (only if you share) |
