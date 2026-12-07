// A crash inside one of our pages must be contained, logged, and not reach Discord.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

globalThis.window = globalThis;
const logs = [];
globalThis.iDiscordNative = {
    getSettings: () => ({}), setSettings: () => true, log: m => logs.push(m),
    getVersions: () => { throw new Error("boom from getVersions"); }, paths: null
};
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
const mod = window.iDiscord;

const fakeWreq = function () {};
fakeWreq.c = { 7: { exports: React } };
globalThis.webpackChunkdiscord_app = [];
globalThis.webpackChunkdiscord_app.push = c => { if (c[2]) c[2](fakeWreq); return 0; };

const section = mod.buildLayout({ key: "$Root", buildLayout: () => [{ key: "a" }, { key: "b" }] }).find(s => s.key === "idiscord_section");
const about = section.buildLayout()[1].buildLayout()[0].buildLayout()[0].buildLayout()[0].Component;

// Make AboutPage throw while rendering.
// Server rendering does not run error boundaries, so use a client-side check through the boundary class directly.
const el = React.createElement(about);
const Boundary = el.type(el.props).type; // Safe() returns <Boundary><AboutPage/></Boundary>
assert.strictEqual(typeof Boundary.getDerivedStateFromError, "function", "pages are wrapped in an error boundary");
const inst = new Boundary({ name: "AboutPage", children: null });
inst.componentDidCatch(new Error("render crash test"), { componentStack: "\n    at AboutPage" });
inst.state = Boundary.getDerivedStateFromError(new Error("x"));
const fallback = renderToString(inst.render());
assert.ok(fallback.includes("could not show this page"), "fallback note is shown");
assert.ok(logs.some(l => l.includes("render AboutPage") && l.includes("render crash test")), "error written to log");
assert.ok(logs.some(l => l.includes("component stack (AboutPage)")), "component stack written to log");
console.log("boundary (page crash is contained and logged): OK");
