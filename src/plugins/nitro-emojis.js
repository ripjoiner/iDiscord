// Nitro Emojis: custom emojis you can't really use here are sent as small image links instead.
// Pairs with Custom Profile's Simulate Nitro, which lets you pick any emoji in the picker.
iDiscord.definePlugin({
    name: "NitroEmojis",
    displayName: "Nitro Emojis",
    description: "Without real Nitro, custom emojis from other servers (and animated ones) are sent as small image links that everyone can see.",
    defaultEnabled: false,
    settings: {
        large: { type: "boolean", label: "Bigger emoji links", description: "Send emojis at 64px instead of 48px.", default: false }
    },
    start(ctx) {
        function realNitro() {
            const ov = ctx.findStore("OverridePremiumTypeStore");
            if (ov && typeof ov.getPremiumTypeActual === "function") {
                const t = ov.getPremiumTypeActual();
                if (t != null) return t > 0;
            }
            return false;
        }
        function guildOf(channelId) {
            const channels = ctx.findStore("ChannelStore");
            const ch = channels && channels.getChannel ? channels.getChannel(channelId) : null;
            return ch ? ch.guild_id || ch.guildId || null : null;
        }
        function usable(emojiId, animated, guildId) {
            if (animated) return false; // animated custom emojis always need Nitro
            const emojis = ctx.findStore("EmojiStore");
            const e = emojis && emojis.getCustomEmojiById ? emojis.getCustomEmojiById(emojiId) : null;
            if (!e) return false;
            return !!guildId && (e.guildId === guildId || e.guild_id === guildId);
        }
        function rewrite(content, guildId) {
            const size = ctx.settings.get("large") ? 64 : 48;
            // Leave code blocks alone.
            return content.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, i) => i % 2 ? part : part.replace(/<(a?):([\w~]{1,32}):(\d{15,25})>/g, (m, a, name, id) => {
                if (usable(id, !!a, guildId)) return m;
                return "https://cdn.discordapp.com/emojis/" + id + "." + (a ? "gif" : "webp") + "?size=" + size + "&name=" + encodeURIComponent(name) + (a ? "&animated=true" : "");
            })).join("");
        }
        ctx.api.network.add("nitro-emojis", req => {
            const m = /^\/channels\/(\d+)\/messages(\/\d+)?$/.exec(req.path || "");
            if (!m || !req.body || typeof req.body.content !== "string") return;
            if (!(req.method === "POST" && !m[2]) && !(req.method === "PATCH" && m[2])) return;
            if (realNitro()) return;
            const content = rewrite(req.body.content, guildOf(m[1]));
            if (content !== req.body.content) return { body: Object.assign({}, req.body, { content }) };
        });
    },
    stop(ctx) { ctx.api.network.remove("nitro-emojis"); }
});
