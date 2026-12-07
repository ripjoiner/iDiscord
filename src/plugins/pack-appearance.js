// Appearance and Privacy: CSS-only and network-only plugins.
(function () {
    const { defineCssPlugin, definePlugin } = iDiscord;
    const P = prefix => `:is([class^="${prefix}_"],[class*=" ${prefix}_"])`;

    // ---------------------------------------------------------------- Appearance

    const ACCENTS = {
        blue: "#0a84ff", purple: "#bf5af2", pink: "#ff375f", red: "#ff453a", orange: "#ff9f0a",
        yellow: "#ffd60a", green: "#30d158", graphite: "#8e8e93", teal: "#40c8e0", indigo: "#5e5ce6"
    };
    defineCssPlugin({
        name: "AccentColor",
        displayName: "Accent Color",
        category: "Appearance",
        description: "Choose the accent color used by the Glass themes, like the accent color setting on a Mac.",
        defaultEnabled: false,
        settings: {
            color: { type: "select", label: "Color", default: "purple", options: Object.keys(ACCENTS).map(k => [k, k[0].toUpperCase() + k.slice(1)]) }
        },
        css: ctx => {
            const c = ACCENTS[ctx.settings.get("color")] || ACCENTS.blue;
            const onAccent = /^(yellow)$/.test(ctx.settings.get("color")) ? "#1c1c1e" : "#ffffff";
            return `html, html :is(.theme-dark, .theme-darker, .theme-midnight, .theme-light) { --ig-accent: ${c} !important; --ig-on-accent: ${onAccent} !important; --idc-accent: ${c} !important; }`;
        }
    });

    defineCssPlugin({
        name: "HideScrollbars",
        displayName: "Hide Scrollbars",
        category: "Appearance",
        description: "Hides scrollbars everywhere. Scrolling with the wheel or trackpad works as normal.",
        defaultEnabled: false,
        css: `#app-mount ::-webkit-scrollbar { width: 0 !important; height: 0 !important; background: transparent !important; }
#app-mount * { scrollbar-width: none !important; }`
    });

    defineCssPlugin({
        name: "ThinScrollbars",
        displayName: "Thin Scrollbars",
        category: "Appearance",
        description: "Slim, rounded overlay-style scrollbars like macOS, instead of Discord's wide ones.",
        defaultEnabled: false,
        css: `#app-mount ::-webkit-scrollbar { width: 8px !important; height: 8px !important; background: transparent !important; }
#app-mount ::-webkit-scrollbar-track { background: transparent !important; border: 0 !important; }
#app-mount ::-webkit-scrollbar-thumb { min-height: 32px; border-radius: 8px !important; border: 2px solid transparent !important; background-clip: padding-box !important; background-color: rgba(127, 127, 127, 0.45) !important; }
#app-mount ::-webkit-scrollbar-thumb:hover { background-color: rgba(127, 127, 127, 0.7) !important; }`
    });

    const CODE_FONTS = {
        system: "ui-monospace, \"SF Mono\", \"Cascadia Code\", Consolas, monospace",
        cascadia: "\"Cascadia Code\", \"Cascadia Mono\", Consolas, monospace",
        consolas: "Consolas, monospace",
        jetbrains: "\"JetBrains Mono\", \"Cascadia Code\", Consolas, monospace",
        fira: "\"Fira Code\", \"Cascadia Code\", Consolas, monospace"
    };
    defineCssPlugin({
        name: "CodeFont",
        displayName: "Code Font",
        category: "Appearance",
        description: "Choose the font for code blocks and inline code. Fonts you don't have installed fall back to Cascadia Code or Consolas.",
        defaultEnabled: false,
        settings: {
            font: { type: "select", label: "Font", default: "cascadia", options: [["system", "System monospace"], ["cascadia", "Cascadia Code"], ["consolas", "Consolas"], ["jetbrains", "JetBrains Mono"], ["fira", "Fira Code"]] },
            ligatures: { type: "boolean", label: "Ligatures", description: "Join symbols like => and != where the font supports it.", default: false }
        },
        css: ctx => `:root, html :is(.theme-dark, .theme-darker, .theme-midnight, .theme-light) { --font-code: ${CODE_FONTS[ctx.settings.get("font")] || CODE_FONTS.cascadia} !important; }
code, pre, .hljs { font-family: var(--font-code) !important; font-variant-ligatures: ${ctx.settings.get("ligatures") ? "normal" : "none"} !important; }`
    });

    defineCssPlugin({
        name: "PlainDisplayNames",
        displayName: "Plain Display Names",
        category: "Appearance",
        description: "Shows everyone's name in the normal font and color, without custom name fonts, gradients or glow effects.",
        defaultEnabled: false,
        checks: [`[class*="dnsFont"]`, `[class*="withDisplayNameStyles"]`],
        css: `[class*="dnsFont"] { font-family: inherit !important; font-weight: inherit !important; letter-spacing: normal !important; }
[class*="withDisplayNameStyles"] [class*="showEffect"], [class*="showEffect"][class*="dnsFont"] {
    background: none !important; -webkit-text-fill-color: currentColor !important; text-shadow: none !important; filter: none !important; animation: none !important;
}`
    });

    defineCssPlugin({
        name: "RoundedMedia",
        displayName: "Rounded Media",
        category: "Appearance",
        description: "Images, videos and link previews in chat get softer, rounder corners.",
        defaultEnabled: false,
        checks: [P("imageWrapper"), P("embedFull")],
        css: `${P("imageWrapper")}, ${P("imageWrapper")} img, ${P("wrapperPaused")}, ${P("embedFull")}, ${P("mosaicItem")} { border-radius: 12px !important; }
${P("embedFull")} { border-left-width: 3px !important; }`
    });

    defineCssPlugin({
        name: "CompactChannelList",
        displayName: "Compact Channel List",
        category: "Appearance",
        description: "Tighter rows in the channel and DM lists, so more fit on screen.",
        defaultEnabled: false,
        checks: [`[class*="sidebarList_"] ${P("containerDefault")}`, `[class*="sidebarList_"] ${P("channel")}`],
        css: `[class*="sidebarList_"] ${P("containerDefault")} { padding-top: 0 !important; padding-bottom: 0 !important; }
[class*="sidebarList_"] ${P("link")} { padding-top: 3px !important; padding-bottom: 3px !important; }
[class*="sidebarList_"] ${P("channel")}${P("dm")} { height: 38px !important; }`
    });

    defineCssPlugin({
        name: "CenteredChat",
        displayName: "Centered Chat",
        category: "Appearance",
        description: "On wide windows, keeps messages in a comfortable reading column instead of stretching edge to edge.",
        defaultEnabled: false,
        settings: {
            width: { type: "number", label: "Column width (px)", default: 960, min: 600, max: 2000, step: 20 }
        },
        checks: [P("messagesWrapper")],
        css: ctx => `${P("messagesWrapper")} ${P("scrollerInner")} { max-width: ${Number(ctx.settings.get("width")) || 960}px; margin-left: auto !important; margin-right: auto !important; }`
    });

    defineCssPlugin({
        name: "GrayscaleMutedServers",
        displayName: "Dim Muted Servers",
        category: "Appearance",
        description: "Muted servers in the server list are shown faded and in grayscale, so active ones stand out.",
        defaultEnabled: false,
        checks: [`[data-list-item-id^="guildsnav___"] [class*="muted"]`],
        css: `[class*="guilds_"] [class*="listItem_"]:has([class*="muted"]) [class*="blobContainer_"] { filter: grayscale(1); opacity: 0.55; transition: filter .2s, opacity .2s; }
[class*="guilds_"] [class*="listItem_"]:has([class*="muted"]):hover [class*="blobContainer_"] { filter: none; opacity: 1; }`
    });

    // ---------------------------------------------------------------- Privacy

    defineCssPlugin({
        name: "BlurMedia",
        displayName: "Blur Media Until Hover",
        category: "Privacy",
        description: "Images and videos in chat stay blurred until you point at them. Handy when sharing your screen.",
        defaultEnabled: false,
        checks: [P("imageWrapper")],
        settings: {
            amount: { type: "number", label: "Blur amount", default: 18, min: 4, max: 40 }
        },
        css: ctx => `${P("messageListItem")} :is(${P("imageWrapper")}, ${P("wrapperPaused")}, ${P("embedThumbnail")}, video) { filter: blur(${Number(ctx.settings.get("amount")) || 18}px); transition: filter .2s ease; }
${P("messageListItem")} :is(${P("imageWrapper")}, ${P("wrapperPaused")}, ${P("embedThumbnail")}, video):hover { filter: none; }`
    });

    defineCssPlugin({
        name: "StreamerMask",
        displayName: "Hide My Account Details",
        category: "Privacy",
        description: "Blurs your name and tag in the account card until you point at it. For streaming and screenshots.",
        defaultEnabled: false,
        checks: [P("panels")],
        css: `${P("panels")} ${P("nameTag")} { filter: blur(6px); transition: filter .2s; }
${P("panels")}:hover ${P("nameTag")} { filter: none; }`
    });

    definePlugin({
        name: "KeepUnread",
        displayName: "Keep Unread",
        category: "Privacy",
        description: "Reading a channel doesn't mark it read on Discord's servers, so it stays unread on your other devices. Turn it off to sync read state again.",
        defaultEnabled: false,
        start(ctx) {
            ctx.api.network.add("keep-unread", req => {
                if (req.method === "POST" && /^\/channels\/\d+\/messages\/\d+\/ack$/.test(req.path || "") && !(req.body && req.body.manual)) return { block: true };
            });
        },
        stop(ctx) { ctx.api.network.remove("keep-unread"); }
    });

    definePlugin({
        name: "NoTypingInThreads",
        displayName: "Silent Typing in Threads",
        category: "Privacy",
        description: "Hides that you're typing in threads and forum posts only. Use Silent Typing to hide it everywhere.",
        defaultEnabled: false,
        start(ctx) {
            ctx.api.network.add("no-typing-threads", req => {
                if (req.method !== "POST" || !/^\/channels\/\d+\/typing$/.test(req.path || "")) return;
                const channels = ctx.findStore("ChannelStore");
                const ch = channels && channels.getChannel ? channels.getChannel(req.path.split("/")[2]) : null;
                if (ch && typeof ch.isThread === "function" && ch.isThread()) return { block: true };
            });
        },
        stop(ctx) { ctx.api.network.remove("no-typing-threads"); }
    });

    definePlugin({
        name: "NoSentryReports",
        displayName: "No Crash Reports",
        category: "Privacy",
        description: "Stops Discord from sending crash and error reports. Included in No Track; this is for when you only want this part.",
        defaultEnabled: false,
        start(ctx) {
            ctx.api.network.add("no-sentry", req => {
                if (/(^|\.)sentry\.io$/.test(req.host || "") || /\/error-reporting-proxy\//.test(req.url || "")) return { block: true };
            }, { anyHost: true });
        },
        stop(ctx) { ctx.api.network.remove("no-sentry"); }
    });
})();
