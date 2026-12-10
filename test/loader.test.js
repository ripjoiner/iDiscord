const assert = require("assert");
const path = require("path");
process.env.APPDATA = path.join(require("os").tmpdir(), "mdm-test-appdata-loader");
require("../src/loader/loader.js");

const electron = require("electron");
const { BrowserWindow } = electron;

// Discord's real main window: preload + title -> must be redirected to ours.
const w = new BrowserWindow({ title: "Discord", webPreferences: { preload: "/orig/preload.js", sandbox: true } });
assert.strictEqual(w.options.webPreferences.preload, path.resolve(__dirname, "../src/loader/preload.js"));
assert.strictEqual(w.options.webPreferences.sandbox, false);
assert.strictEqual(process.env.DISCORD_PRELOAD, "/orig/preload.js");

// Any other window (no title / no preload) must be left completely alone.
const other = new BrowserWindow({ webPreferences: { preload: "/x.js", sandbox: true } });
assert.strictEqual(other.options.webPreferences.preload, "/x.js");
assert.strictEqual(other.options.webPreferences.sandbox, true);
const bare = new BrowserWindow({});
assert.deepStrictEqual(bare.options, {});

// Full screen: the main window goes full screen the first time it's shown; F11 switches it.
const main = new BrowserWindow({ title: "Discord", minWidth: 940, webPreferences: { preload: "/orig/preload.js" } });
assert.strictEqual(main.options.fullscreenable, true, "full screen allowed on the main window");
assert.strictEqual(main.isFullScreen(), false);
main.emit("show");
assert.strictEqual(main.isFullScreen(), true, "main window opens in full screen");
let prevented = false;
main._input.forEach(fn => fn({ preventDefault() { prevented = true; } }, { type: "keyDown", key: "F11" }));
assert.strictEqual(main.isFullScreen(), false, "F11 leaves full screen");
assert.ok(prevented);
main._input.forEach(fn => fn({ preventDefault() {} }, { type: "keyDown", key: "F11", control: true }));
assert.strictEqual(main.isFullScreen(), false, "Ctrl+F11 is left alone");
// Discord leaving full screen while starting is undone; after the user's own F11 it isn't.
main.setFullScreen(true);
assert.strictEqual(main.isFullScreen(), true);
const splash = new BrowserWindow({ title: "Discord Updater", width: 300, webPreferences: { preload: "/s.js" } });
splash.emit("show");
assert.strictEqual(splash.isFullScreen(), false, "small windows (splash) are never made full screen");

assert.strictEqual(BrowserWindow.name, "BrowserWindow");
assert.strictEqual(typeof BrowserWindow.getFocusedWindow, "function");
assert.ok(electron.app && electron.contextBridge, "other electron exports preserved");
console.log("loader: OK");
