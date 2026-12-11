// Before building: copy iDiscord's shim code next to the launcher, build the copy of iDiscord the
// launcher carries for offline installs, and give the launcher iDiscord's version number.
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const here = __dirname;
const root = path.resolve(here, "..");
fs.copyFileSync(path.join(root, "src", "loader", "asar.js"), path.join(here, "asar.js"));
const res = spawnSync(process.execPath, [path.join(root, "tools", "release.js")], { stdio: "inherit" });
if (res.status !== 0) process.exit(res.status || 1);
fs.copyFileSync(path.join(root, "dist", "idiscord-update.json"), path.join(here, "bundle.json"));
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const pkgPath = path.join(here, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
if (pkg.version !== version) { pkg.version = version; fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n"); }
console.log("launcher ready to build: iDiscord " + version);
