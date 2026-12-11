// iCord Profiles server: sign-in, tokens, "both must share" rule, images, limits.
// Runs the real Worker code against a real SQLite database shaped like Cloudflare D1.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

function fakeD1() {
    const db = new DatabaseSync(":memory:");
    db.exec(fs.readFileSync(path.join(__dirname, "../server/icord-profiles/schema.sql"), "utf8"));
    const stmt = (sql, args) => ({
        bind: (...a) => stmt(sql, a),
        first: async () => db.prepare(sql).get(...(args || [])) || null,
        all: async () => ({ results: db.prepare(sql).all(...(args || [])) }),
        run: async () => db.prepare(sql).run(...(args || [])),
        _run: () => db.prepare(sql).run(...(args || []))
    });
    return {
        db,
        prepare: sql => stmt(sql),
        batch: async list => { db.exec("BEGIN"); try { list.forEach(s => s._run()); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } }
    };
}

// Discord's OAuth endpoints: codes map to accounts.
const ACCOUNTS = { "code-alice-0000": { id: "111111111111111111", username: "alice" }, "code-bob-000000": { id: "222222222222222222", username: "bob" }, "code-carol-0000": { id: "333333333333333333", username: "carol" } };
const discordCalls = [];
globalThis.fetch = async (url, init) => {
    discordCalls.push(String(url));
    if (url.endsWith("/oauth2/token")) {
        const form = new URLSearchParams(String(init.body));
        assert.strictEqual(form.get("redirect_uri"), "http://127.0.0.1:53134/callback");
        assert.strictEqual(form.get("client_secret"), "secret");
        const acc = ACCOUNTS[form.get("code")];
        return acc ? new Response(JSON.stringify({ access_token: "at-" + acc.id })) : new Response("{}", { status: 400 });
    }
    if (url.endsWith("/users/@me")) {
        const id = String(init.headers.authorization).replace("Bearer at-", "");
        return new Response(JSON.stringify(Object.values(ACCOUNTS).find(a => a.id === id)));
    }
    if (url.endsWith("/oauth2/token/revoke")) return new Response("{}");
    throw new Error("unexpected fetch " + url);
};

