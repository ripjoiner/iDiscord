// iCord Profiles, client side: the preload's Discord sign-in (local return page), its request
// limits, and the plugin syncing two people's Custom Profiles through the real server code.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const vm = require("vm");
const React = require("react");
const { start } = require("./helpers/icord-server");

const get = url => new Promise((resolve, reject) => http.get(url, res => { let b = ""; res.on("data", c => b += c); res.on("end", () => resolve({ status: res.statusCode, body: b })); }).on("error", reject));
const wait = async (fn, what) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 10)); } throw new Error("timed out waiting for " + what); };

(async () => {
    const server = await start();
    process.env.APPDATA = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-icord-"));
    process.env.IDISCORD_TEST_PROFILES_SERVER = server.url;
    process.env.IDISCORD_TEST_SIGNIN_PORT = String(53000 + Math.floor(Math.random() * 900));
    require("../src/loader/preload.js");
    const bridge = require("electron").__test.exposed.iDiscordNative.profiles;
    assert.strictEqual(bridge.available(), true);

    // ---- sign in: Discord sends the browser back to iDiscord's page on 127.0.0.1
    async function signIn(code) {
        global.__idiscordAuthorizeUrl = null;
        const pending = bridge.signIn();
        await wait(() => global.__idiscordAuthorizeUrl, "authorize url");
        const auth = new URL(global.__idiscordAuthorizeUrl);
        assert.strictEqual(auth.origin + auth.pathname, "https://discord.com/oauth2/authorize");
        assert.strictEqual(auth.searchParams.get("scope"), "identify", "only the account id");
        const back = new URL(auth.searchParams.get("redirect_uri"));
        assert.strictEqual(back.hostname, "127.0.0.1");
        // a page with the wrong state (someone else's sign-in link) is ignored
        assert.strictEqual((await get(back.href + "?code=code-bob-000000&state=wrong")).status, 404);
        const page = await get(back.href + "?code=" + code + "&state=" + auth.searchParams.get("state"));
        assert.ok(page.body.includes("Signed in"));
        return pending;
    }
    const alice = await signIn("code-alice-0000");
    assert.strictEqual(alice.id, "111111111111111111");
    assert.strictEqual(alice.username, "alice");
    console.log("  (sign in through the local return page)");

    // ---- the bridge only talks to the profiles API
    await assert.rejects(bridge.request("GET", "/../../etc"), /Not an iCord Profiles request/);
    await assert.rejects(bridge.request("PATCH", "/me"), /Not an iCord Profiles request/);
    await assert.rejects(bridge.request("GET", "/me", undefined, "Bearer junk"), /Bad sign-in token/);
    console.log("  (bridge only reaches the profiles API)");

    // ---- Alice shares her profile (as her own iDiscord would)
    const AV = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
    const avHash = require("crypto").createHash("sha256").update(AV).digest("hex");
    let r = await bridge.request("PUT", "/me", { profile: { displayName: "Alice Glass", bio: "from alice", avatar: "img:" + avHash, badges: ["staff"] }, images: { [avHash]: AV } }, alice.token);
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));

    // ---- Bob's Discord, with iDiscord + Custom Profile + iCord Profiles
    globalThis.window = globalThis;
    let stored = {};
    const logs = [];
    globalThis.iDiscordNative = { getSettings: () => stored, setSettings: o => { stored = o; return true; }, log: m => logs.push(m), getVersions: () => ({}), paths: {}, profiles: bridge };
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/plugins/custom-profile.js"), "utf8"));
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/plugins/icord-profiles.js"), "utf8"));
    const mod = window.iDiscord;

    class User { constructor(id, username) { this.id = id; this.username = username; this.globalName = null; this.avatar = "h" + id; } getAvatarURL() { return "https://cdn.discordapp.com/avatars/" + this.id + "/" + this.avatar + ".webp"; } }
    class Profile { constructor(userId) { this.userId = userId; this.bio = "real bio"; this.badges = []; } getBadges() { return [...this.badges]; } }
    const store = (name, m) => Object.assign({ getName: () => name, addChangeListener() {}, removeChangeListener() {}, emitChange() {} }, m);
    const users = { "111111111111111111": new User("111111111111111111", "alice"), "222222222222222222": new User("222222222222222222", "bob") };
    const profiles = { "111111111111111111": new Profile("111111111111111111"), "222222222222222222": new Profile("222222222222222222") };
    const UserStore = store("UserStore", { getUser: id => users[id], getCurrentUser: () => users["222222222222222222"] });
    const UserProfileStore = store("UserProfileStore", { getUserProfile: id => profiles[id] });
    const AuthenticationStore = store("AuthenticationStore", { getId: () => "222222222222222222" });
    const wreq = function () {};
    wreq.c = { 1: { exports: React }, 2: { exports: { a: UserStore, b: UserProfileStore, c: AuthenticationStore } } };
    globalThis.webpackChunkdiscord_app = []; globalThis.webpackChunkdiscord_app.push = c => { if (c[2]) c[2](wreq); return 0; };

    const setPlugin = (name, patch) => { const all = Object.assign({}, stored.plugins); all[name] = Object.assign({}, all[name], patch); mod.store.set("plugins", all); };
    setPlugin("CustomProfile", { profile: { displayName: "Bob Custom", bio: "from bob", email: "bob@secret", phone: "555" } });

    // Bob turns iCord Profiles on before signing in: nothing is shared or shown yet
    mod.plugins.setEnabled("iCordProfiles", true);
    assert.strictEqual(mod.plugins.isEnabled("CustomProfile"), true, "turns on Custom Profile, which draws the profiles");
    const plugin = mod.plugins.get("iCordProfiles");
    await plugin._st.sync(true);
    assert.strictEqual(UserStore.getUser("111111111111111111").globalName, null, "not signed in: alice not shown");

    // Bob signs in (from the settings panel)
    global.__idiscordAuthorizeUrl = null;
    const signing = plugin._st.signIn();
    await wait(() => global.__idiscordAuthorizeUrl, "authorize url");
    const a2 = new URL(global.__idiscordAuthorizeUrl);
    await get(a2.searchParams.get("redirect_uri") + "?code=code-bob-000000&state=" + a2.searchParams.get("state"));
    await signing;
    await wait(() => !plugin._st.busy, "sync");

    const aliceSeen = UserStore.getUser("111111111111111111");
    assert.strictEqual(aliceSeen.globalName, "Alice Glass", "bob sees alice's custom name");
    assert.strictEqual(aliceSeen.getAvatarURL(), AV, "and her custom avatar");
    assert.strictEqual(UserProfileStore.getUserProfile("111111111111111111").bio, "from alice");
    assert.deepStrictEqual(UserProfileStore.getUserProfile("111111111111111111").getBadges().map(b => b.id), ["staff"]);
    assert.strictEqual(UserStore.getUser("222222222222222222").globalName, "Bob Custom", "bob still sees his own");
    console.log("  (both share: bob sees alice's profile)");

    // what alice sees of bob: his profile, never his email or phone
    r = await bridge.request("GET", "/profile/222222222222222222", undefined, alice.token);
    assert.strictEqual(r.data.profile.displayName, "Bob Custom");
    assert.strictEqual(r.data.profile.email, undefined);
    assert.strictEqual(r.data.profile.phone, undefined);
    console.log("  (alice sees bob's, without email or phone)");

    // Bob edits his Custom Profile: re-shared on the next check, and only then
    const before = server.requests.filter(x => x.startsWith("PUT")).length;
    await plugin._st.sync(false);
    assert.strictEqual(server.requests.filter(x => x.startsWith("PUT")).length, before, "no re-upload when nothing changed");
    setPlugin("CustomProfile", { profile: { displayName: "Bob v2" } });
    await plugin._st.sync(false);
    assert.strictEqual((await bridge.request("GET", "/profile/222222222222222222", undefined, alice.token)).data.profile.displayName, "Bob v2");
    console.log("  (edits are re-shared)");

    // Alice turns it off: bob stops seeing her
    await bridge.request("DELETE", "/me", undefined, alice.token);
    await plugin._st.sync(true);
    assert.strictEqual(UserStore.getUser("111111111111111111"), users["111111111111111111"], "alice back to her real profile");
    console.log("  (one turns it off: the other stops seeing them)");

    // Bob turns it off: his profile is deleted from the server
    await bridge.request("PUT", "/me", { profile: { displayName: "Alice again" } }, alice.token);
    mod.plugins.setEnabled("iCordProfiles", false);
    await wait(() => server.requests.some(x => x === "DELETE /me" ) && server.requests.filter(x => x === "DELETE /me").length >= 2, "delete");
    await new Promise(r => setTimeout(r, 50));
    assert.strictEqual((await bridge.request("GET", "/profile/222222222222222222", undefined, alice.token)).status, 404, "bob's profile is gone");
    assert.strictEqual(mod.plugins.isEnabled("CustomProfile"), true, "bob has his own Custom Profile, so it stays on");
    console.log("  (turning it off deletes your profile)");

    server.close();
    console.log("OK icord-profiles");
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
