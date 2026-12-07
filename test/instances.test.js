// Discord runs several webpack instances. React may live in any of them, and the old
// global chunk array may point at the wrong one (or not exist). These cover both cases.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");

globalThis.window = globalThis;
const logs = [];
globalThis.iDiscordNative = {
    getSettings: () => ({}), setSettings: () => true, log: m => logs.push(m),
    getVersions: () => ({}), paths: {}
};
// NOTE: deliberately NO webpackChunkdiscord_app here.

vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
const mod = window.iDiscord;

function makeInstance(cache) {
    const modules = {
        1: eval("(function(e,t,n){t.run=function(L){return L.buildLayout().map(function(s){return s.key})}})")
    };
    const req = (function (mods) {
        function __webpack_require__(id) { var module = { exports: {} }; mods[id](module, module.exports, __webpack_require__); return module.exports; }
        return __webpack_require__;
    })(modules);
    req.m = modules;
    if (cache) req.c = cache;
    return req;
}
const root = () => ({ key: "$Root", buildLayout: () => [{ key: "user_section" }, { key: "billing_section" }] });

// Instance A (like sentry/libdiscore): has a cache, but no React in it.
const a = makeInstance({ 1: { exports: { nothing: true } } });
// Instance B (the main one): its module cache holds React.
const b = makeInstance({ 5: { exports: React }, 6: { exports: { SECTION: 1, SIDEBAR_ITEM: 2, PANEL: 3, CATEGORY: 5, CUSTOM: 19 } } });

assert.strictEqual(mod._instances.length, 2, "both webpack instances were recorded");
const out = a(1).run(root());
assert.deepStrictEqual(out, ["user_section", "idiscord_section", "billing_section"], "React found in the second instance, section inserted");
assert.ok(logs.some(l => l.includes("diag called")), "logs that Discord called the hook");
assert.ok(logs.some(l => l.includes("diag root") && l.includes("billing_section")), "logs the root layout keys");
assert.ok(logs.some(l => l.includes("diag inserted")), "logs the insertion");
console.log("instances (React in a later instance): OK");
