// Chat: plugins that adjust messages as you send them. All work on the outgoing request, so they
// don't depend on Discord's code layout. Code blocks and inline code are always left alone.
(function () {
    const { defineSendPlugin, outsideCode } = iDiscord;

    function isPrivateChannel(ctx, id) {
        const channels = ctx.findStore("ChannelStore");
        const ch = channels && channels.getChannel ? channels.getChannel(id) : null;
        return !!(ch && typeof ch.isPrivate === "function" && ch.isPrivate());
    }

    // Discord message flags.
    const SUPPRESS_EMBEDS = 1 << 2;
    const SUPPRESS_NOTIFICATIONS = 1 << 12;

    defineSendPlugin({
        name: "SilentMessages",
        displayName: "Silent Messages",
        category: "Chat",
        description: "Sends every message as @silent: it arrives normally but doesn't push a notification.",
        defaultEnabled: false,
        settings: {
            dmsToo: { type: "boolean", label: "In direct messages too", description: "Off: only messages in servers are silent.", default: false }
        },
        payload(body, ctx, req) {
            if (!ctx.settings.get("dmsToo") && isPrivateChannel(ctx, req.path.split("/")[2])) return;
            return Object.assign({}, body, { flags: (body.flags || 0) | SUPPRESS_NOTIFICATIONS });
        }
    });

    defineSendPlugin({
        name: "NoLinkPreviews",
        displayName: "No Link Previews",
        category: "Chat",
        description: "Links you send don't get an embed preview, as if you'd wrapped them in < >.",
        defaultEnabled: false,
        payload(body) {
            if (typeof body.content !== "string" || !/https?:\/\//.test(body.content)) return;
            return Object.assign({}, body, { flags: (body.flags || 0) | SUPPRESS_EMBEDS });
        }
    });

    defineSendPlugin({
        name: "AutoSpoilerUploads",
        displayName: "Auto Spoiler Uploads",
        category: "Chat",
        description: "Every file you upload is sent as a spoiler.",
        defaultEnabled: false,
        payload(body) {
            if (!Array.isArray(body.attachments) || !body.attachments.length) return;
            return Object.assign({}, body, {
                attachments: body.attachments.map(a => a && a.filename && !/^SPOILER_/.test(a.filename) ? Object.assign({}, a, { filename: "SPOILER_" + a.filename }) : a)
            });
        }
    });

    // "find => replace" per line. Plain text, whole words only when the find is a word.
    function parseRules(text) {
        return String(text || "").split("\n").map(line => {
            const at = line.indexOf("=>");
            if (at < 1) return null;
            const find = line.slice(0, at).trim(), replace = line.slice(at + 2).trim();
            if (!find) return null;
            const esc = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const re = /^\w+$/.test(find) ? new RegExp("\\b" + esc + "\\b", "g") : new RegExp(esc, "g");
            return [re, replace];
        }).filter(Boolean);
    }

    defineSendPlugin({
        name: "TextReplace",
        displayName: "Text Replace",
        category: "Chat",
        description: "Your own find-and-replace rules, applied to messages as you send them.",
        defaultEnabled: false,
        edits: true,
        settings: {
            rules: { type: "text", label: "Rules", description: "One per line: find => replace. Single words only match whole words.", placeholder: "brb => be right back\nidk => I don't know", default: "" }
        },
        transform(content, ctx) {
            const rules = parseRules(ctx.settings.get("rules"));
            if (!rules.length) return;
            return outsideCode(content, part => rules.reduce((s, [re, r]) => s.replace(re, () => r), part));
        }
    });

    const SHORTCUTS = {
        ";shrug": "¯\\\\_(ツ)_/¯",
        ";tableflip": "(╯°□°)╯︵ ┻━┻",
        ";unflip": "┬─┬ノ( º _ ºノ)",
        ";lenny": "( ͡° ͜ʖ ͡°)",
        ";disapprove": "ಠ_ಠ",
        ";sparkle": "✧･ﾟ: *✧･ﾟ:*",
        ";bear": "ʕ•ᴥ•ʔ",
        ";cry": "(╥﹏╥)",
        ";happy": "(◕‿◕)",
        ";wave": "(・ω・)ﾉ",
        ";dance": "┏(･o･)┛♪┓(･o･)┏",
        ";whatever": "¯\\\\(°_o)/¯",
        ";hug": "(づ｡◕‿‿◕｡)づ",
        ";fight": "(ง'̀-'́)ง"
    };

    defineSendPlugin({
        name: "Kaomoji",
        displayName: "Kaomoji Shortcuts",
        category: "Chat",
        description: "Type ;shrug, ;tableflip, ;unflip, ;lenny, ;disapprove, ;bear, ;cry, ;happy, ;wave, ;hug and more to send the face.",
        defaultEnabled: false,
        transform(content) {
            return outsideCode(content, part => part.replace(/(^|\s);[a-z]+(?=\s|$)/g, m => {
                const lead = m.match(/^\s*/)[0], key = m.slice(lead.length);
                return SHORTCUTS[key] ? lead + SHORTCUTS[key] : m;
            }));
        }
    });

    // {{3pm}}  {{15:30}}  {{tomorrow 9am}}  {{2026-12-25 18:00}}  {{in 2h}}  optionally :R / :F etc.
    function parseWhen(text, now) {
        let t = text.trim().toLowerCase();
        const rel = t.match(/^in\s+(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)$/);
        if (rel) {
            const n = parseFloat(rel[1]), u = rel[2][0];
            const ms = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 }[u];
            return new Date(now.getTime() + n * ms);
        }
        const date = new Date(now.getTime());
        let dayShift = 0;
        if (/^tomorrow\b/.test(t)) { dayShift = 1; t = t.replace(/^tomorrow\s*/, ""); }
        else if (/^today\b/.test(t)) { t = t.replace(/^today\s*/, ""); }
        const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})\s*(.*)$/);
        if (iso) { date.setFullYear(+iso[1], +iso[2] - 1, +iso[3]); t = iso[4]; }
        if (!t) { date.setHours(0, 0, 0, 0); }
        else {
            const tm = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
            if (!tm) return null;
            let hh = +tm[1]; const mm = tm[2] ? +tm[2] : 0;
            if (tm[3] === "pm" && hh < 12) hh += 12;
            if (tm[3] === "am" && hh === 12) hh = 0;
            if (hh > 23 || mm > 59) return null;
            date.setHours(hh, mm, 0, 0);
        }
        if (dayShift) date.setDate(date.getDate() + dayShift);
        return date;
    }

    defineSendPlugin({
        name: "SendTimestamps",
        displayName: "Send Timestamps",
        category: "Chat",
        description: "Write {{3pm}}, {{tomorrow 9am}}, {{2026-12-25 18:00}} or {{in 2h}} and it becomes a timestamp everyone sees in their own time zone.",
        defaultEnabled: false,
        settings: {
            style: { type: "select", label: "Style", default: "t", options: [["t", "Time (8:30 PM)"], ["f", "Date and time"], ["F", "Full date and time"], ["R", "Relative (in 2 hours)"], ["D", "Date only"]] }
        },
        transform(content, ctx) {
            return outsideCode(content, part => part.replace(/\{\{([^{}]{1,40})\}\}(?::([tTdDfFR]))?/g, (m, when, style) => {
                const d = parseWhen(when, new Date());
                if (!d || isNaN(d)) return m;
                return "<t:" + Math.floor(d.getTime() / 1000) + ":" + (style || ctx.settings.get("style") || "t") + ">";
            }));
        }
    });

    defineSendPlugin({
        name: "AutoCapitalize",
        displayName: "Auto Capitalize",
        category: "Chat",
        description: "Capitalizes the first letter of each sentence, and a lone \"i\".",
        defaultEnabled: false,
        transform(content) {
            return outsideCode(content, part => part
                .replace(/(^|[.!?]\s+|\n\s*)([a-z])/g, (m, a, b) => a + b.toUpperCase())
                .replace(/(^|\s)i(?=$|\s|'|,|\.|!|\?)/g, "$1I"));
        }
    });

    defineSendPlugin({
        name: "AutoPunctuate",
        displayName: "Auto Punctuate",
        category: "Chat",
        description: "Adds a full stop to messages that end in a letter. Leaves links, emoji and code alone.",
        defaultEnabled: false,
        transform(content) {
            if (/```\s*$|`\s*$|https?:\/\/\S+\s*$|:\w+:\s*$|>\s*$/.test(content)) return;
            return /[A-Za-z]\s*$/.test(content) ? content.replace(/\s*$/, ".") : undefined;
        }
    });

    defineSendPlugin({
        name: "TidyMessages",
        displayName: "Tidy Messages",
        category: "Chat",
        description: "Trims spaces at the ends of lines and collapses runs of blank lines before sending.",
        defaultEnabled: false,
        edits: true,
        transform(content) {
            return outsideCode(content, part => part.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n")).trim();
        }
    });

    defineSendPlugin({
        name: "NoEveryonePing",
        displayName: "No Everyone Ping",
        category: "Chat",
        description: "@everyone and @here in your messages show as text but never ping anyone. Useful in servers where you have the permission.",
        defaultEnabled: false,
        payload(body) {
            if (typeof body.content !== "string" || !/@(everyone|here)\b/.test(body.content)) return;
            const am = body.allowed_mentions || { parse: ["users", "roles"] };
            return Object.assign({}, body, { allowed_mentions: Object.assign({}, am, { parse: (am.parse || []).filter(p => p !== "everyone") }) });
        }
    });

    defineSendPlugin({
        name: "NoRolePings",
        displayName: "No Role Pings",
        category: "Chat",
        description: "Role mentions in your messages show normally but don't ping the role's members.",
        defaultEnabled: false,
        payload(body) {
            if (typeof body.content !== "string" || !/<@&\d+>/.test(body.content)) return;
            const am = body.allowed_mentions || { parse: ["users", "roles", "everyone"] };
            const next = Object.assign({}, am, { parse: (am.parse || []).filter(p => p !== "roles") });
            delete next.roles;
            return Object.assign({}, body, { allowed_mentions: next });
        }
    });

    defineSendPlugin({
        name: "SmartQuotes",
        displayName: "Smart Quotes",
        category: "Chat",
        description: "Turns straight quotes and -- into typographic quotes and dashes, like macOS text fields.",
        defaultEnabled: false,
        transform(content) {
            return outsideCode(content, part => part
                .replace(/(^|[\s(\[{])"/g, "$1“").replace(/"/g, "”")
                .replace(/(\w)'(\w)/g, "$1’$2")
                .replace(/(^|[\s(\[{])'/g, "$1‘").replace(/'/g, "’")
                .replace(/(\s)--(\s)/g, "$1—$2")
                .replace(/\.\.\./g, "…"));
        }
    });

    defineSendPlugin({
        name: "CodeBlockHighlighting",
        displayName: "Code Block Highlighting",
        category: "Chat",
        description: "Code blocks you send without a language get one guessed (js, py, json, html, css, sql, lua, bash...), so they're colored.",
        defaultEnabled: false,
        transform(content) {
            if (content.indexOf("```") === -1) return;
            return content.replace(/```\n([\s\S]*?)```/g, (m, code) => {
                const lang = guessLanguage(code);
                return lang ? "```" + lang + "\n" + code + "```" : m;
            });
        }
    });

    function guessLanguage(code) {
        const c = code.trim();
        if (/^[\[{][\s\S]*[\]}]$/.test(c)) { try { JSON.parse(c); return "json"; } catch (_) {} }
        if (/^\s*<(!doctype|html|div|span|head|body|script|\w+[^>]*>)/i.test(c)) return "html";
        if (/^\s*(def |class \w+:|import \w+$|from \w+ import|print\()/m.test(c) && !/[;{}]\s*$/m.test(c)) return "py";
        if (/\blocal \w+\s*=|\bfunction\s+\w+[.:]\w*\(|\bend\s*$/m.test(c) && /\bend\b/.test(c)) return "lua";
        if (/^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE TABLE)\b/im.test(c)) return "sql";
        if (/^\s*[.#]?[\w-]+\s*\{[\s\S]*:[\s\S]*;?\s*\}/m.test(c) && !/\bfunction\b|=>/.test(c)) return "css";
        if (/^\s*(\$ |sudo |npm |git |cd |ls |echo |#!\/bin\/(ba)?sh)/m.test(c)) return "bash";
        if (/^\s*(using System|public (static )?(class|void)|namespace \w+)/m.test(c)) return "cs";
        if (/^\s*(fn |let mut |use std::|impl )/m.test(c)) return "rs";
        if (/^\s*(package main|func \w+\(|import \()/m.test(c)) return "go";
        if (/\b(interface|type) \w+\s*[={]|: (string|number|boolean)\b/.test(c)) return "ts";
        if (/\b(const|let|var|function|=>|require\(|console\.)\b/.test(c)) return "js";
        return "";
    }

    defineSendPlugin({
        name: "FitLongMessages",
        displayName: "Fit Long Messages",
        category: "Chat",
        description: "If a message is over Discord's 2000-character limit, the end is trimmed with “…” instead of the send failing.",
        defaultEnabled: false,
        transform(content) {
            return content.length > 2000 ? content.slice(0, 1999) + "…" : undefined;
        }
    });

    defineSendPlugin({
        name: "QuoteLines",
        displayName: "Quote Lines",
        category: "Chat",
        description: "Lines starting with \">\" without a space become proper quote blocks (\"> \").",
        defaultEnabled: false,
        transform(content) {
            return outsideCode(content, part => part.replace(/(^|\n)>(?=[^\s>])/g, "$1> "));
        }
    });

    iDiscord._testing = Object.assign(iDiscord._testing || {}, { parseWhen, guessLanguage, parseRules });
})();
