// Preload: updates from GitHub releases, crash recovery (safe mode), community plugin approval,
// theme import, and the allowlist for outside connections.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-upd-"));
process.env.APPDATA = path.join(tmp, "appdata");
const root = path.join(tmp, "install");
process.env.IDISCORD_TEST_ROOT = root;
fs.mkdirSync(path.join(root, "src", "plugins"), { recursive: true });
fs.mkdirSync(path.join(root, "src", "themes"), { recursive: true });
fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.1.0" }));
fs.writeFileSync(path.join(root, "src", "plugins", "old-removed.js"), "//old");
fs.writeFileSync(path.join(root, "src", "plugins", "kept.js"), "//v1");
const dataDir = path.join(process.env.APPDATA, "iDiscord");

// Fake network: Node's https module, which the preload uses (the page's fetch isn't allowed to
// reach GitHub inside Discord). served[url] is a body string or { status, headers, body }.
const served = {};
const requested = [];
const { Readable } = require("stream");
const https = require("https");
https.get = (url, opts, cb) => {
    requested.push(url);
    if (typeof opts === "function") cb = opts;
    // Page fetch must never be used from the preload.
    const entry = url in served ? served[url] : { status: 404, body: "" };
    const r = typeof entry === "string" ? { status: 200, headers: {}, body: entry } : entry;
    const res = Readable.from([Buffer.from(r.body || "")]);
    res.statusCode = r.status; res.headers = r.headers || {};
    const req = { on() { return req; }, setTimeout() { return req; }, destroy() {} };
    setImmediate(() => cb(res));
    return req;
};
global.fetch = () => { throw new Error("the preload must not use the page's fetch"); };
// GitHub's download links redirect to its file servers.
const redirect = (from, to) => { served[from] = { status: 302, headers: { location: to }, body: "" }; };
const bundle = { version: "0.2.0", files: {
    "package.json": JSON.stringify({ version: "0.2.0" }),
    "src/renderer/renderer.js": "//new renderer", "src/loader/preload.js": "//new preload", "src/plugins/kept.js": "//v2" } };
served["https://api.github.com/repos/ripjoiner/iDiscord/releases/latest"] = JSON.stringify({
    tag_name: "v0.2.0", body: "Notes", html_url: "https://github.com/ripjoiner/iDiscord/releases/tag/v0.2.0",
    assets: [{ name: "idiscord-update.json", browser_download_url: "https://github.com/ripjoiner/iDiscord/releases/download/v0.2.0/idiscord-update.json" }] });
redirect("https://github.com/ripjoiner/iDiscord/releases/download/v0.2.0/idiscord-update.json", "https://release-assets.githubusercontent.com/x/idiscord-update.json");
served["https://release-assets.githubusercontent.com/x/idiscord-update.json"] = JSON.stringify(bundle);

function loadPreload() {
    for (const k of Object.keys(require.cache)) if (k.includes(path.join("src", "loader", "preload.js"))) delete require.cache[k];
    const electron = require("electron");
    electron.__test.exposed.iDiscordNative = null;
    require("../src/loader/preload.js");
    return electron.__test.exposed.iDiscordNative;
}

