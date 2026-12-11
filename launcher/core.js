// iDiscord Launcher: everything that touches files and Discord, with no window code.
// Installing works like iDiscord's command-line installer: Discord's app.asar is kept as
// _app.asar and a tiny app.asar (the shim) loads iDiscord first. The launcher keeps its own copy
// of iDiscord in %LOCALAPPDATA%\iDiscord\app and points every Discord at it.
"use strict";

// Electron's own fs treats any *.asar file as a folder, which would hide Discord's app.asar from
// us; original-fs is the plain file system. (Plain Node has no original-fs and no such problem.)
const fs = (function () { try { return require("original-fs"); } catch (_) { return require("fs"); } })();
const path = require("path");
const { spawn, spawnSync } = require("child_process");
// The shim code is iDiscord's own (src/loader/asar.js); the build copies it next to this file.
const { buildAsar, shimFiles, isShimAsar } = (function () {
    try { return require("./asar.js"); } catch (_) { return require("../src/loader/asar.js"); }
})();

const REPO = "ripjoiner/iDiscord";
// Files an iDiscord bundle may contain (same rule as the in-app updater).
const ALLOWED = /^(src\/.+\.(js|ts|css|json)|package\.json|README\.md|PLUGINS\.md|inject-canary\.bat|iDiscord Installer\.cmd|tools\/themes\/[\w.-]+)$/;

const os = require("os");

// On Windows each Discord lives in %LOCALAPPDATA%\<folder>\app-x.y.z; on a Mac it is an app
// bundle such as /Applications/Discord.app.
const CHANNELS = [
    { id: "stable", name: "Discord", folder: "Discord", exe: "Discord.exe", mac: "Discord", macData: "discord" },
    { id: "ptb", name: "Discord PTB", folder: "DiscordPTB", exe: "DiscordPTB.exe", mac: "Discord PTB", macData: "discordptb" },
    { id: "canary", name: "Discord Canary", folder: "DiscordCanary", exe: "DiscordCanary.exe", mac: "Discord Canary", macData: "discordcanary" }
];

// IDISCORD_TEST_* point everything at a fake install for tests.
function platform() { return process.env.IDISCORD_TEST_PLATFORM || process.platform; }
function isMac() { return platform() === "darwin"; }
function home() { return process.env.IDISCORD_TEST_HOME || os.homedir(); }
function localAppData() { return process.env.IDISCORD_TEST_LOCAL || process.env.LOCALAPPDATA || ""; }
function roamingAppData() { return process.env.IDISCORD_TEST_ROAMING || process.env.APPDATA || ""; }
function macAppFolders() { return process.env.IDISCORD_TEST_APPS ? [process.env.IDISCORD_TEST_APPS] : ["/Applications", path.join(home(), "Applications")]; }
function appDir() {
    return isMac() ? path.join(home(), "Library", "Application Support", "iDiscord", "app") : path.join(localAppData(), "iDiscord", "app");
}
// Where iDiscord keeps settings and its log (the same place iDiscord's loader uses).
function dataDir() { return path.join(isMac() ? path.join(home(), ".config") : roamingAppData(), "iDiscord"); }
function macBundle(ch) {
    for (const dir of macAppFolders()) {
        const app = path.join(dir, ch.mac + ".app");
        if (fs.existsSync(path.join(app, "Contents", "Resources"))) return app;
    }
    return null;
}

function compareVersions(a, b) {
    const pa = String(a || "0").replace(/^v|^app-/, "").split(".").map(n => parseInt(n, 10) || 0);
    const pb = String(b || "0").replace(/^v|^app-/, "").split(".").map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d) return d;
    }
    return 0;
}

