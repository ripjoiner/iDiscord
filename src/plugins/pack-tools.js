// Tools: plugins that listen to Discord's live events (deleted messages, edits, friends, voice).
// Logs are kept in memory only: they're cleared when Discord restarts and never written to disk.
(function () {
    const { definePlugin } = iDiscord;

    // ---- shared helpers ------------------------------------------------------------------------
    function stores(ctx) {
        return {
            messages: ctx.findStore("MessageStore"),
            channels: ctx.findStore("ChannelStore"),
            guilds: ctx.findStore("GuildStore"),
            users: ctx.findStore("UserStore"),
            selected: ctx.findStore("SelectedChannelStore"),
            relationships: ctx.findStore("RelationshipStore")
        };
    }
    function me(ctx) {
        const u = stores(ctx).users;
        const cur = u && u.getCurrentUser ? u.getCurrentUser() : null;
        return cur ? cur.id : null;
    }
    function userName(user) {
        if (!user) return "Someone";
        return user.globalName || user.global_name || user.username || "Someone";
    }
    function userById(ctx, id) {
        const u = stores(ctx).users;
        return u && u.getUser ? u.getUser(id) : null;
    }
    function where(ctx, channelId) {
        const s = stores(ctx);
        const ch = s.channels && s.channels.getChannel ? s.channels.getChannel(channelId) : null;
        if (!ch) return "a channel";
        if (typeof ch.isPrivate === "function" && ch.isPrivate()) {
            if (ch.name) return ch.name;
            const other = ch.recipients && ch.recipients[0] ? userById(ctx, ch.recipients[0]) : null;
            return other ? "DM with " + userName(other) : "a DM";
        }
        const g = s.guilds && s.guilds.getGuild ? s.guilds.getGuild(ch.guild_id || ch.guildId) : null;
        return "#" + (ch.name || "channel") + (g ? " in " + g.name : "");
    }
    function time(ts) {
        const d = ts ? new Date(ts) : new Date();
        return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    }
    function contentOf(msg) {
        let text = msg && typeof msg.content === "string" ? msg.content : "";
        const files = msg && msg.attachments ? (msg.attachments.length != null ? msg.attachments.length : 0) : 0;
        if (files) text += (text ? "\n" : "") + "[" + files + " attachment" + (files === 1 ? "" : "s") + "]";
        return text || "[no text]";
    }

    // A capped in-memory list with listeners, shown by LogPanel.
    function makeLog(limit) {
        const items = [], subs = new Set();
        return {
            items,
            add(item) { items.unshift(item); if (items.length > limit) items.length = limit; subs.forEach(f => f()); },
            clear() { items.length = 0; subs.forEach(f => f()); },
            subscribe(f) { subs.add(f); return () => subs.delete(f); }
        };
    }

    function LogPanelFor(logObj, emptyText) {
        return function LogPanel(props) {
            const R = props.ctx.getReact();
            const h = R.createElement;
            const [, force] = R.useReducer(n => n + 1, 0);
            R.useEffect(() => logObj.subscribe(force), []);
            if (!logObj.items.length) return h("div", { className: "idc-hint" }, emptyText);
            return h("div", null,
                h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 } },
                    h("div", { className: "idc-label", style: { margin: 0 } }, logObj.items.length + " this session"),
                    h("button", { type: "button", className: "idc-button", onClick: () => logObj.clear() }, "Clear")),
                h("div", { className: "idc-log" }, logObj.items.map((it, i) => h("div", { key: i, className: "idc-log-item" },
                    h("div", { className: "idc-log-meta" }, it.meta),
                    it.before != null ? h("div", { className: "idc-log-text", style: { opacity: 0.6, textDecoration: "line-through" } }, it.before) : null,
                    h("div", { className: "idc-log-text" }, it.text)))));
        };
    }

    // ---- Message Logger (Vencord-style) -------------------------------------------------------
    // Deleted messages stay in the chat, tinted red. Edited messages keep their earlier versions,
    // shown faded above the current text. Done without touching Discord's code: the delete event is
    // held back before Discord's stores see it, and the look comes from a stylesheet keyed on
    // Discord's stable element ids (chat-messages-<channel>-<message>, message-content-<message>).
    const deleted = makeLog(300);
    const edits = makeLog(300);
    const deletedIds = new Map();   // messageId -> channelId
    const history = new Map();      // messageId -> [older contents, oldest first]

    function cssString(text) {
        return '"' + String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\A ") + '"';
    }
    function loggerCss() {
        let css = "";
        deletedIds.forEach((channelId, id) => {
            const row = "#chat-messages-" + channelId + "-" + id;
            css += row + "{background:rgba(255,69,58,.09)!important;box-shadow:inset 2px 0 0 rgba(255,69,58,.8)}" +
                row + " #message-content-" + id + "," + row + " #message-content-" + id + " *{color:#ff6961!important}" +
                row + " [id^=\"message-accessories-\"]{filter:grayscale(.8);opacity:.55}" +
                row + " #message-content-" + id + "::after{content:\" (deleted)\";font-size:.72rem;color:rgba(255,105,97,.8);margin-left:4px}";
        });
        history.forEach((versions, id) => {
            const text = versions.map(v => v + "  (edited)").join("\n");
            css += "#message-content-" + id + "::before{content:" + cssString(text) + ";display:block;white-space:pre-wrap;" +
                "color:var(--text-muted,#949ba4);opacity:.8;margin-bottom:2px;font-size:.95em}";
        });
        return css;
    }

    definePlugin({
        name: "MessageLogger",
        displayName: "Message Logger",
        category: "Tools",
        description: "Deleted messages stay in chat in red, and edited messages show what they said before. Kept in memory only, cleared when Discord restarts.",
        defaultEnabled: false,
        settings: {
            keepDeleted: { type: "boolean", label: "Keep deleted messages", description: "Deleted messages stay in the chat, tinted red.", default: true },
            keepEdits: { type: "boolean", label: "Show edit history", description: "Earlier versions show faded above the edited message.", default: true },
            ignoreBots: { type: "boolean", label: "Ignore bots", default: false },
            ignoreSelf: { type: "boolean", label: "Ignore your own messages", default: false }
        },
        settingsPanel: function (props) {
            const R = props.ctx.getReact(), h = R.createElement;
            const [, force] = R.useReducer(n => n + 1, 0);
            R.useEffect(() => { const a = deleted.subscribe(force), b = edits.subscribe(force); return () => { a(); b(); }; }, []);
            const tab = R.useState("deleted");
            const list = tab[0] === "deleted" ? deleted : edits;
            const chips = h("div", { className: "idc-chips", style: { marginBottom: 12 } },
                [["deleted", "Deleted", deleted], ["edited", "Edited", edits]].map(([k, l, log]) => h("button", {
                    key: k, type: "button", className: "idc-chip", "aria-pressed": tab[0] === k, onClick: () => tab[1](k)
                }, l, " ", h("span", { className: "idc-count" }, log.items.length))));
            return h("div", null, chips,
                list.items.length ? h("div", null,
                    h("div", { style: { display: "flex", justifyContent: "flex-end", marginBottom: 10 } },
                        h("button", { type: "button", className: "idc-button", onClick: () => { list.clear(); } }, "Clear list")),
                    h("div", { className: "idc-log" }, list.items.map((it, i) => h("div", { key: i, className: "idc-log-item" },
                        h("div", { className: "idc-log-meta" }, it.meta),
                        it.before != null ? h("div", { className: "idc-log-text", style: { opacity: 0.6, textDecoration: "line-through" } }, it.before) : null,
                        h("div", { className: "idc-log-text" }, it.text)))))
                    : h("div", { className: "idc-hint" }, tab[0] === "deleted" ? "No deleted messages yet this session." : "No edited messages yet this session."));
        },
        start(ctx) {
            let pending = null;
            const restyle = () => {
                if (pending) return;
                pending = setTimeout(() => { pending = null; ctx.setStyle(loggerCss()); }, 30);
            };
            const skip = msg => {
                const author = msg.author || {};
                if (ctx.settings.get("ignoreBots") && author.bot) return true;
                if (ctx.settings.get("ignoreSelf") && author.id && author.id === me(ctx)) return true;
                // Messages that never really existed: failed sends, and "only you can see this" replies.
                if (msg.state && msg.state !== "SENT") return true;
                if (msg.flags && (msg.flags & 64)) return true;
                return false;
            };
            const keep = (channelId, id) => {
                const s = stores(ctx);
                const msg = s.messages && s.messages.getMessage ? s.messages.getMessage(channelId, id) : null;
                if (!msg || skip(msg)) return false;
                deleted.add({ meta: userName(msg.author) + " in " + where(ctx, channelId) + ", deleted at " + time(), text: contentOf(msg) });
                if (!ctx.settings.get("keepDeleted")) return false;
                deletedIds.set(id, channelId);
                restyle();
                return true;
            };
            ctx.api.flux.before("message-logger", action => {
                if (action.idiscordForce) return;
                if (action.type === "MESSAGE_DELETE") {
                    if (keep(action.channelId, action.id)) action.idiscordHold = true;
                } else if (action.type === "MESSAGE_DELETE_BULK" && Array.isArray(action.ids)) {
                    const left = action.ids.filter(id => !keep(action.channelId, id));
                    if (!left.length) action.idiscordHold = true; else action.ids = left;
                } else if (action.type === "MESSAGE_UPDATE" && action.message && typeof action.message.content === "string") {
                    const m = action.message;
                    const s = stores(ctx);
                    const old = s.messages && s.messages.getMessage ? s.messages.getMessage(m.channel_id, m.id) : null;
                    if (!old || typeof old.content !== "string" || old.content === m.content || skip(old)) return;
                    edits.add({ meta: userName(old.author) + " in " + where(ctx, m.channel_id) + ", edited at " + time(), before: old.content || "[no text]", text: m.content || "[no text]" });
                    if (!ctx.settings.get("keepEdits") || !old.content) return;
                    const list = history.get(m.id) || [];
                    list.push(old.content.length > 1500 ? old.content.slice(0, 1500) + "…" : old.content);
                    history.set(m.id, list.slice(-5));
                    restyle();
                }
            });
            restyle();
        },
        onSettingsChange(ctx) { ctx.setStyle(loggerCss()); },
        stop(ctx) {
            ctx.api.flux.removeBefore("message-logger");
            // Turning it off lets the held deletions through, so the chat matches Discord again.
            deletedIds.forEach((channelId, id) => { try { ctx.api.flux.dispatch({ type: "MESSAGE_DELETE", channelId, id, idiscordForce: true }); } catch (_) {} });
            deletedIds.clear();
            history.clear();
        }
    });

    // ---- Ghost Ping Alerts --------------------------------------------------------------------
    definePlugin({
        name: "GhostPingAlerts",
        displayName: "Ghost Ping Alerts",
        category: "Tools",
        description: "Tells you when someone mentions you and then deletes the message, with who it was and what it said.",
        defaultEnabled: false,
        start(ctx) {
            ctx.api.flux.before("ghost-ping", action => {
                if (action.type !== "MESSAGE_DELETE") return;
                const s = stores(ctx);
                const msg = s.messages && s.messages.getMessage ? s.messages.getMessage(action.channelId, action.id) : null;
                const my = me(ctx);
                if (!msg || !my || (msg.author && msg.author.id === my)) return;
                const mentioned = msg.mentioned || (Array.isArray(msg.mentions) && msg.mentions.some(u => (u && u.id ? u.id : u) === my));
                if (!mentioned) return;
                ctx.api.toast(contentOf(msg), { title: userName(msg.author) + " ghost-pinged you in " + where(ctx, action.channelId), duration: 9000 });
                ctx.log("ghost ping detected");
            });
        },
        stop(ctx) { ctx.api.flux.removeBefore("ghost-ping"); }
    });

    // ---- Mention Log --------------------------------------------------------------------------
    const mentions = makeLog(200);
    definePlugin({
        name: "MentionLog",
        displayName: "Mention Log",
        category: "Tools",
        description: "A list of every message that mentioned you this session, even ones that were later deleted.",
        defaultEnabled: false,
        settingsPanel: LogPanelFor(mentions, "Nobody has mentioned you yet this session."),
        start(ctx) {
            this._on = action => {
                const m = action.message;
                const my = me(ctx);
                if (!m || !my || action.optimistic || (m.author && m.author.id === my)) return;
                const hit = (m.mentions || []).some(u => (u && u.id ? u.id : u) === my);
                if (!hit) return;
                mentions.add({ meta: userName(m.author) + " in " + where(ctx, m.channel_id || action.channelId) + " at " + time(m.timestamp), text: contentOf(m) });
            };
            ctx.api.flux.on("MESSAGE_CREATE", this._on);
        },
        stop(ctx) { ctx.api.flux.off("MESSAGE_CREATE", this._on); }
    });

    // ---- Keyword Alerts -----------------------------------------------------------------------
    const keywordHits = makeLog(200);
    definePlugin({
        name: "KeywordAlerts",
        displayName: "Keyword Alerts",
        category: "Tools",
        description: "Notifies you when a message anywhere contains words you choose, like your name or a game you play.",
        defaultEnabled: false,
        settings: {
            words: { type: "text", label: "Keywords", description: "One per line. Not case sensitive; whole words only.", placeholder: "my name\nraid tonight", default: "" },
            ignoreBots: { type: "boolean", label: "Ignore bots", default: true }
        },
        start(ctx) {
            this._on = action => {
                const m = action.message;
                if (!m || action.optimistic || typeof m.content !== "string" || !m.content) return;
                if (m.author && (m.author.id === me(ctx) || (ctx.settings.get("ignoreBots") && m.author.bot))) return;
                const words = String(ctx.settings.get("words") || "").split("\n").map(w => w.trim()).filter(Boolean);
                const hit = words.find(w => new RegExp("(^|\\W)" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|\\W)", "i").test(m.content));
                if (!hit) return;
                const channelId = m.channel_id || action.channelId;
                keywordHits.add({ meta: "“" + hit + "” from " + userName(m.author) + " in " + where(ctx, channelId) + " at " + time(m.timestamp), text: contentOf(m) });
                const s = stores(ctx);
                if (s.selected && s.selected.getChannelId && s.selected.getChannelId() === channelId) return;
                ctx.api.toast(m.content, { title: userName(m.author) + " in " + where(ctx, channelId) });
            };
            ctx.api.flux.on("MESSAGE_CREATE", this._on);
        },
        stop(ctx) { ctx.api.flux.off("MESSAGE_CREATE", this._on); }
    });

    // ---- Relationship Notifier ----------------------------------------------------------------
    const relLog = makeLog(100);
    definePlugin({
        name: "RelationshipNotifier",
        displayName: "Relationship Notifier",
        category: "Tools",
        description: "Tells you when someone removes you as a friend or cancels a friend request, and when you're removed from a server or group DM.",
        defaultEnabled: false,
        settingsPanel: LogPanelFor(relLog, "Nothing has happened yet this session."),
        start(ctx) {
            // Things you do yourself aren't reported: your own removals are seen going out first.
            const mine = new Set();
            ctx.api.network.add("relationship-notifier", req => {
                if (req.method !== "DELETE") return;
                const m = (req.path || "").match(/^\/users\/@me\/(relationships|guilds)\/(\d+)$/) || (req.path || "").match(/^\/(channels)\/(\d+)$/);
                if (m) { mine.add(m[2]); setTimeout(() => mine.delete(m[2]), 15000); }
            });
            const report = (title, text) => { relLog.add({ meta: title + " at " + time(), text }); ctx.api.toast(text, { title, duration: 9000 }); };
            ctx.api.flux.before("relationship-notifier", action => {
                const s = stores(ctx);
                if (action.type === "RELATIONSHIP_REMOVE" && action.relationship) {
                    const id = action.relationship.id;
                    if (mine.has(id)) return;
                    const type = s.relationships && s.relationships.getRelationshipType ? s.relationships.getRelationshipType(id) : action.relationship.type;
                    const name = userName(userById(ctx, id) || action.relationship.user);
                    if (type === 1) report("Friend removed", name + " is no longer your friend.");
                    else if (type === 4) report("Friend request cancelled", name + " cancelled their friend request.");
                } else if (action.type === "GUILD_DELETE" && action.guild && !action.guild.unavailable) {
                    const id = action.guild.id;
                    if (mine.has(id)) return;
                    const g = s.guilds && s.guilds.getGuild ? s.guilds.getGuild(id) : null;
                    if (g) report("Removed from server", "You're no longer in " + g.name + ".");
                } else if (action.type === "CHANNEL_DELETE" && action.channel && action.channel.type === 3) {
                    if (mine.has(action.channel.id)) return;
                    const ch = s.channels && s.channels.getChannel ? s.channels.getChannel(action.channel.id) : null;
                    report("Removed from group", "You're no longer in " + ((ch && ch.name) || "a group DM") + ".");
                }
            });
        },
        stop(ctx) { ctx.api.flux.removeBefore("relationship-notifier"); ctx.api.network.remove("relationship-notifier"); }
    });

    // ---- Friend Request Alerts ----------------------------------------------------------------
    definePlugin({
        name: "FriendRequestAlerts",
        displayName: "Friend Request Alerts",
        category: "Tools",
        description: "A notification when someone sends you a friend request or accepts yours.",
        defaultEnabled: false,
        start(ctx) {
            this._on = action => {
                const r = action.relationship;
                if (!r) return;
                const name = userName(r.user || userById(ctx, r.id));
                if (r.type === 3) ctx.api.toast(name + " sent you a friend request.", { title: "Friend request" });
                else if (r.type === 1 && action.shouldNotify !== false) ctx.api.toast("You and " + name + " are now friends.", { title: "Friend added" });
            };
            ctx.api.flux.on("RELATIONSHIP_ADD", this._on);
        },
        stop(ctx) { ctx.api.flux.off("RELATIONSHIP_ADD", this._on); }
    });

    // ---- Friend Online Alerts -----------------------------------------------------------------
    definePlugin({
        name: "FriendOnlineAlerts",
        displayName: "Friend Online Alerts",
        category: "Tools",
        description: "A notification when a friend comes online. Optionally only for the people you list.",
        defaultEnabled: false,
        settings: {
            only: { type: "text", label: "Only these people", description: "User IDs, one per line. Leave empty for all friends.", placeholder: "123456789012345678", default: "" }
        },
        start(ctx) {
            const startedAt = Date.now();
            const last = new Map();
            ctx.api.flux.before("friend-online", action => {
                if (action.type !== "PRESENCE_UPDATES" || !Array.isArray(action.updates)) return;
                const s = stores(ctx);
                const presence = ctx.findStore("PresenceStore");
                const only = String(ctx.settings.get("only") || "").split(/\s+/).filter(Boolean);
                action.updates.forEach(u => {
                    const id = u && u.user && u.user.id;
                    if (!id || u.guildId) return;
                    const prev = last.has(id) ? last.get(id) : presence && presence.getStatus ? presence.getStatus(id) : undefined;
                    last.set(id, u.status);
                    if (Date.now() - startedAt < 30000) return; // ignore the flood right after startup
                    if (!(prev === "offline" || prev === undefined) || u.status === "offline") return;
                    if (only.length ? !only.includes(id) : !(s.relationships && s.relationships.isFriend && s.relationships.isFriend(id))) return;
                    ctx.api.toast(userName(userById(ctx, id) || u.user) + " is online.", { title: "Friend online", duration: 4000 });
                });
            });
        },
        stop(ctx) { ctx.api.flux.removeBefore("friend-online"); }
    });

    // ---- Voice Join Alerts --------------------------------------------------------------------
    definePlugin({
        name: "VoiceJoinAlerts",
        displayName: "Voice Join Alerts",
        category: "Tools",
        description: "A notification when someone joins or leaves the voice channel you're in.",
        defaultEnabled: false,
        start(ctx) {
            const where = new Map(); // userId -> channelId, from what we've seen
            ctx.api.flux.before("voice-join", action => {
                if (action.type !== "VOICE_STATE_UPDATES" || !Array.isArray(action.voiceStates)) return;
                const s = stores(ctx);
                const mine = s.selected && s.selected.getVoiceChannelId ? s.selected.getVoiceChannelId() : null;
                const my = me(ctx);
                const vs = ctx.findStore("VoiceStateStore");
                action.voiceStates.forEach(v => {
                    if (!v || !v.userId) return;
                    let prev = where.has(v.userId) ? where.get(v.userId) : null;
                    if (!where.has(v.userId) && vs && vs.getVoiceStateForUser) { const st = vs.getVoiceStateForUser(v.userId); prev = st ? st.channelId : null; }
                    where.set(v.userId, v.channelId || null);
                    if (!mine || v.userId === my || prev === v.channelId) return;
                    const name = userName(userById(ctx, v.userId));
                    if (v.channelId === mine) ctx.api.toast(name + " joined your voice channel.", { duration: 3500 });
                    else if (prev === mine) ctx.api.toast(name + " left your voice channel.", { duration: 3500 });
                });
            });
        },
        stop(ctx) { ctx.api.flux.removeBefore("voice-join"); }
    });

    // ---- Notification Volume ------------------------------------------------------------------
    definePlugin({
        name: "NotificationVolume",
        displayName: "Notification Volume",
        category: "Tools",
        description: "Makes Discord's sounds (messages, joins, mutes) quieter without changing voice chat or your system volume.",
        defaultEnabled: false,
        settings: {
            volume: { type: "number", label: "Volume (%)", default: 50, min: 0, max: 100, step: 5 }
        },
        start(ctx) {
            const proto = HTMLMediaElement.prototype;
            const orig = proto.play;
            this._orig = orig;
            proto.play = function () {
                try {
                    if (this instanceof HTMLAudioElement && !this.srcObject && /\/assets\//.test(this.currentSrc || this.src || "")) {
                        if (this.__idiscordSet !== this.volume) this.__idiscordBase = this.volume;
                        const pct = Math.max(0, Math.min(100, Number(ctx.settings.get("volume")))) / 100;
                        this.volume = Math.max(0, Math.min(1, this.__idiscordBase * pct));
                        this.__idiscordSet = this.volume;
                    }
                } catch (_) {}
                return orig.apply(this, arguments);
            };
        },
        stop() { if (this._orig) HTMLMediaElement.prototype.play = this._orig; }
    });

    // ---- Console Janitor ----------------------------------------------------------------------
    definePlugin({
        name: "ConsoleJanitor",
        displayName: "Console Janitor",
        category: "Tools",
        description: "Silences Discord's own log spam in the developer console, so your own logs and real errors are easy to find.",
        defaultEnabled: false,
        settings: {
            warnings: { type: "boolean", label: "Also hide Discord's warnings", default: false }
        },
        start(ctx) {
            const saved = this._saved = {};
            const noisy = args => {
                const first = args[0];
                return typeof first === "string" && (/^%c\[[\w .:-]+\]/.test(first) || /^\[[\w .:-]+\]\s/.test(first) || /Hold Up!|Self-XSS|If someone told you to copy/.test(first));
            };
            ["log", "info", "debug"].concat(ctx.settings.get("warnings") ? ["warn"] : []).forEach(k => {
                saved[k] = console[k];
                console[k] = function () { if (!noisy(arguments)) return saved[k].apply(console, arguments); };
            });
        },
        stop() { Object.keys(this._saved || {}).forEach(k => { console[k] = this._saved[k]; }); }
    });

    // ---- Startup Timer ------------------------------------------------------------------------
    const timing = { connected: null };
    definePlugin({
        name: "StartupTimer",
        displayName: "Startup Timer",
        category: "Tools",
        description: "Shows how long Discord took to start and connect this session. Open its settings to see it.",
        defaultEnabled: false,
        settingsPanel: function (props) {
            const h = props.ctx.getReact().createElement;
            return h("div", { className: "idc-hint" }, timing.connected != null
                ? "Discord connected " + (timing.connected / 1000).toFixed(2) + " seconds after the window opened."
                : "Turn this on and restart Discord; the time shows here once it connects.");
        },
        start(ctx) {
            this._on = () => { if (timing.connected == null && typeof performance !== "undefined") timing.connected = performance.now(); };
            ctx.api.flux.on("CONNECTION_OPEN", this._on);
        },
        stop(ctx) { ctx.api.flux.off("CONNECTION_OPEN", this._on); }
    });

    iDiscord._testing = Object.assign(iDiscord._testing || {}, { deletedLog: deleted, editLog: edits, deletedIds, history, loggerCss, mentionLog: mentions, keywordLog: keywordHits, relLog });
})();
