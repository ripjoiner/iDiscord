// Runs in Discord's window before the page's own scripts (the "preload" stage).
// It has Node access, the page does not, so this is the bridge for the few things
// the renderer needs: reading/writing our settings file and logging.

const { contextBridge, webFrame } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");

// Full screen state from the main process; the page reads it through isFullScreen() and hears
// about changes through a plain DOM event (DOM events cross into the page's world).
let fullScreenState = null;
try {
    const { ipcRenderer } = require("electron");
    if (ipcRenderer && ipcRenderer.on) {
        ipcRenderer.on("idiscord:fullscreen-state", (_e, on) => {
            fullScreenState = !!on;
            try { window.dispatchEvent(new Event("idiscord-fullscreen")); } catch (_) {}
        });
        if (ipcRenderer.send) setTimeout(() => { try { ipcRenderer.send("idiscord:fullscreen-ask"); } catch (_) {} }, 1500);
    }
} catch (_) {}

const dataDir = path.join(process.env.APPDATA || path.join(os.homedir(), ".config"), "iDiscord");
const settingsFile = path.join(dataDir, "settings.json");
const logFile = path.join(dataDir, "loader.log");
const themesDir = path.join(__dirname, "..", "themes");
const rootDir = process.env.IDISCORD_TEST_ROOT || path.resolve(__dirname, "..", "..");   // the iDiscord install folder
const userThemesDir = path.join(dataDir, "themes");              // themes you import
const userPluginsDir = path.join(dataDir, "plugins");            // community plugins you install
const bootFile = path.join(dataDir, "boot.json");
const REPO = "ripjoiner/iDiscord";

// ---- Crash recovery -------------------------------------------------------------------------
// Each start is marked unhealthy until the renderer reports it has run for a while. Two unhealthy
// starts in a row (Discord crashing or freezing on startup) start the next one in safe mode:
// no plugins, so a broken plugin can't keep Discord from opening. A healthy start clears it.
let safeMode = false;
try {
    let boot = {};
    try { boot = JSON.parse(fs.readFileSync(bootFile, "utf8")) || {}; } catch (_) {}
    const failures = boot.healthy === false ? (boot.failures || 0) + 1 : 0;
    safeMode = failures >= 2;
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(bootFile, JSON.stringify({ healthy: false, failures, startedAt: Date.now(), safeMode }));
} catch (_) {}
function markHealthy() {
    try { fs.writeFileSync(bootFile, JSON.stringify({ healthy: true, failures: 0, startedAt: Date.now() })); } catch (_) {}
}

function readVersion() {
    try { return JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")).version || "0.0.0"; } catch (_) { return "0.0.0"; }
}
function newer(a, b) { // is version a newer than b
    const pa = String(a).replace(/^v/, "").split(/[.-]/).map(n => parseInt(n, 10) || 0);
    const pb = String(b).replace(/^v/, "").split(/[.-]/).map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
    return false;
}

// ---- Outside requests -----------------------------------------------------------------------
// The only hosts iDiscord itself talks to, for updates, the marketplace and Translate.
const ALLOWED = [
    u => u.hostname === "api.github.com" && u.pathname.toLowerCase().startsWith("/repos/" + REPO.toLowerCase() + "/"),
    u => u.hostname === "raw.githubusercontent.com" && u.pathname.toLowerCase().startsWith("/" + REPO.toLowerCase() + "/"),
    u => u.hostname === "github.com" && u.pathname.toLowerCase().startsWith("/" + REPO.toLowerCase() + "/releases/download/"),
    u => u.hostname === "github.com" && u.pathname.toLowerCase() === "/" + REPO.toLowerCase() + "/releases/latest",
    u => /(^|\.)githubusercontent\.com$/.test(u.hostname) && /release-assets|objects/.test(u.hostname + u.pathname),
    u => u.hostname === "translate.googleapis.com" && u.pathname === "/translate_a/single"
];
// Downloads go through Node's own network module, not the page's fetch: Discord's page only
// allows connections to Discord, so fetch from here would be refused.
// -> { status, headers, body: Buffer, url }
function httpGet(url, options) {
    options = options || {};
    const maxBytes = options.maxBytes || 8 * 1024 * 1024;
    let redirects = 0;
    return new Promise((resolve, reject) => {
        const go = (target) => {
            let u;
            try { u = new URL(target); } catch (_) { return reject(new Error("That isn't a valid link.")); }
            const mod = u.protocol === "https:" ? require("https") : u.protocol === "http:" ? require("http") : null;
            if (!mod) return reject(new Error("Only http and https links work."));
            const req = mod.get(u.href, { headers: Object.assign({ "User-Agent": "iDiscord", Accept: "*/*" }, options.headers || {}) }, res => {
                const status = res.statusCode || 0;
                if (status >= 300 && status < 400 && res.headers.location && options.follow !== false) {
                    res.resume();
                    if (++redirects > 5) return reject(new Error("Too many redirects."));
                    return go(new URL(res.headers.location, u).href);
                }
                if (Number(res.headers["content-length"] || 0) > maxBytes) {
                    res.resume(); req.destroy();
                    return reject(new Error(options.tooBig || "That download is too large."));
                }
                const chunks = [];
                let size = 0;
                res.on("data", c => {
                    size += c.length;
                    if (size > maxBytes) { req.destroy(); reject(new Error(options.tooBig || "That download is too large.")); return; }
                    chunks.push(c);
                });
                res.on("end", () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks), url: u.href }));
                res.on("error", reject);
            });
            req.on("error", err => reject(new Error((err && err.code === "ENOTFOUND") ? "Couldn't connect. Check your internet connection." : (err && err.message) || "The connection failed.")));
            req.setTimeout(options.timeout || 15000, () => { req.destroy(); reject(new Error(options.timeoutText || "The connection timed out.")); });
        };
        go(String(url));
    });
}

