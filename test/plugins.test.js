// Plugin system + Platform Indicators, end to end: fake webpack modules shaped like Canary's real
// code (member list, DM list, message header), fake Flux stores, real React rendering.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

globalThis.window = globalThis;
const logs = [];
let stored = {};
globalThis.iDiscordNative = { getSettings: () => stored, setSettings: o => { stored = o; return true; }, log: m => logs.push(m), getVersions: () => ({}), paths: {} };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/plugins/platform-indicators.js"), "utf8"));
const mod = window.iDiscord;

// --- intl hashes match Discord's (values checked against Vencord's implementation)
assert.strictEqual(mod._intlHash("GUILD_OWNER"), "pclUFJ");
assert.strictEqual(mod._intlHash("GUILD_COMMUNICATION_DISABLED_ICON_TOOLTIP_BODY"), "AeYyL+");
assert.strictEqual(mod._intlHash("GUILD_COMMUNICATION_DISABLED_BOTTOM_SHEET_TITLE"), "AmHag5");

// --- plugin registered and on by default
assert.deepStrictEqual(mod.plugins.list(), ["PlatformIndicators"]);
assert.strictEqual(mod.plugins.isEnabled("PlatformIndicators"), true);

// --- fake Flux stores
function fluxStore(name, methods) {
    const listeners = new Set();
    return Object.assign({ getName: () => name, addChangeListener: f => listeners.add(f), removeChangeListener: f => listeners.delete(f), emit: () => listeners.forEach(f => f()) }, methods);
}
const presence = { u1: { desktop: "online", mobile: "idle" }, u2: { web: "dnd" } };
const stores = {
    PresenceStore: fluxStore("PresenceStore", { getClientStatus: id => presence[id] || null }),
    SessionsStore: fluxStore("SessionsStore", { getSessions: () => ({ a: { status: "online", clientInfo: { client: "desktop" } }, b: { status: "idle", clientInfo: { client: "mobile" } } }) }),
    AuthenticationStore: fluxStore("AuthenticationStore", { getId: () => "me" })
};

// --- fake webpack with modules shaped like the real ones
const modules = {
    // server member list row (real Canary shape: memo(function(e){let{user,isOwner,lostPermissionTooltipText...}=e; ...children:[...]}))
    10: eval(`(function(e,t,n){var I={t:{pclUFJ:"Owner"}};t.ownerLabel={text:String(I.t.pclUFJ),children:null};t.Row=function(e){let{user:u,isOwner:o,lostPermissionTooltipText:l}=e;return{children:["name",{isOwner:o,lostPermissionTooltipText:l}]}}})`),
    // DM list row
    11: eval(`(function(e,t,n){t.Dm=function(e){var c=e.channel;return{label:"PrivateChannel.renderAvatar",decorators:c.isSystemDM()?"system":null}}})`),
    // message header
    12: eval(`(function(e,t,n){var I={t:{"AeYyL+":"tip",AmHag5:"Timed Out"}};t.tip=I.t["AeYyL+"];t.Header=function(e){return{children:[{title:I.t.AmHag5,renderPopout:function(){return null}}]}}})`),
    // the translation table also contains the hash text, but must NOT be picked (string find uses the code form)
    13: eval(`(function(e,t,n){t.table={"AeYyL+":["This is only visible to moderators"],"AmHag5":["Timed Out"]}})`),
    20: function (e) { e.exports = React; },
    21: function (e) { e.exports = { Z: stores.PresenceStore, A: stores.SessionsStore, B: stores.AuthenticationStore }; }
};
const req = (function (mods) {
    const cache = {};
    function __webpack_require__(id) { if (cache[id]) return cache[id].exports; const module = cache[id] = { exports: {} }; mods[id](module, module.exports, __webpack_require__); return module.exports; }
    __webpack_require__.c = cache;
    return __webpack_require__;
})(modules);
req.m = modules;
req(20); req(21);

// --- all three hooks applied, translation table left alone
assert.ok(logs.some(l => l.includes("Patched module 10 for api:memberList")), "member list hooked\n" + logs.join("\n"));
assert.ok(logs.some(l => l.includes("Patched module 11 for api:memberList")), "DM list hooked");
assert.ok(logs.some(l => l.includes("Patched module 12 for api:messages")), "message header hooked");
assert.ok(!logs.some(l => l.includes("(13)")), "translation table not touched");
assert.deepStrictEqual(mod.plugins.health("PlatformIndicators"), { total: 3, applied: 3, broken: 0, waiting: 0 });

// --- member list: decorator inserted first, shows desktop + mobile tinted by status
const row = req(10).Row({ user: { id: "u1", bot: false }, isOwner: false, lostPermissionTooltipText: null });
assert.strictEqual(row.children.length, 3, "decorator added to children");
const html = renderToString(row.children[0]);
assert.ok(html.includes('aria-label="Desktop: Online"') && html.includes('aria-label="Mobile: Idle"'), html);
assert.ok(html.indexOf("Desktop") < html.indexOf("Mobile"), "stable order");
assert.ok(!html.includes("Web:"), "only platforms they're on");

// bots get nothing
assert.strictEqual(renderToString(req(10).Row({ user: { id: "u1", bot: true } }).children[0]).includes("<svg"), false);
// your own devices come from sessions
const self = renderToString(req(10).Row({ user: { id: "me" } }).children[0]);
assert.ok(self.includes("Desktop: Online") && self.includes("Mobile: Idle"), self);

// --- DM list: original decorators kept, ours added
const dm = req(11).Dm({ channel: { isSystemDM: () => false }, user: { id: "u2" } });
assert.ok(Array.isArray(dm.decorators) && dm.decorators.length === 2 && dm.decorators[1] === null, "Discord's own decorator value kept");
assert.ok(renderToString(dm.decorators[0]).includes("Web: Do Not Disturb"));

