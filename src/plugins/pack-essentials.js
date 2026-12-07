// Essentials: View Icons, Character Counter, QuickCSS, Translate, Custom Rich Presence, Copy Raw,
// Bookmarks, Reminders, Confirm Before Sending.
//
// Message shortcuts work on the message under your mouse pointer:
//   Alt+click  Translate      Alt+C  copy text      Alt+Shift+C  copy raw data
//   Alt+S      bookmark       Alt+R  remind me later
(function () {
    const { definePlugin } = iDiscord;

    // ---- shared ----------------------------------------------------------------------------------
    // Discord gives each chat row a stable id: chat-messages-<channelId>-<messageId>.
    function parseRowId(id) {
        const m = /^chat-messages-(\d+)-(\d+)$/.exec(String(id || ""));
        return m ? { channelId: m[1], messageId: m[2] } : null;
    }
    let hovered = null;
    function trackHover(ev) {
        const row = ev.target && ev.target.closest ? ev.target.closest("li[id^=\"chat-messages-\"]") : null;
        hovered = row ? parseRowId(row.id) : null;
    }
    let hoverUsers = 0;
    function useHover(on) {
        hoverUsers += on ? 1 : -1;
        if (on && hoverUsers === 1) document.addEventListener("mouseover", trackHover, true);
        if (!on && hoverUsers === 0) document.removeEventListener("mouseover", trackHover, true);
    }
    function messageOf(ctx, ids) {
        const store = ctx.findStore("MessageStore");
        return ids && store && store.getMessage ? store.getMessage(ids.channelId, ids.messageId) : null;
    }
    function guildOf(ctx, channelId) {
        const s = ctx.findStore("ChannelStore");
        const ch = s && s.getChannel ? s.getChannel(channelId) : null;
        return ch ? (ch.guild_id || ch.guildId || null) : null;
    }
    function nameOf(user) { return user ? (user.globalName || user.global_name || user.username || "Someone") : "Someone"; }
    function linkTo(guildId, channelId, messageId) {
        return "https://discord.com/channels/" + (guildId || "@me") + "/" + channelId + (messageId ? "/" + messageId : "");
    }
    // Go to a message inside Discord: its router follows the address bar.
    function jumpTo(guildId, channelId, messageId) {
        const url = "/channels/" + (guildId || "@me") + "/" + channelId + (messageId ? "/" + messageId : "");
        history.pushState({}, "", url);
        window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    }
    function copy(ctx, text, what) {
        if (!navigator.clipboard) return;
        navigator.clipboard.writeText(text).then(() => ctx.api.toast(what + " copied.", { duration: 1500 }), () => ctx.api.toast("Couldn't copy.", { duration: 2000 }));
    }
    function cssString(text) { return '"' + String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\A ") + '"'; }
    function shortcut(ev, key, shift) {
        return ev.altKey && !ev.ctrlKey && !ev.metaKey && !!ev.shiftKey === !!shift && (ev.key || "").toLowerCase() === key;
    }
    function typing(ev) {
        const t = ev.target;
        return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""));
    }

    // A small glass window used by View Icons, QuickCSS and Confirm Before Sending.
    const LAYER_CSS = `
.idiscord-layer{position:fixed;inset:0;z-index:10002;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);
 -webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);animation:idc-fade .16s ease}
.idiscord-sheet{max-width:min(92vw,560px);padding:18px;border-radius:16px;color:var(--text-default,#dbdee1);font:14px/1.45 var(--font-primary,sans-serif);
 background:var(--ig-window,rgba(30,31,37,.94));box-shadow:inset 0 0 0 1px rgba(255,255,255,.08),0 28px 80px rgba(0,0,0,.5);
 -webkit-backdrop-filter:blur(40px) saturate(180%);backdrop-filter:blur(40px) saturate(180%)}
.idiscord-sheet h2{margin:0 0 6px;font-size:16px;font-weight:600;color:var(--header-primary,#f2f3f5)}
.idiscord-sheet p{margin:0 0 14px;color:var(--text-muted,#949ba4)}
.idiscord-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
.idiscord-btn{height:30px;padding:0 14px;border:0;border-radius:8px;cursor:pointer;font:inherit;font-size:13px;font-weight:500;color:var(--header-primary,#f2f3f5);
 background:rgba(255,255,255,.08);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}
.idiscord-btn:hover{background:rgba(255,255,255,.13)}
.idiscord-btn.primary{background:var(--ig-accent,#0a84ff);color:#fff;box-shadow:none}
.idiscord-btn:focus-visible{outline:2px solid var(--ig-accent,#0a84ff);outline-offset:2px}
.idiscord-photo{max-width:88vw;max-height:78vh;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.5);display:block}
.idiscord-photo-wrap{display:flex;flex-direction:column;align-items:center;gap:12px}
@keyframes idc-fade{from{opacity:0}to{opacity:1}}`;
    let layerCssAdded = false;
    function openLayer(build, onClose) {
        if (!layerCssAdded) {
            const st = document.createElement("style");
            st.id = "idiscord-layer-css";
            st.textContent = LAYER_CSS;
            document.head.appendChild(st);
            layerCssAdded = true;
        }
        const layer = document.createElement("div");
        layer.className = "idiscord-layer";
        layer.setAttribute("role", "dialog");
        layer.setAttribute("aria-modal", "true");
        const close = () => { layer.remove(); document.removeEventListener("keydown", onKey, true); if (onClose) onClose(); };
        const onKey = ev => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); } };
        layer.addEventListener("mousedown", ev => { if (ev.target === layer) close(); });
        document.addEventListener("keydown", onKey, true);
        layer.appendChild(build(close));
        document.body.appendChild(layer);
        const first = layer.querySelector("button.primary, textarea, button");
        if (first) first.focus();
        return close;
    }
    function el(tag, props, children) {
        const e = document.createElement(tag);
        Object.assign(e, props || {});
        (children || []).forEach(c => e.appendChild(typeof c === "string" ? document.createTextNode(c) : c));
        return e;
    }
    function btn(label, onClick, primary) {
        const b = el("button", { type: "button", className: "idiscord-btn" + (primary ? " primary" : ""), textContent: label });
        b.addEventListener("click", onClick);
        return b;
    }

    // ---- View Icons -----------------------------------------------------------------------------
    function fullSize(url) {
        try {
            const u = new URL(url, typeof location !== "undefined" ? location.href : "https://discord.com/");
            if (!/(^|\.)discordapp\.(com|net)$|(^|\.)discord\.com$/.test(u.hostname)) return null;
            if (!/\/(avatars|banners|icons|guild-banners|splashes|app-icons|users\/\d+\/avatars|guilds\/\d+\/users)\//.test(u.pathname)) return null;
            u.searchParams.set("size", "4096");
            return u.toString();
        } catch (_) { return null; }
    }
    function iconUrlAt(target) {
        if (!target || !target.closest) return null;
        const img = target.tagName === "IMG" ? target : target.querySelector && target.querySelector(":scope > img");
        if (img && img.src) { const u = fullSize(img.src); if (u) return u; }
        // Banners are drawn as backgrounds.
        let node = target;
        for (let i = 0; i < 3 && node; i++, node = node.parentElement) {
            const bg = getComputedStyle(node).backgroundImage || "";
            const m = /url\("?([^")]+)"?\)/.exec(bg);
            if (m) { const u = fullSize(m[1]); if (u) return u; }
        }
        return null;
    }
    function showPhoto(ctx, url) {
        openLayer(close => {
            const img = el("img", { className: "idiscord-photo", src: url, alt: "" });
            img.addEventListener("error", () => { img.src = url.replace(/size=\d+/, "size=1024"); }, { once: true });
            return el("div", { className: "idiscord-photo-wrap" }, [img, el("div", { className: "idiscord-actions" }, [
                btn("Copy link", () => copy(ctx, url, "Link")),
                btn("Open in browser", () => { window.open(url, "_blank"); }),
                btn("Close", close, true)
            ])]);
        });
    }
    definePlugin({
        name: "ViewIcons",
        displayName: "View Icons",
        category: "Tools",
        description: "Click an avatar or banner in someone's profile to see it full size. Alt+click any avatar or server icon anywhere.",
        defaultEnabled: false,
        start(ctx) {
            this._click = ev => {
                if (ev.button !== 0) return;
                const inProfile = ev.target.closest && ev.target.closest("[class*=\"userProfile\"],[class*=\"user-profile\"],[class*=\"profilePanel\"],[class*=\"biteSize\"],[class*=\"fullSize\"]");
                if (!ev.altKey && !inProfile) return;
                const url = iconUrlAt(ev.target);
                if (!url) return;
                ev.preventDefault();
                ev.stopPropagation();
                showPhoto(ctx, url);
            };
            document.addEventListener("click", this._click, true);
        },
        stop() { document.removeEventListener("click", this._click, true); }
    });

    // ---- Character Counter ----------------------------------------------------------------------
    function limitFor(ctx) {
        const users = ctx.findStore("UserStore");
        const me = users && users.getCurrentUser ? users.getCurrentUser() : null;
        return me && me.premiumType === 2 ? 4000 : 2000;
    }
    function countText(text) { return Array.from(String(text || "").replace(/[﻿​]/g, "").replace(/\n$/, "")).length; }
    definePlugin({
        name: "CharacterCounter",
        displayName: "Character Counter",
        category: "Chat",
        description: "Shows how many characters you've typed and the limit, in the corner of the message box. Turns red when you're over.",
        defaultEnabled: false,
        settings: {
            always: { type: "boolean", label: "Always show", description: "Off: only shows once you're near the limit.", default: true }
        },
        start(ctx) {
            ctx.setStyle(`.idiscord-counter{position:absolute;right:14px;bottom:-18px;font:11px/1 var(--font-primary,sans-serif);font-variant-numeric:tabular-nums;
color:var(--text-muted,#949ba4);pointer-events:none;z-index:2}
.idiscord-counter[data-near="true"]{color:#ffd60a}.idiscord-counter[data-over="true"]{color:#ff453a;font-weight:600}
[class*="channelTextArea_"]{position:relative}`);
            const update = target => {
                const box = target.closest && target.closest("[class*=\"channelTextArea_\"]");
                if (!box) return;
                let badge = box.querySelector(":scope > .idiscord-counter");
                const n = countText(target.innerText), limit = limitFor(ctx);
                const show = n > 0 && (ctx.settings.get("always") || n > limit * 0.8);
                if (!show) { if (badge) badge.remove(); return; }
                if (!badge) { badge = el("div", { className: "idiscord-counter" }); badge.setAttribute("aria-live", "polite"); box.appendChild(badge); }
                badge.textContent = n.toLocaleString() + " / " + limit.toLocaleString();
                badge.setAttribute("data-near", String(n > limit * 0.9 && n <= limit));
                badge.setAttribute("data-over", String(n > limit));
            };
            this._on = ev => {
                const t = ev.target;
                if (t && t.getAttribute && t.getAttribute("role") === "textbox") setTimeout(() => update(t), 0);
            };
            ["input", "keyup", "paste", "focusin"].forEach(t => document.addEventListener(t, this._on, true));
        },
        stop() {
            ["input", "keyup", "paste", "focusin"].forEach(t => document.removeEventListener(t, this._on, true));
            document.querySelectorAll(".idiscord-counter").forEach(n => n.remove());
        }
    });

    // ---- QuickCSS -------------------------------------------------------------------------------
    // Finds problems a browser would silently ignore: unbalanced braces, rules it can't parse,
    // and properties or values it doesn't recognize.
    function cssProblems(text) {
        const problems = [];
        const clean = String(text).replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, " "));
        const lineAt = i => clean.slice(0, i).split("\n").length;
        let depth = 0, start = 0;
        const blocks = [];
        for (let i = 0; i < clean.length; i++) {
            const c = clean[i];
            if (c === "\"" || c === "'") { const j = clean.indexOf(c, i + 1); i = j === -1 ? clean.length : j; continue; }
            if (c === "{") { if (depth === 0) start = i; depth++; }
            else if (c === "}") {
                depth--;
                if (depth < 0) { problems.push({ line: lineAt(i), text: "There's a } without a matching {." }); depth = 0; continue; }
                if (depth === 0) {
                    const selStart = clean.lastIndexOf("}", start - 1) + 1;
                    blocks.push({ from: selStart, to: i + 1 });
                }
            }
        }
        if (depth > 0) problems.push({ line: lineAt(start), text: "A { here is never closed." });
        if (typeof CSSStyleSheet === "undefined") return problems;
        blocks.forEach(b => {
            const block = clean.slice(b.from, b.to);
            const sel = block.slice(0, block.indexOf("{")).trim();
            const line = lineAt(b.from + block.search(/\S/));
            if (!sel) { problems.push({ line, text: "This rule has no selector." }); return; }
            const sheet = new CSSStyleSheet();
            try { sheet.replaceSync(block); } catch (_) {}
            if (!sheet.cssRules.length) { problems.push({ line, text: "“" + sel.slice(0, 60) + "” isn't a valid selector or rule." }); return; }
            if (/^@/.test(sel) || typeof CSS === "undefined" || !CSS.supports) return;
            const body = block.slice(block.indexOf("{") + 1, -1);
            let offset = b.from + block.indexOf("{") + 1;
            body.split(";").forEach(decl => {
                const at = offset; offset += decl.length + 1;
                const m = /^\s*([-\w]+)\s*:\s*([\s\S]*?)\s*$/.exec(decl);
                if (!decl.trim()) return;
                const dline = lineAt(at + decl.search(/\S/));
                if (!m) { problems.push({ line: dline, text: "“" + decl.trim().slice(0, 60) + "” isn't a property: value pair." }); return; }
                if (m[1].startsWith("--")) return;
                const value = m[2].replace(/!\s*important\s*$/i, "").trim();
                if (!CSS.supports(m[1], "inherit")) problems.push({ line: dline, text: "“" + m[1] + "” isn't a CSS property." });
                else if (value && !/var\(/.test(value) && !CSS.supports(m[1], value)) problems.push({ line: dline, text: "“" + value.slice(0, 50) + "” isn't a valid value for " + m[1] + "." });
            });
        });
        return problems.sort((a, b) => a.line - b.line);
    }
    function openCssEditor(ctx) {
        if (document.querySelector(".idiscord-css-editor")) return;
        let close;
        close = openLayer(done => {
            const area = el("textarea", { className: "idiscord-css-area", spellcheck: false, value: String(ctx.settings.get("css") || "") });
            area.setAttribute("aria-label", "CSS");
            const status = el("div", { className: "idiscord-css-status" });
            let t = null;
            const check = () => {
                const css = area.value;
                ctx.settings.set("css", css);
                const p = cssProblems(css);
                status.textContent = "";
                if (!p.length) { status.appendChild(el("div", { className: "ok", textContent: css.trim() ? "No problems found. Changes apply as you type." : "Changes apply as you type." })); return; }
                p.slice(0, 6).forEach(x => status.appendChild(el("div", { className: "bad", textContent: "Line " + x.line + ": " + x.text })));
                if (p.length > 6) status.appendChild(el("div", { className: "bad", textContent: (p.length - 6) + " more" }));
            };
            area.addEventListener("input", () => { clearTimeout(t); t = setTimeout(check, 150); });
            area.addEventListener("keydown", ev => {
                if (ev.key === "Tab") { ev.preventDefault(); const s = area.selectionStart; area.setRangeText("    ", s, area.selectionEnd, "end"); area.dispatchEvent(new Event("input")); }
            });
            check();
            const sheet = el("div", { className: "idiscord-sheet idiscord-css-editor" }, [
                el("h2", { textContent: "QuickCSS" }),
                el("p", { textContent: "Your own CSS, applied live. Ctrl+Shift+Q opens and closes this editor." }),
                area, status,
                el("div", { className: "idiscord-actions" }, [btn("Done", done, true)])
            ]);
            return sheet;
        });
        return close;
    }
    definePlugin({
        name: "CustomCSS",
        displayName: "QuickCSS",
        category: "Tools",
        description: "Write your own CSS in a live editor that points out mistakes line by line. Press Ctrl+Shift+Q to open it anywhere.",
        defaultEnabled: false,
        settings: {
            css: { type: "text", label: "CSS", placeholder: "/* e.g. */\n[class*=\"chatContent_\"] { font-size: 15px; }", default: "" }
        },
        start(ctx) {
            ctx.setStyle(String(ctx.settings.get("css") || ""));
            this._key = ev => {
                if (!(ev.ctrlKey && ev.shiftKey && !ev.altKey && (ev.key || "").toLowerCase() === "q")) return;
                ev.preventDefault();
                ev.stopPropagation();
                const open = document.querySelector(".idiscord-css-editor");
                if (open) open.parentElement.remove(); else openCssEditor(ctx);
            };
            window.addEventListener("keydown", this._key, true);
            if (!document.getElementById("idiscord-css-editor-style")) {
                const st = document.createElement("style");
                st.id = "idiscord-css-editor-style";
                st.textContent = `.idiscord-css-editor{width:min(92vw,760px);max-width:none}
.idiscord-css-area{width:100%;box-sizing:border-box;height:min(56vh,520px);resize:vertical;padding:12px;border:0;border-radius:10px;outline:0;
 font:13px/1.55 var(--font-code,Consolas,monospace);color:var(--header-primary,#f2f3f5);background:rgba(0,0,0,.28);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08);tab-size:4}
.idiscord-css-area:focus{box-shadow:inset 0 0 0 1px rgba(255,255,255,.08),0 0 0 2px var(--ig-accent,#0a84ff)}
.idiscord-css-status{margin-top:10px;font-size:12.5px;min-height:18px}.idiscord-css-status .ok{color:var(--text-muted,#949ba4)}.idiscord-css-status .bad{color:#ff6961}`;
                document.head.appendChild(st);
            }
        },
        onSettingsChange(ctx) { ctx.setStyle(String(ctx.settings.get("css") || "")); },
        settingsPanel: function (props) {
            const h = props.ctx.getReact().createElement;
            return h("div", null,
                h("div", { className: "idc-hint", style: { marginBottom: 12 } }, "Opens a larger editor that checks your CSS as you type. Shortcut: Ctrl+Shift+Q."),
                h("button", { type: "button", className: "idc-button", onClick: () => openCssEditor(props.ctx) }, "Open editor"));
        },
        stop() {
            window.removeEventListener("keydown", this._key, true);
            const open = document.querySelector(".idiscord-css-editor");
            if (open) open.parentElement.remove();
        }
    });

    // ---- Translate ------------------------------------------------------------------------------
    const LANGS = [["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"], ["pt", "Portuguese"], ["nl", "Dutch"],
        ["pl", "Polish"], ["ru", "Russian"], ["uk", "Ukrainian"], ["tr", "Turkish"], ["ar", "Arabic"], ["hi", "Hindi"], ["ja", "Japanese"],
        ["ko", "Korean"], ["zh-CN", "Chinese (Simplified)"], ["zh-TW", "Chinese (Traditional)"], ["vi", "Vietnamese"], ["id", "Indonesian"],
        ["tl", "Filipino"], ["sv", "Swedish"]];
    const LANG_NAME = Object.fromEntries(LANGS);
    function parseTranslation(json) {
        const data = JSON.parse(json);
        const text = (data[0] || []).map(seg => seg && seg[0] ? seg[0] : "").join("");
        return { text, from: data[2] || "" };
    }
    const translations = new Map(); // messageId -> { text, from }
    function translationCss() {
        let css = "";
        translations.forEach((t, id) => {
            const label = "Translated" + (t.from ? " from " + (LANG_NAME[t.from] || t.from) : "") + "\n";
            css += "#message-content-" + id + "::after{content:" + cssString(label + t.text) + ";display:block;white-space:pre-wrap;margin-top:4px;padding:6px 10px;" +
                "border-radius:8px;background:rgba(255,255,255,.05);box-shadow:inset 2px 0 0 var(--ig-accent,#0a84ff);color:var(--text-default,#dbdee1);font-size:.95em}";
        });
        return css;
    }
    definePlugin({
        name: "Translate",
        displayName: "Translate",
        category: "Chat",
        description: "Alt+click a message to translate it; Alt+click again to hide the translation. The message text is sent to Google Translate.",
        defaultEnabled: false,
        settings: {
            to: { type: "select", label: "Translate into", default: "en", options: LANGS }
        },
        start(ctx) {
            useHover(true);
            this._click = ev => {
                if (!ev.altKey || ev.button !== 0 || ev.ctrlKey || ev.shiftKey) return;
                const row = ev.target.closest && ev.target.closest("li[id^=\"chat-messages-\"]");
                const ids = row && parseRowId(row.id);
                if (!ids || (ev.target.closest && ev.target.closest("img,video,a,[role=button]"))) return;
                ev.preventDefault();
                ev.stopPropagation();
                if (translations.has(ids.messageId)) { translations.delete(ids.messageId); ctx.setStyle(translationCss()); return; }
                const msg = messageOf(ctx, ids);
                const text = msg && msg.content ? msg.content : "";
                if (!text.trim()) { ctx.api.toast("This message has no text to translate.", { duration: 2000 }); return; }
                const to = ctx.settings.get("to") || "en";
                const url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=" + encodeURIComponent(to) + "&q=" + encodeURIComponent(text.slice(0, 4500));
                if (!window.iDiscordNative || !window.iDiscordNative.fetchText) return;
                Promise.resolve(window.iDiscordNative.fetchText(url)).then(json => {
                    const t = parseTranslation(json);
                    if (t.from === to) { ctx.api.toast("That message is already in " + (LANG_NAME[to] || to) + ".", { duration: 2000 }); return; }
                    translations.set(ids.messageId, t);
                    ctx.setStyle(translationCss());
                }, e => ctx.api.toast((e && e.message) || "Couldn't translate.", { title: "Translate", duration: 3000 }));
            };
            document.addEventListener("click", this._click, true);
        },
        stop(ctx) { useHover(false); document.removeEventListener("click", this._click, true); translations.clear(); }
    });

    // ---- Custom Rich Presence -------------------------------------------------------------------
    function buildActivity(s, startedAt) {
        if (!String(s.name || "").trim()) return null;
        const a = { name: String(s.name).trim(), type: Number(s.type) || 0, flags: 1 << 0 };
        if (String(s.appId || "").trim()) a.application_id = String(s.appId).trim();
        if (String(s.details || "").trim()) a.details = String(s.details).trim();
        if (String(s.state || "").trim()) a.state = String(s.state).trim();
        if (s.elapsed) a.timestamps = { start: startedAt };
        const assets = {};
        if (String(s.largeImage || "").trim()) assets.large_image = String(s.largeImage).trim();
        if (String(s.largeText || "").trim()) assets.large_text = String(s.largeText).trim();
        if (Object.keys(assets).length) a.assets = assets;
        return a;
    }
    definePlugin({
        name: "CustomRPC",
        displayName: "Custom Rich Presence",
        category: "Profile",
        description: "Show any activity on your profile (“Playing”, “Watching”...) with your own details. Others see it like a real game status.",
        defaultEnabled: false,
        settings: {
            type: { type: "select", label: "Type", default: "0", options: [["0", "Playing"], ["2", "Listening to"], ["3", "Watching"], ["5", "Competing in"]] },
            name: { type: "string", label: "Name", placeholder: "Final Cut Pro", default: "" },
            details: { type: "string", label: "Details", placeholder: "Editing a video", default: "" },
            state: { type: "string", label: "State", placeholder: "Timeline 2", default: "" },
            elapsed: { type: "boolean", label: "Show time elapsed", default: true },
            appId: { type: "string", label: "Application ID", description: "From the Discord Developer Portal. Needed for images, and recommended so the status always shows.", default: "" },
            largeImage: { type: "string", label: "Image", description: "An image key from your application's Rich Presence art.", default: "" },
            largeText: { type: "string", label: "Image hover text", default: "" }
        },
        start(ctx) { this._since = Date.now(); this._push(ctx); },
        onSettingsChange(ctx) { clearTimeout(this._t); this._t = setTimeout(() => this._push(ctx), 500); },
        _push(ctx) {
            const s = {};
            ["type", "name", "details", "state", "elapsed", "appId", "largeImage", "largeText"].forEach(k => { s[k] = ctx.settings.get(k); });
            ctx.api.flux.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", socketId: "iDiscordCustomRPC", activity: buildActivity(s, this._since) });
        },
        stop(ctx) { clearTimeout(this._t); ctx.api.flux.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", socketId: "iDiscordCustomRPC", activity: null }); }
    });

    // ---- Copy Raw -------------------------------------------------------------------------------
    function rawData(msg) {
        const out = {};
        ["id", "channel_id", "content", "timestamp", "editedTimestamp", "type", "flags", "pinned", "tts", "mentionEveryone"].forEach(k => {
            if (msg[k] !== undefined) out[k] = msg[k] && msg[k].toISOString ? msg[k].toISOString() : msg[k];
        });
        if (msg.author) out.author = { id: msg.author.id, username: msg.author.username, globalName: msg.author.globalName || null, bot: !!msg.author.bot };
        ["attachments", "embeds", "mentions", "stickerItems", "reactions"].forEach(k => {
            if (msg[k] && msg[k].length) { try { out[k] = JSON.parse(JSON.stringify(msg[k])); } catch (_) {} }
        });
        return JSON.stringify(out, null, 2);
    }
    definePlugin({
        name: "CopyRaw",
        displayName: "Copy Raw Message",
        category: "Tools",
        description: "Point at a message and press Alt+C to copy its text with the markdown intact, or Alt+Shift+C to copy its raw data.",
        defaultEnabled: false,
        start(ctx) {
            useHover(true);
            this._key = ev => {
                if (typing(ev) || !hovered) return;
                const raw = shortcut(ev, "c", true), text = shortcut(ev, "c", false);
                if (!raw && !text) return;
                const msg = messageOf(ctx, hovered);
                if (!msg) return;
                ev.preventDefault();
                copy(ctx, raw ? rawData(msg) : (msg.content || ""), raw ? "Raw message data" : "Message text");
            };
            window.addEventListener("keydown", this._key, true);
        },
        stop() { useHover(false); window.removeEventListener("keydown", this._key, true); }
    });

    // ---- Bookmarks ------------------------------------------------------------------------------
    definePlugin({
        name: "Bookmarks",
        displayName: "Bookmarks",
        category: "Tools",
        description: "Point at a message and press Alt+S to save it. Your saved messages are in this plugin's settings, with a button to jump back to each one.",
        defaultEnabled: false,
        settings: { items: { type: "hidden", default: [] } },
        start(ctx) {
            useHover(true);
            this._key = ev => {
                if (typing(ev) || !hovered || !shortcut(ev, "s")) return;
                const msg = messageOf(ctx, hovered);
                if (!msg) return;
                ev.preventDefault();
                const items = (ctx.settings.get("items") || []).slice();
                if (items.some(i => i.messageId === hovered.messageId)) { ctx.api.toast("Already saved.", { duration: 1500 }); return; }
                items.unshift({ messageId: hovered.messageId, channelId: hovered.channelId, guildId: guildOf(ctx, hovered.channelId),
                    author: nameOf(msg.author), content: String(msg.content || "").slice(0, 2000), savedAt: Date.now() });
                ctx.settings.set("items", items.slice(0, 500));
                ctx.api.toast("Saved to Bookmarks.", { duration: 1500 });
            };
            window.addEventListener("keydown", this._key, true);
        },
        stop() { useHover(false); window.removeEventListener("keydown", this._key, true); },
        settingsPanel: function (props) {
            const R = props.ctx.getReact(), h = R.createElement, ctx = props.ctx;
            const [, force] = R.useReducer(n => n + 1, 0);
            const items = ctx.settings.get("items") || [];
            if (!items.length) return h("div", { className: "idc-hint" }, "No bookmarks yet. Point at a message and press Alt+S.");
            const remove = id => { ctx.settings.set("items", items.filter(i => i.messageId !== id)); force(); };
            return h("div", { className: "idc-log" }, items.map(it => h("div", { key: it.messageId, className: "idc-log-item" },
                h("div", { className: "idc-log-meta" }, it.author + ", saved " + new Date(it.savedAt).toLocaleDateString()),
                h("div", { className: "idc-log-text" }, it.content || "[no text]"),
                h("div", { style: { display: "flex", gap: 8, marginTop: 8 } },
                    h("button", { type: "button", className: "idc-button", onClick: () => jumpTo(it.guildId, it.channelId, it.messageId) }, "Jump"),
                    h("button", { type: "button", className: "idc-button", onClick: () => copy(ctx, linkTo(it.guildId, it.channelId, it.messageId), "Link") }, "Copy link"),
                    h("button", { type: "button", className: "idc-button", onClick: () => remove(it.messageId) }, "Remove")))));
        }
    });

    // ---- Reminders ------------------------------------------------------------------------------
    function dueReminders(list, now) { return list.filter(r => r.at <= now); }
    function formatWhen(ms) {
        const d = new Date(ms), today = new Date();
        const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        return d.toDateString() === today.toDateString() ? time : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + ", " + time;
    }
    definePlugin({
        name: "Reminders",
        displayName: "Message Reminders",
        category: "Tools",
        description: "Point at a message and press Alt+R to be reminded about it later. Add your own reminders in this plugin's settings. Reminders survive restarts.",
        defaultEnabled: false,
        settings: {
            minutes: { type: "number", label: "Alt+R reminds me after (minutes)", default: 60, min: 1, max: 10080 },
            items: { type: "hidden", default: [] }
        },
        start(ctx) {
            useHover(true);
            const fire = () => {
                const items = ctx.settings.get("items") || [];
                const due = dueReminders(items, Date.now());
                if (!due.length) return;
                due.forEach(r => ctx.api.toast(r.text || "Reminder", { title: "Reminder" + (r.author ? ": message from " + r.author : ""), duration: 15000 }));
                ctx.settings.set("items", items.filter(r => !due.includes(r)));
            };
            this._timer = setInterval(fire, 20000);
            setTimeout(fire, 3000);
            this._key = ev => {
                if (typing(ev) || !hovered || !shortcut(ev, "r")) return;
                const msg = messageOf(ctx, hovered);
                if (!msg) return;
                ev.preventDefault();
                const minutes = Math.max(1, Number(ctx.settings.get("minutes")) || 60);
                const at = Date.now() + minutes * 60000;
                const items = (ctx.settings.get("items") || []).concat([{ id: String(Date.now()), at, author: nameOf(msg.author),
                    text: String(msg.content || "").slice(0, 300) || "A message", channelId: hovered.channelId, messageId: hovered.messageId, guildId: guildOf(ctx, hovered.channelId) }]);
                ctx.settings.set("items", items);
                ctx.api.toast("I'll remind you at " + formatWhen(at) + ".", { duration: 2500 });
            };
            window.addEventListener("keydown", this._key, true);
        },
        stop() { useHover(false); clearInterval(this._timer); window.removeEventListener("keydown", this._key, true); },
        settingsPanel: function (props) {
            const R = props.ctx.getReact(), h = R.createElement, ctx = props.ctx;
            const [, force] = R.useReducer(n => n + 1, 0);
            const text = R.useState(""), mins = R.useState("30");
            const items = (ctx.settings.get("items") || []).slice().sort((a, b) => a.at - b.at);
            const add = () => {
                const m = Math.max(1, Number(mins[0]) || 0);
                if (!text[0].trim() || !m) return;
                ctx.settings.set("items", (ctx.settings.get("items") || []).concat([{ id: String(Date.now()), at: Date.now() + m * 60000, text: text[0].trim() }]));
                text[1](""); force();
            };
            return h("div", null,
                h("div", { style: { display: "flex", gap: 8, marginBottom: 14 } },
                    h("input", { className: "idc-input", style: { flex: 1, width: "auto" }, placeholder: "Remind me to...", value: text[0], "aria-label": "Reminder text",
                        onChange: e => text[1](e.target.value), onKeyDown: e => { if (e.key === "Enter") add(); } }),
                    h("input", { className: "idc-input", style: { width: 70 }, type: "number", min: 1, value: mins[0], "aria-label": "Minutes", onChange: e => mins[1](e.target.value) }),
                    h("button", { type: "button", className: "idc-button", onClick: add }, "Add")),
                items.length ? h("div", { className: "idc-log" }, items.map(r => h("div", { key: r.id, className: "idc-log-item" },
                    h("div", { className: "idc-log-meta" }, formatWhen(r.at) + (r.author ? ", message from " + r.author : "")),
                    h("div", { className: "idc-log-text" }, r.text),
                    h("div", { style: { display: "flex", gap: 8, marginTop: 8 } },
                        r.channelId ? h("button", { type: "button", className: "idc-button", onClick: () => jumpTo(r.guildId, r.channelId, r.messageId) }, "Jump") : null,
                        h("button", { type: "button", className: "idc-button", onClick: () => { ctx.settings.set("items", (ctx.settings.get("items") || []).filter(x => x.id !== r.id)); force(); } }, "Cancel")))))
                    : h("div", { className: "idc-hint" }, "No reminders. Add one above, or point at a message and press Alt+R."));
        }
    });

    // ---- Confirm Before Sending -----------------------------------------------------------------
    function needsConfirm(text, s) {
        const reasons = [];
        if (s.everyone && /@(everyone|here)\b/.test(text)) reasons.push("It pings @everyone or @here.");
        if (s.long && countText(text) > (Number(s.longOver) || 800)) reasons.push("It's a long message (" + countText(text).toLocaleString() + " characters).");
        if (s.links && /https?:\/\//.test(text)) reasons.push("It contains a link.");
        if (s.always && !reasons.length) reasons.push("You asked to confirm every message.");
        return reasons;
    }
    definePlugin({
        name: "ConfirmBeforeSend",
        displayName: "Confirm Before Sending",
        category: "Chat",
        description: "Asks before sending messages that ping @everyone, are very long, or contain links. You choose which.",
        defaultEnabled: false,
        settings: {
            everyone: { type: "boolean", label: "Pings @everyone or @here", default: true },
            long: { type: "boolean", label: "Long messages", default: false },
            longOver: { type: "number", label: "Long means over (characters)", default: 800, min: 50, max: 4000, step: 50 },
            links: { type: "boolean", label: "Messages with links", default: false },
            always: { type: "boolean", label: "Every message", default: false }
        },
        start(ctx) {
            let bypass = false;
            this._key = ev => {
                if (bypass || ev.key !== "Enter" || ev.shiftKey || ev.isComposing) return;
                const box = ev.target;
                if (!box || !box.getAttribute || box.getAttribute("role") !== "textbox" || !box.closest("[class*=\"channelTextArea_\"]")) return;
                if (document.querySelector("[class*=\"autocomplete_\"] [role=option]")) return; // Enter picks a suggestion
                const text = String(box.innerText || "").replace(/[﻿​]/g, "").trim();
                if (!text) return;
                const s = {};
                ["everyone", "long", "longOver", "links", "always"].forEach(k => { s[k] = ctx.settings.get(k); });
                const reasons = needsConfirm(text, s);
                if (!reasons.length) return;
                ev.preventDefault();
                ev.stopImmediatePropagation();
                openLayer(close => el("div", { className: "idiscord-sheet" }, [
                    el("h2", { textContent: "Send this message?" }),
                    el("p", { textContent: reasons.join(" ") }),
                    el("div", { className: "idiscord-actions" }, [
                        btn("Cancel", () => { close(); box.focus(); }),
                        btn("Send", () => {
                            close();
                            box.focus();
                            bypass = true;
                            try { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })); }
                            finally { bypass = false; }
                        }, true)
                    ])
                ]));
            };
            document.addEventListener("keydown", this._key, true);
        },
        stop() { document.removeEventListener("keydown", this._key, true); }
    });

    iDiscord._testing = Object.assign(iDiscord._testing || {}, {
        parseRowId, fullSize, countText, cssProblems, parseTranslation, translationCss, translations, buildActivity, rawData, needsConfirm, dueReminders
    });
})();