async function fetchText(url, options) {
    const u = new URL(String(url));
    if (u.protocol !== "https:" || !ALLOWED.some(ok => ok(u))) throw new Error("iDiscord doesn't connect to " + u.hostname + ".");
    const res = await httpGet(u.href, { timeout: (options && options.timeout) || 15000, headers: { Accept: (options && options.accept) || "*/*" } });
    if (res.status < 200 || res.status >= 300) throw new Error("The server answered " + res.status + ".");
    return res.body.toString("utf8");
}

// ---- Updates ---------------------------------------------------------------------------------
// Releases on GitHub carry an "idiscord-update.json" asset: { version, files: { "src/...": text } }.
// The website's "latest release" address redirects to the newest tag. Used when GitHub's API
// says no (it limits how often one internet address may ask without logging in).
async function latestTagFromWebsite() {
    const url = "https://github.com/" + REPO + "/releases/latest";
    const u = new URL(url);
    if (!ALLOWED.some(ok => ok(u))) throw new Error("iDiscord doesn't connect to " + u.hostname + ".");
    const res = await httpGet(url, { follow: false });
    const to = res.headers.location || "";
    const m = /\/releases\/tag\/([^/?#]+)/.exec(to);
    if (!m) throw new Error("Couldn't find the latest release on GitHub.");
    return decodeURIComponent(m[1]);
}
async function checkUpdate() {
    const current = readVersion();
    let release = null;
    try {
        release = JSON.parse(await fetchText("https://api.github.com/repos/" + REPO + "/releases/latest", { accept: "application/vnd.github+json" }));
    } catch (err) {
        const tag = await latestTagFromWebsite();
        release = { tag_name: tag, body: "", html_url: "https://github.com/" + REPO + "/releases/tag/" + tag,
            assets: [{ name: "idiscord-update.json", browser_download_url: "https://github.com/" + REPO + "/releases/download/" + tag + "/idiscord-update.json" }] };
    }
    const latest = String(release.tag_name || "").replace(/^v/, "");
    const asset = (release.assets || []).find(a => a.name === "idiscord-update.json");
    return {
        current, latest, available: !!asset && newer(latest, current),
        notes: String(release.body || "").slice(0, 4000), url: release.html_url || "",
        asset: asset ? asset.browser_download_url : null
    };
}

const UPDATABLE = /^(src\/.+\.(js|ts|css|json)|package\.json|README\.md|PLUGINS\.md|inject-canary\.bat|iDiscord Installer\.cmd|tools\/themes\/[\w.-]+)$/;
async function installUpdate() {
    const info = await checkUpdate();
    if (!info.available) throw new Error("You already have the latest version.");
    const bundle = JSON.parse(await fetchText(info.asset, { timeout: 60000 }));
    if (!bundle || bundle.version !== info.latest || !bundle.files || typeof bundle.files !== "object") throw new Error("The update file is damaged.");
    const names = Object.keys(bundle.files);
    for (const name of names) {
        if (!UPDATABLE.test(name) || name.includes("..") || typeof bundle.files[name] !== "string") throw new Error("The update contains an unexpected file: " + name);
    }
    if (!names.includes("src/renderer/renderer.js") || !names.includes("src/loader/preload.js")) throw new Error("The update is incomplete.");
    // Write everything to temporary files first, then swap them in, so a failure can't leave half an update.
    const staged = [];
    try {
        for (const name of names) {
            const target = path.join(rootDir, name);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target + ".idiscord-new", bundle.files[name]);
            staged.push(target);
        }
        for (const target of staged) fs.renameSync(target + ".idiscord-new", target);
    } catch (err) {
        for (const target of staged) { try { fs.unlinkSync(target + ".idiscord-new"); } catch (_) {} }
        throw new Error("Couldn't write the update: " + (err && err.message));
    }
    // Built-in plugins and themes that the new version removed.
    for (const dir of ["src/plugins", "src/themes"]) {
        try {
            for (const f of fs.readdirSync(path.join(rootDir, dir))) {
                if (/\.(js|css)$/.test(f) && !names.includes(dir + "/" + f)) fs.unlinkSync(path.join(rootDir, dir, f));
            }
        } catch (_) {}
    }
    log("updated from " + info.current + " to " + info.latest);
    return { from: info.current, to: info.latest };
}

// ---- Your themes and community plugins --------------------------------------------------------
function safeName(name, ext) {
    const base = String(name || "").replace(/\.(css|js)$/i, "").replace(/[^\w .-]/g, "").trim().slice(0, 60);
    if (!base) throw new Error("That file name isn't usable.");
    return base + ext;
}
function installTheme(name, css) {
    if (typeof css !== "string" || css.length > 2 * 1024 * 1024) throw new Error("That theme file is too large.");
    fs.mkdirSync(userThemesDir, { recursive: true });
    const file = safeName(name, ".css");
    fs.writeFileSync(path.join(userThemesDir, file), css);
    return file.replace(/\.css$/, "");
}
function removeTheme(id) {
    const file = path.join(userThemesDir, safeName(id, ".css"));
    if (fs.existsSync(file)) fs.unlinkSync(file);
}
function sha256(text) { return require("crypto").createHash("sha256").update(String(text), "utf8").digest("hex"); }
function listCommunityPlugins() {
    let files = [];
    try { files = fs.readdirSync(userPluginsDir).filter(f => f.toLowerCase().endsWith(".js")).sort(); } catch (_) {}
    return files.map(file => {
        const source = fs.readFileSync(path.join(userPluginsDir, file), "utf8");
        const header = (source.match(/^\s*\/\*\*([\s\S]*?)\*\//) || [])[1] || "";
        const meta = key => ((header.match(new RegExp("@" + key + "[ \\t]+(.+)")) || [])[1] || "").trim();
        return { file, name: meta("name") || file.replace(/\.js$/, ""), author: meta("author"), description: meta("description"),
            version: meta("version"), permissions: meta("permissions").split(/[\s,]+/).filter(Boolean), sha256: sha256(source), size: source.length,
            needs: meta("idiscord").replace(/^>=?\s*/, ""), compatible: !meta("idiscord") || !newer(meta("idiscord").replace(/^>=?\s*/, ""), readVersion()) };
    });
}
function installPlugin(name, source, expectedHash) {
    if (typeof source !== "string" || source.length > 1024 * 1024) throw new Error("That plugin file is too large.");
    if (expectedHash && sha256(source) !== String(expectedHash).toLowerCase()) throw new Error("The plugin's contents don't match the marketplace's checksum. Not installed.");
    fs.mkdirSync(userPluginsDir, { recursive: true });
    const file = safeName(name, ".js");
    fs.writeFileSync(path.join(userPluginsDir, file), source);
    return file;
}
function removePlugin(file) {
    const target = path.join(userPluginsDir, safeName(file, ".js"));
    if (fs.existsSync(target)) fs.unlinkSync(target);
}
function resetData() {
    try { fs.unlinkSync(settingsFile); } catch (_) {}
    try { fs.unlinkSync(bootFile); } catch (_) {}
}

// Theme files are plain CSS with a header comment, e.g.
//   /**
//    * @name Liquid Glass
//    * @description ...
//    */
// Read fresh on every call so edits show up after "Reload themes" without restarting Discord.
function readThemes() {
    const themes = [];
    for (const [dir, user] of [[themesDir, false], [userThemesDir, true]]) {
    let files = [];
    try {
        files = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith(".css")).sort();
    } catch (_) {
        continue;
    }
    for (const file of files) {
        try {
            const css = fs.readFileSync(path.join(dir, file), "utf8");
            const header = (css.match(/^\s*\/\*\*([\s\S]*?)\*\//) || [])[1] || "";
            const meta = key => ((header.match(new RegExp("@" + key + "[ \\t]+(.+)")) || [])[1] || "").trim();
            themes.push({
                id: file.replace(/\.css$/i, ""),
                name: meta("name") || file.replace(/\.css$/i, ""),
                description: meta("description"),
                author: meta("author"),
                order: Number(meta("order")) || 100,
                preview: meta("preview"),
                user,
                css
            });
        } catch (_) {}
    }
    }
    return themes.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

// ---- iCord Profiles ---------------------------------------------------------------------------
// Talks to the iCord Profiles server (server/icord-profiles), and nowhere else.
const PROFILES_SERVER = process.env.IDISCORD_TEST_PROFILES_SERVER || "https://icord-profiles.ripjoiner.workers.dev";
const SIGNIN_PORT = Number(process.env.IDISCORD_TEST_SIGNIN_PORT) || 53134;   // must match the server's REDIRECT_URI
const PROFILE_PATHS = /^\/(config|auth\/token|me|members|profile\/\d{15,21}|image\/\d{15,21}\/[0-9a-f]{64})$/;

function httpSend(method, url, options) {
    options = options || {};
    return new Promise((resolve, reject) => {
        const u = new URL(url);
        const mod = u.protocol === "https:" ? require("https") : u.protocol === "http:" && process.env.IDISCORD_TEST_PROFILES_SERVER ? require("http") : null;
        if (!mod) return reject(new Error("iCord Profiles only connects over https."));
        const body = options.body == null ? null : Buffer.from(options.body, "utf8");
        const headers = Object.assign({ "User-Agent": "iDiscord", Accept: "application/json" }, options.headers || {});
        if (body) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = body.length; }
        const req = mod.request(u, { method, headers }, res => {
            const chunks = []; let size = 0;
            res.on("data", c => { size += c.length; if (size > 4 * 1024 * 1024) { req.destroy(); reject(new Error("The server sent too much.")); } else chunks.push(c); });
            res.on("end", () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") }));
            res.on("error", reject);
        });
        req.on("error", err => reject(new Error((err && err.code === "ENOTFOUND") ? "Couldn't connect. Check your internet connection." : "Couldn't reach the iCord Profiles server.")));
        req.setTimeout(options.timeout || 20000, () => { req.destroy(); reject(new Error("The iCord Profiles server took too long to answer.")); });
        if (body) req.write(body);
        req.end();
    });
}

// -> { status, data }. Errors from the server come back as data.error.
async function profilesRequest(method, apiPath, body, token) {
    if (!PROFILES_SERVER) throw new Error("iCord Profiles isn't set up on this version yet.");
    method = String(method || "GET").toUpperCase();
    if (!/^(GET|PUT|POST|DELETE)$/.test(method) || !PROFILE_PATHS.test(String(apiPath))) throw new Error("Not an iCord Profiles request.");
    const headers = {};
    if (token) {
        if (!/^v1\.\d{15,21}\.\d{1,12}\.[A-Za-z0-9_-]{43}$/.test(String(token))) throw new Error("Bad sign-in token.");
        headers.Authorization = "Bearer " + token;
    }
    const res = await httpSend(method, PROFILES_SERVER.replace(/\/+$/, "") + apiPath, { headers, body: body === undefined ? null : JSON.stringify(body) });
    let data = null;
    try { data = JSON.parse(res.body); } catch (_) {}
    return { status: res.status, data: data || {} };
}

// Sign in with Discord: opens Discord's authorize page in the browser, with this computer
// (127.0.0.1) as the return address, so the sign-in can only come back here. The server swaps the
// code for an iDiscord token. Only your account id is read; Discord's own token is handed back.
let signInRunning = null;
function profilesSignIn() {
    if (signInRunning) return signInRunning;
    signInRunning = (async () => {
        const cfg = await profilesRequest("GET", "/config");
        if (cfg.status !== 200 || !/^\d+$/.test(String(cfg.data.clientId || ""))) throw new Error(cfg.data.error || "The iCord Profiles server isn't ready.");
        const state = require("crypto").randomBytes(24).toString("hex");
        const redirect = "http://127.0.0.1:" + SIGNIN_PORT + "/callback";
        const authorize = "https://discord.com/oauth2/authorize?" + new URLSearchParams({
            client_id: cfg.data.clientId, response_type: "code", scope: "identify", redirect_uri: redirect, state, prompt: "none"
        }).toString();
        const code = await new Promise((resolve, reject) => {
            const page = (res, title, text) => {
                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Connection: "close" });
                res.end("<!doctype html><meta charset=utf-8><title>iCord Profiles</title><body style=\"margin:0;height:100vh;display:grid;place-items:center;background:#111214;color:#f2f3f5;font:15px -apple-system,Segoe UI,sans-serif\"><div style=\"text-align:center;max-width:360px\"><div style=\"font-size:22px;font-weight:600;margin-bottom:8px\">" + title + "</div><div style=\"color:#949ba4;line-height:1.5\">" + text + "</div></div>");
            };
            let done = false;
            const finish = (err, value) => {
                if (done) return; done = true;
                clearTimeout(timer);
                // Free the port right away (the page is already sent), and drop open connections so a browser
                // can't reuse one for a later sign-in.
                try { server.close(); } catch (_) {}
                setTimeout(() => { try { server.closeAllConnections(); } catch (_) {} }, 200);
                err ? reject(err) : resolve(value);
            };
            const server = require("http").createServer((req, res) => {
                const u = new URL(req.url, "http://127.0.0.1");
                if (u.pathname !== "/callback" || u.searchParams.get("state") !== state) { res.writeHead(404, { Connection: "close" }); return res.end(); }
                if (u.searchParams.get("error")) {
                    page(res, "Sign-in cancelled", "You can close this tab and go back to Discord.");
                    return finish(new Error("Sign-in was cancelled."));
                }
                const c = u.searchParams.get("code") || "";
                page(res, "Signed in", "iCord Profiles is ready. You can close this tab and go back to Discord.");
                finish(null, c);
            });
            const timer = setTimeout(() => finish(new Error("Sign-in timed out. Try again.")), 5 * 60 * 1000);
            server.on("error", err => finish(new Error(err && err.code === "EADDRINUSE" ? "Port " + SIGNIN_PORT + " is in use by another app. Close it and try again." : "Couldn't start the sign-in.")));
            server.listen(SIGNIN_PORT, "127.0.0.1", () => {
                if (process.env.IDISCORD_TEST_PROFILES_SERVER) { global.__idiscordAuthorizeUrl = authorize; return; }
                require("electron").shell.openExternal(authorize).catch(() => finish(new Error("Couldn't open your browser.")));
            });
        });
        const res = await profilesRequest("POST", "/auth/token", { code });
        if (res.status !== 200 || !res.data.token) throw new Error(res.data.error || "Sign-in failed. Try again.");
        return { token: res.data.token, id: String(res.data.id), username: String(res.data.username || ""), expires: Number(res.data.expires) || 0 };
    })();
    signInRunning.then(() => { signInRunning = null; }, () => { signInRunning = null; });
    return signInRunning;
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
    const res = await httpGet(parsed.href, { timeout: 10000, maxBytes: 2 * 1024 * 1024, tooBig: "That image is over 2 MB.", timeoutText: "The image took too long to download." });
    if (res.status < 200 || res.status >= 300) throw new Error("The server answered " + res.status + ".");
    const type = String(res.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/")) throw new Error("That link isn't an image.");
    return "data:" + type + ";base64," + res.body.toString("base64");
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
    profiles: {
        available: () => !!PROFILES_SERVER,
        request: (method, apiPath, body, token) => profilesRequest(method, apiPath, body, token),
        signIn: () => profilesSignIn()
    },
    getVersions: () => ({ electron: process.versions.electron, chrome: process.versions.chrome, idiscord: readVersion() }),
    paths: { settings: settingsFile, log: logFile, themes: themesDir, userThemes: userThemesDir, userPlugins: userPluginsDir, root: rootDir },
    safeMode: () => safeMode,
    markHealthy: () => markHealthy(),
    fetchText: (url, options) => fetchText(url, options),
    checkUpdate: () => checkUpdate(),
    installUpdate: () => installUpdate(),
    installTheme: (name, css) => installTheme(name, css),
    removeTheme: id => removeTheme(id),
    listCommunityPlugins: () => listCommunityPlugins(),
    installPlugin: (name, source, hash) => installPlugin(name, source, hash),
    removePlugin: file => removePlugin(file),
    resetData: () => resetData(),
    // Restarts Discord (used after an update). Handled by the loader in the main process.
    relaunch: () => { try { require("electron").ipcRenderer.send("idiscord:relaunch"); } catch (_) {} },
    quit: () => { try { require("electron").ipcRenderer.send("idiscord:quit"); } catch (_) {} },
    // Menu bar View > Zoom: one step in or out, or 0 for actual size.
    zoom: step => {
        try {
            const n = Number(step) || 0;
            webFrame.setZoomLevel(n === 0 ? 0 : Math.max(-3, Math.min(5, webFrame.getZoomLevel() + 0.5 * Math.sign(n))));
        } catch (_) {}
    },
    setFullScreen: on => { try { require("electron").ipcRenderer.send("idiscord:fullscreen", !!on); } catch (_) {} },
    isFullScreen: () => fullScreenState,
    // Opens iDiscord's own folder or log in Explorer. Only these two places, nothing else.
    openPath: which => {
        try {
            const target = which === "log" ? logFile : which === "data" ? dataDir : null;
            if (!target) return "Unknown place.";
            fs.mkdirSync(dataDir, { recursive: true });
            require("electron").shell.openPath(target);
            return "";
        } catch (err) { return "Couldn't open it: " + (err && err.message); }
    }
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
    pluginFiles = fs.readdirSync(pluginsDir).filter(f => f.toLowerCase().endsWith(".js")).sort().map(f => [pluginsDir, f]);
} catch (_) {}
// Community plugins run only once you've allowed them, and only the exact file you allowed:
// if a file changes afterwards (its checksum no longer matches), it waits for you to allow it again.
try {
    const approved = (readSettings().communityPlugins) || {};
    for (const p of listCommunityPlugins()) {
        const a = approved[p.file];
        if (!(a && a.enabled && a.sha256 === p.sha256)) continue;
        if (!p.compatible) { log("community plugin " + p.file + " needs iDiscord " + p.needs + "; not loaded"); continue; }
        pluginFiles.push([userPluginsDir, p.file, p.permissions]);
    }
} catch (_) {}
if (safeMode) {
    log("safe mode: Discord didn't start properly twice in a row, so plugins are off for this start");
    pluginFiles = [];
}
for (const [dir, file, permissions] of pluginFiles) {
    try {
        const source = fs.readFileSync(path.join(dir, file), "utf8");
        // Community plugins load inside a scope that records who they are and what they may use.
        const community = dir === userPluginsDir;
        const begin = community ? "window.iDiscord&&window.iDiscord._beginCommunity(" + JSON.stringify(file) + "," + JSON.stringify(permissions || []) + ");" : "";
        const end = community ? "window.iDiscord&&window.iDiscord._endCommunity();" : "";
        const wrapped =
            "(function(){" + begin + "try{\n" + source + "\n}catch(e){try{window.iDiscordNative.log(" +
            JSON.stringify("plugin file " + file + " failed: ") + "+(e&&e.stack||e))}catch(_){}}" + end + "})();" +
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