(async () => {
    // ---- crash recovery: two unhealthy starts in a row -> safe mode, a healthy start clears it
    let n = loadPreload();
    assert.strictEqual(n.safeMode(), false, "first start is normal");
    n = loadPreload();
    assert.strictEqual(n.safeMode(), false, "one failed start isn't enough");
    n = loadPreload();
    assert.strictEqual(n.safeMode(), true, "two failed starts -> safe mode");
    n.markHealthy();
    n = loadPreload();
    assert.strictEqual(n.safeMode(), false, "healthy start clears it");
    n.markHealthy();

    // ---- allowlist
    await assert.rejects(n.fetchText("https://evil.example.com/x"), /doesn't connect to evil.example.com/);
    await assert.rejects(n.fetchText("https://api.github.com/repos/someone-else/x/releases"), /doesn't connect/);
    await assert.rejects(n.fetchText("http://translate.googleapis.com/translate_a/single"), /doesn't connect/, "https only");
    served["https://translate.googleapis.com/translate_a/single?q=hi"] = "[]";
    assert.strictEqual(await n.fetchText("https://translate.googleapis.com/translate_a/single?q=hi"), "[]");

    // ---- updates
    const info = await n.checkUpdate();
    assert.strictEqual(info.current, "0.1.0");
    assert.strictEqual(info.latest, "0.2.0");
    assert.strictEqual(info.available, true);
    const r = await n.installUpdate();
    assert.deepStrictEqual(r, { from: "0.1.0", to: "0.2.0" });
    assert.strictEqual(fs.readFileSync(path.join(root, "src", "plugins", "kept.js"), "utf8"), "//v2");
    assert.strictEqual(fs.existsSync(path.join(root, "src", "plugins", "old-removed.js")), false, "removed upstream -> removed here");
    assert.strictEqual(n.getVersions().idiscord, "0.2.0");
    assert.strictEqual((await n.checkUpdate()).available, false, "now up to date");
    await assert.rejects(n.installUpdate(), /latest version/);

    // GitHub's API refusing (rate limit): the website's latest-release redirect is used instead.
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.1.0" }));
    const apiUrl = "https://api.github.com/repos/ripjoiner/iDiscord/releases/latest";
    const savedApi = served[apiUrl];
    delete served[apiUrl];
    redirect("https://github.com/ripjoiner/iDiscord/releases/latest", "https://github.com/ripjoiner/iDiscord/releases/tag/v0.2.0");
    const viaSite = await n.checkUpdate();
    assert.strictEqual(viaSite.latest, "0.2.0");
    assert.strictEqual(viaSite.asset, "https://github.com/ripjoiner/iDiscord/releases/download/v0.2.0/idiscord-update.json");
    assert.deepStrictEqual(await n.installUpdate(), { from: "0.1.0", to: "0.2.0" }, "installs without the API");
    assert.ok(requested.includes("https://release-assets.githubusercontent.com/x/idiscord-update.json"), "followed GitHub's redirect to the file");
    served[apiUrl] = savedApi;

    // A bundle that tries to write outside the allowed files is refused, and nothing is written.
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.1.0" }));
    served["https://release-assets.githubusercontent.com/x/idiscord-update.json"] = JSON.stringify({
        version: "0.2.0", files: Object.assign({}, bundle.files, { "../../evil.js": "x" }) });
    await assert.rejects(n.installUpdate(), /unexpected file/);
    assert.strictEqual(fs.existsSync(path.join(tmp, "evil.js")), false);
    served["https://release-assets.githubusercontent.com/x/idiscord-update.json"] = JSON.stringify({ version: "0.2.0", files: { "package.json": "{}" } });
    await assert.rejects(n.installUpdate(), /incomplete/);

    // ---- themes you import
    const id = n.installTheme("My Theme.css", "/**\n * @name Mine\n */\nbody{}");
    assert.strictEqual(id, "My Theme");
    assert.ok(n.getThemes().some(t => t.name === "Mine" && t.user === true));
    const esc = n.installTheme("../../x.css", "a{}");
    assert.ok(!/[\\/]/.test(esc) && fs.existsSync(path.join(dataDir, "themes", esc + ".css")), "names can't leave the themes folder");
    n.removeTheme(esc);
    assert.ok(!fs.existsSync(path.join(process.env.APPDATA, "x.css")), "no path escapes");
    n.removeTheme("My Theme");
    assert.ok(!n.getThemes().some(t => t.user));

    // ---- community plugins: only run once allowed, and only the exact file allowed
    const src = "/**\n * @name Hello\n * @author someone\n * @permissions network, messages\n */\nwindow.__helloRan = true;";
    const hash = crypto.createHash("sha256").update(src).digest("hex");
    assert.throws(() => n.installPlugin("hello", src, "0".repeat(64)), /checksum/, "marketplace checksum enforced");
    const file = n.installPlugin("hello", src, hash);
    const listed = n.listCommunityPlugins();
    assert.deepStrictEqual(listed.map(p => [p.file, p.name, p.author, p.permissions, p.sha256]), [["hello.js", "Hello", "someone", ["network", "messages"], hash]]);
    const electron = require("electron");
    const ran = () => electron.__test.executed.some(c => c.includes("__helloRan"));
    electron.__test.executed.length = 0;
    loadPreload(); assert.ok(!ran(), "not allowed yet: not run");
    const settings = path.join(dataDir, "settings.json");
    fs.writeFileSync(settings, JSON.stringify({ communityPlugins: { "hello.js": { enabled: true, sha256: hash } } }));
    electron.__test.executed.length = 0;
    n = loadPreload(); n.markHealthy(); assert.ok(ran(), "allowed: runs");
    assert.ok(electron.__test.executed.some(c => c.includes('_beginCommunity("hello.js",["network","messages"])')), "loaded inside its permission scope");
    fs.appendFileSync(path.join(dataDir, "plugins", "hello.js"), "\n// changed");
    electron.__test.executed.length = 0;
    n = loadPreload(); n.markHealthy(); assert.ok(!ran(), "changed after approval: waits for approval again");
    // A plugin that needs a newer iDiscord isn't loaded.
    const future = "/**\n * @name Future\n * @idiscord >=9.0.0\n */\nwindow.__futureRan = true;";
    const fh = crypto.createHash("sha256").update(future).digest("hex");
    n.installPlugin("future", future);
    fs.writeFileSync(settings, JSON.stringify({ communityPlugins: { "future.js": { enabled: true, sha256: fh } } }));
    electron.__test.executed.length = 0;
    n = loadPreload(); n.markHealthy();
    assert.ok(!electron.__test.executed.some(c => c.includes("__futureRan")), "incompatible: not loaded");
    assert.strictEqual(n.listCommunityPlugins().find(p => p.file === "future.js").compatible, false);
    n.removePlugin("future.js");
    n.removePlugin(file);
    assert.deepStrictEqual(n.listCommunityPlugins(), []);

    // ---- reset
    n.resetData();
    assert.ok(!fs.existsSync(settings));
    console.log("updater (GitHub releases, safe mode, allowlist, themes, community plugins): OK");
})().catch(e => { console.error(e); process.exit(1); });
