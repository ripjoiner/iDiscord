// Runs in Discord's window before the page's own scripts (the "preload" stage).
// It has Node access, the page does not, so this is the bridge for the few things
// the renderer needs: reading/writing our settings file and logging.

const { contextBridge, webFrame } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dataDir = path.join(process.env.APPDATA || path.join(os.homedir(), ".config"), "iDiscord");
const settingsFile = path.join(dataDir, "settings.json");
const logFile = path.join(dataDir, "loader.log");
const themesDir = path.join(__dirname, "..", "themes");

// Theme files are plain CSS with a header comment, e.g.
//   /**
//    * @name Liquid Glass
//    * @description ...
//    */
// Read fresh on every call so edits show up after "Reload themes" without restarting Discord.
function readThemes() {
    let files = [];
    try {
        files = fs.readdirSync(themesDir).filter(f => f.toLowerCase().endsWith(".css")).sort();
    } catch (_) {
        return [];
    }
    const themes = [];
    for (const file of files) {
        try {
            const css = fs.readFileSync(path.join(themesDir, file), "utf8");
            const header = (css.match(/^\s*\/\*\*([\s\S]*?)\*\//) || [])[1] || "";
            const meta = key => ((header.match(new RegExp("@" + key + "[ \\t]+(.+)")) || [])[1] || "").trim();
            themes.push({
                id: file.replace(/\.css$/i, ""),
                name: meta("name") || file.replace(/\.css$/i, ""),
                description: meta("description"),
                author: meta("author"),
                order: Number(meta("order")) || 100,
                preview: meta("preview"),
                css
            });
        } catch (_) {}
    }
    return themes.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

// Download an image for a plugin (e.g. a custom badge icon) and return it as a data: URL.
// Discord's page may only load images from a short list of hosts, but data: URLs are always allowed,
// so plugins store icons inline. Limited to http(s), image types, 2 MB, 10 seconds.
async function fetchImage(url) {
    let parsed;
    try {
        parsed = new URL(String(url));
    } catch (_) {
        throw new Error("That isn't a valid link.");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Only http and https links work.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
        const res = await fetch(parsed.href, { signal: controller.signal, redirect: "follow" });
        if (!res.ok) throw new Error("The server answered " + res.status + ".");
        const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (!type.startsWith("image/")) throw new Error("That link isn't an image.");
        const declared = Number(res.headers.get("content-length") || 0);
        if (declared > 2 * 1024 * 1024) throw new Error("That image is over 2 MB.");
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 2 * 1024 * 1024) throw new Error("That image is over 2 MB.");
        return "data:" + type + ";base64," + buf.toString("base64");
    } catch (err) {
        if (err && err.name === "AbortError") throw new Error("The image took too long to download.");
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

function readSettings() {
    try {
        const parsed = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
        return {};
    }
}

function writeSettings(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(settingsFile, JSON.stringify(obj, null, 2));
        return true;
    } catch (_) {
        return false;
    }
}

function log(message) {
    try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.appendFileSync(logFile, `[${new Date().toISOString()}] [renderer] ${String(message).slice(0, 2000)}\n`);
    } catch (_) {}
}

// The only things the page can do through this bridge. No general file access
// (themes are read from our own themes folder only).
contextBridge.exposeInMainWorld("iDiscordNative", {
    getSettings: () => readSettings(),
    setSettings: obj => writeSettings(obj),
    log: message => log(message),
    getThemes: () => readThemes(),
    fetchImage: url => fetchImage(url),
    getVersions: () => ({ electron: process.versions.electron, chrome: process.versions.chrome }),
    paths: { settings: settingsFile, log: logFile, themes: themesDir }
});

// Run our renderer script inside the page, before Discord's own scripts start,
// then each plugin file. Separate calls, so a plugin with a syntax error can't stop the others.
try {
    const rendererPath = path.join(__dirname, "..", "renderer", "renderer.js");
    webFrame.executeJavaScript(fs.readFileSync(rendererPath, "utf8"));
} catch (err) {
    log(`failed to start renderer: ${err && err.stack ? err.stack : err}`);
}

const pluginsDir = path.join(__dirname, "..", "plugins");
let pluginFiles = [];
try {
    pluginFiles = fs.readdirSync(pluginsDir).filter(f => f.toLowerCase().endsWith(".js")).sort();
} catch (_) {}
for (const file of pluginFiles) {
    try {
        const source = fs.readFileSync(path.join(pluginsDir, file), "utf8");
        const wrapped =
            "(function(){try{\n" + source + "\n}catch(e){try{window.iDiscordNative.log(" +
            JSON.stringify("plugin file " + file + " failed: ") + "+(e&&e.stack||e))}catch(_){}}})();" +
            "\n//# sourceURL=iDiscord-plugin-" + file;
        webFrame.executeJavaScript(wrapped).catch(err => log(`plugin file ${file} failed to load: ${err && err.stack ? err.stack : err}`));
    } catch (err) {
        log(`could not read plugin file ${file}: ${err && err.stack ? err.stack : err}`);
    }
}

// Finally, run Discord's own preload as if nothing happened.
if (process.env.DISCORD_PRELOAD) {
    try {
        require(process.env.DISCORD_PRELOAD);
    } catch (err) {
        log(`original preload failed: ${err && err.stack ? err.stack : err}`);
    }
}
