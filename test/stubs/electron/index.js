// Minimal stand-in for Electron, just enough for the loader and preload tests.
class BrowserWindow {
    constructor(options) {
        this.options = options; BrowserWindow.created.push(options);
        this._once = {}; this._full = false; this._input = [];
        const self = this;
        this.webContents = { on(ev, fn) { if (ev === "before-input-event") self._input.push(fn); }, once() {} };
    }
    once(ev, fn) { this._once[ev] = fn; }
    on(ev, fn) { this._once[ev] = fn; }
    isDestroyed() { return false; }
    isVisible() { return this._visible !== false; }
    emit(ev) { const fn = this._once[ev]; delete this._once[ev]; if (fn) fn(); }
    setFullScreen(v) { this._full = !!v; }
    isFullScreen() { return this._full; }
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
