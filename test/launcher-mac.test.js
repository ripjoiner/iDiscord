// The launcher on a Mac: Discord as /Applications/Discord.app, against a fake install.
const assert = require("assert");
const fs = (function () { try { return require("original-fs"); } catch (_) { return require("fs"); } })();
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-launcher-mac-"));
process.env.IDISCORD_TEST_PLATFORM = "darwin";
process.env.IDISCORD_TEST_APPS = path.join(tmp, "Applications");
process.env.IDISCORD_TEST_HOME = path.join(tmp, "home");
const core = require("../launcher/core.js");
const { isShimAsar } = require("../src/loader/asar.js");

const res = path.join(tmp, "Applications", "Discord.app", "Contents", "Resources");
fs.mkdirSync(res, { recursive: true });
fs.writeFileSync(path.join(res, "app.asar"), "DISCORD-MAC");

const bundle = { version: "1.0.0", files: {
    "package.json": JSON.stringify({ version: "1.0.0" }),
    "src/loader/loader.js": "//", "src/loader/preload.js": "//", "src/renderer/renderer.js": "//"
} };

let s = core.scan();
assert.deepStrictEqual(s.map(c => c.state), ["not-installed", "missing", "missing"]);
assert.strictEqual(s[0].resources, res);
assert.strictEqual(core.appDir(), path.join(tmp, "home", "Library", "Application Support", "iDiscord", "app"));
assert.strictEqual(core.dataDir(), path.join(tmp, "home", ".config", "iDiscord"), "same folder iDiscord's loader uses on a Mac");

const loader = core.writeBundle(bundle);
core.install("stable", loader);
assert.ok(isShimAsar(fs.readFileSync(path.join(res, "app.asar"))));
assert.strictEqual(fs.readFileSync(path.join(res, "_app.asar"), "utf8"), "DISCORD-MAC");
s = core.scan();
assert.strictEqual(s[0].state, "installed"); assert.strictEqual(s[0].version, "1.0.0"); assert.strictEqual(s[0].managed, true);

core.uninstall("stable");
assert.strictEqual(fs.readFileSync(path.join(res, "app.asar"), "utf8"), "DISCORD-MAC");

// macOS blocking the change (App Management not allowed) gets a clear message, and nothing changes.
const realRename = fs.renameSync;
fs.renameSync = () => { const e = new Error("operation not permitted"); e.code = "EPERM"; throw e; };
assert.throws(() => core.install("stable", loader), /App Management/);
fs.renameSync = realRename;
assert.strictEqual(fs.readFileSync(path.join(res, "app.asar"), "utf8"), "DISCORD-MAC");

fs.rmSync(tmp, { recursive: true, force: true });
console.log("launcher on a Mac (Discord.app, install, uninstall, App Management message): OK");
