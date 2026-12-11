// Runs each test file in its own process (they patch globals) with a fake "electron" available.
const { spawnSync } = require("child_process");
const path = require("path");
let failed = 0;
for (const file of ["loader.test.js", "loader-perf.test.js", "follow-updates.test.js", "injector.test.js", "preload.test.js", "renderer.test.js", "instances.test.js", "noreact.test.js", "owner.test.js", "boundary.test.js", "lazyproxy.test.js", "themes.test.js", "plugins.test.js", "badges.test.js", "profile.test.js", "network-plugins.test.js", "packs.test.js", "updater.test.js", "launcher.test.js", "launcher-mac.test.js", "icord-server.test.js", "icord-profiles.test.js"]) {
    const res = spawnSync(process.execPath, [path.join(__dirname, file)], {
        encoding: "utf8",
        env: { ...process.env, NODE_PATH: path.join(__dirname, "stubs") }
    });
    process.stdout.write(res.stdout || "");
    if (res.status !== 0) {
        failed++;
        process.stdout.write(`FAILED: ${file}\n${res.stderr}\n`);
    }
}
process.exit(failed ? 1 : 0);
