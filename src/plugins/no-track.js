// No Track: stops Discord's analytics and crash reports from being sent.
iDiscord.definePlugin({
    name: "NoTrack",
    displayName: "No Track",
    description: "Blocks Discord's analytics, usage metrics and crash reports. Nothing you use stops working.",
    defaultEnabled: true,
    start(ctx) {
        ctx.api.network.add("no-track", req => {
            if (req.method !== "POST") return;
            // /science = analytics events, /metrics = performance metrics. Both are fire-and-forget.
            if (req.discord && (/^\/science$/.test(req.path) || /^\/metrics(\/|$)/.test(req.path))) return { block: true };
            // Sentry crash reports go to a separate service.
            if (/(^|\.)sentry\.io$/.test(req.host) || /\/error-reporting-proxy\//.test(req.url)) return { block: true };
        }, { anyHost: true });
    },
    stop(ctx) { ctx.api.network.remove("no-track"); }
});
