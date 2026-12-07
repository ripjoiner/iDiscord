// Third batch: Spotify, alerts, keyboard shortcuts, chat fixes, more hiding and appearance, fun.
(function () {
    const { definePlugin, defineCssPlugin, defineSendPlugin, defineTextCommand, outsideCode } = iDiscord;
    const P = prefix => `:is([class^="${prefix}_"],[class*=" ${prefix}_"])`;

    function userName(u) { return u ? (u.globalName || u.global_name || u.username || "Someone") : "Someone"; }
    function myId(ctx) { const s = ctx.findStore("UserStore"); const u = s && s.getCurrentUser ? s.getCurrentUser() : null; return u ? u.id : null; }

    // =================================================================== Privacy / Tools

    definePlugin({
        name: "SpotifyNoAutoPause",
        displayName: "Spotify Keeps Playing",
        category: "Tools",
        description: "Stops Discord from pausing your Spotify when you talk in voice for a while.",
        defaultEnabled: false,
        start(ctx) {
            ctx.api.network.add("spotify-no-pause", req => {
                if (req.host === "api.spotify.com" && /^PUT$/.test(req.method) && /\/v1\/me\/player\/pause/.test(req.url || "")) return { block: true };
            }, { anyHost: true });
        },
        stop(ctx) { ctx.api.network.remove("spotify-no-pause"); }
    });

    definePlugin({
        name: "DmTypingAlerts",
        displayName: "DM Typing Alerts",
        category: "Tools",
        description: "A small notification when someone starts typing to you in a DM you don't have open.",
        defaultEnabled: false,
        start(ctx) {
            const recent = new Map();
            this._on = action => {
                const channels = ctx.findStore("ChannelStore"), selected = ctx.findStore("SelectedChannelStore"), users = ctx.findStore("UserStore");
                if (!action.userId || action.userId === myId(ctx)) return;
                const ch = channels && channels.getChannel ? channels.getChannel(action.channelId) : null;
                if (!ch || !(typeof ch.isPrivate === "function" && ch.isPrivate())) return;
                if (selected && selected.getChannelId && selected.getChannelId() === action.channelId) return;
                if (Date.now() - (recent.get(action.channelId) || 0) < 20000) return; // once per 20 s per DM
                recent.set(action.channelId, Date.now());
                ctx.api.toast(userName(users && users.getUser ? users.getUser(action.userId) : null) + " is typing to you...", { duration: 3000 });
            };
            ctx.api.flux.on("TYPING_START", this._on);
        },
        stop(ctx) { ctx.api.flux.off("TYPING_START", this._on); }
    });

    definePlugin({
        name: "ReactionAlerts",
        displayName: "Reaction Alerts",
        category: "Tools",
        description: "A small notification when someone reacts to one of your messages.",
        defaultEnabled: false,
        start(ctx) {
            this._on = action => {
                const my = myId(ctx);
                if (!my || !action.userId || action.userId === my) return;
                const messages = ctx.findStore("MessageStore"), users = ctx.findStore("UserStore");
                const msg = messages && messages.getMessage ? messages.getMessage(action.channelId, action.messageId) : null;
                const author = msg && msg.author ? msg.author.id : action.messageAuthorId;
                if (author !== my) return;
                const emoji = action.emoji ? (action.emoji.id ? ":" + action.emoji.name + ":" : action.emoji.name) : "a reaction";
                const text = msg && msg.content ? "“" + msg.content.slice(0, 80) + (msg.content.length > 80 ? "…" : "") + "”" : "your message";
                ctx.api.toast(userName(users && users.getUser ? users.getUser(action.userId) : null) + " reacted " + emoji + " to " + text, { duration: 4000 });
            };
            ctx.api.flux.on("MESSAGE_REACTION_ADD", this._on);
        },
        stop(ctx) { ctx.api.flux.off("MESSAGE_REACTION_ADD", this._on); }
    });

    function duration(ms) {
        const m = Math.floor(ms / 60000);
        if (m < 1) return "less than a minute";
        const h = Math.floor(m / 60), r = m % 60;
        return (h ? h + " h " : "") + (r || !h ? r + " min" : "").trim();
    }
    definePlugin({
        name: "VoiceCallTimer",
        displayName: "Voice Call Timer",
        category: "Tools",
        description: "When you leave a voice channel, tells you how long you were in it.",
        defaultEnabled: false,
        start(ctx) {
            let since = null;
            this._on = action => {
                if (action.channelId && !since) since = Date.now();
                else if (!action.channelId && since) { ctx.api.toast("You were in voice for " + duration(Date.now() - since) + ".", { duration: 4000 }); since = null; }
                else if (action.channelId) since = since || Date.now();
            };
            ctx.api.flux.on("VOICE_CHANNEL_SELECT", this._on);
        },
        stop(ctx) { ctx.api.flux.off("VOICE_CHANNEL_SELECT", this._on); }
    });

    definePlugin({
        name: "CopyChannelLink",
        displayName: "Copy Channel Link Shortcut",
        category: "Tools",
        description: "Press Ctrl+Shift+L to copy a link to the channel you're viewing.",
        defaultEnabled: false,
        start(ctx) {
            this._key = ev => {
                if (!(ev.ctrlKey && ev.shiftKey && !ev.altKey && (ev.key === "L" || ev.key === "l"))) return;
                const selected = ctx.findStore("SelectedChannelStore"), channels = ctx.findStore("ChannelStore");
                const id = selected && selected.getChannelId ? selected.getChannelId() : null;
                if (!id) return;
                ev.preventDefault();
                const ch = channels && channels.getChannel ? channels.getChannel(id) : null;
                const link = "https://discord.com/channels/" + ((ch && (ch.guild_id || ch.guildId)) || "@me") + "/" + id;
                if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => ctx.api.toast("Channel link copied.", { duration: 1500 }), () => {});
            };
            window.addEventListener("keydown", this._key, true);
        },
        stop() { window.removeEventListener("keydown", this._key, true); }
    });

    // =================================================================== Chat

    defineSendPlugin({
        name: "AutoCodeBlocks",
        displayName: "Auto Code Blocks",
        category: "Chat",
        description: "Pasted code (several lines that look like code) is sent inside a code block automatically.",
        defaultEnabled: false,
        transform(content) {
            if (content.indexOf("```") !== -1 || content.indexOf("\n") === -1) return;
            const lines = content.split("\n").filter(l => l.trim());
            if (lines.length < 3) return;
            const codeish = lines.filter(l => /[;{}]\s*$|^\s{2,}\S|^\s*(function|const|let|var|def|class|import|return|if|for|while|local|end)\b|=>|\)\s*\{/.test(l)).length;
            return codeish / lines.length >= 0.6 ? "```\n" + content + "\n```" : undefined;
        }
    });

    defineSendPlugin({
        name: "CloseMarkdown",
        displayName: "Close Code Blocks",
        category: "Chat",
        description: "If you forget the closing ``` on a code block, it's added for you so the rest isn't swallowed.",
        defaultEnabled: false,
        edits: true,
        transform(content) {
            const fences = (content.match(/```/g) || []).length;
            return fences % 2 ? content.replace(/\s*$/, "\n```") : undefined;
        }
    });

    defineSendPlugin({
        name: "SelfCensor",
        displayName: "Self Censor",
        category: "Chat",
        description: "Words you choose are sent with their letters hidden (d**n), for servers with strict rules.",
        defaultEnabled: false,
        edits: true,
        settings: {
            words: { type: "text", label: "Words", description: "One per line. Whole words, not case sensitive.", default: "" }
        },
        transform(content, ctx) {
            const words = String(ctx.settings.get("words") || "").split("\n").map(w => w.trim()).filter(Boolean);
            if (!words.length) return;
            return outsideCode(content, part => words.reduce((s, w) => s.replace(new RegExp("\\b" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "gi"),
                m => m.length <= 2 ? "*".repeat(m.length) : m[0] + "*".repeat(m.length - 2) + m[m.length - 1]), part));
        }
    });

    defineSendPlugin({
        name: "CapsLockFix",
        displayName: "Caps Lock Fix",
        category: "Chat",
        description: "A message accidentally typed with Caps Lock on (tHIS kIND oF tHING) is sent the right way round.",
        defaultEnabled: false,
        transform(content) {
            const letters = content.replace(/[^A-Za-z]/g, "");
            if (letters.length < 6) return;
            const words = content.split(/\s+/).filter(w => /^[a-z][A-Z]{2,}/.test(w));
            const all = content.split(/\s+/).filter(w => /[A-Za-z]{3,}/.test(w));
            if (!all.length || words.length / all.length < 0.6) return;
            return outsideCode(content, part => part.replace(/[A-Za-z]/g, c => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()));
        }
    });

    // =================================================================== Declutter

    function hide(name, displayName, description, selectors) {
        defineCssPlugin({ name, displayName, description, category: "Declutter", defaultEnabled: false, checks: selectors,
            css: selectors.join(",\n") + " { display: none !important; }" });
    }
    hide("HideOfflineMembers", "Hide Offline Members", "Removes offline people from the member list.",
        [`${P("membersWrap")} ${P("member")}${P("offline")}`, `${P("membersWrap")} [class*="offline_"]${P("member")}`]);
    hide("HideBotsInMemberList", "Hide Bots in Member List", "Removes bots from the member list.",
        [`${P("membersWrap")} ${P("member")}:has(${P("botTag")})`]);

    defineCssPlugin({
        name: "AutoHideMemberList",
        displayName: "Auto-Hide Member List",
        category: "Declutter",
        description: "Hides the member list when the window is narrow, so chat keeps its room.",
        defaultEnabled: false,
        settings: { below: { type: "number", label: "Hide below width (px)", default: 1200, min: 800, max: 2400, step: 50 } },
        checks: [P("membersWrap")],
        css: ctx => `@media (max-width: ${Number(ctx.settings.get("below")) || 1200}px) { ${P("membersWrap")} { display: none !important; } }`
    });

    defineCssPlugin({
        name: "PlainProfiles",
        displayName: "Plain Profiles",
        category: "Appearance",
        description: "Profiles use the theme's own colors instead of each person's custom profile colors.",
        defaultEnabled: false,
        checks: [`[class*="userProfileOuterThemed"]`, `[class*="profileColors"]`, `[class*="custom-theme-background"]`],
        css: `:is([class*="userProfileOuterThemed"], [class*="custom-theme-background"]) {
    --profile-gradient-primary-color: var(--ig-menu, var(--background-surface-high)) !important;
    --profile-gradient-secondary-color: var(--ig-menu, var(--background-surface-high)) !important;
    --profile-gradient-overlay-color: transparent !important;
    background: none !important;
}`
    });

    // =================================================================== Appearance

    defineCssPlugin({
        name: "MacStatusColors",
        displayName: "macOS Status Colors",
        category: "Appearance",
        description: "Online, idle and Do Not Disturb use the softer green, yellow and red from macOS.",
        defaultEnabled: false,
        css: `html, html :is(.theme-dark, .theme-darker, .theme-midnight, .theme-light) {
    --status-positive: #30d158 !important; --status-positive-background: #30d158 !important; --green-360: #30d158 !important;
    --status-warning: #ffd60a !important; --status-warning-background: #ffd60a !important; --yellow-300: #ffd60a !important;
    --status-danger: #ff453a !important; --status-danger-background: #ff453a !important; --red-400: #ff453a !important;
}
rect[fill="#23a55a"], rect[fill="#43a25a"] { fill: #30d158 !important; }
rect[fill="#f0b232"], rect[fill="#ca9654"] { fill: #ffd60a !important; }
rect[fill="#f23f43"], rect[fill="#d83a42"] { fill: #ff453a !important; }`
    });

    defineCssPlugin({
        name: "ComfortableText",
        displayName: "Comfortable Text",
        category: "Appearance",
        description: "A little more space between lines of chat text, like a well set document.",
        defaultEnabled: false,
        checks: [P("messageContent")],
        css: `${P("messageContent")} { line-height: 1.5 !important; }
${P("messageListItem")} + ${P("messageListItem")} ${P("groupStart")} { margin-top: 1.25rem !important; }`
    });

    // =================================================================== Fun

    const ANSWERS = ["It is certain.", "Without a doubt.", "Yes, definitely.", "You may rely on it.", "Most likely.", "Outlook good.", "Yes.",
        "Signs point to yes.", "Reply hazy, try again.", "Ask again later.", "Better not tell you now.", "Cannot predict now.",
        "Don't count on it.", "My reply is no.", "My sources say no.", "Outlook not so good.", "Very doubtful."];
    function cow(text) {
        const lines = [];
        String(text).split(/\s+/).forEach(w => { if (!lines.length || (lines[lines.length - 1] + " " + w).length > 36) lines.push(w); else lines[lines.length - 1] += " " + w; });
        const width = Math.max.apply(null, lines.map(l => l.length));
        const pad = l => l + " ".repeat(width - l.length);
        const box = lines.length === 1 ? ["< " + pad(lines[0]) + " >"]
            : lines.map((l, i) => (i === 0 ? "/ " : i === lines.length - 1 ? "\\ " : "| ") + pad(l) + (i === 0 ? " \\" : i === lines.length - 1 ? " /" : " |"));
        return "```\n " + "_".repeat(width + 2) + "\n" + box.join("\n") + "\n " + "-".repeat(width + 2) +
            "\n        \\   ^__^\n         \\  (oo)\\_______\n            (__)\\       )\\/\\\n                ||----w |\n                ||     ||\n```";
    }
    const rot13 = t => t.replace(/[a-z]/gi, c => String.fromCharCode((c <= "Z" ? 90 : 122) >= (c = c.charCodeAt(0) + 13) ? c : c - 26));
    const fun = {
        "8ball": t => "“" + t.trim() + "” " + ANSWERS[Math.floor(Math.random() * ANSWERS.length)],
        rate: t => "I rate " + t.trim() + " " + (Math.abs(Array.from(t.trim().toLowerCase()).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)) % 11) + "/10.",
        cowsay: t => cow(t.trim()),
        binary: t => Array.from(new TextEncoder().encode(t)).map(b => b.toString(2).padStart(8, "0")).join(" "),
        base64: t => btoa(String.fromCharCode.apply(null, Array.from(new TextEncoder().encode(t)))),
        rot13: t => rot13(t)
    };
    [
        ["MagicEightBall", "Magic 8-Ball", "8ball", "Ask a yes-or-no question: .8ball will it snow?"],
        ["RateThing", "Rate", "rate", "Rates anything out of 10, always the same score for the same thing: .rate pineapple pizza"],
        ["Cowsay", "Cowsay", "cowsay", "A cow says your message, in a code block."],
        ["BinaryText", "Binary Text", "binary", "Sends your message as binary."],
        ["Base64Text", "Base64 Text", "base64", "Sends your message encoded as Base64."],
        ["Rot13Text", "ROT13 Text", "rot13", "Sends your message in ROT13, the classic way to hide spoilers in plain text."]
    ].forEach(([name, displayName, command, description]) => defineTextCommand({ name, displayName, command, description, defaultEnabled: false, fn: fun[command] }));

    iDiscord._testing = Object.assign(iDiscord._testing || {}, { fun, cow, duration });
})();
