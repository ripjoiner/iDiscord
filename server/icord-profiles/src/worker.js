// iCord Profiles server (Cloudflare Worker + D1).
//
// Stores the Custom Profile of each iDiscord user who turned on iCord Profiles, and hands
// profiles out only to people who have it on themselves:
//   - Everyone signs in with Discord once (OAuth "identify" scope: only the account id).
//   - Turning sharing on uploads your profile; turning it off deletes it, images included.
//   - Reading anyone's profile (or the list of who shares) needs your own profile to be stored.
//     So if only one of two people has it on, neither sees the other's.

const REDIRECT_URI = "http://127.0.0.1:53134/callback"; // iDiscord's local sign-in page (see src/loader/preload.js)
const DISCORD_API = "https://discord.com/api/v10";
const TOKEN_DAYS = 180;
const UA = "DiscordBot (https://github.com/ripjoiner/iDiscord, 1.0) iCordProfiles";
const MAX_IMAGE = 1900000;          // characters of a data: URL (D1 rows are capped at 2 MB)
const MAX_BODY = 4200000;
const ID = /^\d{15,21}$/;
const HASH = /^[0-9a-f]{64}$/;
const IMAGE_URL = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export default {
    async fetch(request, env) {
        try {
            return await route(request, env);
        } catch (err) {
            if (err instanceof Answer) return json(err.body, err.status);
            console.log("error: " + (err && err.stack || err));
            return json({ error: "Something went wrong on the server." }, 500);
        }
    }
};

class Answer {
    constructor(status, error) { this.status = status; this.body = { error }; }
}
const fail = (status, error) => { throw new Answer(status, error); };

function json(body, status) {
    return new Response(JSON.stringify(body), {
        status: status || 200,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
    });
}

async function route(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method;

    if (method === "GET" && path === "/") return new Response("iCord Profiles server\n", { headers: { "content-type": "text/plain" } });
    if (method === "GET" && path === "/config") {
        if (!env.DISCORD_CLIENT_ID) fail(503, "The server isn't set up yet (no Discord app).");
        return json({ clientId: env.DISCORD_CLIENT_ID, redirectUri: REDIRECT_URI, scope: "identify" });
    }
    if (method === "POST" && path === "/auth/token") return signIn(request, env);

    const me = await authenticate(request, env);

    if (path === "/me") {
        if (method === "GET") {
            const row = await env.DB.prepare("SELECT updated FROM profiles WHERE id = ?").bind(me).first();
            return json({ id: me, sharing: !!row, updated: row ? row.updated : null });
        }
        if (method === "PUT") return saveProfile(request, env, me);
        if (method === "DELETE") {
            await env.DB.batch([
                env.DB.prepare("DELETE FROM profiles WHERE id = ?").bind(me),
                env.DB.prepare("DELETE FROM images WHERE owner = ?").bind(me)
            ]);
            return json({ ok: true, sharing: false });
        }
    }

    // Everything below is other people's data: only for people who share their own profile.
    const mine = await env.DB.prepare("SELECT 1 AS ok FROM profiles WHERE id = ?").bind(me).first();
    if (!mine) fail(403, "Turn on iCord Profiles to see other people's profiles.");

    if (method === "GET" && path === "/members") {
        const { results } = await env.DB.prepare("SELECT id, updated FROM profiles WHERE id != ? ORDER BY updated DESC LIMIT 5000").bind(me).all();
        return json({ members: results.map(r => ({ id: r.id, updated: r.updated })) });
    }
    let m = /^\/profile\/(\d{15,21})$/.exec(path);
    if (method === "GET" && m) {
        const row = await env.DB.prepare("SELECT updated, data FROM profiles WHERE id = ?").bind(m[1]).first();
        if (!row) fail(404, "That person doesn't share their profile.");
        return json({ id: m[1], updated: row.updated, profile: JSON.parse(row.data) });
    }
    m = /^\/image\/(\d{15,21})\/([0-9a-f]{64})$/.exec(path);
    if (method === "GET" && m) {
        const shared = await env.DB.prepare("SELECT 1 AS ok FROM profiles WHERE id = ?").bind(m[1]).first();
        const row = shared && await env.DB.prepare("SELECT data FROM images WHERE owner = ? AND hash = ?").bind(m[1], m[2]).first();
        if (!row) fail(404, "Image not found.");
        return json({ data: row.data });
    }
    fail(404, "Not found.");
}

