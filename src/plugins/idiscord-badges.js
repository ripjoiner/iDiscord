// iDiscord Badges: official badges (iDeveloper, iDonator, ...) on people's profiles, for everyone
// using iDiscord. Who has which badge is the list in the repo's badges/badges.json; it's checked
// about once an hour, so new badges show up without an update.

(function () {
    const BASE = "https://raw.githubusercontent.com/ripjoiner/iDiscord/main/badges/";
    const CACHE_KEY = "idiscord-badges-v1";
    const REFRESH = 60 * 60 * 1000;
    const ID = /^\d{15,21}$/;
    const KEY = /^[a-z0-9-]{1,32}$/;

    function readCache() {
        try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch (_) { return null; }
    }
    function writeCache(v) {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(v)); } catch (_) {}
    }

    // The list file -> { badges: [{ key, name, description, icon }], users: { id: [keys] } }
    function parseList(text) {
        const raw = JSON.parse(text);
        const badges = [];
        Object.keys((raw && raw.badges) || {}).forEach(key => {
            const b = raw.badges[key];
            if (!KEY.test(key) || !b || typeof b.name !== "string" || typeof b.icon !== "string" || !/^[\w.-]+\.svg$/.test(b.icon)) return;
            badges.push({ key, name: b.name.slice(0, 40), description: String(b.description || b.name).slice(0, 120), icon: b.icon });
        });
        const users = {};
        Object.keys((raw && raw.users) || {}).forEach(id => {
            const list = raw.users[id];
            if (ID.test(id) && Array.isArray(list)) users[id] = list.filter(k => typeof k === "string" && KEY.test(k));
        });
        return { badges, users };
    }

    function svgToDataUrl(svg) {
        if (typeof svg !== "string" || svg.length > 200000 || !/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(svg)) return "";
        try { return "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg))); } catch (_) { return ""; }
    }

    iDiscord.definePlugin({
        name: "iDiscordBadges",
        displayName: "iDiscord Badges",
        category: "Profile",
        description: "Shows iDiscord's own badges, like iDeveloper and iDonator, on people's profiles.",
        defaultEnabled: true,

        start(ctx) {
            const st = this._st = { data: null, timer: null };
            const cached = readCache();
            if (cached && cached.list) st.data = cached;

            ctx.api.badges.add("idiscord-badges", profile => {
                const d = st.data;
                if (!d || !profile || !d.list.users[profile.userId]) return [];
                const has = d.list.users[profile.userId];
                return d.list.badges
                    .filter(b => has.includes(b.key) && d.icons[b.key])
                    .map(b => ({
                        id: "idiscord-official-" + b.key,
                        description: b.name,
                        iconSrc: d.icons[b.key],
                        // shown in Discord's badge browser
                        name: b.name,
                        infoLabel: "iDiscord",
                        detail: b.description
                    }));
            });

            const native = window.iDiscordNative;
            async function refresh() {
                if (!native || !native.fetchText) return;
                try {
                    const list = parseList(await native.fetchText(BASE + "badges.json?t=" + Math.floor(Date.now() / REFRESH)));
                    const icons = {};
                    const old = (st.data && st.data.icons) || {};
                    const oldList = st.data && st.data.list;
                    for (const b of list.badges) {
                        const same = oldList && oldList.badges.find(x => x.key === b.key && x.icon === b.icon);
                        if (same && old[b.key]) { icons[b.key] = old[b.key]; continue; }
                        try { icons[b.key] = svgToDataUrl(await native.fetchText(BASE + b.icon)); } catch (e) { ctx.log("couldn't load badge icon " + b.icon + ": " + e.message); }
                    }
                    st.data = { at: Date.now(), list, icons };
                    writeCache(st.data);
                    // Profiles already open pick the badges up when they're next drawn.
                    const profiles = ctx.findStore("UserProfileStore");
                    try { profiles && profiles.emitChange && profiles.emitChange(); } catch (_) {}
                } catch (e) {
                    ctx.log("couldn't load the badge list: " + e.message);
                }
            }
            st.refresh = refresh;
            const due = !st.data || Date.now() - (st.data.at || 0) > REFRESH;
            st.first = setTimeout(refresh, due ? 2000 : REFRESH - (Date.now() - st.data.at));
            st.timer = setInterval(refresh, REFRESH);
        },

        stop(ctx) {
            const st = this._st;
            if (!st) return;
            clearTimeout(st.first);
            clearInterval(st.timer);
            ctx.api.badges.remove("idiscord-badges");
            this._st = null;
        }
    });
})();
