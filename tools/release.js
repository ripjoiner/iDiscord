// Builds dist/idiscord-update.json, the file the in-app updater downloads from a GitHub release.
// Usage: node tools/release.js   (then attach dist/idiscord-update.json to a release tagged vX.Y.Z)
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const INCLUDE = /^(src\/.+\.(js|ts|css|json)|package\.json|README\.md|PLUGINS\.md|inject-canary\.bat|iDiscord Installer\.cmd|tools\/themes\/[\w.-]+)$/;

function walk(dir, out) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = dir ? dir + "/" + entry.name : entry.name;
        if (entry.name === "node_modules" || entry.name.startsWith(".") || rel === "dist") continue;
        if (entry.isDirectory()) walk(rel, out);
        else if (INCLUDE.test(rel)) out.push(rel);
    }
    return out;
}

const files = {};
for (const rel of walk("", []).sort()) files[rel] = fs.readFileSync(path.join(root, rel), "utf8");
fs.mkdirSync(path.join(root, "dist"), { recursive: true });
const out = path.join(root, "dist", "idiscord-update.json");
fs.writeFileSync(out, JSON.stringify({ version, files }));
console.log("dist/idiscord-update.json: version " + version + ", " + Object.keys(files).length + " files, " + Math.round(fs.statSync(out).size / 1024) + " KB");