// Newer Discord for Mac: /Applications/Discord.app is only a small launcher (no app.asar). It
// installs the real app into ~/Library/Application Support/discord/app-<version>/Discord.app,
// and each Discord update adds a new app-<version> folder. Newest first.
// -> { res } | { blocked: true } (macOS refused to list the folder) | null
function macHostResources(ch) {
    const base = path.join(home(), "Library", "Application Support", ch.macData);
    let names;
    try { names = fs.readdirSync(base); } catch (e) {
        return e && (e.code === "EPERM" || e.code === "EACCES") ? { blocked: true, folder: base } : null;
    }
    const versions = names.filter(n => /^app-\d+(\.\d+)*$/.test(n)).sort(compareVersions).reverse();
    for (const v of versions) {
        let bundles = [];
        try { bundles = fs.readdirSync(path.join(base, v)).filter(n => /\.app$/.test(n)); } catch (_) { continue; }
        bundles.sort((a, b) => (b === ch.mac + ".app") - (a === ch.mac + ".app"));   // the expected name first
        for (const b of bundles) {
            const res = path.join(base, v, b, "Contents", "Resources");
            if (fs.existsSync(path.join(res, "app.asar")) || fs.existsSync(path.join(res, "_app.asar"))) return { res };
        }
    }
    return null;
}

function macResources(ch) {
    const app = macBundle(ch);
    if (!app) return null;
    const res = path.join(app, "Contents", "Resources");
    if (fs.existsSync(path.join(res, "app.asar")) || fs.existsSync(path.join(res, "_app.asar"))) return { res };   // older Discord
    return macHostResources(ch) || { launcherOnly: true };
}

function resourcesDir(ch) {
    if (isMac()) { const m = macResources(ch); return m && m.res ? m.res : null; }
    const root = path.join(localAppData(), ch.folder);
    if (!fs.existsSync(root)) return null;
    const apps = fs.readdirSync(root).filter(n => /^app-\d+(\.\d+)*$/.test(n)).sort(compareVersions);
    if (!apps.length) return null;
    return path.join(root, apps[apps.length - 1], "resources");
}

// The loader file a shim app.asar points at, read back out of the shim.
function shimLoaderPath(buf) {
    const text = buf.toString("utf8");
    const re = /require\(("(?:[^"\\]|\\.)*")\);/g;
    let m;
    while ((m = re.exec(text))) {
        try { const p = JSON.parse(m[1]); if (/loader\.js$/i.test(p)) return p; } catch (_) {}
    }
    return null;
}

function versionAt(loaderPath) {
    try {
        const pkg = path.join(path.dirname(loaderPath), "..", "..", "package.json");
        return JSON.parse(fs.readFileSync(pkg, "utf8")).version || null;
    } catch (_) { return null; }
}

function isRunning(ch) {
    if (process.env.IDISCORD_TEST_PLATFORM) return false;
    if (process.platform === "darwin") return spawnSync("pgrep", ["-x", ch.mac]).status === 0;
    if (process.platform !== "win32") return false;
    const res = spawnSync("tasklist", ["/FI", "IMAGENAME eq " + ch.exe, "/NH"], { encoding: "utf8", windowsHide: true });
    return String(res.stdout || "").toLowerCase().includes(ch.exe.toLowerCase());
}

// macOS only lets an app change another app once you allow it under App Management.
function explainMacPermission(err, ch) {
    if (isMac() && err && (err.code === "EPERM" || err.code === "EACCES")) {
        const e = new Error("macOS didn't let the launcher change " + ch.name + ". Open System Settings > Privacy & Security > App Management, turn on iDiscord Launcher, then try again.");
        e.code = err.code;
        return e;
    }
    return err;
}

// What the launcher knows about each Discord on this PC.
function scan() {
    return CHANNELS.map(ch => {
        const out = { id: ch.id, name: ch.name, present: false, state: "missing", version: null, managed: false, running: false };
        if (isMac()) {
            const m = macResources(ch);
            if (!m) return out;
            if (!m.res) {
                // Discord is there, but its real app isn't reachable (yet).
                out.present = true;
                out.state = m.blocked ? "blocked" : "not-set-up";
                out.running = isRunning(ch);
                return out;
            }
        }
        const res = resourcesDir(ch);
        if (!res) return out;
        out.present = true;
        out.resources = res;
        out.running = isRunning(ch);
        const asar = path.join(res, "app.asar");
        const backup = path.join(res, "_app.asar");
        const otherMod = fs.existsSync(path.join(res, "app")) && !fs.existsSync(path.join(res, "app", ".idiscord"));
        let buf = null;
        try { buf = fs.readFileSync(asar); } catch (_) {}
        if (buf && isShimAsar(buf)) {
            const loader = shimLoaderPath(buf);
            out.state = fs.existsSync(backup) ? "installed" : "broken";
            out.loader = loader;
            out.version = loader ? versionAt(loader) : null;
            out.managed = !!loader && path.resolve(loader).toLowerCase() === path.resolve(appDir(), "src", "loader", "loader.js").toLowerCase();
            if (loader && !fs.existsSync(loader)) out.state = "broken";
        } else if (otherMod) {
            out.state = "other-mod";
        } else if (buf) {
            out.state = fs.existsSync(backup) ? "other-mod" : "not-installed";
        } else {
            out.state = fs.existsSync(backup) ? "broken" : "missing";
        }
        return out;
    });
}

