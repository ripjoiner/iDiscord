// Runs inside Discord's Electron main process, before Discord itself starts.
// Job: make every Discord main window load OUR preload (which then loads the original one).
// Plain JavaScript on purpose: Discord's Electron can't run TypeScript.

const fs = require("fs");
const os = require("os");
const path = require("path");

const appData = process.env.APPDATA || path.join(os.homedir(), ".config");
const dataDir = path.join(appData, "iDiscord");

// One-time move from the pre-rename folder, so settings and logs carry over.
try {
    const legacyDir = path.join(appData, "MyDiscordMod");
    if (!fs.existsSync(dataDir) && fs.existsSync(legacyDir)) fs.renameSync(legacyDir, dataDir);
} catch (_) {}

function log(message) {
    try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.appendFileSync(path.join(dataDir, "loader.log"), `[${new Date().toISOString()}] ${message}\n`);
    } catch (_) {
        // Logging must never be able to break Discord.
    }
}

log(`loader started (pid ${process.pid})`);

// Performance settings that only work in this (main) process, read once at startup.
let perf = {};
try {
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "settings.json"), "utf8"));
    if (saved && saved.enabled !== false) perf = saved;
} catch (_) {}

// "Draw with the graphics card": Chromium switches, which must be set before the app is ready.
try {
    if (perf.gpuRasterization) {
        const { app } = require("electron");
        app.commandLine.appendSwitch("enable-gpu-rasterization");
        app.commandLine.appendSwitch("enable-zero-copy");
        log("performance: GPU rasterization on");
    }
} catch (err) {
    log(`performance: GPU switches failed: ${err && err.message}`);
}

// "Higher priority for Discord": main process now, each window's page process once it exists.
function raisePriority(pid, what) {
    try {
        os.setPriority(pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
        log(`performance: ${what} priority raised`);
    } catch (err) {
        log(`performance: couldn't raise ${what} priority: ${err && err.message}`);
    }
}
if (perf.highPriority) raisePriority(process.pid, "main process");

try {
    const electron = require("electron");
    const preloadPath = path.join(__dirname, "preload.js");

    class PatchedBrowserWindow extends electron.BrowserWindow {
        constructor(options) {
            // Only touch Discord's real windows (they have a preload and a title).
            if (!options || !options.webPreferences || !options.webPreferences.preload || !options.title) {
                super(options);
                return;
            }

            // Remember Discord's own preload so ours can load it afterwards.
            process.env.DISCORD_PRELOAD = options.webPreferences.preload;
            options.webPreferences.preload = preloadPath;
            // Our preload needs Node (fs) access, which sandboxed preloads don't get.
            options.webPreferences.sandbox = false;

            super(options);

            if (perf.highPriority) {
                try {
                    this.webContents.once("did-finish-load", () => {
                        const pid = this.webContents.getOSProcessId && this.webContents.getOSProcessId();
                        if (pid) raisePriority(pid, "window");
                    });
                } catch (_) {}
            }
        }
    }

    Object.assign(PatchedBrowserWindow, electron.BrowserWindow);
    // Electron looks windows up by class name (e.g. getFocusedWindow), so keep it.
    Object.defineProperty(PatchedBrowserWindow, "name", { value: "BrowserWindow", configurable: true });

    // Replace Electron's export so Discord's later require("electron") gets our class.
    const electronPath = require.resolve("electron");
    delete require.cache[electronPath].exports;
    require.cache[electronPath].exports = { ...electron, BrowserWindow: PatchedBrowserWindow };

    log("BrowserWindow hook installed");
} catch (err) {
    log(`BrowserWindow hook FAILED: ${err && err.stack ? err.stack : err}`);
}
