// iDiscord Badges (list from the repo, profile hook, badge browser) and the image downloader.
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const vm = require("vm");
const React = require("react");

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

    // ---- renderer + iDiscord Badges (the list and icons come from the repo)
    globalThis.window = globalThis;
    const logs = [];
    let stored = {};
    const mem = {};
    globalThis.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } };
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#fff"/></svg>';
    let list = { badges: { ideveloper: { name: "iDeveloper", description: "Works on iDiscord", icon: "ideveloper.svg" }, idonator: { name: "iDonator", description: "Supports iDiscord", icon: "idonator.svg" },
        "bad key!": { name: "x", icon: "x.svg" }, sneaky: { name: "Sneaky", icon: "../../evil.svg" } },
        users: { "111111111111111111": ["idonator", "ideveloper"], "222222222222222222": ["idonator"], "not-an-id": ["idonator"] } };
    const fetched = [];
    const fetchText = url => {
        fetched.push(url);
        assert.ok(url.startsWith("https://raw.githubusercontent.com/ripjoiner/iDiscord/main/badges/"), "only the repo's badges folder: " + url);
        if (/badges\.json/.test(url)) return Promise.resolve(JSON.stringify(list));
        if (/\.svg$/.test(url)) return Promise.resolve(SVG);
        return Promise.reject(new Error("404"));
    };
    globalThis.iDiscordNative = Object.assign({}, native, { getSettings: () => stored, setSettings: o => { stored = o; return true; }, log: m => logs.push(m), fetchText });
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/plugins/idiscord-badges.js"), "utf8"));
    const mod = window.iDiscord;
    assert.deepStrictEqual(mod.plugins.list(), ["iDiscordBadges"]);
    assert.strictEqual(mod.plugins.isEnabled("iDiscordBadges"), true, "on for everyone");

    const auth = { getName: () => "AuthenticationStore", addChangeListener() {}, removeChangeListener() {}, getId: () => "111111111111111111" };
    // Profile model shaped like Discord's (getLegacyUsername + getBadges(){...return[...]})
    const modules = {
        1: eval(`(function(e,t,n){class P{constructor(u){this.userId=u;this.badges=[{id:"staff",description:"Discord Staff"}]}getLegacyUsername(){return null}getBadges(){var x=this.badges;return[...x]}}t.P=P})`),
        2: function (e) { e.exports = { Z: auth }; },
        4: eval(`(function(e,t,n){class S{constructor(){this.m={seed:{badge_id:"seed",name:"Seed"}}}getBadgeById(e,t){return this.m[e]}}S.displayName="BadgeDirectoryStore";t.store=new S})`),
        5: eval(`(function(e,t,n){var o={Z:{getBadges:function(u){return[{badge_id:"seed"}]}}};t.closed="badge_directory_closed";var useMemo=function(f,d){return f()};t.list=function(n){return useMemo(()=>null!=n?o.Z.getBadges(n):[],[n])}})`),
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
    assert.deepStrictEqual(new P("111111111111111111").getBadges().map(b => b.id), ["staff"], "nothing until the list has loaded");
    await mod.plugins.get("iDiscordBadges")._st.refresh();

    const dev = new P("111111111111111111").getBadges();
    assert.deepStrictEqual(dev.map(b => b.id), ["idiscord-official-ideveloper", "idiscord-official-idonator", "staff"], "list order, Discord's badges kept");
    assert.strictEqual(dev[0].description, "iDeveloper", "tooltip");
    assert.ok(dev[0].iconSrc.startsWith("data:image/svg+xml;base64,"), "icon inlined (Discord only allows data: images)");
    assert.deepStrictEqual(new P("222222222222222222").getBadges().map(b => b.id), ["idiscord-official-idonator", "staff"], "other people see theirs too");
    assert.deepStrictEqual(new P("333333333333333333").getBadges().map(b => b.id), ["staff"], "people without a badge");
    assert.ok(!fetched.some(u => /evil|x\.svg/.test(u)), "bad entries ignored");

    // badge browser
    const browser = req(5).list("111111111111111111");
    assert.deepStrictEqual(browser.map(b => b.badge_id), ["idiscord-official-ideveloper", "idiscord-official-idonator", "seed"]);
    const dir = req(4).store.getBadgeById("idiscord-official-idonator");
    assert.strictEqual(dir.name, "iDonator");
    assert.strictEqual(dir.info_label, "iDiscord");
    assert.strictEqual(req(6).badge({ legacyBadgeId: "idiscord-official-idonator", userId: "111111111111111111" }), "idiscord-official-idonator", "profile badge opens in the browser");

    // list changes: badge taken away; icons aren't downloaded again
    const svgFetches = fetched.filter(u => u.endsWith(".svg")).length;
    list = Object.assign({}, list, { users: { "111111111111111111": ["ideveloper"] } });
    await mod.plugins.get("iDiscordBadges")._st.refresh();
    assert.deepStrictEqual(new P("111111111111111111").getBadges().map(b => b.id), ["idiscord-official-ideveloper", "staff"]);
    assert.deepStrictEqual(new P("222222222222222222").getBadges().map(b => b.id), ["staff"]);
    assert.strictEqual(fetched.filter(u => u.endsWith(".svg")).length, svgFetches, "icons reused");

    // offline: the last list is kept (cached between starts)
    assert.ok(mem["idiscord-badges-v1"], "cached");

    mod.plugins.setEnabled("iDiscordBadges", false);
    assert.deepStrictEqual(new P("111111111111111111").getBadges().map(b => b.id), ["staff"], "turning it off removes them");
    mod.plugins.setEnabled("iDiscordBadges", true);
    assert.deepStrictEqual(new P("111111111111111111").getBadges().map(b => b.id), ["idiscord-official-ideveloper", "staff"], "back on: shown from the cache straight away");

    // the real list file in the repo is valid
    const real = JSON.parse(fs.readFileSync(path.join(__dirname, "../badges/badges.json"), "utf8"));
    for (const k of Object.keys(real.badges)) assert.ok(fs.existsSync(path.join(__dirname, "../badges", real.badges[k].icon)), "icon file exists for " + k);
    for (const id of Object.keys(real.users)) assert.ok(/^\d{15,21}$/.test(id) && real.users[id].every(k => real.badges[k]), "valid entry " + id);

    console.log("badges (downloader, iDiscord badges from the repo list, profile hook, badge browser): OK");
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