(async () => {
    const worker = (await import(path.join(__dirname, "../server/icord-profiles/src/worker.js"))).default;
    const env = { DB: fakeD1(), DISCORD_CLIENT_ID: "123", DISCORD_CLIENT_SECRET: "secret" };
    const call = async (method, p, body, token) => {
        const res = await worker.fetch(new Request("https://icord.example" + p, {
            method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
            headers: token ? { authorization: "Bearer " + token } : {}
        }), env);
        return { status: res.status, body: await res.json().catch(() => null) };
    };
    const signIn = async code => (await call("POST", "/auth/token", { code })).body;

    // config + sign in
    assert.deepStrictEqual((await call("GET", "/config")).body, { clientId: "123", redirectUri: "http://127.0.0.1:53134/callback", scope: "identify" });
    const alice = await signIn("code-alice-0000"), bob = await signIn("code-bob-000000"), carol = await signIn("code-carol-0000");
    assert.strictEqual(alice.id, "111111111111111111");
    assert.ok(/^v1\.111111111111111111\.\d+\.[A-Za-z0-9_-]{43}$/.test(alice.token));
    assert.ok(discordCalls.some(u => u.endsWith("/revoke")), "Discord's token is handed back");
    assert.strictEqual((await call("POST", "/auth/token", { code: "code-nobody-000" })).status, 401);
    console.log("  (sign in with Discord)");

    // tokens
    assert.strictEqual((await call("GET", "/me")).status, 401, "no token");
    const forged = alice.token.replace("111111111111111111", "222222222222222222");
    assert.strictEqual((await call("GET", "/me", undefined, forged)).status, 401, "can't swap the id in a token");
    const [v, id, , sig] = alice.token.split(".");
    assert.strictEqual((await call("GET", "/me", undefined, [v, id, "1", sig].join("."))).status, 401, "can't change the expiry");
    assert.deepStrictEqual((await call("GET", "/me", undefined, alice.token)).body, { id: "111111111111111111", sharing: false, updated: null });
    console.log("  (tokens can't be forged)");

    // only alice shares: she can't see anyone, bob can't see her
    const AV = "data:image/png;base64,iVBORw0KGgo=";
    const avHash = crypto.createHash("sha256").update(AV).digest("hex");
    let r = await call("PUT", "/me", { profile: { displayName: "Alice!", bio: "hi", avatar: "img:" + avHash, email: "a@x.com", phone: "1", badges: ["staff"], evil: 1 }, images: { [avHash]: AV } }, alice.token);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.deepStrictEqual((await call("GET", "/members", undefined, alice.token)).body, { members: [] });
    assert.strictEqual((await call("GET", "/profile/111111111111111111", undefined, bob.token)).status, 403, "bob doesn't share, so he can't see alice");
    assert.strictEqual((await call("GET", "/members", undefined, bob.token)).status, 403);
    assert.strictEqual((await call("GET", "/image/111111111111111111/" + avHash, undefined, bob.token)).status, 403);
    console.log("  (only one shares: nobody sees anything)");

    // bob turns it on: they see each other, carol still sees nothing
    assert.strictEqual((await call("PUT", "/me", { profile: { displayName: "Bob" } }, bob.token)).status, 200);
    r = await call("GET", "/members", undefined, bob.token);
    assert.deepStrictEqual(r.body.members.map(m => m.id), ["111111111111111111"]);
    r = await call("GET", "/profile/111111111111111111", undefined, bob.token);
    assert.strictEqual(r.body.profile.displayName, "Alice!");
    assert.strictEqual(r.body.profile.avatar, "img:" + avHash);
    assert.strictEqual(r.body.profile.email, undefined, "email never stored");
    assert.strictEqual(r.body.profile.phone, undefined, "phone never stored");
    assert.strictEqual(r.body.profile.evil, undefined, "unknown fields dropped");
    assert.deepStrictEqual(r.body.profile.badges, ["staff"]);
    assert.strictEqual((await call("GET", "/image/111111111111111111/" + avHash, undefined, bob.token)).body.data, AV);
    assert.strictEqual((await call("GET", "/profile/222222222222222222", undefined, alice.token)).body.profile.displayName, "Bob");
    assert.strictEqual((await call("GET", "/profile/111111111111111111", undefined, carol.token)).status, 403);
    console.log("  (both share: they see each other; others don't)");

    // images: checksum, type, reuse, cleanup
    const BAD = "data:image/png;base64,AAAA";
    r = await call("PUT", "/me", { profile: { avatar: "img:" + avHash.replace(/^./, "0") }, images: { [avHash.replace(/^./, "0")]: BAD } }, alice.token);
    assert.strictEqual(r.status, 400, "image must match its checksum");
    const SVG = 'data:image/svg+xml;base64,PHN2Zz4=';
    const svgHash = crypto.createHash("sha256").update(SVG).digest("hex");
    assert.strictEqual((await call("PUT", "/me", { profile: { avatar: "img:" + svgHash }, images: { [svgHash]: SVG } }, alice.token)).status, 400, "only plain image types");
    assert.strictEqual((await call("PUT", "/me", { profile: { avatar: "img:" + avHash, bio: "again" } }, alice.token)).status, 200, "an image already uploaded isn't sent again");
    assert.strictEqual((await call("PUT", "/me", { profile: { bio: "no avatar" } }, alice.token)).status, 200);
    assert.strictEqual(env.DB.db.prepare("SELECT COUNT(*) AS n FROM images").get().n, 0, "unused images are deleted");
    assert.strictEqual((await call("PUT", "/me", "x".repeat(4300000), alice.token)).status, 413);
    console.log("  (images checked, reused and cleaned up)");

    // alice turns it off: everything of hers is gone, and she can't read bob any more
    assert.strictEqual((await call("DELETE", "/me", undefined, alice.token)).status, 200);
    assert.strictEqual((await call("GET", "/profile/111111111111111111", undefined, bob.token)).status, 404);
    assert.deepStrictEqual((await call("GET", "/members", undefined, bob.token)).body, { members: [] });
    assert.strictEqual((await call("GET", "/profile/222222222222222222", undefined, alice.token)).status, 403);
    console.log("  (turning it off deletes your profile and hides everyone else's)");
    console.log("OK icord-server");
})().catch(e => { console.error(e); process.exit(1); });
