// The only things the launcher's page can ask the app to do.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("launcher", {
    state: fresh => ipcRenderer.invoke("state", !!fresh),
    run: opts => ipcRenderer.invoke("run", { action: opts.action, ids: Array.from(opts.ids || []), restart: !!opts.restart }),
    onProgress: fn => { ipcRenderer.on("progress", (_e, msg) => fn(msg)); },
    minimize: () => ipcRenderer.send("window", "minimize"),
    close: () => ipcRenderer.send("window", "close"),
    openFolder: () => ipcRenderer.send("open-folder")
});
