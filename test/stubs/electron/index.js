// Minimal stand-in for Electron, just enough for the loader and preload tests.
class BrowserWindow {
    constructor(options) { this.options = options; BrowserWindow.created.push(options); }
    static getFocusedWindow() { return null; }
}
BrowserWindow.created = [];

const exposed = {};
const executed = [];
module.exports = {
    app: { setAppPath() {}, name: "" },
    BrowserWindow,
    contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } },
    webFrame: { executeJavaScript(code) { executed.push(code); return Promise.resolve(); } },
    __test: { exposed, executed }
};
