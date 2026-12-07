/**
 * iDiscord injector.
 *
 * How it works (same layout Vencord uses):
 *   resources/app.asar   -> renamed to resources/_app.asar (Discord's real app, untouched)
 *   resources/app/       -> created by us; Electron prefers this over app.asar.
 *                           It holds a tiny shim that loads our loader, then hands off to _app.asar.
 *
 * Uninstall reverses both steps. Nothing inside Discord's own files is modified.
 *
 * Usage:
 *   npm run inject            (stable Discord)
 *   npm run inject -- ptb     (Discord PTB)    | canary
 *   npm run uninject
 *   npm run status
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const MARKER = ".idiscord"; // proves a resources/app folder is ours
const LEGACY_MARKERS = [".mydiscordmod"]; // written by earlier versions, before the iDiscord rename

function isOurs(appDir: string): boolean {
    return [MARKER, ...LEGACY_MARKERS].some(m => fs.existsSync(path.join(appDir, m)));
}

interface Channel {
    name: string;
    folder: string; // folder under %LOCALAPPDATA%
    exe: string; // process name, used to check Discord is closed
}

const CHANNELS: Record<string, Channel> = {
    stable: { name: "Discord", folder: "Discord", exe: "Discord.exe" },
    ptb: { name: "Discord PTB", folder: "DiscordPTB", exe: "DiscordPTB.exe" },
    canary: { name: "Discord Canary", folder: "DiscordCanary", exe: "DiscordCanary.exe" },
};

// DISCORD_BASE_DIR lets you point at a fake install for testing.
const baseDir = (): string => process.env.DISCORD_BASE_DIR ?? process.env.LOCALAPPDATA ?? "";

function versionParts(dirName: string): number[] {
    return dirName.replace(/^app-/, "").split(".").map(n => parseInt(n, 10) || 0);
}

function compareVersions(a: string, b: string): number {
    const pa = versionParts(a);
    const pb = versionParts(b);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

function findResourcesDir(ch: Channel): string {
    const base = baseDir();
    if (!base) throw new Error("LOCALAPPDATA is not set. Are you running this on Windows?");

    const root = path.join(base, ch.folder);
    if (!fs.existsSync(root)) throw new Error(`${ch.name} is not installed (looked in ${root}).`);

    const appFolders = fs
        .readdirSync(root)
        .filter(n => /^app-\d+(\.\d+)*$/.test(n))
        .sort(compareVersions);
    if (!appFolders.length) throw new Error(`No app-* folder found in ${root}.`);

    return path.join(root, appFolders[appFolders.length - 1], "resources");
}

function isRunning(ch: Channel): boolean {
    if (process.platform !== "win32") return false; // only matters on Windows
    const res = spawnSync("tasklist", ["/FI", `IMAGENAME eq ${ch.exe}`, "/NH"], { encoding: "utf8" });
    return (res.stdout ?? "").toLowerCase().includes(ch.exe.toLowerCase());
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { buildAsar, shimFiles, isShimAsar } = require("../loader/asar.js");

function shimInstalled(resources: string): boolean {
    const asar = path.join(resources, "app.asar");
    return fs.existsSync(asar) && isShimAsar(fs.readFileSync(asar));
}

// Recent Discord builds only load app.asar (a resources/app folder is ignored), so iDiscord keeps
// Discord's app.asar as _app.asar and puts a tiny app.asar in its place that loads iDiscord first.
function install(ch: Channel): void {
    const resources = findResourcesDir(ch);
    const asar = path.join(resources, "app.asar");
    const backup = path.join(resources, "_app.asar");
    const appDir = path.join(resources, "app");
    const loaderPath = path.resolve(__dirname, "..", "loader", "loader.js");

    if (isRunning(ch)) throw new Error(`${ch.name} is running. Close it completely (check the system tray) and try again.`);
    if (!fs.existsSync(loaderPath)) throw new Error(`Loader not found at ${loaderPath}.`);

    // Never touch an "app" folder we didn't create (e.g. another mod).
    if (fs.existsSync(appDir) && !isOurs(appDir)) {
        throw new Error(
            `${appDir} already exists and was not created by this tool (another mod is probably installed).\n` +
                "Uninstall that mod first, then run this again."
        );
    }
    if (fs.existsSync(appDir)) fs.rmSync(appDir, { recursive: true, force: true }); // ours, from an older version

    if (shimInstalled(resources)) {
        if (!fs.existsSync(backup)) throw new Error("iDiscord's app.asar is here but Discord's _app.asar is missing. Reinstall Discord, then run this again.");
    } else if (fs.existsSync(asar)) {
        if (fs.existsSync(backup)) throw new Error("Both app.asar and _app.asar exist and app.asar isn't iDiscord's. Unexpected state, so I'm not touching anything.");
        fs.renameSync(asar, backup);
    } else if (!fs.existsSync(backup)) {
        throw new Error(`No app.asar found in ${resources}.`);
    }

    fs.writeFileSync(asar, buildAsar(shimFiles(loaderPath)));
    console.log(`Installed into ${ch.name}: ${resources}`);
    console.log("Start Discord normally. iDiscord follows Discord's own updates from now on.");
}

function uninstall(ch: Channel): void {
    const resources = findResourcesDir(ch);
    const asar = path.join(resources, "app.asar");
    const backup = path.join(resources, "_app.asar");
    const appDir = path.join(resources, "app");

    if (isRunning(ch)) throw new Error(`${ch.name} is running. Close it completely and try again.`);
    const oursAsar = shimInstalled(resources);
    const oursDir = isOurs(appDir);
    if (!oursAsar && !oursDir) throw new Error(`Nothing to uninstall: iDiscord isn't installed in ${resources}.`);
    if (oursAsar && !fs.existsSync(backup)) throw new Error("Discord's _app.asar is missing, so I can't restore it. Reinstall Discord instead.");

    if (oursDir) fs.rmSync(appDir, { recursive: true, force: true });
    if (oursAsar) fs.unlinkSync(asar);
    if (fs.existsSync(backup) && !fs.existsSync(asar)) fs.renameSync(backup, asar);

    console.log(`Uninstalled from ${ch.name}. Discord is back to stock.`);
}

function status(ch: Channel): void {
    const resources = findResourcesDir(ch);
    const appDir = path.join(resources, "app");
    const ours = isOurs(appDir) || shimInstalled(resources);
    const foreign = fs.existsSync(appDir) && !ours;
    const patched = fs.existsSync(path.join(resources, "_app.asar"));

    console.log(`${ch.name}: ${resources}`);
    console.log(`  injected by this tool : ${ours ? "yes" : "no"}`);
    if (foreign) console.log("  another mod detected  : yes (resources/app exists but isn't ours)");
    console.log(`  _app.asar backup      : ${patched ? "present" : "absent"}`);
}

function main(): void {
    const [command, channelArg = "stable"] = process.argv.slice(2);
    const ch = CHANNELS[channelArg];
    if (!command || !ch) {
        console.log("Usage: cli.ts <install|uninstall|status> [stable|ptb|canary]");
        process.exit(1);
    }

    try {
        if (command === "install") install(ch);
        else if (command === "uninstall") uninstall(ch);
        else if (command === "status") status(ch);
        else {
            console.log(`Unknown command: ${command}`);
            process.exit(1);
        }
    } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
    }
}

main();
