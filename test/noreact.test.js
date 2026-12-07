// If React can't be found, Discord's settings must still work AND the log must say why.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

globalThis.window = globalThis;
const logs = [];
globalThis.iDiscordNative = { getSettings: () => ({}), setSettings: () => true, log: m => logs.push(m), getVersions: () => ({}), paths: {} };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));

const modules = { 1: eval("(function(e,t,n){t.run=function(L){return L.buildLayout().map(function(s){return s.key})}})") };
const req = (function (mods) { function __webpack_require__(id) { var module = { exports: {} }; mods[id](module, module.exports, __webpack_require__); return module.exports; } return __webpack_require__; })(modules);
req.m = modules;
req.c = { 1: { exports: { nothing: 1 } } };

const root = () => ({ key: "$Root", buildLayout: () => [{ key: "user_section" }, { key: "billing_section" }] });
for (let i = 0; i < 3; i++) {
    assert.deepStrictEqual(req(1).run(root()), ["user_section", "billing_section"], "Discord's layout is returned unchanged");
}
const noReact = logs.filter(l => l.includes("diag noReact"));
assert.strictEqual(noReact.length, 1, "reason logged exactly once, not once per call");
assert.ok(noReact[0].includes("instances seen=1"));
assert.ok(logs.some(l => l.includes("diag root")), "root keys still logged");
console.log("noreact (fails safe and says why): OK");