function managedVersion() { return versionAt(path.join(appDir(), "src", "loader", "loader.js")); }

// ---- getting iDiscord

function checkBundle(bundle) {
    if (!bundle || typeof bundle.version !== "string" || !bundle.files || typeof bundle.files !== "object") throw new Error("The iDiscord download is damaged.");
    const names = Object.keys(bundle.files);
    for (const n of names) {
        if (!ALLOWED.test(n) || n.includes("..") || typeof bundle.files[n] !== "string") throw new Error("The iDiscord download contains an unexpected file: " + n);
    }
    if (!names.includes("src/loader/loader.js") || !names.includes("src/renderer/renderer.js") || !names.includes("src/loader/preload.js")) throw new Error("The iDiscord download is incomplete.");
    return bundle;
}

// Latest release from GitHub; falls back to the copy built into the launcher when offline.
async function latest(fetchFn, embeddedPath) {
    let embedded = null;
    try { embedded = checkBundle(JSON.parse(fs.readFileSync(embeddedPath, "utf8"))); } catch (_) {}
    try {
        const rel = await (await fetchFn("https://api.github.com/repos/" + REPO + "/releases/latest", { headers: { "User-Agent": "iDiscord-Launcher", Accept: "application/vnd.github+json" } })).json();
        const asset = (rel.assets || []).find(a => a.name === "idiscord-update.json");
        const version = String(rel.tag_name || "").replace(/^v/, "");
        if (!asset || !version) throw new Error("no update file in the latest release");
        if (embedded && compareVersions(embedded.version, version) >= 0) return { version: embedded.version, source: "built-in", load: async () => embedded };
        return {
            version, source: "github",
            load: async () => checkBundle(await (await fetchFn(asset.browser_download_url, { headers: { "User-Agent": "iDiscord-Launcher" } })).json())
        };
    } catch (err) {
        if (embedded) return { version: embedded.version, source: "offline", load: async () => embedded };
        throw new Error("Couldn't reach GitHub to download iDiscord. Check your connection and try again.");
    }
}

// Writes the bundle into the launcher's folder. Everything goes to a new folder first and is
// swapped in at the end, so a failure never leaves half a copy.
function writeBundle(bundle) {
    const dir = appDir();
    const next = dir + ".new";
    const old = dir + ".old";
    fs.rmSync(next, { recursive: true, force: true });
    for (const [name, text] of Object.entries(bundle.files)) {
        const file = path.join(next, ...name.split("/"));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
    }
    fs.rmSync(old, { recursive: true, force: true });
    if (fs.existsSync(dir)) fs.renameSync(dir, old);
    fs.renameSync(next, dir);
    fs.rmSync(old, { recursive: true, force: true });
    return path.join(dir, "src", "loader", "loader.js");
}

// ---- Discord

function channel(id) {
    const ch = CHANNELS.find(c => c.id === id);
    if (!ch) throw new Error("Unknown Discord: " + id);
    return ch;
}

