// Platform Indicators: small icons next to names showing which devices someone is using right now
// (desktop app, browser, phone, console, VR), tinted with their status on that device.

iDiscord.definePlugin({
    name: "PlatformIndicators",
    displayName: "Platform Indicators",
    description: "Shows which devices someone is on (desktop, web, mobile, console) next to their name.",
    defaultEnabled: true,
    uses: ["memberList", "messages"],

    settings: {
        memberList: { type: "boolean", label: "Server member list", description: "Next to names in the member list.", default: true },
        dms: { type: "boolean", label: "Direct messages list", description: "Next to names in your DM list.", default: true },
        messages: { type: "boolean", label: "Messages", description: "Next to the author's name on messages.", default: false }
    },

    start(ctx) {
        const R = () => ctx.getReact();
        const h = (...args) => R().createElement(...args);

        // Order icons always appear in, and their tooltip names.
        const PLATFORMS = [
            ["desktop", "Desktop"],
            ["web", "Web"],
            ["mobile", "Mobile"],
            ["embedded", "Console"],
            ["vr", "VR"]
        ];

        const STATUS = {
            online: { label: "Online", color: "var(--status-positive, #23a55a)" },
            idle: { label: "Idle", color: "var(--status-warning, #f0b232)" },
            dnd: { label: "Do Not Disturb", color: "var(--status-danger, #f23f43)" },
            streaming: { label: "Streaming", color: "#9147ff" },
            invisible: { label: "Invisible", color: "var(--interactive-normal, #80848e)" },
            offline: { label: "Offline", color: "var(--interactive-normal, #80848e)" }
        };

        // Line icons on a 24px grid, drawn with the status color as the stroke.
        const SHAPES = {
            desktop: [["rect", { x: 3, y: 4, width: 18, height: 12, rx: 2.5 }], ["path", { d: "M9 20h6M12 16v4" }]],
            web: [["circle", { cx: 12, cy: 12, r: 8.5 }], ["path", { d: "M3.5 12h17M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5s-1.2 6.1-3.5 8.5c-2.3-2.4-3.5-5.2-3.5-8.5S9.7 5.9 12 3.5z" }]],
            mobile: [["rect", { x: 7, y: 2.75, width: 10, height: 18.5, rx: 2.75 }], ["path", { d: "M11 18h2" }]],
            embedded: [["rect", { x: 2.75, y: 7, width: 18.5, height: 11, rx: 5.5 }], ["path", { d: "M7.5 10.5v4M5.5 12.5h4" }], ["circle", { cx: 15.5, cy: 11.25, r: 0.9 }], ["circle", { cx: 17.75, cy: 13.75, r: 0.9 }]],
            vr: [["rect", { x: 2.75, y: 7.5, width: 18.5, height: 10, rx: 4 }], ["path", { d: "M10 17.5l1.2-2.2a.9.9 0 0 1 1.6 0L14 17.5" }]]
        };

        function Icon({ platform, label, status, size }) {
            const st = STATUS[status] || STATUS.online;
            const text = label + ": " + st.label;
            return h("svg", {
                width: size, height: size, viewBox: "0 0 24 24",
                fill: "none", stroke: st.color, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round",
                role: "img", "aria-label": text,
                style: { flexShrink: 0, display: "block" },
                onMouseEnter: ev => ctx.showTip(ev.currentTarget, text),
                onMouseLeave: ctx.hideTip
            }, (SHAPES[platform] || SHAPES.desktop).map(([tag, attrs], i) => h(tag, Object.assign({ key: i }, attrs))));
        }

        // Your own devices come from your sessions; everyone else's from presence.
        function ownStatus(sessions) {
            const map = {};
            const rank = { online: 3, dnd: 2, idle: 1 };
            for (const s of Object.values(sessions || {})) {
                const client = s && s.clientInfo && s.clientInfo.client;
                if (!client || client === "unknown") continue;
                if (!map[client] || (rank[s.status] || 0) > (rank[map[client]] || 0)) map[client] = s.status;
            }
            return map;
        }

        function Indicators({ user, size }) {
            const Presence = ctx.findStore("PresenceStore");
            const Sessions = ctx.findStore("SessionsStore");
            const Auth = ctx.findStore("AuthenticationStore");
            const isSelf = !!(Auth && Auth.getId && Auth.getId() === user.id);

            const status = ctx.useStores(isSelf ? [Sessions] : [Presence], () => {
                if (isSelf) return Sessions && Sessions.getSessions ? ownStatus(Sessions.getSessions()) : null;
                return Presence && Presence.getClientStatus ? Presence.getClientStatus(user.id) : null;
            });
            if (!status) return null;

            const icons = PLATFORMS
                .filter(([key]) => status[key])
                .map(([key, label]) => h(Icon, { key, platform: key, label, status: status[key], size }));
            if (!icons.length) return null;
            return h("span", { className: "idiscord-platforms" }, icons);
        }

        ctx.setStyle(".idiscord-platforms{display:inline-flex;align-items:center;gap:2px}");

        ctx.api.memberList.add("platform-indicators", props => {
            const user = props.user;
            if (!user || user.bot) return null;
            const key = props.type === "dm" ? "dms" : "memberList";
            if (!ctx.settings.get(key)) return null;
            return h(Indicators, { user, size: 14 });
        });

        ctx.api.messages.add("platform-indicators", props => {
            const user = props.message && props.message.author;
            if (!user || user.bot || !ctx.settings.get("messages")) return null;
            return h(Indicators, { user, size: 15 });
        });
    },

    stop(ctx) {
        ctx.api.memberList.remove("platform-indicators");
        ctx.api.messages.remove("platform-indicators");
        ctx.hideTip();
    }
});
