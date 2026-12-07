// Show Me Your Name: shows someone's username next to their server nickname on messages.
iDiscord.definePlugin({
    name: "ShowMeYourName",
    displayName: "Show Me Your Name",
    description: "Shows the real username next to nicknames on messages, so you always know who's who.",
    defaultEnabled: false,
    uses: ["messages"],
    settings: {
        always: { type: "boolean", label: "Show even when it matches", description: "Show the username even when it's the same as the name shown.", default: false }
    },
    start(ctx) {
        ctx.setStyle(".idiscord-username{color:var(--text-muted,#949ba4);font-size:.8125rem;font-weight:500;white-space:nowrap;}");
        ctx.api.messages.add("show-me-your-name", props => {
            const R = ctx.getReact();
            const author = props.message && props.message.author;
            if (!author || !author.username) return null;
            const shown = (props.author && props.author.nick) || author.globalName || author.username;
            if (!ctx.settings.get("always") && shown.toLowerCase() === author.username.toLowerCase()) return null;
            return R.createElement("span", { className: "idiscord-username" }, "@" + author.username);
        });
    },
    stop(ctx) { ctx.api.messages.remove("show-me-your-name"); }
});
