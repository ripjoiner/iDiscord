// iDiscord Launcher: the window, and the steps it runs when you click a button.
"use strict";

const { app, BrowserWindow, ipcMain, shell, net } = require("electron");
const path = require("path");
const core = require("./core.js");

const embedded = app.isPackaged ? path.join(process.resourcesPath, "bundle.json") : path.join(__dirname, "bundle.json");
let win = null;
let latestInfo = null;
let busy = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function createWindow() {
    win = new BrowserWindow({
        width: 900,
        height: 560,
        frame: false,
        resizable: false,
        maximizable: false,
        fullscreenable: false,
        show: false,
        title: "iDiscord Launcher",
        backgroundColor: "#15121f",
        icon: path.join(__dirname, "build", process.platform === "darwin" ? "icon.png" : "icon.ico"),
        webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false }
    });
    win.removeMenu();
    win.loadFile(path.join(__dirname, "ui", "index.html"));
    win.once("ready-to-show", () => win.show());
    // Only GitHub links for iDiscord open, in the browser; nothing navigates the launcher itself.
    win.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https:\/\/github\.com\/ripjoiner\/iDiscord(\/|$)/.test(url)) shell.openExternal(url);
        return { action: "deny" };
    });
    win.webContents.on("will-navigate", e => e.preventDefault());
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());

async function getLatest(fresh) {
    if (!latestInfo || fresh) {
        try { latestInfo = await core.latest((url, opts) => net.fetch(url, opts), embedded); }
        catch (err) { latestInfo = { error: err.message }; }
    }
    return latestInfo;
}

ipcMain.handle("state", async (_e, fresh) => {
    const l = await getLatest(!!fresh);
    return { apps: core.scan(), latest: l.version || null, source: l.source || null, error: l.error || null, launcher: app.getVersion() };
});

// action: "install" (also updates and repairs) or "uninstall"; ids: which Discords.
ipcMain.handle("run", async (_e, opts) => {
    if (busy) return { ok: false, error: "Already working on it." };
    busy = true;
    const action = opts && opts.action === "uninstall" ? "uninstall" : "install";
    const restart = !(opts && opts.restart === false);
    const apps = core.scan().filter(a => a.present && (opts.ids || []).includes(a.id));
    const steps = [];
    const send = msg => { if (win && !win.isDestroyed()) win.webContents.send("progress", msg); };
    const running = apps.filter(a => a.running);
    if (running.length) steps.push({ key: "close", label: "Closing " + names(running) });
    if (action === "install") {
        steps.push({ key: "download", label: "Getting iDiscord" });
        steps.push({ key: "files", label: "Putting the files in place" });
        steps.push({ key: "apply", label: "Setting up " + names(apps) });
    } else {
        steps.push({ key: "apply", label: "Putting " + names(apps) + " back to normal" });
    }
    if (running.length && restart) steps.push({ key: "open", label: "Opening " + names(running) });
    send({ type: "plan", action, steps: steps.map(s => s.label) });
    let i = -1;
    const next = () => { if (i >= 0) send({ type: "done", index: i }); i++; send({ type: "active", index: i }); };

    try {
        if (!apps.length) throw new Error("Pick a Discord to work on.");
        let version = null;
        if (running.length) { next(); for (const a of running) await core.close(a.id); }
        if (action === "install") {
            next();
            const l = await getLatest(true);
            if (l.error) throw new Error(l.error);
            const bundle = await l.load();
            version = bundle.version;
            next();
            const loader = core.writeBundle(bundle);
            next();
            for (const a of apps) core.install(a.id, loader);
        } else {
            next();
            for (const a of apps) core.uninstall(a.id);
            core.removeFilesIfUnused();
        }
        if (running.length && restart) { next(); for (const a of running) core.open(a.id); await new Promise(r => setTimeout(r, 600)); }
        send({ type: "done", index: i });
        return { ok: true, action, version, names: names(apps), reopened: running.length && restart };
    } catch (err) {
        // Don't leave someone's Discord closed after a failure.
        if (restart) for (const a of running) { try { core.open(a.id); } catch (_) {} }
        return { ok: false, error: err && err.message ? err.message : String(err) };
    } finally {
        busy = false;
    }
});

function names(list) {
    const n = list.map(a => a.name);
    return n.length <= 1 ? (n[0] || "Discord") : n.slice(0, -1).join(", ") + " and " + n[n.length - 1];
}

ipcMain.on("window", (_e, what) => {
    if (!win) return;
    if (what === "close") win.close();
    else if (what === "minimize") win.minimize();
});
ipcMain.on("open-folder", () => { shell.openPath(core.dataDir()); });