// ---- Sign in: iDiscord sends the code Discord gave its local sign-in page --------------------
async function signIn(request, env) {
    if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) fail(503, "The server isn't set up yet (no Discord app).");
    const body = await readJson(request, 4096);
    const code = typeof body.code === "string" ? body.code : "";
    if (!/^[A-Za-z0-9_-]{10,100}$/.test(code)) fail(400, "Bad sign-in code.");

    const form = new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI
    });
    if (typeof body.verifier === "string" && /^[A-Za-z0-9_-]{43,128}$/.test(body.verifier)) form.set("code_verifier", body.verifier);
    const tokenRes = await fetch(DISCORD_API + "/oauth2/token", { method: "POST", body: form, headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA } });
    if (!tokenRes.ok) {
        // Say why (Discord's error code only, e.g. invalid_client); never the secret.
        const text = await tokenRes.text().catch(() => "");
        let why = "";
        try { const e = JSON.parse(text); why = [e.error, e.error_description].filter(Boolean).join(": "); } catch (_) { why = text.slice(0, 120).replace(/<[^>]*>/g, " ").trim(); }
        console.log("token exchange failed: " + tokenRes.status + " " + why);
        fail(401, "Discord didn't accept the sign-in (" + tokenRes.status + (why ? ", " + why : "") + ").");
    }
    const grant = await tokenRes.json();
    const userRes = await fetch(DISCORD_API + "/users/@me", { headers: { authorization: "Bearer " + grant.access_token, "user-agent": UA } });
    if (!userRes.ok) fail(401, "Couldn't read your Discord account. Try again.");
    const user = await userRes.json();
    if (!ID.test(String(user.id || ""))) fail(401, "Couldn't read your Discord account. Try again.");
    // We only needed the id: hand Discord's token back right away.
    try {
        await fetch(DISCORD_API + "/oauth2/token/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA },
            body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, token: grant.access_token }) });
    } catch (_) {}

    const expires = Math.floor(Date.now() / 1000) + TOKEN_DAYS * 86400;
    const token = await makeToken(env, user.id, expires);
    return json({ token, id: user.id, username: user.username || "", expires });
}

