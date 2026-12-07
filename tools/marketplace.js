// Rebuilds marketplace/registry.json from the files in marketplace/plugins and marketplace/themes,
// with each file's SHA-256, which iDiscord checks before installing anything.
// Usage: node tools/marketplace.js
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.resolve(__dirname, "..");
const RAW = "https://raw.githubusercontent.com/ripjoiner/iDiscord/main/marketplace/";
const PERMS = ["network", "events", "ui"];

function header(source) {
    const h = (source.match(/^\s*\/\*\*([\s\S]*?)\*\//) || [])[1] || "";
    return key => ((h.match(new RegExp("@" + key + "[ \\t]+(.+)")) || [])[1] || "").trim();
}
function entries(kind, ext) {
    const dir = path.join(root, "marketplace", kind);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith(ext)).sort().map(file => {
        const source = fs.readFileSync(path.join(dir, file), "utf8");
        const meta = header(source);
        if (!meta("name") || !meta("author") || !meta("description")) throw new Error(kind + "/" + file + ": needs @name, @author and @description in its header");
        const item = { file, name: meta("name"), author: meta("author"), description: meta("description"), version: meta("version") || "1.0.0",
            sha256: crypto.createHash("sha256").update(source, "utf8").digest("hex"), url: RAW + kind + "/" + encodeURIComponent(file) };
        if (kind === "plugins") {
            item.permissions = meta("permissions").split(/[\s,]+/).filter(Boolean);
            const bad = item.permissions.filter(p => !PERMS.includes(p));
            if (bad.length) throw new Error("plugins/" + file + ": unknown permission " + bad.join(", ") + " (use " + PERMS.join(", ") + ")");
            if (/\bpatches\s*:/.test(source)) throw new Error("plugins/" + file + ": community plugins can't use code patches");
        }
        return item;
    });
}
const registry = { updated: new Date().toISOString().slice(0, 10), plugins: entries("plugins", ".js"), themes: entries("themes", ".css") };
fs.writeFileSync(path.join(root, "marketplace", "registry.json"), JSON.stringify(registry, null, 2) + "\n");
console.log("marketplace/registry.json: " + registry.plugins.length + " plugins, " + registry.themes.length + " themes");
