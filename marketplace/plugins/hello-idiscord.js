/**
 * @name Hello iDiscord
 * @author iDiscord
 * @description An example community plugin: says hello when someone mentions you. Read its source to learn the API.
 * @version 1.0.0
 * @permissions events
 * @idiscord >=0.2.0
 */
iDiscord.definePlugin({
    name: "HelloIDiscord",
    displayName: "Hello iDiscord (example)",
    description: "An example community plugin: shows a notification when someone mentions you.",
    settings: {
        greeting: { type: "string", label: "Greeting", default: "Someone mentioned you" }
    },
    start(ctx) {
        const users = ctx.findStore("UserStore");
        this._on = action => {
            const me = users && users.getCurrentUser ? users.getCurrentUser() : null;
            const m = action.message;
            if (!me || !m || !Array.isArray(m.mentions)) return;
            if (m.mentions.some(u => (u && u.id ? u.id : u) === me.id)) ctx.api.toast(m.content || "", { title: ctx.settings.get("greeting") });
        };
        ctx.api.flux.on("MESSAGE_CREATE", this._on);
    },
    stop(ctx) {
        ctx.api.flux.off("MESSAGE_CREATE", this._on);
    }
});
