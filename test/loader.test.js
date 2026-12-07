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

assert.strictEqual(BrowserWindow.name, "BrowserWindow");
assert.strictEqual(typeof BrowserWindow.getFocusedWindow, "function");
assert.ok(electron.app && electron.contextBridge, "other electron exports preserved");
console.log("loader: OK");
