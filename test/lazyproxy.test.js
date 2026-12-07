// Reproduces Canary: the module cache holds "lazy" proxies that return a function for any property
// (and claim to have every key), ahead of the real React. The real layout-type enum sits under a
// mangled ES-module export name. We must skip the proxies and still build the section.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

globalThis.window = globalThis;
const logs = [];
globalThis.iDiscordNative = { getSettings: () => ({}), setSettings: () => true, log: m => logs.push(m), getVersions: () => ({}), paths: {} };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
const mod = window.iDiscord;

function lazyProxy() {
    return new Proxy({}, { get: (t, k) => (r => r), has: () => true });
}
const cache = {};
for (let i = 0; i < 50; i++) cache[i] = { exports: lazyProxy() };
cache[100] = { exports: { Z: { SECTION: 11, SIDEBAR_ITEM: 12, PANEL: 13, CATEGORY: 15, CUSTOM: 29 } } };
cache[101] = { exports: React };

const modules = { 1: eval("(function(e,t,n){t.run=function(L){return L.buildLayout().map(function(s){return s.key})}})") };
const req = (function (mods) { function __webpack_require__(id) { var module = { exports: {} }; mods[id](module, module.exports, __webpack_require__); return module.exports; } return __webpack_require__; })(modules);
req.m = modules;
req.c = cache;

const root = () => ({ key: "$Root", buildLayout: () => [{ key: "profile_section" }, { key: "user_section" }, { key: "billing_section" }, { key: "app_section" }] });
assert.deepStrictEqual(req(1).run(root()), ["profile_section", "user_section", "idiscord_section", "billing_section", "app_section"], "section sits right above Nitro/billing\n" + logs.join("\n"));
assert.ok(!logs.some(l => l.includes("buildLayout: TypeError")), "no crash while building");
assert.ok(logs.some(l => l.includes("diag types") && l.includes("foundLive=true") && l.includes('"SECTION":11')), "used the live (nested) layout types");
assert.ok(logs.some(l => l.includes("diag reactPick") && l.includes("React copies found = 1") && l.includes("using 18.")), "only real React counted");
assert.ok(logs.some(l => l.includes("billing_section found")));

const section = mod.buildLayout(root()).find(s => s.key === "idiscord_section");
assert.strictEqual(section.type, 11);
const item = section.buildLayout()[0];
assert.strictEqual(item.type, 12);
assert.ok(renderToString(item.icon()).includes("<svg"));
console.log("lazyproxy (skips Discord's lazy proxies, finds nested enum): OK");
