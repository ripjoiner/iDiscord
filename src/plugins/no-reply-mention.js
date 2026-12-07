// No Reply Mention: replies don't ping the person you reply to, by default.
iDiscord.definePlugin({
    name: "NoReplyMention",
    displayName: "No Reply Mention",
    description: "Replies don't ping the person you're replying to. Hold Shift while sending to ping anyway.",
    defaultEnabled: false,
    start(ctx) {
        let shift = false;
        const down = e => { if (e.key === "Shift") shift = true; };
        const up = e => { if (e.key === "Shift") shift = false; };
        window.addEventListener("keydown", down, true);
        window.addEventListener("keyup", up, true);
        window.addEventListener("blur", () => { shift = false; });
        this._listeners = [down, up];
        ctx.api.network.add("no-reply-mention", req => {
            if (req.method !== "POST" || !/^\/channels\/\d+\/messages$/.test(req.path)) return;
            const b = req.body;
            if (!b || !b.message_reference || shift) return;
            const allowed = Object.assign({ parse: ["users", "roles", "everyone"] }, b.allowed_mentions || {}, { replied_user: false });
            return { body: Object.assign({}, b, { allowed_mentions: allowed }) };
        });
    },
    stop(ctx) {
        ctx.api.network.remove("no-reply-mention");
        if (this._listeners) {
            window.removeEventListener("keydown", this._listeners[0], true);
            window.removeEventListener("keyup", this._listeners[1], true);
            this._listeners = null;
        }
    }
});
