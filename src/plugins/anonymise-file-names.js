// Anonymise File Names: uploads get a random name instead of whatever the file was called on your PC.
(function () {
    function randomName(length) {
        const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
        const bytes = new Uint8Array(length);
        crypto.getRandomValues(bytes);
        return Array.from(bytes, b => chars[b % chars.length]).join("");
    }

    function anonymise(name, style) {
        const dot = name.lastIndexOf(".");
        const ext = dot > 0 && dot >= name.length - 12 ? name.slice(dot) : "";
        if (/^SPOILER_/.test(name)) return "SPOILER_" + anonymise(name.slice(8), style); // keep spoilers working
        const base = style === "timestamp" ? String(Date.now()) : randomName(8);
        return base + ext.toLowerCase();
    }

    iDiscord.definePlugin({
        name: "AnonymiseFileNames",
        displayName: "Anonymise File Names",
        description: "Gives files you upload a random name, so your own file names never leave your PC.",
        defaultEnabled: false,
        settings: {
            timestamp: { type: "boolean", label: "Use a timestamp instead", description: "Name files after the time they were sent instead of random letters.", default: false }
        },
        start(ctx) {
            // Uploads happen in two steps: ask for an upload slot (filename), then send the message that
            // references it (filename again). The same original name must get the same new name in both.
            const names = new Map();
            const rename = original => {
                if (!names.has(original)) names.set(original, anonymise(original, ctx.settings.get("timestamp") ? "timestamp" : "random"));
                if (names.size > 200) names.delete(names.keys().next().value);
                return names.get(original);
            };
            ctx.api.network.add("anonymise-file-names", req => {
                const b = req.body;
                if (!b || req.method !== "POST") return;
                if (/^\/channels\/\d+\/attachments$/.test(req.path) && Array.isArray(b.files)) {
                    return { body: Object.assign({}, b, { files: b.files.map(f => f && f.filename ? Object.assign({}, f, { filename: rename(f.filename) }) : f) }) };
                }
                if (/^\/channels\/\d+\/messages$/.test(req.path) && Array.isArray(b.attachments) && b.attachments.length) {
                    return { body: Object.assign({}, b, { attachments: b.attachments.map(a => a && a.filename ? Object.assign({}, a, { filename: rename(a.filename) }) : a) }) };
                }
            });
        },
        stop(ctx) { ctx.api.network.remove("anonymise-file-names"); }
    });
})();
