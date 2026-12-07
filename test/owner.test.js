// Discord can ship more than one React copy across its webpack instances. Elements and hooks
// must come from the React of the instance that runs the settings module, or settings crashes.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");

globalThis.window = globalThis;
const logs = [];
globalThis.iDiscordNative = { getSettings: () => ({}), setSettings: () => true, log: m => logs.push(m), getVersions: () => ({}), paths: {} };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
const mod = window.iDiscord;

const OtherReact = Object.assign({}, React, { version: "other-copy" });

function makeInstance(cache) {
    const modules = { 1: eval("(function(e,t,n){t.run=function(L){return L.buildLayout().map(function(s){return s.key})}})") };
    const req = (function (mods) {
        function __webpack_require__(id) { var module = { exports: {} }; mods[id](module, module.exports, __webpack_require__); return module.exports; }
        return __webpack_require__;
    })(modules);
    req.m = modules;
    req.c = cache;
    return req;
}
// Instance A is created first and holds a DIFFERENT React copy.
const a = makeInstance({ 5: { exports: OtherReact } });
// Instance B is the one that actually runs the settings module.
const b = makeInstance({ 5: { exports: React } });

const root = () => ({ key: "$Root", buildLayout: () => [{ key: "user_section" }, { key: "billing_section" }] });
const layout = b(1).run(root());
assert.deepStrictEqual(layout, ["user_section", "idiscord_section", "billing_section"]);

const section = mod.buildLayout(root()).find(s => s.key === "idiscord_section");
const sidebar = section.buildLayout()[0];
const iconEl = sidebar.icon();
const Custom = sidebar.buildLayout()[0].buildLayout()[0].buildLayout()[0].Component;
const { renderToString } = require("react-dom/server");
assert.ok(logs.some(l => l.includes("diag reactPick") && l.includes("using 18.") && l.includes("from settings owner = true")), "picked the settings owner's React\n" + logs.join("\n"));
assert.ok(logs.some(l => l.includes("is run by webpack instance #2 of 2")), "logs which instance owns settings");
assert.ok(renderToString(React.createElement(Custom)).includes("Developer mode"));
assert.ok(renderToString(iconEl).includes("<svg"));
console.log("owner (uses the settings instance's React): OK");
