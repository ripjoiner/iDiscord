const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const appdata = fs.mkdtempSync(path.join(os.tmpdir(), "mdm-test-appdata-preload-"));
process.env.APPDATA = appdata;
const origPreload = path.join(appdata, "orig-preload.js");
fs.writeFileSync(origPreload, "globalThis.__ORIGINAL_PRELOAD_RAN = true;");
process.env.DISCORD_PRELOAD = origPreload;

require("../src/loader/preload.js");
const { exposed, executed } = require("electron").__test;
const api = exposed.iDiscordNative;

assert.ok(api, "bridge exposed");
assert.ok(executed.length >= 1, "renderer script executed");
assert.ok(executed.slice(1).every(c => c.includes("iDiscord-plugin-")), "everything after the renderer is a wrapped plugin file");
assert.ok(executed.some(c => c.includes("iDiscord-plugin-platform-indicators.js")), "platform indicators plugin loaded");
assert.ok(executed[0].includes("iDiscord"), "renderer source was what got executed");
assert.strictEqual(globalThis.__ORIGINAL_PRELOAD_RAN, true, "Discord's original preload still runs");

assert.deepStrictEqual(api.getSettings(), {}, "empty settings before first save");
assert.strictEqual(api.setSettings({ enabled: false, n: 3 }), true);
assert.deepStrictEqual(api.getSettings(), { enabled: false, n: 3 });
assert.strictEqual(api.setSettings("nope"), false, "rejects non-objects");
assert.strictEqual(api.setSettings([1]), false, "rejects arrays");
fs.writeFileSync(api.paths.settings, "{ broken json");
assert.deepStrictEqual(api.getSettings(), {}, "corrupt settings file falls back to empty");

api.log("hello");
assert.ok(fs.readFileSync(api.paths.log, "utf8").includes("[renderer] hello"));
assert.ok(api.getVersions && typeof api.getVersions() === "object");
console.log("preload: OK");
