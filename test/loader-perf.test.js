// Loader performance options: GPU switches and process priority, read from settings.json at startup.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.APPDATA = fs.mkdtempSync(path.join(os.tmpdir(), "idiscord-perf-"));
fs.mkdirSync(path.join(process.env.APPDATA, "iDiscord"), { recursive: true });
fs.writeFileSync(path.join(process.env.APPDATA, "iDiscord", "settings.json"), JSON.stringify({ enabled: true, gpuRasterization: true, highPriority: true }));

const electron = require("electron");
const switches = [];
electron.app.commandLine = { appendSwitch: s => switches.push(s) };
const loadHandlers = [];
electron.BrowserWindow.prototype.webContents = undefined;
const Base = electron.BrowserWindow;
electron.BrowserWindow = class extends Base {
    constructor(o) { super(o); this.webContents = { once: (ev, fn) => loadHandlers.push(fn), getOSProcessId: () => 4242 }; }
};
const raised = [];
os.setPriority = (pid, p) => raised.push([pid, p]);

require("../src/loader/loader.js");
assert.deepStrictEqual(switches, ["enable-gpu-rasterization", "enable-zero-copy"]);
assert.deepStrictEqual(raised, [[process.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL]], "main process raised");
const W = require("electron").BrowserWindow;
new W({ title: "Discord", webPreferences: { preload: "/p.js" } });
loadHandlers.forEach(f => f());
assert.deepStrictEqual(raised[1], [4242, os.constants.priority.PRIORITY_ABOVE_NORMAL], "window process raised");

// A failure (e.g. Windows refusing) is logged, never thrown.
os.setPriority = () => { throw new Error("denied"); };
new W({ title: "Discord", webPreferences: { preload: "/p.js" } });
assert.doesNotThrow(() => loadHandlers.forEach(f => f()));
console.log("loader performance (GPU switches, priority, failures contained): OK");
