// Simulates Discord's page: a fake webpack, a fake settings module, real React.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

globalThis.window = globalThis;

// --- stand-in for the preload bridge
const saved = [];
let stored = {};
const logs = [];
globalThis.iDiscordNative = {
    getSettings: () => stored,
    setSettings: o => { stored = o; saved.push(o); return true; },
    log: m => logs.push(m),
    getVersions: () => ({ electron: "99.0.0", chrome: "123.4" }),
    paths: { settings: "C:\\fake\\settings.json", log: "C:\\fake\\loader.log" }
};
globalThis.GLOBAL_ENV = { BUILD_NUMBER: "555555" };

// --- stand-in for webpack's chunk array: runtime callback gets a require fn with a module cache (c)
const fakeWreq = function () {};
fakeWreq.c = { 7: { exports: { default: React } }, 8: { exports: { SECTION: 1, SIDEBAR_ITEM: 2, PANEL: 3, CATEGORY: 5, CUSTOM: 19 } } };
globalThis.webpackChunkdiscord_app = [];
globalThis.webpackChunkdiscord_app.push = function (chunk) { if (chunk[2]) chunk[2](fakeWreq); return 0; };

// --- load the renderer exactly like preload does (as a script)
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
const mod = window.iDiscord;
assert.ok(mod && mod.state.hookInstalled, "renderer installed its hook");

// --- a webpack that behaves like the real one: factories are read from the ORIGINAL object
const settingsModuleSrc = "function(e,t,n){t.run=function(L){return L.buildLayout().map(function(s){return s.key})}}";
const modules = {
    1: eval("(" + settingsModuleSrc + ")"),
    2: function (e) { e.exports = "untouched"; }
};
const originalFactory2 = modules[2];
const req = (function (mods) {
    function __webpack_require__(id) { var module = { exports: {} }; mods[id](module, module.exports, __webpack_require__); return module.exports; }
    return __webpack_require__;
})(modules);
req.m = modules; // <- this is where Discord's runtime hands over its module table

assert.strictEqual(mod.state.patchedModules, 1, "eagerly patched the existing settings module");
assert.strictEqual(modules[2], originalFactory2, "unrelated modules are not touched");
assert.strictEqual(req(2), "untouched");

// lazily added module (what a later chunk load does)
req.m[3] = eval("(function(e,t){t.run=function(q){return q.buildLayout().map(function(x){return x.key})}})");
assert.strictEqual(mod.state.patchedModules, 2, "also patches modules added later");

// --- the patched module now calls into us and gets our section
const root = () => ({ key: "$Root", buildLayout: () => [{ key: "user_section" }, { key: "billing_section" }, { key: "other" }] });
assert.deepStrictEqual(req(1).run(root()), ["user_section", "idiscord_section", "billing_section", "other"]);

// idempotent: Discord may cache and re-use the array
const cached = root();
const first = cached.buildLayout();
const sharedBuilder = { key: "$Root", buildLayout: () => first };
req(1).run(sharedBuilder); req(1).run(sharedBuilder);
assert.strictEqual(first.filter(s => s.key === "idiscord_section").length, 1, "section added only once");

// non-root builders pass through untouched
assert.deepStrictEqual(req(1).run({ key: "child", buildLayout: () => [{ key: "a" }] }), ["a"]);
// no billing section -> falls back to index 2
assert.deepStrictEqual(req(1).run({ key: "$Root", buildLayout: () => [{ key: "a" }, { key: "b" }, { key: "c" }] }), ["a", "b", "idiscord_section", "c"]);

// --- structure of the section Discord will walk
const layout = root().buildLayout(); // plain
const section = (function () { const l = []; req(1); return window.iDiscord.buildLayout(root()).find(s => s.key === "idiscord_section"); })();
assert.strictEqual(section.type, 1);
assert.strictEqual(section.useTitle(), "iDiscord Settings");
const entries = section.buildLayout();
assert.deepStrictEqual(entries.map(e => e.key), ["idiscord_main", "idiscord_plugins", "idiscord_appearance", "idiscord_performance", "idiscord_about"]);
const pageOf = entry => entry.buildLayout()[0].buildLayout()[0].buildLayout()[0];

for (const entry of entries) {
    assert.strictEqual(entry.type, 2);
    assert.ok(renderToString(entry.icon()).includes("<svg"), "icon renders");
}
assert.strictEqual(entries[0].buildLayout()[0].useTitle(), "iDiscord Settings");

// --- the pages actually render with real React
const general = renderToString(React.createElement(pageOf(entries[0]).Component));
assert.ok(general.includes("Enable iDiscord") && general.includes("Developer mode"), "general page content");
assert.ok(general.includes('aria-checked="true"'), "enabled defaults to on");
const perfPage = renderToString(React.createElement(pageOf(entries[3]).Component));
for (const text of ["Performance level", "Automatic", "Balanced", "Pause animations in the background", "Reduce motion", "Draw with the graphics card", "frames per second"]) {
    assert.ok(perfPage.includes(text), "performance page shows " + text);
}
const about = renderToString(React.createElement(pageOf(entries[4]).Component));
for (const text of ["555555", "99.0.0", "123.4", "Versions", "Your files", "Report a problem", "GPL-3.0"]) {
    assert.ok(about.includes(text), "about page shows " + text);
}
assert.ok(!about.includes("applied (2)"), "developer details hidden by default");
mod.store.set("developerMode", true);
const aboutDev = renderToString(React.createElement(pageOf(entries[4]).Component));
assert.ok(aboutDev.includes("applied (2)") && aboutDev.includes("settings.json"), "developer details with developer mode on");
mod.store.set("developerMode", false);

