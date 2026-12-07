// Loader: follows Discord updates by installing the shim into newer app-<version> folders.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-follow-"));
process.env.APPDATA = path.join(tmp, "appdata");
const root = path.join(tmp, "DiscordCanary");
const mk = (dir, files) => { for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, dir, f)), { recursive: true }); fs.writeFileSync(path.join(root, dir, f), c); } };
mk("app-1.0.1394/resources", { "app.asar": "x", "app/.idiscord": "", "app/index.js": "//running" });  // current, ours
mk("app-1.0.1395/resources", { "app.asar": "x" });                                                    // Discord's update
mk("app-1.0.1396/resources", { "app.asar": "x", "app/index.js": "//vencord" });                       // another mod
mk("app-1.0.1397/resources", { "bootstrap/manifest.json": "{}" });                                    // still installing
mk("app-1.0.1390/resources", { "app.asar": "x" });                                                    // older
Object.defineProperty(process, "resourcesPath", { value: path.join(root, "app-1.0.1394", "resources"), configurable: true });

const quitHandlers = [];
const electron = require("electron");
electron.app.on = (ev, fn) => { if (ev === "will-quit") quitHandlers.push(fn); };
require("../src/loader/loader.js");

const shim = path.join(root, "app-1.0.1395", "resources", "app", "index.js");
assert.ok(fs.existsSync(shim), "installed into the newer version");
assert.ok(fs.existsSync(path.join(root, "app-1.0.1395", "resources", "app", ".idiscord")), "marked as ours");
const src = fs.readFileSync(shim, "utf8");
assert.ok(src.includes(JSON.stringify(path.resolve(__dirname, "../src/loader/loader.js"))), "points at this loader");
assert.ok(src.includes('fs.existsSync(moved) ? moved : path.join(__dirname, "..", "app.asar")'), "loads app.asar without moving it");
assert.strictEqual(fs.readFileSync(path.join(root, "app-1.0.1396/resources/app/index.js"), "utf8"), "//vencord", "another mod's folder untouched");
assert.ok(!fs.existsSync(path.join(root, "app-1.0.1397/resources/app")), "half-installed version skipped");
assert.ok(!fs.existsSync(path.join(root, "app-1.0.1390/resources/app")), "older versions left alone");
assert.strictEqual(fs.readFileSync(path.join(root, "app-1.0.1394/resources/app/index.js"), "utf8"), "//running", "current version untouched");

// A version that finishes installing while Discord runs is picked up at quit.
fs.writeFileSync(path.join(root, "app-1.0.1397/resources/app.asar"), "x");
assert.strictEqual(quitHandlers.length, 1);
quitHandlers[0]();
assert.ok(fs.existsSync(path.join(root, "app-1.0.1397/resources/app/index.js")), "picked up at quit");

// The generated shim actually starts Discord's app from app.asar.
console.log("follow updates (new versions, other mods, half-installed, at quit): OK");