function install(id, loaderPath) {
    const ch = channel(id);
    try { installInto(ch, loaderPath); } catch (err) { throw explainMacPermission(err, ch); }
}
function installInto(ch, loaderPath) {
    const res = resourcesDir(ch);
    if (!res) throw new Error(ch.name + " isn't installed on this PC.");
    const asar = path.join(res, "app.asar");
    const backup = path.join(res, "_app.asar");
    const legacy = path.join(res, "app");
    if (fs.existsSync(legacy)) {
        if (!fs.existsSync(path.join(legacy, ".idiscord")) && !fs.existsSync(path.join(legacy, ".mydiscordmod"))) {
            throw new Error(ch.name + " has another mod installed. Uninstall it first, then try again.");
        }
        fs.rmSync(legacy, { recursive: true, force: true });
    }
    let buf = null;
    try { buf = fs.readFileSync(asar); } catch (_) {}
    if (buf && isShimAsar(buf)) {
        if (!fs.existsSync(backup)) throw new Error(ch.name + "'s original files are missing. Reinstall Discord, then try again.");
    } else if (buf) {
        if (fs.existsSync(backup)) throw new Error(ch.name + " has another mod installed. Uninstall it first, then try again.");
        fs.renameSync(asar, backup);
    } else if (!fs.existsSync(backup)) {
        throw new Error(ch.name + "'s files weren't found. Reinstall Discord, then try again.");
    }
    fs.writeFileSync(asar, buildAsar(shimFiles(loaderPath)));
}

function uninstall(id) {
    const ch = channel(id);
    try { uninstallFrom(ch); } catch (err) { throw explainMacPermission(err, ch); }
}
function uninstallFrom(ch) {
    const res = resourcesDir(ch);
    if (!res) return;
    const asar = path.join(res, "app.asar");
    const backup = path.join(res, "_app.asar");
    let buf = null;
    try { buf = fs.readFileSync(asar); } catch (_) {}
    if (buf && isShimAsar(buf)) {
        if (!fs.existsSync(backup)) throw new Error(ch.name + "'s original files are missing, so they can't be put back. Reinstall Discord instead.");
        fs.unlinkSync(asar);
    }
    if (!fs.existsSync(asar) && fs.existsSync(backup)) fs.renameSync(backup, asar);
    const legacy = path.join(res, "app");
    if (fs.existsSync(path.join(legacy, ".idiscord"))) fs.rmSync(legacy, { recursive: true, force: true });
}

// The launcher's copy of iDiscord, once no Discord uses it. Settings in %APPDATA% are kept.
function removeFilesIfUnused() {
    if (scan().some(c => c.state === "installed" && c.managed)) return false;
    fs.rmSync(appDir(), { recursive: true, force: true });
    return true;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Closes Discord completely (it otherwise keeps running in the tray).
async function close(id) {
    const ch = channel(id);
    if (!isRunning(ch)) return false;
    if (process.platform === "darwin") spawnSync("osascript", ["-e", 'quit app "' + ch.mac + '"']);
    else spawnSync("taskkill", ["/IM", ch.exe, "/T"], { windowsHide: true });
    for (let i = 0; i < 20 && isRunning(ch); i++) await sleep(250);
    if (isRunning(ch)) {
        if (process.platform === "darwin") spawnSync("pkill", ["-x", ch.mac]);
        else spawnSync("taskkill", ["/IM", ch.exe, "/T", "/F"], { windowsHide: true });
    }
    for (let i = 0; i < 20 && isRunning(ch); i++) await sleep(250);
    if (isRunning(ch)) throw new Error(ch.name + " wouldn't close. Quit it " + (process.platform === "darwin" ? "from the Dock" : "from the system tray") + " and try again.");
    await sleep(400); // let Windows release its files
    return true;
}

function open(id) {
    const ch = channel(id);
    if (process.platform === "darwin") {
        const app = macBundle(ch);
        if (!app) return false;
        spawn("open", [app], { detached: true, stdio: "ignore" }).unref();
        return true;
    }
    const updater = path.join(localAppData(), ch.folder, "Update.exe");
    if (process.platform !== "win32" || !fs.existsSync(updater)) return false;
    spawn(updater, ["--processStart", ch.exe], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    return true;
}

module.exports = {
    CHANNELS, REPO, scan, latest, checkBundle, writeBundle, install, uninstall, removeFilesIfUnused,
    close, open, isRunning, compareVersions, shimLoaderPath, managedVersion, appDir, dataDir
};