// --- settings persist, and switching the mod off removes the section
mod.store.set("developerMode", true);
assert.strictEqual(saved[saved.length - 1].developerMode, true);
assert.strictEqual(saved[saved.length - 1].theme, "liquid-glass", "theme defaults are saved alongside");
mod.store.set("enabled", false);
assert.strictEqual(saved[saved.length - 1].enabled, false);
assert.deepStrictEqual(req(1).run(root()), ["user_section", "billing_section", "other"], "disabled -> section gone");
mod.store.set("enabled", true);

// --- Discord changed the code: module found but pattern gone -> must NOT crash, must report it
const before = mod.state.patchedModules;
const brokenFactory = eval("(function(e,t){t.run=function(L){return (L).buildLayout().map(function(s){return s})}})");
req.m[4] = brokenFactory;
assert.strictEqual(req.m[4], brokenFactory, "factory left alone when pattern doesn't match");
assert.strictEqual(mod.state.patchedModules, before);
assert.ok(mod.state.patchFailed);
assert.ok(logs.some(l => l.includes("no longer matches")), "mismatch is logged");

// --- a throwing original builder isn't swallowed by us, and our own failure never breaks the sidebar
assert.throws(() => mod.buildLayout({ key: "$Root", buildLayout() { throw new Error("discord's own error"); } }), /discord's own error/);

// --- unrelated functions that happen to get an `m` property must be unaffected
function notWebpack() {}
notWebpack.m = { a: 1 };
assert.strictEqual(notWebpack.m.a, 1);
assert.strictEqual(Object.getPrototypeOf(notWebpack.m), Object.prototype);
const fakeOther = function () { return "hi"; };
fakeOther.m = { x: function () {} };
assert.ok(fakeOther.m.x, "non-webpack function with m still works");


// --- every factory shape Discord's minified code can use (the first real-Discord run broke on method shorthand)
const rootForShapes = () => ({ key: "$Root", buildLayout: () => [{ key: "user_section" }, { key: "billing_section" }] });
const EXPECT = ["user_section", "idiscord_section", "billing_section"];
const shapes = {
    // object-method shorthand with a numeric key: toString() is "419954(e,t,n){...}"
    method: ({ 419954(e, t, n) { t.run = function (L) { return L.buildLayout().map(function (s) { return s.key; }); }; } })[419954],
    arrowParens: (e, t, n) => { t.run = function (L) { return L.buildLayout().map(s => s.key); }; },
    arrowSingle: e => { e.exports.run = function (L) { return L.buildLayout().map(s => s.key); }; },
    plainFunction: function (e, t, n) { t.run = function (L) { return L.buildLayout().map(s => s.key); }; }
};
assert.ok(String(shapes.method).startsWith("419954("), "fixture really is method shorthand: " + String(shapes.method).slice(0, 20));
assert.ok(/^e\s*=>/.test(String(shapes.arrowSingle)), "fixture really is single-param arrow");
let nextId = 900;
for (const [name, factory] of Object.entries(shapes)) {
    const id = nextId++;
    const m = {};
    const r = (function (mods) { function __webpack_require__(i) { var module = { exports: {} }; mods[i](module, module.exports, __webpack_require__); return module.exports; } return __webpack_require__; })(m);
    r.m = m;           // new webpack table, like Discord's sentry / libdiscore ones
    r.m[id] = factory; // registered later, like a chunk load
    assert.deepStrictEqual(r(id).run(rootForShapes()), EXPECT, "shape '" + name + "' is patched and works");
}

// the same module id showing up in several webpack tables counts once
const countBefore = mod.state.patchedModules;
for (let i = 0; i < 4; i++) {
    const m = {};
    const r = (function (mods) { function __webpack_require__(i2) { var module = { exports: {} }; mods[i2](module, module.exports, __webpack_require__); return module.exports; } return __webpack_require__; })(m);
    r.m = m;
    r.m[777] = shapes.plainFunction;
}
assert.strictEqual(mod.state.patchedModules, countBefore + 1, "one id registered in 4 tables is counted once");

// wrapper unit checks
const w = mod._wrapFactorySource;
assert.strictEqual(w("function(e,t){}"), "0,function(e,t){}");
assert.strictEqual(w("(e,t)=>{}"), "0,(e,t)=>{}");
assert.strictEqual(w("e=>{}"), "0,e=>{}");
assert.strictEqual(w("123(e,t,n){return 1}"), "0,function(e,t,n){return 1}");
assert.ok(!logs.some(l => /SyntaxError/.test(l)), "no SyntaxError logged");

console.log("renderer: OK");
