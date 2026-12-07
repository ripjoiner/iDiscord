// Installer (src/injector/cli.ts) against a fake Discord install: install, status, uninstall,
// upgrading an older folder-style install, and refusing another mod's files.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { isShimAsar } = require("../src/loader/asar.js");

const base = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-inj-"));
const res = path.join(base, "DiscordCanary", "app-1.0.1394", "resources");
fs.mkdirSync(res, { recursive: true });
fs.writeFileSync(path.join(res, "app.asar"), "DISCORD");
const cli = (cmd) => spawnSync(process.execPath, [require.resolve("tsx/cli"), path.join(__dirname, "../src/injector/cli.ts"), cmd, "canary"],
    { env: Object.assign({}, process.env, { DISCORD_BASE_DIR: base }), encoding: "utf8" });

let out = cli("install");
assert.strictEqual(out.status, 0, out.stderr);
assert.strictEqual(fs.readFileSync(path.join(res, "_app.asar"), "utf8"), "DISCORD");
assert.ok(isShimAsar(fs.readFileSync(path.join(res, "app.asar"))));
assert.ok(/injected by this tool : yes/.test(cli("status").stdout));
out = cli("install");
assert.strictEqual(out.status, 0, "repair over an existing install works: " + out.stderr);
assert.strictEqual(fs.readFileSync(path.join(res, "_app.asar"), "utf8"), "DISCORD", "original kept");

out = cli("uninstall");
assert.strictEqual(out.status, 0, out.stderr);
assert.strictEqual(fs.readFileSync(path.join(res, "app.asar"), "utf8"), "DISCORD", "restored");
assert.ok(!fs.existsSync(path.join(res, "_app.asar")));

// Older iDiscord installs used a resources/app folder; installing upgrades them.
fs.renameSync(path.join(res, "app.asar"), path.join(res, "_app.asar"));
fs.mkdirSync(path.join(res, "app")); fs.writeFileSync(path.join(res, "app", ".idiscord"), ""); fs.writeFileSync(path.join(res, "app", "index.js"), "//old");
out = cli("install");
assert.strictEqual(out.status, 0, out.stderr);
assert.ok(!fs.existsSync(path.join(res, "app")), "old folder removed");
assert.ok(isShimAsar(fs.readFileSync(path.join(res, "app.asar"))));
cli("uninstall");

// Another mod's folder is never touched.
fs.mkdirSync(path.join(res, "app")); fs.writeFileSync(path.join(res, "app", "index.js"), "//vencord");
out = cli("install");
assert.notStrictEqual(out.status, 0);
assert.ok(/another mod/.test(out.stderr));
assert.strictEqual(fs.readFileSync(path.join(res, "app.asar"), "utf8"), "DISCORD", "nothing changed");
console.log("injector (install, repair, uninstall, upgrade from folder installs, other mods): OK");
