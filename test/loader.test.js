const assert = require("assert");
const path = require("path");
const fs = require("fs");
const OPT_IN = process.env.LOADER_FS_OPTIN === "1";
process.env.APPDATA = path.join(require("os").tmpdir(), "mdm-test-appdata-loader" + (OPT_IN ? "-fs" : ""));
fs.mkdirSync(path.join(process.env.APPDATA, "iDiscord"), { recursive: true });
fs.writeFileSync(path.join(process.env.APPDATA, "iDiscord", "settings.json"), JSON.stringify(OPT_IN ? { fullScreen: true, fullScreenChoice: true } : { fullScreen: true }));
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

// Full screen is off unless you turned it on yourself (an old saved "fullScreen: true" from when
// it was on for everyone doesn't count). F11 switches it either way.
const main = new BrowserWindow({ title: "Discord", minWidth: 940, webPreferences: { preload: "/orig/preload.js" } });
assert.strictEqual(main.options.fullscreenable, true, "full screen allowed on the main window");
assert.strictEqual(main.isFullScreen(), false);
main.emit("show");
if (OPT_IN) {
    assert.strictEqual(main.isFullScreen(), true, "opted in: main window opens in full screen");
    let prevented = false;
    main._input.forEach(fn => fn({ preventDefault() { prevented = true; } }, { type: "keyDown", key: "F11" }));
    assert.strictEqual(main.isFullScreen(), false, "F11 leaves full screen");
    assert.ok(prevented);
    console.log("loader (full screen opted in): OK");
    process.exit(0);
}
assert.strictEqual(main.isFullScreen(), false, "not opted in: stays a normal window");
let prevented = false;
main._input.forEach(fn => fn({ preventDefault() { prevented = true; } }, { type: "keyDown", key: "F11" }));
assert.strictEqual(main.isFullScreen(), true, "F11 enters full screen");
assert.ok(prevented);
main._input.forEach(fn => fn({ preventDefault() {} }, { type: "keyDown", key: "F11", control: true }));
assert.strictEqual(main.isFullScreen(), true, "Ctrl+F11 is left alone");
main._input.forEach(fn => fn({ preventDefault() {} }, { type: "keyDown", key: "F11" }));
assert.strictEqual(main.isFullScreen(), false, "F11 again leaves it");
const splash = new BrowserWindow({ title: "Discord Updater", width: 300, webPreferences: { preload: "/s.js" } });
splash.emit("show");
assert.strictEqual(splash.isFullScreen(), false, "small windows (splash) are never made full screen");

assert.strictEqual(BrowserWindow.name, "BrowserWindow");
assert.strictEqual(typeof BrowserWindow.getFocusedWindow, "function");
assert.ok(electron.app && electron.contextBridge, "other electron exports preserved");
const child = require("child_process").spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { LOADER_FS_OPTIN: "1" }), encoding: "utf8" });
assert.strictEqual(child.status, 0, child.stdout + child.stderr);
console.log("loader: OK");
