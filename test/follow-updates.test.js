// Loader: follows Discord updates by installing the app.asar shim into newer app-<version> folders.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { isShimAsar } = require("../src/loader/asar.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-follow-"));
process.env.APPDATA = path.join(tmp, "appdata");
const root = path.join(tmp, "DiscordCanary");
const mk = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, dir, f)), { recursive: true }); fs.writeFileSync(path.join(root, dir, f), c); } };
mk("app-1.0.1394/resources", { "app.asar": "running", "_app.asar": "orig" });                  // current
mk("app-1.0.1395/resources", { "app.asar": "DISCORD-1395" });                                   // Discord's update
mk("app-1.0.1396/resources", { "app.asar": "DISCORD-1396", "app/index.js": "//other mod" });    // another mod
mk("app-1.0.1397/resources", { "bootstrap/manifest.json": "{}" });                              // still installing
mk("app-1.0.1390/resources", { "app.asar": "old" });                                            // older
Object.defineProperty(process, "resourcesPath", { value: path.join(root, "app-1.0.1394", "resources"), configurable: true });

const quitHandlers = [];
require("electron").app.on = (ev, fn) => { if (ev === "will-quit") quitHandlers.push(fn); };
const ipc = {}, calls = [];
require("electron").ipcMain = { on: (ch, fn) => { ipc[ch] = fn; } };
require("electron").app.relaunch = () => calls.push("relaunch");
require("electron").app.exit = code => calls.push("exit " + code);
require("../src/loader/loader.js");

const r = v => path.join(root, v, "resources");
assert.strictEqual(fs.readFileSync(path.join(r("app-1.0.1395"), "_app.asar"), "utf8"), "DISCORD-1395", "Discord's app kept as _app.asar");
const shim = fs.readFileSync(path.join(r("app-1.0.1395"), "app.asar"));
assert.ok(isShimAsar(shim), "app.asar is now iDiscord's shim");
assert.ok(shim.toString("utf8").includes(JSON.stringify(path.resolve(__dirname, "../src/loader/loader.js"))), "points at this loader");
assert.strictEqual(fs.readFileSync(path.join(r("app-1.0.1396"), "app.asar"), "utf8"), "DISCORD-1396", "another mod's install untouched");
assert.ok(!fs.existsSync(path.join(r("app-1.0.1397"), "app.asar")), "half-installed version skipped");
assert.strictEqual(fs.readFileSync(path.join(r("app-1.0.1390"), "app.asar"), "utf8"), "old", "older versions left alone");

// Running it again changes nothing (already installed).
quitHandlers[0]();
assert.strictEqual(fs.readFileSync(path.join(r("app-1.0.1395"), "_app.asar"), "utf8"), "DISCORD-1395", "not installed twice");

// A version that finishes installing while Discord runs is picked up at quit.
fs.writeFileSync(path.join(r("app-1.0.1397"), "app.asar"), "DISCORD-1397");
quitHandlers[0]();
assert.ok(isShimAsar(fs.readFileSync(path.join(r("app-1.0.1397"), "app.asar"))), "picked up at quit");
// "Restart Discord" after an update: the settings page asks the main process to relaunch.
assert.deepStrictEqual(Object.keys(ipc).sort(), ["idiscord:fullscreen", "idiscord:quit", "idiscord:relaunch"], "only these messages are handled");
{
    // Full screen toggle from settings reaches the window that sent it.
    const electron = require("electron"), seen = [];
    const realFrom = electron.BrowserWindow && electron.BrowserWindow.fromWebContents;
    if (electron.BrowserWindow) electron.BrowserWindow.fromWebContents = () => ({ setFullScreen: v => seen.push(v) });
    ipc["idiscord:fullscreen"]({ sender: {} }, true);
    ipc["idiscord:fullscreen"]({ sender: {} }, 0);
    if (electron.BrowserWindow) { electron.BrowserWindow.fromWebContents = realFrom; assert.deepStrictEqual(seen, [true, false]); }
}
ipc["idiscord:relaunch"]();
assert.deepStrictEqual(calls, ["relaunch", "exit 0"]);
console.log("follow updates (app.asar shim, other mods, half-installed, at quit, idempotent, restart): OK");
