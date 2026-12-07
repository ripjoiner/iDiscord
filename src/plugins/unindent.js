// Unindent: removes the shared leading indentation from code blocks you send.
iDiscord.definePlugin({
    name: "Unindent",
    displayName: "Unindent",
    description: "Removes the extra indentation from code you paste into code blocks.",
    defaultEnabled: false,
    start(ctx) {
        function unindentBlock(code) {
            const lines = code.replace(/\t/g, "    ").split("\n");
            const widths = lines.filter(l => l.trim()).map(l => l.match(/^ */)[0].length);
            const cut = widths.length ? Math.min.apply(null, widths) : 0;
            return cut ? lines.map(l => l.slice(Math.min(cut, l.match(/^ */)[0].length))).join("\n") : code;
        }
        ctx.api.network.add("unindent", req => {
            const isSend = req.method === "POST" && /^\/channels\/\d+\/messages$/.test(req.path || "");
            const isEdit = req.method === "PATCH" && /^\/channels\/\d+\/messages\/\d+$/.test(req.path || "");
            if (!(isSend || isEdit) || !req.body || typeof req.body.content !== "string" || req.body.content.indexOf("```") === -1) return;
            const content = req.body.content.replace(/```([\w+-]*\n)?([\s\S]*?)```/g, (m, lang, code) => "```" + (lang || "") + unindentBlock(code) + "```");
            if (content !== req.body.content) return { body: Object.assign({}, req.body, { content }) };
        });
    },
    stop(ctx) { ctx.api.network.remove("unindent"); }
});
