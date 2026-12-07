// Second batch: more chat helpers, link cleanup, things to hide, appearance controls, tools and fun.
(function () {
    const { definePlugin, defineCssPlugin, defineSendPlugin, defineLinkPlugin, defineTextCommand, outsideCode } = iDiscord;
    const P = prefix => `:is([class^="${prefix}_"],[class*=" ${prefix}_"])`;
    const label = l => `[aria-label="${l}"]`;

    // =================================================================== Chat

    defineSendPlugin({
        name: "MessagePrefixSuffix",
        displayName: "Message Prefix & Suffix",
        category: "Chat",
        description: "Adds your own text before and/or after every message you send.",
        defaultEnabled: false,
        settings: {
            prefix: { type: "string", label: "Before", placeholder: "", default: "" },
            suffix: { type: "string", label: "After", placeholder: " - sent from my Mac", default: "" }
        },
        transform(content, ctx) {
            const pre = String(ctx.settings.get("prefix") || ""), suf = String(ctx.settings.get("suffix") || "");
            if (!pre && !suf) return;
            if (content.startsWith("/")) return; // leave command-like messages alone
            return (pre && !content.startsWith(pre) ? pre : "") + content + (suf && !content.endsWith(suf) ? suf : "");
        }
    });

    defineSendPlugin({
        name: "InvisibleCharacterCleanup",
        displayName: "Invisible Character Cleanup",
        category: "Chat",
        description: "Removes zero-width and other invisible characters that sneak in when you copy text from websites.",
        defaultEnabled: false,
        edits: true,
        transform(content) {
            return outsideCode(content, part => part.replace(/[​‌‍⁠﻿­᠎]/g, "").replace(/ /g, " "));
        }
    });

    function fmt(n) { return (Math.round(n * 10) / 10).toString(); }
    const UNITS = [
        [/(-?\d+(?:\.\d+)?)\s?°?\s?C\b/g, n => fmt(n * 9 / 5 + 32) + "°F", "°C"],
        [/(-?\d+(?:\.\d+)?)\s?°?\s?F\b/g, n => fmt((n - 32) * 5 / 9) + "°C", "°F"],
        [/(\d+(?:\.\d+)?)\s?km\b/gi, n => fmt(n * 0.621371) + " mi", " km"],
        [/(\d+(?:\.\d+)?)\s?(?:mi|miles?)\b/gi, n => fmt(n * 1.609344) + " km", " mi"],
        [/(\d+(?:\.\d+)?)\s?kg\b/gi, n => fmt(n * 2.20462) + " lb", " kg"],
        [/(\d+(?:\.\d+)?)\s?(?:lbs?|pounds?)\b/gi, n => fmt(n * 0.453592) + " kg", " lb"],
        [/(\d+(?:\.\d+)?)\s?cm\b/gi, n => fmt(n / 2.54) + " in", " cm"],
        [/(\d+(?:\.\d+)?)\s?(?:ft|feet)\b/gi, n => fmt(n * 0.3048) + " m", " ft"]
    ];
    defineSendPlugin({
        name: "UnitConverter",
        displayName: "Unit Converter",
        category: "Chat",
        description: "Adds the other unit in brackets: “20°C” becomes “20°C (68°F)”, “5 km” becomes “5 km (3.1 mi)”. Also miles, kg, lb, cm, feet.",
        defaultEnabled: false,
        transform(content) {
            return outsideCode(content, part => {
                if (/https?:\/\//.test(part)) return part.replace(/(https?:\/\/\S+)|([^h]+|h)/g, (m, url) => url ? m : convert(m));
                return convert(part);
            });
            // One pass over the original text, so a conversion is never converted again.
            function convert(text) {
                const hits = [];
                UNITS.forEach(([re, to]) => {
                    re.lastIndex = 0;
                    let m;
                    while ((m = re.exec(text))) {
                        const end = m.index + m[0].length;
                        if (text.slice(end, end + 2) !== " (" && text[m.index - 1] !== "(") hits.push({ start: m.index, end, add: " (" + to(parseFloat(m[1])) + ")" });
                    }
                });
                hits.sort((x, y) => x.start - y.start);
                let out = "", at = 0;
                hits.forEach(h => { if (h.start < at) return; out += text.slice(at, h.end) + h.add; at = h.end; });
                return out + text.slice(at);
            }
        }
    });

    // =================================================================== Links

    const AFFILIATE = [/^tag$/, /^aff(iliate)?(_?id)?$/i, /^ref(errer)?(_?id)?$/i, /^associate(id)?$/i, /^campaign(id)?$/i, /^clickid$/i, /^irclickid$/i, /^ranMID$/i, /^ranEAID$/i, /^ranSiteID$/i, /^partner(id)?$/i, /^sub_?id\d*$/i];
    defineLinkPlugin({
        name: "RemoveAffiliateCodes",
        displayName: "Remove Affiliate Codes",
        description: "Strips affiliate and referral codes (tag=, ref=, aff_id=, clickid=...) from shopping links you send.",
        defaultEnabled: false,
        rewrite(u) {
            if (/(^|\.)(discord|github|youtube|google)\./.test(u.hostname)) return null; // ref= means something real there
            let changed = false;
            Array.from(u.searchParams.keys()).forEach(k => { if (AFFILIATE.some(re => re.test(k))) { u.searchParams.delete(k); changed = true; } });
            if (!changed) return null;
            const out = u.toString();
            return u.search ? out : out.replace("?", "");
        }
    });

    defineLinkPlugin({
        name: "SingleVideoLinks",
        displayName: "Single YouTube Video Links",
        description: "YouTube links taken from a playlist or mix open just that video (removes list= and index=).",
        defaultEnabled: false,
        rewrite(u) {
            if (!/^(www\.|m\.)?youtube\.com$/.test(u.hostname) || u.pathname !== "/watch" || !u.searchParams.get("v")) return null;
            if (!u.searchParams.has("list") && !u.searchParams.has("index") && !u.searchParams.has("start_radio")) return null;
            ["list", "index", "start_radio", "pp"].forEach(k => u.searchParams.delete(k));
            return u.toString();
        }
    });

    defineLinkPlugin({
        name: "ShortYouTubeLinks",
        displayName: "Short YouTube Links",
        description: "YouTube video links are sent as short youtu.be links, keeping the start time.",
        defaultEnabled: false,
        rewrite(u) {
            if (!/^(www\.|m\.)?youtube\.com$/.test(u.hostname) || u.pathname !== "/watch") return null;
            const v = u.searchParams.get("v");
            if (!v) return null;
            const t = u.searchParams.get("t");
            return "https://youtu.be/" + v + (t ? "?t=" + t : "");
        }
    });

    // =================================================================== Declutter

    function hide(name, displayName, description, selectors) {
        defineCssPlugin({
            name, displayName, description, category: "Declutter", defaultEnabled: false, checks: selectors,
            css: selectors.join(",\n") + " { display: none !important; }"
        });
    }
    hide("HideMessageRequests", "Hide Message Requests", "Removes the Message Requests link from the direct messages list.",
        [`a[href="/message-requests"]`, `[data-list-item-id*="___message-requests"]`]);
    hide("HideFamilyCenter", "Hide Family Center", "Removes the Family Center link from the direct messages list.",
        [`a[href="/family-center"]`, `[data-list-item-id*="___family-center"]`]);
    hide("HideNewMessagesBar", "Hide New Messages Bar", "Removes the “new messages since...” bar at the top of a channel.",
        [P("newMessagesBar")]);
    hide("HideJumpToPresent", "Hide Jump to Present", "Removes the “You're viewing older messages” bar.",
        [P("jumpToPresentBar")]);
    hide("HideReactions", "Hide Reactions", "Removes reactions under messages.",
        [`${P("messageListItem")} ${P("reactions")}`]);
    hide("HideLinkPreviews", "Hide Link Previews", "Removes link previews (embeds) under messages entirely. The links themselves stay.",
        [`${P("messageListItem")} ${P("embedWrapper")}`, `${P("messageListItem")} article${P("embedFull")}`]);
    hide("HideEditedLabel", "Hide (edited) Label", "Removes the small “(edited)” marker after edited messages.",
        [`${P("messageContent")} ${P("edited")}`, `${P("messageContent")} ${P("timestamp")}${P("timestampInline")}`]);
    hide("HideDateDividers", "Hide Date Dividers", "Removes the date lines between days in chat.",
        [`${P("messagesWrapper")} ${P("divider")}${P("hasContent")}`]);
    hide("HideHoverReactions", "Hide Quick Reactions", "Removes the quick-reaction emoji from the toolbar that appears when you point at a message.",
        [`${P("buttonsInner")} ${label("Add Reaction")}`, `${P("buttonsInner")} ${P("hoverBarButton")}[aria-label^="Click to react"]`]);
    hide("HideSuperReactButton", "Hide Super React Button", "Removes the super reaction button from the message toolbar.",
        [`${P("buttonsInner")} ${label("Add Super Reaction")}`, label("Add Burst Reaction")]);
    hide("HideForwardButton", "Hide Forward Button", "Removes the forward button from the message toolbar.",
        [`${P("buttonsInner")} ${label("Forward")}`]);
    hide("HideCreateThreadButton", "Hide Create Thread Button", "Removes the create-thread button from the message toolbar.",
        [`${P("buttonsInner")} ${label("Create Thread")}`]);
    hide("HideScreenShareButton", "Hide Screen Share Button", "Removes the share-your-screen button from the voice panel.",
        [`button${label("Share Your Screen")}`, `button${label("Share Your Screen")} + *`]);
    hide("HideCustomStatus", "Hide Custom Statuses", "Removes custom status text under names in the member list and DM list.",
        [`${P("membersWrap")} ${P("customStatus")}`, `${P("privateChannels")} ${P("customStatus")}`]);

    // =================================================================== Appearance

    defineCssPlugin({
        name: "SidebarWidth",
        displayName: "Sidebar Width",
        category: "Appearance",
        description: "Choose how wide the channel list is.",
        defaultEnabled: false,
        settings: { width: { type: "number", label: "Width (px)", default: 260, min: 200, max: 420, step: 10 } },
        checks: [`${P("base")} > ${P("content")} > ${P("sidebar")}`],
        css: ctx => `${P("base")} > ${P("content")} > ${P("sidebar")} { width: ${Number(ctx.settings.get("width")) || 260}px !important; }`
    });

    defineCssPlugin({
        name: "MemberListWidth",
        displayName: "Member List Width",
        category: "Appearance",
        description: "Choose how wide the member list is.",
        defaultEnabled: false,
        settings: { width: { type: "number", label: "Width (px)", default: 240, min: 180, max: 400, step: 10 } },
        checks: [P("membersWrap")],
        css: ctx => `${P("membersWrap")}, ${P("membersWrap")} ${P("members")} { width: ${Number(ctx.settings.get("width")) || 240}px !important; min-width: 0 !important; }`
    });

    defineCssPlugin({
        name: "GlassBlur",
        displayName: "Glass Strength",
        category: "Appearance",
        description: "How strongly the Glass themes blur what's behind the sidebar, menus and windows.",
        defaultEnabled: false,
        settings: { blur: { type: "number", label: "Blur (px)", default: 40, min: 0, max: 80, step: 5 } },
        css: ctx => `html, html :is(.theme-dark, .theme-darker, .theme-midnight, .theme-light) { --ig-material: blur(${Number(ctx.settings.get("blur"))}px) saturate(180%) !important; }`
    });

    defineCssPlugin({
        name: "BigEmoji",
        displayName: "Emoji Size",
        category: "Appearance",
        description: "Choose how big emoji-only messages show (Discord's “jumbo” emoji).",
        defaultEnabled: false,
        settings: { size: { type: "number", label: "Size (px)", default: 64, min: 32, max: 128, step: 8 } },
        checks: [`${P("emoji")}${P("jumboable")}`],
        css: ctx => `${P("emoji")}${P("jumboable")} { width: ${Number(ctx.settings.get("size")) || 64}px !important; height: ${Number(ctx.settings.get("size")) || 64}px !important; min-height: 0 !important; }`
    });

    defineCssPlugin({
        name: "CompactMemberList",
        displayName: "Compact Member List",
        category: "Appearance",
        description: "Tighter rows in the member list, so more people fit on screen.",
        defaultEnabled: false,
        checks: [`${P("membersWrap")} ${P("member")}`],
        css: `${P("membersWrap")} ${P("member")} { height: 36px !important; padding-top: 0 !important; padding-bottom: 0 !important; }
${P("membersWrap")} ${P("membersGroup")} { padding-top: 14px !important; height: 32px !important; }`
    });

    defineCssPlugin({
        name: "Monochrome",
        displayName: "Grayscale",
        category: "Appearance",
        description: "Shows Discord in black and white. Some find it calmer and less distracting.",
        defaultEnabled: false,
        css: `#app-mount { filter: grayscale(1); }`
    });

    // Custom wallpaper: downloaded once and stored inline (Discord only allows images from its own servers).
    definePlugin({
        name: "CustomWallpaper",
        displayName: "Custom Wallpaper",
        category: "Appearance",
        description: "Use your own picture as the wallpaper behind the Glass themes. Paste an image link (up to 2 MB).",
        defaultEnabled: false,
        settings: {
            url: { type: "string", label: "Image link", placeholder: "https://...", default: "" },
            dim: { type: "number", label: "Dim (%)", description: "Darken the picture so text stays easy to read.", default: 35, min: 0, max: 90, step: 5 }
        },
        start(ctx) { this._apply(ctx); },
        onSettingsChange(ctx) { this._apply(ctx); },
        _apply(ctx) {
            const url = String(ctx.settings.get("url") || "").trim();
            const dim = Math.max(0, Math.min(90, Number(ctx.settings.get("dim")) || 0)) / 100;
            const cached = ctx.settings.get("cache");
            const style = data => ctx.setStyle(`html, html :is(.theme-dark, .theme-darker, .theme-midnight, .theme-light) {
    --ig-wallpaper: linear-gradient(rgba(0,0,0,${dim}), rgba(0,0,0,${dim})), url("${data}") center / cover no-repeat !important; }`);
            if (!url) { ctx.setStyle(null); return; }
            if (cached && cached.url === url && cached.data) { style(cached.data); return; }
            if (!/^https?:\/\//.test(url)) return;
            clearTimeout(this._t);
            this._t = setTimeout(() => {
                ctx.fetchImage(url).then(data => {
                    ctx.settings.set("cache", { url, data });
                }, e => ctx.api.toast(e && e.message ? e.message : "Couldn't download that image.", { title: "Custom Wallpaper" }));
            }, 600);
        }
    });

    // =================================================================== Tools

    definePlugin({
        name: "CustomCSS",
        displayName: "Custom CSS",
        category: "Tools",
        description: "Write your own CSS to restyle anything. Applies as you type.",
        defaultEnabled: false,
        settings: {
            css: { type: "text", label: "CSS", placeholder: "/* e.g. */\n[class*=\"chatContent_\"] { font-size: 15px; }", default: "" }
        },
        start(ctx) { ctx.setStyle(String(ctx.settings.get("css") || "")); },
        onSettingsChange(ctx) { ctx.setStyle(String(ctx.settings.get("css") || "")); }
    });

    definePlugin({
        name: "FocusMode",
        displayName: "Focus Mode",
        category: "Tools",
        description: "Press Ctrl+Shift+F to hide the server list and channel list, leaving just the conversation. Press again to bring them back.",
        defaultEnabled: false,
        start(ctx) {
            let on = false;
            const css = `${P("guilds")} { display: none !important; }
${P("base")} > ${P("content")} > ${P("sidebar")} { display: none !important; }`;
            this._key = ev => {
                if (!(ev.ctrlKey && ev.shiftKey && !ev.altKey && (ev.key === "F" || ev.key === "f"))) return;
                ev.preventDefault();
                ev.stopPropagation();
                on = !on;
                ctx.setStyle(on ? css : null);
                ctx.api.toast(on ? "Focus mode on. Ctrl+Shift+F to leave." : "Focus mode off.", { duration: 1800 });
            };
            window.addEventListener("keydown", this._key, true);
        },
        stop() { window.removeEventListener("keydown", this._key, true); }
    });

    definePlugin({
        name: "CopyCodeShortcut",
        displayName: "Copy Code Blocks",
        category: "Tools",
        description: "Double-click any code block in chat to copy its contents.",
        defaultEnabled: false,
        start(ctx) {
            this._dbl = ev => {
                const pre = ev.target && ev.target.closest ? ev.target.closest("pre") : null;
                if (!pre || !pre.closest("[class*=\"messageContent_\"],[class*=\"markup_\"]")) return;
                const code = pre.querySelector("code") || pre;
                const text = code.textContent || "";
                if (!text || !navigator.clipboard) return;
                navigator.clipboard.writeText(text).then(() => ctx.api.toast("Code copied.", { duration: 1500 }), () => {});
                const sel = window.getSelection && window.getSelection();
                if (sel) sel.removeAllRanges();
            };
            document.addEventListener("dblclick", this._dbl, true);
        },
        stop() { document.removeEventListener("dblclick", this._dbl, true); }
    });

    // =================================================================== Fun

    const LOWER = "abcdefghijklmnopqrstuvwxyz", UPPER = LOWER.toUpperCase();
    function mapRange(text, upperStart, lowerStart, digitStart, exceptions) {
        return Array.from(text).map(c => {
            if (exceptions && exceptions[c]) return exceptions[c];
            let i = UPPER.indexOf(c);
            if (i >= 0 && upperStart) return String.fromCodePoint(upperStart + i);
            i = LOWER.indexOf(c);
            if (i >= 0 && lowerStart) return String.fromCodePoint(lowerStart + i);
            i = "0123456789".indexOf(c);
            if (i >= 0 && digitStart) return String.fromCodePoint(digitStart + i);
            return c;
        }).join("");
    }
    const SUPER = { a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", i: "ⁱ", j: "ʲ", k: "ᵏ", l: "ˡ", m: "ᵐ",
        n: "ⁿ", o: "ᵒ", p: "ᵖ", q: "q", r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", x: "ˣ", y: "ʸ", z: "ᶻ",
        0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };

    const more = {
        spoiler: t => "||" + t + "||",
        tiny: t => Array.from(t.toLowerCase()).map(c => SUPER[c] || c).join(""),
        strike: t => Array.from(t).map(c => /\s/.test(c) ? c : c + "̶").join(""),
        underline: t => Array.from(t).map(c => c + "̲").join(""),
        fraktur: t => mapRange(t, 0x1d56c, 0x1d586, 0),
        mono: t => mapRange(t, 0x1d670, 0x1d68a, 0x1d7f6),
        square: t => mapRange(t.toUpperCase(), 0x1f130, 0, 0),
        roll: t => {
            const m = t.trim().toLowerCase().match(/^(\d{1,2})?d(\d{1,4})([+-]\d+)?$/);
            if (!m) return null;
            const count = Math.max(1, Math.min(20, +(m[1] || 1))), sides = Math.max(2, +m[2]), mod = +(m[3] || 0);
            const rolls = Array.from({ length: count }, () => 1 + Math.floor(Math.random() * sides));
            const total = rolls.reduce((a, b) => a + b, 0) + mod;
            return "Rolled " + t.trim() + ": " + rolls.join(" + ") + (mod ? (mod > 0 ? " + " : " - ") + Math.abs(mod) : "") + (count > 1 || mod ? " = " + total : "");
        },
        coin: () => "Flipped a coin: " + (Math.random() < 0.5 ? "Heads" : "Tails"),
        choose: t => {
            const options = t.split(/\s*(?:,|\bor\b|\|)\s*/i).map(s => s.trim()).filter(Boolean);
            return options.length > 1 ? "Picked: " + options[Math.floor(Math.random() * options.length)] + " (from " + options.join(", ") + ")" : null;
        },
        calc: t => {
            const v = evaluate(t);
            return v == null ? null : t.trim() + " = " + (Math.round(v * 1e10) / 1e10);
        }
    };

    // A small arithmetic parser: + - * / % ^, brackets, decimals. No eval.
    function evaluate(text) {
        const src = text.replace(/\s+/g, "").replace(/×/g, "*").replace(/÷/g, "/");
        if (!/^[\d.+\-*/%^()]+$/.test(src)) return null;
        let i = 0;
        const peek = () => src[i];
        function num() {
            if (peek() === "(") { i++; const v = expr(); if (src[i++] !== ")") throw 0; return v; }
            if (peek() === "-") { i++; return -num(); }
            if (peek() === "+") { i++; return num(); }
            const m = src.slice(i).match(/^\d+(\.\d+)?|^\.\d+/);
            if (!m) throw 0;
            i += m[0].length;
            return parseFloat(m[0]);
        }
        function pow() { let b = num(); if (peek() === "^") { i++; b = Math.pow(b, pow()); } return b; }
        function term() {
            let v = pow();
            while (peek() === "*" || peek() === "/" || peek() === "%") { const op = src[i++]; const r = pow(); v = op === "*" ? v * r : op === "/" ? v / r : v % r; }
            return v;
        }
        function expr() {
            let v = term();
            while (peek() === "+" || peek() === "-") { const op = src[i++]; const r = term(); v = op === "+" ? v + r : v - r; }
            return v;
        }
        try { const v = expr(); return i === src.length && isFinite(v) ? v : null; } catch (_) { return null; }
    }

    [
        ["SpoilerCommand", "Spoiler Message", "spoiler", "Sends your whole message as a spoiler."],
        ["TinyText", "Tiny Text", "tiny", "Sends your message in tiny raised letters."],
        ["StrikeText", "Strikethrough Text", "strike", "Strikes through your message in a way that shows anywhere it's pasted."],
        ["UnderlineText", "Underlined Text", "underline", "Underlines your message in a way that shows anywhere it's pasted."],
        ["FrakturText", "Gothic Text", "fraktur", "Sends your message in gothic (Fraktur) letters."],
        ["MonoText", "Typewriter Text", "mono", "Sends your message in typewriter letters, without a code block."],
        ["SquareText", "Boxed Text", "square", "Sends your message in boxed capital letters."],
        ["DiceRoll", "Dice Roll", "roll", "Rolls dice: .roll d20, .roll 2d6 or .roll 3d8+2, and sends the result."],
        ["CoinFlip", "Coin Flip", "coin", "Flips a coin and sends heads or tails."],
        ["Choose", "Choose for Me", "choose", "Picks one option at random: .choose pizza, tacos or sushi."],
        ["Calculator", "Calculator", "calc", "Works out a sum and sends it with the answer: .calc 12*4+3."]
    ].forEach(([name, displayName, command, description]) => defineTextCommand({
        name, displayName, command, description, defaultEnabled: false, allowEmpty: command === "coin",
        fn: rest => { const out = more[command](rest); return out == null ? undefined : out; }
    }));

    iDiscord._testing = Object.assign(iDiscord._testing || {}, { more, evaluate });
})();
