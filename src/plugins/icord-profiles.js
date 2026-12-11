// iCord Profiles: show your Custom Profile to other iDiscord users, and see theirs.
//
// Mutual only: the server hands out profiles only to people whose own profile is shared. So when
// two people both have this on, they see each other's Custom Profile; if only one does, neither
// sees the other's. Turning it off deletes your profile from the server.
//
// Shared: everything in Custom Profile except email and phone. Signing in uses Discord's
// "identify" permission (your account id only), once per account.

(function () {
    const MEMBERS_EVERY = 5 * 60 * 1000;   // who shares, and what changed
    const OWN_EVERY = 15 * 1000;           // re-upload your profile after you edit it
    const IMAGE_URL = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

    const native = () => window.iDiscordNative && window.iDiscordNative.profiles;
    const customProfile = () => iDiscord.plugins.get("CustomProfile");

    // Live status, for the settings panel.
    const status = { state: "off", text: "", members: 0, username: "", listeners: new Set() };
    function setStatus(patch) {
        Object.assign(status, patch);
        status.listeners.forEach(fn => { try { fn(); } catch (_) {} });
    }

    async function sha256(text) {
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        return Array.prototype.map.call(new Uint8Array(buf), b => ("0" + b.toString(16)).slice(-2)).join("");
    }

    // Your Custom Profile -> { profile, images, signature } in the server's shape.
    async function ownUpload() {
        const cp = customProfile();
        const saved = (cp && cp.ctx && cp.ctx.settings.get("profile")) || {};
        const profile = Object.assign({}, saved);
        delete profile.email;
        delete profile.phone;
        const images = {};
        for (const key of ["avatar", "banner"]) {
            const v = profile[key];
            if (typeof v === "string" && IMAGE_URL.test(v)) {
                const hash = await sha256(v);
                images[hash] = v;
                profile[key] = "img:" + hash;
            } else {
                profile[key] = "";
            }
        }
        return { profile, images, signature: await sha256(JSON.stringify(profile)) };
    }

    // A profile from the server -> Custom Profile settings, with images filled in.
    function toSettings(p, images) {
        const out = Object.assign({}, p);
        ["avatar", "banner"].forEach(key => {
            const ref = typeof p[key] === "string" ? p[key] : "";
            const data = ref.startsWith("img:") ? images[ref.slice(4)] : "";
            out[key] = typeof data === "string" && IMAGE_URL.test(data) ? data : "";
        });
        ["username", "displayName", "bio", "pronouns"].forEach(k => { if (typeof out[k] !== "string") out[k] = ""; });
        ["badges", "special"].forEach(k => { if (!Array.isArray(out[k])) out[k] = []; });
        out.email = ""; out.phone = "";
        return out;
    }

    iDiscord.definePlugin({
        name: "iCordProfiles",
        displayName: "iCord Profiles",
        category: "Profile",
        description: "Show your Custom Profile to other iDiscord users. You see theirs only while yours is shared too.",
        defaultEnabled: false,
        settings: {
            accounts: { type: "hidden", default: {} },   // Discord id -> { token, username, expires }
            uploaded: { type: "hidden", default: {} },   // Discord id -> signature of the last upload
            turnedOnCustom: { type: "hidden", default: false }
        },

        start(ctx) {
            const st = this._st = { timers: [], selfId: null, cache: new Map(), images: new Map(), busy: false, stopped: false };
            const api = native();
            if (!api || !api.available()) {
                setStatus({ state: "unavailable", text: "iCord Profiles isn't set up on this version of iDiscord yet." });
                return;
            }
            // Other people's profiles are drawn by Custom Profile.
            if (!iDiscord.plugins.isEnabled("CustomProfile")) {
                ctx.settings.set("turnedOnCustom", true);
                iDiscord.plugins.setEnabled("CustomProfile", true);
            }

            const account = () => (ctx.settings.get("accounts") || {})[st.selfId] || null;
            const forget = () => {
                const all = Object.assign({}, ctx.settings.get("accounts") || {});
                delete all[st.selfId];
                ctx.settings.set("accounts", all);
            };
            const call = async (method, path, body) => {
                const acc = account();
                if (!acc) throw Object.assign(new Error("Not signed in."), { signedOut: true });
                const res = await api.request(method, path, body, acc.token);
                if (res.status === 401) { forget(); throw Object.assign(new Error(res.data.error || "Sign in again."), { signedOut: true }); }
                return res;
            };

            async function upload(force) {
                const own = await ownUpload();
                const done = ctx.settings.get("uploaded") || {};
                if (!force && done[st.selfId] === own.signature) return false;
                const res = await call("PUT", "/me", { profile: own.profile, images: own.images });
                if (res.status !== 200) throw new Error(res.data.error || "Couldn't share your profile.");
                ctx.settings.set("uploaded", Object.assign({}, ctx.settings.get("uploaded") || {}, { [st.selfId]: own.signature }));
                return true;
            }

            async function image(owner, hash) {
                const key = owner + "/" + hash;
                if (st.images.has(key)) return st.images.get(key);
                const res = await call("GET", "/image/" + owner + "/" + hash);
                const data = res.status === 200 && typeof res.data.data === "string" ? res.data.data : "";
                if (data) st.images.set(key, data);
                return data;
            }

            async function pullMembers() {
                let res = await call("GET", "/members");
                if (res.status === 403) {        // our profile isn't on the server (e.g. deleted): share it again
                    await upload(true);
                    res = await call("GET", "/members");
                }
                if (res.status !== 200) throw new Error(res.data.error || "Couldn't load shared profiles.");
                const members = (res.data.members || []).filter(m => m && /^\d{15,21}$/.test(m.id) && m.id !== st.selfId);
                const live = new Set(members.map(m => m.id));
                Array.from(st.cache.keys()).forEach(id => { if (!live.has(id)) st.cache.delete(id); });
                const queue = members.filter(m => !st.cache.has(m.id) || st.cache.get(m.id).updated !== m.updated);
                const worker = async () => {
                    for (let m = queue.shift(); m; m = queue.shift()) {
                        try {
                            const r = await call("GET", "/profile/" + m.id);
                            if (r.status !== 200 || !r.data.profile) continue;
                            const p = r.data.profile, imgs = {};
                            for (const key of ["avatar", "banner"]) {
                                const ref = typeof p[key] === "string" && /^img:[0-9a-f]{64}$/.test(p[key]) ? p[key].slice(4) : "";
                                if (ref) imgs[ref] = await image(m.id, ref);
                            }
                            st.cache.set(m.id, { updated: m.updated, settings: toSettings(p, imgs) });
                        } catch (e) {
                            if (e.signedOut) throw e;
                            ctx.log("couldn't load a shared profile: " + e.message);
                        }
                    }
                };
                await Promise.all([worker(), worker(), worker(), worker()]);
                if (st.stopped) return;
                const cp = customProfile();
                if (cp && cp.shared) cp.shared.setAll(Array.from(st.cache.entries()).map(([id, v]) => [id, v.settings]));
                setStatus({ members: st.cache.size });
            }

            async function sync(full) {
                if (st.busy || st.stopped) return;
                const auth = ctx.findStore("AuthenticationStore");
                const id = auth && auth.getId ? auth.getId() : null;
                if (!id) return;
                if (id !== st.selfId) {            // first run, or you switched Discord accounts
                    st.selfId = id; st.cache.clear();
                    const cp = customProfile();
                    if (cp && cp.shared) cp.shared.clear();
                    full = true;
                }
                const acc = account();
                if (!acc) {
                    setStatus({ state: "signed-out", text: "", username: "", members: 0 });
                    return;
                }
                st.busy = true;
                try {
                    const changed = await upload(false);
                    if (full || changed) await pullMembers();
                    setStatus({ state: "on", text: "", username: acc.username });
                } catch (e) {
                    if (e.signedOut) {
                        const cp = customProfile();
                        if (cp && cp.shared) cp.shared.clear();
                        setStatus({ state: "signed-out", text: e.message, username: "", members: 0 });
                    } else {
                        setStatus({ state: "error", text: e.message, username: acc.username });
                    }
                    ctx.log("sync failed: " + e.message);
                } finally {
                    st.busy = false;
                }
            }

            st.sync = sync;
            st.signIn = async () => {
                setStatus({ state: "signing-in", text: "Finish signing in in your browser." });
                try {
                    const auth = ctx.findStore("AuthenticationStore");
                    const id = auth && auth.getId ? auth.getId() : null;
                    const res = await api.signIn();
                    if (id && res.id !== id) {
                        setStatus({ state: "signed-out", text: "You signed in as @" + res.username + ", but Discord is using a different account here. Sign in with the account that's open in Discord." });
                        return;
                    }
                    ctx.settings.set("accounts", Object.assign({}, ctx.settings.get("accounts") || {}, { [res.id]: { token: res.token, username: res.username, expires: res.expires } }));
                    await sync(true);
                } catch (e) {
                    setStatus({ state: "signed-out", text: e.message });
                }
            };
            st.signOut = async () => {
                try { await call("DELETE", "/me"); } catch (_) {}
                forget();
                ctx.settings.set("uploaded", Object.assign({}, ctx.settings.get("uploaded") || {}, { [st.selfId]: null }));
                st.cache.clear();
                const cp = customProfile();
                if (cp && cp.shared) cp.shared.clear();
                setStatus({ state: "signed-out", text: "", username: "", members: 0 });
            };
            // Turning the plugin off deletes your profile from the server.
            st.unshare = () => {
                const acc = account();
                if (!acc) return;
                api.request("DELETE", "/me", undefined, acc.token).catch(() => {});
                ctx.settings.set("uploaded", Object.assign({}, ctx.settings.get("uploaded") || {}, { [st.selfId]: null }));
            };

            setStatus({ state: "starting", text: "" });
            let first = true;
            const tick = () => { sync(first); first = false; };
            st.timers.push(setInterval(tick, OWN_EVERY));
            st.timers.push(setInterval(() => sync(true), MEMBERS_EVERY));
            st.timers.push(setTimeout(tick, 1500));
        },

        stop(ctx) {
            const st = this._st;
            if (!st) return;
            st.stopped = true;
            st.timers.forEach(t => { clearInterval(t); clearTimeout(t); });
            if (st.unshare) st.unshare();
            const cp = customProfile();
            if (cp && cp.shared) cp.shared.clear();
            // Custom Profile was only turned on for this; put it back.
            if (ctx.settings.get("turnedOnCustom")) {
                ctx.settings.set("turnedOnCustom", false);
                const own = cp && cp.ctx && cp.ctx.settings.get("profile");
                const empty = !own || !Object.keys(own).some(k => { const v = own[k]; return Array.isArray(v) ? v.length : !!v; });
                if (empty) iDiscord.plugins.setEnabled("CustomProfile", false);
            }
            setStatus({ state: "off", text: "", members: 0, username: "" });
            this._st = null;
        },

        settingsPanel: Panel
    });

    function Panel({ ctx }) {
        const R = ctx.getReact();
        const h = R.createElement;
        const [, rerender] = R.useReducer(n => n + 1, 0);
        R.useEffect(() => { status.listeners.add(rerender); return () => status.listeners.delete(rerender); }, []);
        const plugin = iDiscord.plugins.get("iCordProfiles");
        const st = plugin && plugin._st;
        const on = iDiscord.plugins.isEnabled("iCordProfiles");

        const secondary = { background: "transparent", color: "var(--header-primary,#f2f3f5)", boxShadow: "inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.16))" };
        let title, desc, action = null;
        if (!on) {
            title = "Off";
            desc = "Turn it on above to share your profile and see other people's.";
        } else if (status.state === "unavailable") {
            title = "Not available yet";
            desc = status.text;
        } else if (status.state === "signing-in") {
            title = "Signing in";
            desc = status.text;
        } else if (status.state === "signed-out" || status.state === "starting") {
            title = "Sign in to start sharing";
            desc = status.text || "Discord will ask to share your account id with iCord Profiles. Nothing else is read.";
            action = h("button", { className: "idc-button", onClick: () => st && st.signIn() }, "Sign in with Discord");
        } else {
            title = status.state === "error" ? "Couldn't sync" : "Sharing as @" + status.username;
            desc = status.state === "error" ? status.text
                : status.members === 1 ? "1 other person shares their profile with you."
                : status.members + " other people share their profile with you.";
            action = h("div", { style: { display: "flex", gap: "8px" } },
                h("button", { className: "idc-button", style: secondary, onClick: () => st && st.sync(true) }, "Sync now"),
                h("button", { className: "idc-button", style: secondary, onClick: () => st && st.signOut() }, "Sign out"));
        }

        return h("div", null,
            h("div", { className: "idc-group" },
                h("div", { className: "idc-row" },
                    h("div", { style: { minWidth: 0 } },
                        h("div", { className: "idc-row-title" }, title),
                        desc ? h("div", { className: "idc-row-desc" }, desc) : null),
                    action)),
            h("ul", { className: "idc-notes" },
                h("li", null, "Only people who have iCord Profiles on can see your profile, and you only see theirs while yours is shared."),
                h("li", null, "Everything from Custom Profile is shared, except your email and phone."),
                h("li", null, "Turning this off or signing out deletes your profile from the server.")));
    }
})();
