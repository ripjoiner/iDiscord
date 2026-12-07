// Custom Badges: profile hook, only-on-your-profile, editor rendering, and the image downloader.
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

(async () => {
    // ---- preload: image downloader (real HTTP against a local server)
    process.env.APPDATA = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-badges-"));
    delete process.env.DISCORD_PRELOAD;
    require("../src/loader/preload.js");
    const native = require("electron").__test.exposed.iDiscordNative;
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const server = http.createServer((req, res) => {
        if (req.url === "/icon.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(png); }
        else if (req.url === "/page") { res.writeHead(200, { "content-type": "text/html" }); res.end("<html>"); }
        else if (req.url === "/huge") { res.writeHead(200, { "content-type": "image/png", "content-length": String(5 * 1024 * 1024) }); res.end(); }
        else { res.writeHead(404); res.end(); }
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const base = "http://127.0.0.1:" + server.address().port;
    const data = await native.fetchImage(base + "/icon.png");
    assert.strictEqual(data, "data:image/png;base64," + png.toString("base64"), "image comes back as a data URL");
    const rejects = async (url, re) => { await assert.rejects(native.fetchImage(url), re); };
    await rejects(base + "/page", /isn't an image/);
    await rejects(base + "/missing", /answered 404/);
    await rejects(base + "/huge", /over 2 MB/);
    await rejects("file:///etc/passwd", /Only http and https/);
    await rejects("not a url", /valid link/);
    server.close();

    // ---- renderer + plugin
    globalThis.window = globalThis;
    const logs = [];
    let stored = {};
    globalThis.iDiscordNative = Object.assign({}, native, { getSettings: () => stored, setSettings: o => { stored = o; return true; }, log: m => logs.push(m) });
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/plugins/custom-badges.js"), "utf8"));
    const mod = window.iDiscord;
    assert.deepStrictEqual(mod.plugins.list(), ["CustomBadges"]);
    assert.strictEqual(mod.plugins.isEnabled("CustomBadges"), false, "off until you turn it on");

    const auth = { getName: () => "AuthenticationStore", addChangeListener() {}, removeChangeListener() {}, getId: () => "me" };
    // Profile model shaped like Discord's (getLegacyUsername + getBadges(){...return[...]})
    const modules = {
        1: eval(`(function(e,t,n){class P{constructor(u){this.userId=u;this.badges=[{id:"staff",description:"Discord Staff"}]}getLegacyUsername(){return null}getBadges(){var x=this.badges;return[...x]}}t.P=P})`),
        2: function (e) { e.exports = { Z: auth }; },
        // Discord's badge directory store
        4: eval(`(function(e,t,n){class S{constructor(){this.m={seed:{badge_id:"seed",name:"Seed"}}}getBadgeById(e,t){return this.m[e]}}S.displayName="BadgeDirectoryStore";t.store=new S})`),
        // badge browser list: useMemo(()=>null!=n?X.Y.getBadges(n):[],[n]) + its close event name
        5: eval(`(function(e,t,n){var o={Z:{getBadges:function(u){return[{badge_id:"seed"}]}}};t.closed="badge_directory_closed";var useMemo=function(f,d){return f()};t.list=function(n){return useMemo(()=>null!=n?o.Z.getBadges(n):[],[n])}})`),
        // profile badge: legacy id -> directory id lookup
        6: eval(`(function(e,t,n){var I={t:{VWV0y5:"User Badges"}};var m={lookup:function(x){return x==="staff"?"staff-dir":undefined}};t.label=I.t.VWV0y5;t.badge=function(e){let{legacyBadgeId:a,userId:u,size:s}=e,c=s,d=(0,m.lookup)(a);return d}})`),
        3: function (e) { e.exports = React; }
    };
    const req = (function (mods) {
        const cache = {};
        function w(id) { if (cache[id]) return cache[id].exports; const m = cache[id] = { exports: {} }; mods[id](m, m.exports, w); return m.exports; }
        w.c = cache;
        return w;
    })(modules);
    req.m = modules;
    req(2); req(3);
    assert.ok(logs.some(l => l.includes("Patched module 1 for api:badges")), "profile badges hooked\n" + logs.join("\n"));
    for (const id of [4, 5, 6]) assert.ok(logs.some(l => l.includes("Patched module " + id + " for api:badges")), "badge browser hook " + id + " applied\n" + logs.join("\n"));

    const P = req(1).P;
    assert.deepStrictEqual(new P("me").getBadges().map(b => b.id), ["staff"], "plugin off: nothing added");

    mod.plugins.setEnabled("CustomBadges", true);
    const all = Object.assign({}, stored.plugins);
    all.CustomBadges = Object.assign({}, all.CustomBadges, { badges: [
        { id: "a", name: "Builder", link: "https://example.com", icon: "data:image/png;base64,AAA" },
        { id: "b", name: "Night Owl", link: "", icon: "data:image/png;base64,BBB" }
    ] });
    mod.store.set("plugins", all);

    const mine = new P("me").getBadges();
    assert.deepStrictEqual(mine.map(b => b.id), ["idiscord-badge-a", "idiscord-badge-b", "staff"], "your badges first, Discord's kept, order kept");
    assert.strictEqual(mine[0].description, "Builder", "tooltip");
    assert.strictEqual(mine[0].iconSrc, "data:image/png;base64,AAA");
    assert.strictEqual(mine[0].link, "https://example.com");
    assert.strictEqual(mine[0].infoLabel, "Custom badge");
    assert.strictEqual(mine[1].link, undefined, "no link when none given");
    assert.deepStrictEqual(new P("someone-else").getBadges().map(b => b.id), ["staff"], "only on your own profile");

    // badge browser: listed under "Your badges", resolvable by id, opens from the profile
    const browser = req(5).list("me");
    assert.deepStrictEqual(browser.map(b => b.badge_id), ["idiscord-badge-a", "idiscord-badge-b", "seed"], "your badges listed first, Discord's kept");
    assert.deepStrictEqual(req(5).list("someone-else").map(b => b.badge_id), ["seed"], "not on other people's badge browser");
    const dir = req(4).store.getBadgeById("idiscord-badge-a");
    assert.strictEqual(dir.name, "Builder");
    assert.strictEqual(dir.info_label, "Custom badge");
    assert.strictEqual(dir.simple_icon_url, "data:image/png;base64,AAA");
    assert.strictEqual(dir.owned, true);
    assert.deepStrictEqual(dir.tiers, []);
    assert.strictEqual(req(4).store.getBadgeById("seed").name, "Seed", "Discord's own badges still resolve");
    assert.strictEqual(req(6).badge({ legacyBadgeId: "idiscord-badge-b", userId: "me" }), "idiscord-badge-b", "profile badge opens in the browser");
    assert.strictEqual(req(6).badge({ legacyBadgeId: "staff", userId: "me" }), "staff-dir", "Discord's own mapping untouched");
    assert.strictEqual(req(6).badge({ legacyBadgeId: "nope", userId: "me" }), undefined);

    mod.plugins.setEnabled("CustomBadges", false);
    assert.deepStrictEqual(new P("me").getBadges().map(b => b.id), ["staff"], "turning it off removes them immediately");
    assert.deepStrictEqual(req(5).list("me").map(b => b.badge_id), ["seed"], "and from the badge browser");

    // ---- editor renders (in the plugin's settings window)
    const fakeWreq = function () {}; fakeWreq.c = req.c;
    globalThis.webpackChunkdiscord_app = []; globalThis.webpackChunkdiscord_app.push = c => { if (c[2]) c[2](fakeWreq); return 0; };
    mod.buildLayout({ key: "$Root", buildLayout: () => [{ key: "billing_section" }] });
    const pages = mod._makePages();
    const html = renderToString(React.createElement(pages.PluginModal, { def: mod.plugins.get("CustomBadges"), onClose() {}, onChange() {} }));
    for (const t of ["Your Badges", "Drag to rearrange", "Add", "New badge", "Name", "My super badge", "Clickable link (optional)", "https://example.com",
        "Icon", "https://... or import an image", "Import", "Add badge", "only visible to you, on this client", "idc-modal-wide", 'aria-label="Builder"', 'aria-label="Night Owl"']) {
        assert.ok(html.includes(t), "editor shows " + t);
    }
    assert.ok(!/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(html), "no emoji in the UI");

    console.log("badges (downloader, profile hook, privacy, editor): OK");
})().catch(e => { console.error(e); process.exit(1); });