// ---- Tokens: "v1.<id>.<expires>.<signature>", signed with a key kept in the database ----------
async function signingKey(env) {
    let row = await env.DB.prepare("SELECT value FROM config WHERE key = 'token_key'").first();
    if (!row) {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        await env.DB.prepare("INSERT OR IGNORE INTO config (key, value) VALUES ('token_key', ?)").bind(hex(bytes)).run();
        row = await env.DB.prepare("SELECT value FROM config WHERE key = 'token_key'").first();
    }
    return crypto.subtle.importKey("raw", new TextEncoder().encode(row.value), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function makeToken(env, id, expires) {
    const payload = "v1." + id + "." + expires;
    const sig = await crypto.subtle.sign("HMAC", await signingKey(env), new TextEncoder().encode(payload));
    return payload + "." + b64url(new Uint8Array(sig));
}
async function authenticate(request, env) {
    const m = /^Bearer (v1\.(\d{15,21})\.(\d{1,12}))\.([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") || "");
    if (!m) fail(401, "Sign in to iCord Profiles first.");
    if (Number(m[3]) < Date.now() / 1000) fail(401, "Your iCord Profiles sign-in expired. Sign in again.");
    const ok = await crypto.subtle.verify("HMAC", await signingKey(env), fromB64url(m[4]), new TextEncoder().encode(m[1]));
    if (!ok) fail(401, "Sign in to iCord Profiles again.");
    return m[2];
}

// ---- Saving your profile ---------------------------------------------------------------------
async function saveProfile(request, env, me) {
    const body = await readJson(request, MAX_BODY);
    const images = body.images && typeof body.images === "object" ? body.images : {};
    const profile = cleanProfile(body.profile);

    const refs = [profile.avatar, profile.banner].filter(Boolean).map(r => r.slice(4));
    const have = new Set();
    if (refs.length) {
        const { results } = await env.DB.prepare("SELECT hash FROM images WHERE owner = ? AND hash IN (" + refs.map(() => "?").join(",") + ")").bind(me, ...refs).all();
        results.forEach(r => have.add(r.hash));
    }
    const writes = [];
    for (const hash of refs) {
        if (have.has(hash)) continue;
        const data = images[hash];
        if (typeof data !== "string") fail(400, "An image is missing from the upload.");
        if (data.length > MAX_IMAGE) fail(413, "An image is too large (the limit is about 1.4 MB).");
        if (!IMAGE_URL.test(data)) fail(400, "An image isn't a PNG, JPEG, GIF or WebP.");
        if (await sha256(data) !== hash) fail(400, "An image doesn't match its checksum.");
        writes.push(env.DB.prepare("INSERT OR REPLACE INTO images (owner, hash, data) VALUES (?, ?, ?)").bind(me, hash, data));
        have.add(hash);
    }
    const updated = Date.now();
    writes.push(env.DB.prepare("INSERT OR REPLACE INTO profiles (id, updated, data) VALUES (?, ?, ?)").bind(me, updated, JSON.stringify(profile)));
    // Images you no longer use.
    writes.push(refs.length
        ? env.DB.prepare("DELETE FROM images WHERE owner = ? AND hash NOT IN (" + refs.map(() => "?").join(",") + ")").bind(me, ...refs)
        : env.DB.prepare("DELETE FROM images WHERE owner = ?").bind(me));
    await env.DB.batch(writes);
    return json({ ok: true, sharing: true, updated });
}

// Only the Custom Profile fields, with sensible limits. Email and phone are never kept.
function cleanProfile(p) {
    p = p && typeof p === "object" && !Array.isArray(p) ? p : {};
    const str = (v, max) => typeof v === "string" ? v.slice(0, max) : "";
    const optStr = (v, max) => typeof v === "string" && v ? v.slice(0, max) : null;
    const list = (v, n, max) => Array.isArray(v) ? v.filter(x => typeof x === "string").slice(0, n).map(x => x.slice(0, max)) : [];
    const ref = v => typeof v === "string" && /^img:[0-9a-f]{64}$/.test(v) ? v : "";
    const color = v => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : "";
    const out = {
        username: str(p.username, 32), displayName: str(p.displayName, 32),
        avatar: ref(p.avatar), banner: ref(p.banner),
        simulateNitro: p.simulateNitro === true,
        bio: str(p.bio, 400), pronouns: str(p.pronouns, 40),
        color1: color(p.color1), color2: color(p.color2),
        createdAt: typeof p.createdAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.createdAt) ? p.createdAt : "",
        badges: list(p.badges, 30, 60), special: list(p.special, 10, 60),
        nitroBadge: optStr(p.nitroBadge, 60), boostBadge: optStr(p.boostBadge, 60),
        decoration: null, profileEffectId: optStr(p.profileEffectId, 30),
        frameSku: optStr(p.frameSku, 30), nameplateSku: optStr(p.nameplateSku, 30),
        displayNameStyles: null
    };
    if (p.decoration && typeof p.decoration === "object" && typeof p.decoration.asset === "string") {
        out.decoration = { asset: p.decoration.asset.slice(0, 120), skuId: str(p.decoration.skuId, 30) };
    }
    const st = p.displayNameStyles;
    if (st && typeof st === "object") {
        const num = v => typeof v === "number" && isFinite(v) ? v : null;
        out.displayNameStyles = { fontId: num(st.fontId), effectId: num(st.effectId),
            colors: Array.isArray(st.colors) ? st.colors.filter(c => typeof c === "number" && isFinite(c)).slice(0, 4) : [] };
    }
    return out;
}

// ---- Helpers ---------------------------------------------------------------------------------
async function readJson(request, max) {
    const text = await request.text();
    if (text.length > max) fail(413, "That upload is too large.");
    try {
        const v = JSON.parse(text);
        if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch (_) {}
    fail(400, "Bad request.");
}
async function sha256(text) { return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))); }
function hex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(""); }
function b64url(bytes) { let s = ""; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
function fromB64url(s) { const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)); return Uint8Array.from(bin, c => c.charCodeAt(0)); }
