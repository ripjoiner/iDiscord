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
            // Discord turns full screen off for its window; allow it so "Open in full screen" and F11 work.
            if ((options.minWidth || options.width || 0) >= 500) options.fullscreenable = true;

            super(options);

            // Full screen, like a Mac app in its own space: only Discord's main window (the splash
            // and pop-out windows are small), the first time it's shown. F11 switches it.
            const isMain = (options.minWidth || options.width || 0) >= 500;
            if (isMain) {
                try {
                    // Only if you turned "Open in full screen" on yourself (it used to be on for everyone).
                    if (perf.fullScreen === true && perf.fullScreenChoice === true) {
                        // Discord may show its window before or after the page loads, so try at
                        // each point and do it once.
                        let done = false, userChoice = false, since = 0;
                        const go = () => {
                            if (userChoice || this.isDestroyed() || !this.isVisible()) return;
                            if (done && this.isFullScreen()) return;
                            done = true; since = Date.now();
                            try {
                                if (this.setFullScreenable) this.setFullScreenable(true);
                                this.setFullScreen(true);
                                log("window: full screen");
                            } catch (err) { log(`window: full screen failed: ${err && err.message}`); }
                        };
                        this.on("show", go);
                        this.once("ready-to-show", () => setTimeout(go, 0));
                        this.webContents.once("did-finish-load", () => setTimeout(go, 300));
                        setTimeout(go, 4000);
                        // Discord restores its saved size and maximized state while starting, which
                        // takes the window out of full screen; put it back during the first seconds.
                        this.on("leave-full-screen", () => {
                            if (!userChoice && Date.now() - since < 15000) { log("window: Discord left full screen while starting, re-applying"); setTimeout(go, 50); }
                        });
                        this._idiscordUserFull = () => { userChoice = true; };
                    }
                    // Tell the page when full screen changes, so it can hide Discord's title bar.
                    const tell = () => { try { this.webContents.send("idiscord:fullscreen-state", this.isFullScreen()); } catch (_) {} };
                    this.on("enter-full-screen", tell);
                    this.on("leave-full-screen", tell);
                    this.webContents.on("did-finish-load", () => setTimeout(tell, 500));
                    this.webContents.on("ipc-message", (event, channel) => { if (channel === "idiscord:fullscreen-ask") tell(); });
                    this.webContents.on("before-input-event", (event, input) => {
                        if (input.type === "keyDown" && input.key === "F11" && !input.control && !input.alt && !input.meta && !input.shift) {
                            event.preventDefault();
                            if (this._idiscordUserFull) this._idiscordUserFull();
                            if (this.setFullScreenable) this.setFullScreenable(true);
                            this.setFullScreen(!this.isFullScreen());
                        }
                    });
                } catch (err) {
                    log(`window: full screen not set up: ${err && err.message}`);
                }
            }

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

// ---- Stay installed across Discord updates ------------------------------------------------------
// Discord installs each update into a new app-<version> folder and starts from there next time,
// which leaves iDiscord behind. So whenever a newer version folder appears, iDiscord installs itself
// there the same way the installer does: Discord's app.asar is kept as _app.asar and a tiny
// app.asar that loads iDiscord takes its place. (Recent Discord builds only load app.asar, so a
// resources/app folder no longer works.) Folders with another mod's "app" folder are never touched.
const { buildAsar, shimFiles, isShimAsar } = require("./asar.js");
let rawFs = fs;
try { rawFs = require("original-fs"); } catch (_) {} // in Electron: fs without .asar magic

function versionOf(dir) { return dir.replace(/^app-/, "").split(".").map(n => parseInt(n, 10) || 0); }
function newerVersion(a, b) {
    const pa = versionOf(a), pb = versionOf(b);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    return false;
}
function installInto(res) {
    const asar = path.join(res, "app.asar"), backup = path.join(res, "_app.asar"), appDir = path.join(res, "app");
    if (!rawFs.existsSync(asar)) return false;                                  // still being installed
    if (rawFs.existsSync(appDir) && ![".idiscord", ".mydiscordmod"].some(m => rawFs.existsSync(path.join(appDir, m)))) return false; // another mod
    const current = rawFs.readFileSync(asar);
    if (isShimAsar(current)) return false;                                      // already ours
    if (rawFs.existsSync(backup)) return false;                                 // unexpected: leave it alone
    rawFs.copyFileSync(asar, backup);
    if (rawFs.statSync(backup).size !== current.length) { rawFs.unlinkSync(backup); throw new Error("backup copy didn't match"); }
    rawFs.writeFileSync(asar + ".idiscord-new", buildAsar(shimFiles(path.join(__dirname, "loader.js"))));
    rawFs.renameSync(asar + ".idiscord-new", asar);
    return true;
}
function followUpdates() {
    try {
        const resources = process.resourcesPath;
        if (!resources) return;
        const current = path.basename(path.dirname(resources));      // app-1.0.1394
        const root = path.dirname(path.dirname(resources));           // ...\DiscordCanary
        if (!/^app-\d/.test(current)) return;
        for (const dir of rawFs.readdirSync(root)) {
            if (!/^app-\d+(\.\d+)*$/.test(dir) || !newerVersion(dir, current)) continue;
            if (installInto(path.join(root, dir, "resources"))) log(`followed Discord's update: installed into ${dir}`);
        }
    } catch (err) {
        log(`couldn't follow a Discord update: ${err && err.message}`);
    }
}
try {
    followUpdates();
    const timer = setInterval(followUpdates, 30 * 60 * 1000);
    if (timer.unref) timer.unref();
    const { app } = require("electron");
    if (app && app.on) app.on("will-quit", followUpdates);
} catch (err) {
    log(`update following not started: ${err && err.message}`);
}

// Restart Discord when the settings page asks (after an update). Only this one message is handled.
try {
    const { app, ipcMain } = require("electron");
    if (ipcMain && ipcMain.on) {
        // Settings > Appearance > "Open in full screen": apply to the window right away.
        ipcMain.on("idiscord:fullscreen", (event, on) => {
            try {
                const win = require("electron").BrowserWindow.fromWebContents(event.sender);
                if (win) {
                    if (win._idiscordUserFull) win._idiscordUserFull();
                    if (win.setFullScreenable) win.setFullScreenable(true);
                    win.setFullScreen(!!on);
                }
            } catch (_) {}
        });
        ipcMain.on("idiscord:quit", () => {
            log("quitting Discord from the menu bar");
            app.quit();
        });
        ipcMain.on("idiscord:relaunch", () => {
            log("restarting Discord after an update");
            app.relaunch();
            app.exit(0);
        });
    }
} catch (err) {
    log(`restart handler not installed: ${err && err.message}`);
}
