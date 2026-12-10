// Theme loading (preload) and applying (renderer) against a minimal fake DOM.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

// ---- preload: reads real theme files with their header metadata
process.env.APPDATA = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-themes-"));
delete process.env.DISCORD_PRELOAD;
require("../src/loader/preload.js");
const api = require("electron").__test.exposed.iDiscordNative;
const themes = api.getThemes();
const glass = themes.find(t => t.id === "liquid-glass");
assert.ok(glass, "liquid-glass theme is found");
assert.strictEqual(glass.name, "Liquid Glass");
assert.ok(glass.description.length > 10);
assert.ok(glass.css.includes("--ig-sidebar") && glass.css.includes("--ig-content"));
assert.ok(api.paths.themes.endsWith("themes"));

// Ordered by each theme's @order, each with its own preview.
assert.deepStrictEqual(themes.map(t => t.id), ["liquid-glass", "midnight-glass", "daylight-glass"]);
assert.ok(themes.every(t => /gradient\(/.test(t.preview)), "each theme has a preview");

// Every theme file: loads with a name, no outside resources, no hard-coded hashed class names.
assert.ok(themes.length >= 3, "several themes ship");
for (const t of themes) {
    assert.ok(t.name && t.description, t.id + " has a name and description");
    assert.ok(!/url\(\s*["']?https?:/i.test(t.css) && !/@import/i.test(t.css), t.id + " loads nothing from outside");
    assert.ok(!/\.[a-zA-Z]+_[A-Za-z0-9-]{6}\b/.test(t.css.replace(/\/\*[\s\S]*?\*\//g, "")), t.id + " has no hard-coded hashed class names");
    const open = (t.css.match(/\{/g) || []).length, close = (t.css.match(/\}/g) || []).length;
    assert.strictEqual(open, close, t.id + " braces balance");
    // Generated from one template: every token the shared rules use is defined by every theme.
    const used = new Set((t.css.match(/var\(--ig-[a-z-]+\)/g) || []).map(v => v.slice(4, -1)));
    for (const v of used) assert.ok(new RegExp(v + "\\s*:").test(t.css), t.id + " defines " + v);
}

// The theme CSS must not reference outside resources (CSP, privacy, speed).
assert.ok(!/url\(\s*["']?https?:/i.test(glass.css), "no remote URLs in the theme");
assert.ok(!/@import/i.test(glass.css), "no @import");
// Every hashed-class selector uses the prefix form, never a hard-coded hash that breaks next update.
assert.ok(!/\.[a-zA-Z]+_[A-Za-z0-9-]{6}\b/.test(glass.css.replace(/\/\*[\s\S]*?\*\//g, "")), "no hard-coded hashed class names");

// ---- renderer: applies the theme to a fake document
function el(tag) {
    const node = {
        tagName: tag, id: "", textContent: "", children: [], attrs: {}, parentNode: null, isConnected: true,
        setAttribute(k, v) { this.attrs[k] = String(v); if (k === "id") this.id = String(v); },
        getAttribute(k) { return this.attrs[k]; },
        removeAttribute(k) { delete this.attrs[k]; },
        appendChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); this.children.push(c); c.parentNode = this; return c; },
        remove() { if (this.parentNode) { const p = this.parentNode; p.children.splice(p.children.indexOf(this), 1); this.parentNode = null; } },
        get lastElementChild() { return this.children[this.children.length - 1] || null; }
    };
    return node;
}
const html = el("html"), head = el("head"), body = el("body");
html.appendChild(head); html.appendChild(body);
function findById(n, id) { if (n.id === id) return n; for (const c of n.children) { const f = findById(c, id); if (f) return f; } return null; }
globalThis.document = {
    documentElement: html, head, body,
    createElement: el, createElementNS: (ns, tag) => el(tag),
    getElementById: id => findById(html, id),
    addEventListener() {}
};
globalThis.MutationObserver = function (cb) { this.observe = function () {}; this.disconnect = function () {}; };
globalThis.ResizeObserver = function (cb) { this.observe = function () {}; this.unobserve = function () {}; this.disconnect = function () {}; };
globalThis.window = globalThis;
let stored = {};
globalThis.iDiscordNative = Object.assign({}, api, { getSettings: () => stored, setSettings: o => { stored = o; return true; }, log() {} });
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
const mod = window.iDiscord;

const style = document.getElementById("idiscord-theme");
assert.ok(style, "theme style injected on startup by default");
assert.strictEqual(style.textContent, glass.css);
assert.strictEqual(html.attrs["data-idiscord-wallpaper"], "dusk");
assert.strictEqual(html.attrs["data-idiscord-refraction"], mod.perfLevel() === "quality" ? "on" : "off", "refraction only at the Quality level");
assert.ok(["quality", "balanced", "light"].includes(html.attrs["data-idiscord-perf"]));
// Performance levels drive the glass
mod.store.set("perfMode", "quality");
assert.strictEqual(html.attrs["data-idiscord-refraction"], "on");
assert.strictEqual(html.attrs["data-idiscord-perf"], "quality");
mod.store.set("perfMode", "light");
assert.strictEqual(html.attrs["data-idiscord-transparency"], "reduced", "light = no blur, solid panels");
assert.strictEqual(html.attrs["data-idiscord-refraction"], "off");
mod.store.set("perfMode", "balanced");
assert.strictEqual(html.attrs["data-idiscord-transparency"], "full");
assert.strictEqual(html.attrs["data-idiscord-perf"], "balanced");
mod.store.set("reduceMotion", true);
assert.strictEqual(html.attrs["data-idiscord-motion"], "reduced");
mod.store.set("reduceMotion", false);
mod.store.set("perfMode", "quality");
assert.strictEqual(html.attrs["data-idiscord-liquid"], "on", "liquid glass on at Quality");
assert.ok(document.getElementById("idiscord-lenses"), "lens filter container injected");
mod.store.set("perfMode", "balanced");
assert.strictEqual(html.attrs["data-idiscord-liquid"], undefined, "liquid glass off below Quality");
assert.strictEqual(document.getElementById("idiscord-lenses"), null, "lens filters removed below Quality");
mod.store.set("perfMode", "quality");
assert.strictEqual(html.attrs["data-idiscord-liquid"], "on");

// ---- lens maps: the bevel bends inward, the middle is flat, highlights sit on the rim
{
    const W = 200, H = 120, m = mod._lensMaps(W, H, 24, 20);
    const at = (a, x, y, c) => a[(y * W + x) * 4 + c];
    // centre: no bend, no highlight
    assert.ok(Math.abs(at(m.disp, 100, 60, 0) - 128) <= 3 && Math.abs(at(m.disp, 100, 60, 1) - 128) <= 3, "centre is flat");
    assert.ok(at(m.spec, 100, 60, 3) < 30, "centre has no highlight");
    // left edge samples from the right (inward): R above neutral; right edge the opposite
    assert.ok(at(m.disp, 3, 60, 0) > 150, "left bevel bends inward");
    assert.ok(at(m.disp, W - 4, 60, 0) < 106, "right bevel bends inward");
    assert.ok(at(m.disp, 100, 3, 1) > 150, "top bevel bends inward");
    // rim is lit, outside the rounded corner is untouched
    assert.ok(at(m.spec, 100, 1, 3) > 20, "rim has a thin stroke");
    assert.ok(at(m.spec, 100, 6, 3) < 40, "no highlight bar along the top edge");
    assert.ok(at(m.spec, 9, 9, 3) > at(m.spec, 100, 6, 3), "corners glint more than straight edges");
    assert.strictEqual(at(m.spec, 0, 0, 3), 0, "outside the corner: nothing");
    assert.strictEqual(at(m.disp, 0, 0, 0), 128, "outside the corner: no bend");
}

mod.store.set("wallpaper", "lagoon");
assert.strictEqual(html.attrs["data-idiscord-wallpaper"], "lagoon", "wallpaper switches live");
mod.store.set("reduceTransparency", true);
assert.strictEqual(html.attrs["data-idiscord-transparency"], "reduced");
mod.store.set("theme", "none");
assert.strictEqual(document.getElementById("idiscord-theme"), null, "stock: style removed");
assert.strictEqual(html.attrs["data-idiscord-wallpaper"], undefined);
mod.store.set("theme", "liquid-glass");
assert.ok(document.getElementById("idiscord-theme"));
mod.store.set("enabled", false);
assert.strictEqual(document.getElementById("idiscord-theme"), null, "master switch off removes the theme");
mod.store.set("enabled", true);
mod.store.set("theme", "does-not-exist");
assert.strictEqual(document.getElementById("idiscord-theme"), null, "missing theme falls back to stock, no crash");
mod.store.set("theme", "liquid-glass");

// ---- the Appearance page renders with real React
const fakeWreq = function () {};
fakeWreq.c = { 1: { exports: React } };
globalThis.webpackChunkdiscord_app = [];
globalThis.webpackChunkdiscord_app.push = c => { if (c[2]) c[2](fakeWreq); return 0; };
const section = mod.buildLayout({ key: "$Root", buildLayout: () => [{ key: "a" }, { key: "billing_section" }] }).find(s => s.key === "idiscord_section");
const appearance = section.buildLayout().find(e => e.key === "idiscord_appearance");
assert.strictEqual(appearance.useTitle(), "Appearance");
const Page = appearance.buildLayout()[0].buildLayout()[0].buildLayout()[0].Component;
const out = renderToString(React.createElement(Page));
for (const text of ["Liquid Glass", "Stock Discord", "Dusk", "Lagoon", "Graphite", "Liquid glass", "Dock", "Magnification", "Reduce transparency", "Reload themes"]) {
    assert.ok(out.includes(text), "appearance page shows " + text);
}
assert.ok(renderToString(appearance.icon()).includes("<svg"));
console.log("themes (load, apply, switch, appearance page): OK");

// ---- dock: magnification curve
{
    const t = mod._dockTargetSize;
    assert.strictEqual(t(null, 44, 2, 6), 44, "pointer away: rest size");
    assert.strictEqual(t(0, 44, 2, 6), 88, "under the pointer: peak size");
    assert.strictEqual(t(44 * 6, 44, 2, 6), 44, "past the reach: rest size");
    let prev = 89;
    for (let d = 0; d <= 44 * 6; d += 11) { const v = t(d, 44, 2, 6); assert.ok(v <= prev && v >= 44, "falls off smoothly"); prev = v; }
    assert.strictEqual(t(-50, 44, 2, 6), t(50, 44, 2, 6), "symmetric");
    assert.ok(Math.abs(t(44 * 3, 44, 2, 6) - 44 * 1.382) < 0.01, "golden-ratio step at half reach");
}
