// Silent Typing: other people don't see "... is typing" when you type.
iDiscord.definePlugin({
    name: "SilentTyping",
    displayName: "Silent Typing",
    description: "Hides that you're typing. Others won't see the typing indicator.",
    defaultEnabled: false,
    settings: {
        dms: { type: "boolean", label: "In direct messages", description: "Also hide typing in DMs and group DMs.", default: true }
    },
    start(ctx) {
        ctx.api.network.add("silent-typing", req => {
            if (req.method !== "POST" || !/^\/channels\/\d+\/typing$/.test(req.path)) return;
            if (!ctx.settings.get("dms")) {
                const channels = ctx.findStore("ChannelStore");
                const id = req.path.split("/")[2];
                const ch = channels && channels.getChannel ? channels.getChannel(id) : null;
                if (ch && typeof ch.isPrivate === "function" && ch.isPrivate()) return;
            }
            return { block: true };
        });
    },
    stop(ctx) { ctx.api.network.remove("silent-typing"); }
});
