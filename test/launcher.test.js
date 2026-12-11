// The launcher's install logic, against a fake Discord install.
const assert = require("assert");
const fs = (function () { try { return require("original-fs"); } catch (_) { return require("fs"); } })();
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-launcher-"));
process.env.IDISCORD_TEST_PLATFORM = "win32"; // the Windows layout, whatever this test runs on
process.env.IDISCORD_TEST_LOCAL = path.join(tmp, "Local");
process.env.IDISCORD_TEST_ROAMING = path.join(tmp, "Roaming");
const core = require("../launcher/core.js");
const { isShimAsar, buildAsar, shimFiles } = require("../src/loader/asar.js");

function fakeDiscord(folder, versions) {
    for (const v of versions) {
        const res = path.join(tmp, "Local", folder, "app-" + v, "resources");
        fs.mkdirSync(res, { recursive: true });
        fs.writeFileSync(path.join(res, "app.asar"), "DISCORD-" + v);
    }
    return path.join(tmp, "Local", folder, "app-" + versions[versions.length - 1], "resources");
}
const stable = fakeDiscord("Discord", ["1.0.9000", "1.0.9273"]);
const canary = fakeDiscord("DiscordCanary", ["1.0.1401"]);

function bundle(version) {
    return { version, files: {
        "package.json": JSON.stringify({ version }),
        "src/loader/loader.js": "// loader " + version,
        "src/loader/preload.js": "// preload",
        "src/renderer/renderer.js": "// renderer"
    } };
}

(async () => {
    // Detection
    let s = core.scan();
    assert.deepStrictEqual(s.map(c => c.state), ["not-installed", "missing", "not-installed"]);
    assert.ok(s[0].resources.endsWith(path.join("app-1.0.9273", "resources")), "newest app folder");

    // A bundle with a file outside the allowed set is refused
    assert.throws(() => core.checkBundle({ version: "1", files: Object.assign({}, bundle("1").files, { "../evil.js": "x" }) }), /unexpected file/);
    assert.throws(() => core.checkBundle({ version: "1", files: { "package.json": "{}" } }), /incomplete/);

    // Install
    const loader = core.writeBundle(core.checkBundle(bundle("0.9.0")));
    assert.strictEqual(loader, path.join(core.appDir(), "src", "loader", "loader.js"));
    core.install("stable", loader);
    assert.ok(isShimAsar(fs.readFileSync(path.join(stable, "app.asar"))), "shim written");
    assert.strictEqual(fs.readFileSync(path.join(stable, "_app.asar"), "utf8"), "DISCORD-1.0.9273", "Discord kept");
    s = core.scan();
    assert.strictEqual(s[0].state, "installed");
    assert.strictEqual(s[0].version, "0.9.0");
    assert.strictEqual(s[0].managed, true);
    core.install("stable", loader); // twice is fine
    assert.strictEqual(fs.readFileSync(path.join(stable, "_app.asar"), "utf8"), "DISCORD-1.0.9273");

    // An install from another folder (a developer copy) is recognised and moved on update
    const devLoader = path.join(tmp, "dev", "src", "loader", "loader.js");
    fs.mkdirSync(path.dirname(devLoader), { recursive: true });
    fs.writeFileSync(devLoader, "//");
    fs.writeFileSync(path.join(tmp, "dev", "package.json"), JSON.stringify({ version: "0.8.0" }));
    fs.renameSync(path.join(canary, "app.asar"), path.join(canary, "_app.asar"));
    fs.writeFileSync(path.join(canary, "app.asar"), buildAsar(shimFiles(devLoader)));
    s = core.scan();
    assert.strictEqual(s[2].state, "installed");
    assert.strictEqual(s[2].version, "0.8.0");
    assert.strictEqual(s[2].managed, false);
    core.install("canary", loader);
    assert.strictEqual(core.scan()[2].managed, true, "now points at the launcher's copy");
    assert.strictEqual(fs.readFileSync(path.join(canary, "_app.asar"), "utf8"), "DISCORD-1.0.1401");

    // Updating swaps the files in place
    core.writeBundle(bundle("0.9.1"));
    assert.strictEqual(core.scan()[0].version, "0.9.1");
    assert.ok(!fs.existsSync(core.appDir() + ".new") && !fs.existsSync(core.appDir() + ".old"), "no leftovers");

    // Another mod is never touched
    const ptb = fakeDiscord("DiscordPTB", ["1.0.100"]);
    fs.mkdirSync(path.join(ptb, "app"));
    assert.strictEqual(core.scan()[1].state, "other-mod");
    assert.throws(() => core.install("ptb", loader), /another mod/);
    assert.strictEqual(fs.readFileSync(path.join(ptb, "app.asar"), "utf8"), "DISCORD-1.0.100");

    // Uninstall restores Discord exactly; files go once nothing uses them
    core.uninstall("stable");
    assert.strictEqual(fs.readFileSync(path.join(stable, "app.asar"), "utf8"), "DISCORD-1.0.9273");
    assert.ok(!fs.existsSync(path.join(stable, "_app.asar")));
    assert.strictEqual(core.removeFilesIfUnused(), false, "canary still uses them");
    core.uninstall("canary");
    assert.strictEqual(fs.readFileSync(path.join(canary, "app.asar"), "utf8"), "DISCORD-1.0.1401");
    assert.strictEqual(core.removeFilesIfUnused(), true);
    assert.ok(!fs.existsSync(core.appDir()));

    // Getting iDiscord: newer on GitHub wins; offline falls back to the built-in copy
    const embedded = path.join(tmp, "bundle.json");
    fs.writeFileSync(embedded, JSON.stringify(bundle("0.9.0")));
    const fakeFetch = (responses) => async (url) => ({ json: async () => { if (!(url in responses)) throw new Error("offline"); return responses[url]; } });
    const api = "https://api.github.com/repos/" + core.REPO + "/releases/latest";
    let l = await core.latest(fakeFetch({ [api]: { tag_name: "v0.9.2", assets: [{ name: "idiscord-update.json", browser_download_url: "https://x/u.json" }] }, "https://x/u.json": bundle("0.9.2") }), embedded);
    assert.strictEqual(l.version, "0.9.2"); assert.strictEqual(l.source, "github");
    assert.strictEqual((await l.load()).version, "0.9.2");
    l = await core.latest(fakeFetch({}), embedded);
    assert.strictEqual(l.source, "offline"); assert.strictEqual(l.version, "0.9.0");
    await assert.rejects(core.latest(fakeFetch({}), path.join(tmp, "none.json")), /Couldn't reach GitHub/);

    fs.rmSync(tmp, { recursive: true, force: true });
    console.log("launcher (detect, install, move dev installs, update, other mods, uninstall, download/offline): OK");
})().catch(e => { console.error(e); process.exit(1); });