// --- messages: off by default, on after the setting changes
const header = () => req(12).Header({ message: { author: { id: "u1" } } });
assert.strictEqual(header().children.length, 2, "message decoration slot added");
assert.ok(!renderToString(header().children[1]).includes("<svg"), "messages off by default");
const ctxSet = (k, v) => { const all = Object.assign({}, stored.plugins); all.PlatformIndicators = Object.assign({}, all.PlatformIndicators, { [k]: v }); mod.store.set("plugins", all); };
ctxSet("messages", true);
assert.ok(renderToString(header().children[1]).includes("Desktop: Online"), "messages on");

// --- turning settings off hides indicators without a restart
ctxSet("memberList", false);
assert.ok(!renderToString(req(10).Row({ user: { id: "u1" } }).children[0]).includes("<svg"));
ctxSet("memberList", true);

// --- disabling the plugin removes everything immediately
mod.plugins.setEnabled("PlatformIndicators", false);
assert.strictEqual(mod.plugins.isEnabled("PlatformIndicators"), false);
assert.strictEqual(req(10).Row({ user: { id: "u1" } }).children[0], null, "nothing rendered when off");
mod.plugins.setEnabled("PlatformIndicators", true);
assert.ok(renderToString(req(10).Row({ user: { id: "u1" } }).children[0]).includes("<svg"));

// --- a throwing decorator can't break the row: every decorator is wrapped in an error boundary
// (server rendering doesn't run boundaries, so check the wrapping and the boundary itself)
mod.api.memberList.add("boom", () => { throw new Error("plugin bug"); });
const wrapper = mod.api.memberList.render({ user: { id: "u1" } }, "guild");
const kids = [].concat(wrapper.props.children);
assert.strictEqual(kids.length, 2);
for (const k of kids) {
    assert.strictEqual(typeof k.type.getDerivedStateFromError, "function", "decorator wrapped in a boundary");
    assert.strictEqual(k.props.small, true, "fails silently (renders nothing) instead of showing an error box");
}
const B = kids[1].type, inst = new B(kids[1].props);
inst.state = B.getDerivedStateFromError(new Error("plugin bug"));
assert.strictEqual(inst.render(), null, "a crashed decorator renders nothing");
mod.api.memberList.remove("boom");

// --- Discord changes the member list code: reported, not crashed
const m2 = {};
const r2 = (function (mods) { function w(i) { const module = { exports: {} }; mods[i](module, module.exports, w); return module.exports; } return w; })(m2);
r2.m = m2;
r2.m[30] = eval(`(function(e,t,n){var I={t:{pclUFJ:"Owner"}};t.x={a:String(I.t.pclUFJ),children:null};t.Row=function(){return{children:["only"]}}})`);
assert.ok(logs.some(l => l.includes("module for api:memberList (30)") && l.includes("no longer matches")), "mismatch reported");
assert.strictEqual(r2(30).Row().children.length, 1, "module still works unpatched");

// --- Plugins page renders
const fakeWreq = function () {}; fakeWreq.c = req.c;
globalThis.webpackChunkdiscord_app = []; globalThis.webpackChunkdiscord_app.push = c => { if (c[2]) c[2](fakeWreq); return 0; };
const section = mod.buildLayout({ key: "$Root", buildLayout: () => [{ key: "billing_section" }] }).find(s => s.key === "idiscord_section");
const pluginsEntry = section.buildLayout().find(e => e.key === "idiscord_plugins");
assert.strictEqual(pluginsEntry.useTitle(), "Plugins");
const page = renderToString(React.createElement(pluginsEntry.buildLayout()[0].buildLayout()[0].buildLayout()[0].Component));
for (const t of ["Plugin management", "Search for a plugin...", "Show All", "Platform Indicators", "Settings for Platform Indicators", "idc-grid", "idc-card"]) assert.ok(page.includes(t), "plugins page shows " + t);
assert.ok(page.includes('aria-checked="true"'), "card toggle shows on");
assert.ok(!page.includes("Server member list"), "settings live in the window, not on the card");

// settings window (no ReactDOM in tests, so it renders in place instead of in a portal)
const pages = mod._makePages();
const modal = renderToString(React.createElement(pages.PluginModal, { def: mod.plugins.get("PlatformIndicators"), onClose() {}, onChange() {} }));
for (const t of ["Platform Indicators", "Settings", "Server member list", "Direct messages list", "Messages", "Done", 'role="dialog"']) assert.ok(modal.includes(t), "settings window shows " + t);

// a plugin without settings gets the info icon and says so in its window
mod.definePlugin({ name: "Plain", description: "No options here.", defaultEnabled: false });
const page2 = renderToString(React.createElement(pluginsEntry.buildLayout()[0].buildLayout()[0].buildLayout()[0].Component));
assert.ok(page2.includes("About Plain"), "info button for settings-less plugin");
assert.ok(renderToString(React.createElement(pages.PluginModal, { def: mod.plugins.get("Plain"), onClose() {}, onChange() {} })).includes("This plugin has no settings."));
assert.ok(renderToString(pluginsEntry.icon()).includes("<svg"));

// ---- diagnostics: lists Discord's stores and relevant code into the log, nothing else
const before = logs.length;
const msg = mod.diagnostics();
assert.ok(/^Written to the log: \d+ stores\.$/.test(msg), msg);
const diagLines = logs.slice(before);
assert.ok(diagLines.some(l => l.startsWith("diagnostics stores:") && l.includes("PresenceStore") && l.includes("SessionsStore")), diagLines.join("\n"));

console.log("plugins (patcher, APIs, Platform Indicators, Plugins page): OK");
