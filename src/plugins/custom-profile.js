// Custom Profile: change how your own profile looks on this client (name, avatar, banner, bio,
// colors, badges, avatar decoration). Nothing is sent to Discord; only you see it, on this client.
//
// How it works, without patching Discord's code:
//   - Discord's UserStore and UserProfileStore are wrapped so that, for your own account only, they
//     hand back a copy (a Proxy) with your custom fields layered on top.
//   - Custom avatar and banner images are local data: URLs. Discord builds image links from hashes,
//     so the copy reports a placeholder hash and every <img>/background that points at your
//     avatar or banner on Discord's CDN is swapped for the local image.

(function () {
    const CDN = "https://cdn.discordapp.com";
    const AVATAR_TOKEN = "idiscord_avatar";
    const BANNER_TOKEN = "idiscord_banner";

    // Badge icons on Discord's CDN (checked Dec 2026). Order = the order Discord shows them in.
    const BADGES = [
        { id: "staff", label: "Discord Staff", description: "Discord Staff", icon: "5e74e9b61934fc1f67c65515d1f7e60d", link: "https://discord.com/company" },
        { id: "partner", label: "Owner of a partner server", description: "Partnered Server Owner", icon: "3f9748e53446a137a052f3454e2de41e", link: "https://discord.com/partners" },
        { id: "hypesquad", label: "HypeSquad Events", description: "HypeSquad Events", icon: "bf01d1073931f921909045f3a39fd264", link: "https://support.discord.com/hc/en-us/articles/360035962891-Profile-Badges-101" },
        { id: "bug_hunter_level_1", label: "Bug Hunter Lvl 1", description: "Discord Bug Hunter", icon: "2717692c7dca7289b35297368a940dd0", link: "https://support.discord.com/hc/en-us/articles/360046057772-Discord-Bugs" },
        { id: "hypesquad_house_1", label: "HypeSquad Bravery", description: "HypeSquad Bravery", icon: "8a88d63823d8a71cd5e390baa45efa02", link: "https://discord.com/settings/hypesquad-online" },
        { id: "hypesquad_house_2", label: "HypeSquad Brilliance", description: "HypeSquad Brilliance", icon: "011940fd013da3f7fb926e4a1cd2e618", link: "https://discord.com/settings/hypesquad-online" },
        { id: "hypesquad_house_3", label: "HypeSquad Balance", description: "HypeSquad Balance", icon: "3aa41de486fa12454c3761e8e223442e", link: "https://discord.com/settings/hypesquad-online" },
        { id: "early_supporter", label: "Early Supporter", description: "Early Supporter", icon: "7060786766c9c840eb3019e725d2b358", link: "https://discord.com/settings/premium" },
        { id: "certified_moderator", label: "Former Moderator", description: "Moderator Programs Alumni", icon: "fee1624003e2fee35cb398e125dc479b", link: "https://discord.com/safety" },
        { id: "bug_hunter_level_2", label: "Bug Hunter Lvl 2", description: "Discord Bug Hunter", icon: "848f79194d4be5ff5f81505cbd0ce1e6", link: "https://support.discord.com/hc/en-us/articles/360046057772-Discord-Bugs" },
        { id: "verified_developer", label: "Verified Developer", description: "Early Verified Bot Developer", icon: "6df5892e0f35b051f8b61eace34f4967" },
        { id: "active_developer", label: "Active Developer", description: "Active Developer", icon: "6bdc42827a38498929a4920da12695d9", link: "https://support-dev.discord.com/hc/en-us/articles/10113997751447" }
    ];

    // Evolving Nitro badge: Discord's real tiers.
    const NITRO = [
        { id: "premium", label: "Nitro (0 months)", months: 0, icon: "2ba85e8026a8614b640c2837bcdfe21b" },
        { id: "premium_tenure_1_month_v2", label: "Bronze (1 month)", months: 1, icon: "4f33c4a9c64ce221936bd256c356f91f" },
        { id: "premium_tenure_3_month_v2", label: "Silver (3 months)", months: 3, icon: "4514fab914bdbfb4ad2fa23df76121a6" },
        { id: "premium_tenure_6_month_v2", label: "Gold (6 months)", months: 6, icon: "2895086c18d5531d499862e41d1155a6" },
        { id: "premium_tenure_12_month_v2", label: "Platinum (12 months)", months: 12, icon: "0334688279c8359120922938dcb1d6f8" },
        { id: "premium_tenure_24_month_v2", label: "Diamond (24 months)", months: 24, icon: "0d61871f72bb9a33a7ae568c1fb4f20a" },
        { id: "premium_tenure_36_month_v2", label: "Emerald (36 months)", months: 36, icon: "11e2d339068b55d3a506cff34d3780f3" },
        { id: "premium_tenure_60_month_v2", label: "Ruby (60 months)", months: 60, icon: "cd5e2cfd9d7f27a8cdcd3e8a8d5dc9f4" },
        { id: "premium_tenure_72_month_v2", label: "Opal (72 months)", months: 72, icon: "5b154df19c53dce2af92c9b61e6be5e2" }
    ];

    const SPECIAL = [
        { id: "quest_completed", label: "Completed a quest", description: "Completed a Quest", icon: "7d9ae358c8c5e118768335dbe68b4fb8", link: "https://discord.com/discovery/quests" },
        { id: "orb_profile_badge", label: "Orbs — Apprentice", description: "Orbs Apprentice", icon: "83d8a1eb09a8d64e59233eec5d4d5c2d", link: "https://discord.com/shop" },
        { id: "legacy_username", label: "Old username", description: null, icon: "6de6d34650760ba5551a79732e98ed60" }
    ];

    const BOOST = [1, 2, 3, 6, 9, 12, 15, 18, 24].map((months, i) => ({
        id: "guild_booster_lvl" + (i + 1),
        label: months === 1 ? "1 Month" : months + " Months",
        months,
        icon: ["51040c70d4f20a921ad6674ff86fc95c", "0e4080d1d333bc7ad29ef6528b6f2fb7", "72bed924410c304dbe3d00a6e593ff59", "df199d2050d3ed4ebf84d64ae83989f8",
            "996b3e870e8a22ce519b3a50e6bdd52f", "991c9f39ee33d7537d9f408c3e53141e", "cb3ae83c15e970e8f3d410bc62cb8b99", "7142225d31238f6387d9f09efaa02759",
            "ec92202290b48d0879b7413d2dde3bab"][i]
    }));

    const EMPTY = {
        username: "", displayName: "", avatar: "", simulateNitro: false, banner: "", bio: "", pronouns: "",
        color1: "", color2: "", createdAt: "", email: "", phone: "",
        badges: [], nitroBadge: null, special: [], boostBadge: null, decoration: null, profileEffectId: null,
        frameSku: null, nameplateSku: null, displayNameStyles: null
    };

    // Profiles other iDiscord users share with you (filled by the iCord Profiles plugin): id -> settings.
    const remote = new Map();

    const iconUrl = hash => CDN + "/badge-icons/" + hash + ".png";
    const decorationUrl = asset => CDN + "/avatar-decoration-presets/" + asset + ".png?size=96&passthrough=false";

    function monthsAgo(months) {
        const d = new Date();
        d.setMonth(d.getMonth() - months);
        return d;
    }

    function formatDate(d) {
        try { return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); } catch (_) { return d.toDateString(); }
    }

    function hexToInt(hex) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
        return m ? parseInt(m[1], 16) : null;
    }

    // ------------------------------------------------------------------------------------------
    // Images: shrink to sensible sizes and store inline (Discord only allows data: images from us)
    // ------------------------------------------------------------------------------------------
    function normalizeImage(dataUrl, maxW, maxH, type) {
        if (/^data:image\/gif/i.test(dataUrl) && dataUrl.length < 1500000) return Promise.resolve(dataUrl); // keep animation
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                try {
                    const scale = Math.min(1, maxW / (img.naturalWidth || maxW), maxH / (img.naturalHeight || maxH));
                    const w = Math.max(1, Math.round((img.naturalWidth || maxW) * scale));
                    const hgt = Math.max(1, Math.round((img.naturalHeight || maxH) * scale));
                    const c = document.createElement("canvas");
                    c.width = w;
                    c.height = hgt;
                    const g = c.getContext("2d");
                    g.imageSmoothingQuality = "high";
                    g.drawImage(img, 0, 0, w, hgt);
                    resolve(type === "jpeg" ? c.toDataURL("image/jpeg", 0.9) : c.toDataURL("image/png"));
                } catch (_) {
                    reject(new Error("Couldn't read that image."));
                }
            };
            img.onerror = () => reject(new Error("Couldn't read that image."));
            img.src = dataUrl;
        });
    }

    function readFile(file) {
        return new Promise((resolve, reject) => {
            if (!file) return reject(new Error("No file chosen."));
            if (!/^image\//.test(file.type)) return reject(new Error("That file isn't an image."));
            if (file.size > 2 * 1024 * 1024) return reject(new Error("That image is over 2 MB."));
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.onerror = () => reject(new Error("Couldn't read that file."));
            r.readAsDataURL(file);
        });
    }

    iDiscord.definePlugin({
        name: "CustomProfile",
        displayName: "Custom Profile",
        description: "Change your name, avatar, banner, bio, colors, badges and decoration. Only you see it, on this client.",
        defaultEnabled: false,
        settingsWindow: null, // set below (needs ctx)

        start(ctx) {
            const state = this._state = { restore: [], timer: null, observer: null, gen: 0, cache: new WeakMap(), selfId: null };
            const cfg = () => Object.assign({}, EMPTY, ctx.settings.get("profile") || {});
            // Settings for any user we change: yours, or one shared with you. null = leave them alone.
            const cfgFor = id => !id ? null : id === state.selfId ? cfg() : remote.has(id) ? Object.assign({}, EMPTY, remote.get(id)) : null;
            const isOurs = id => !!id && (id === state.selfId || remote.has(id));

            // ---- A copy of one of Discord's objects with overrides layered on top.
            // Discord freezes many of its records, and a Proxy may not report a different value for a
            // frozen property of its own target. So the Proxy's target is a blank object with the same
            // class (prototype), and every read goes through to the real record instead.
            function layered(real, overrides) {
                const fnCache = new Map();
                const shell = Object.create(Object.getPrototypeOf(real));
                // Any failure in our layer falls back to Discord's real value instead of throwing into Discord.
                const own = prop => {
                    try {
                        const o = overrides();
                        return Object.prototype.hasOwnProperty.call(o, prop) ? { value: o[prop] } : null;
                    } catch (e) {
                        ctx.log("override failed for " + String(prop) + ": " + (e && e.message));
                        return null;
                    }
                };
                const proxy = new Proxy(shell, {
                    get(_, prop) {
                        const o = own(prop);
                        if (o) return o.value;
                        let v;
                        try { v = Reflect.get(real, prop, proxy); } catch (_) { v = Reflect.get(real, prop, real); }
                        if (typeof v !== "function" || prop === "constructor") return v;
                        // Methods run with `this` = the copy, so they see the overrides; fall back to the
                        // real record if a method touches private fields a Proxy can't reach.
                        if (!fnCache.has(v)) {
                            fnCache.set(v, function () {
                                try { return v.apply(this === proxy ? proxy : this, arguments); } catch (e) {
                                    if (e instanceof TypeError && /private/i.test(e.message)) return v.apply(real, arguments);
                                    throw e;
                                }
                            });
                        }
                        return fnCache.get(v);
                    },
                    has(_, prop) { return !!own(prop) || prop in real; },
                    ownKeys() {
                        const keys = new Set(Reflect.ownKeys(real));
                        try { Object.keys(overrides()).forEach(k => keys.add(k)); } catch (_) {}
                        return Array.from(keys);
                    },
                    getOwnPropertyDescriptor(_, prop) {
                        const o = own(prop);
                        if (o) return { value: o.value, writable: true, enumerable: true, configurable: true };
                        const d = Reflect.getOwnPropertyDescriptor(real, prop);
                        // Must be reported as configurable: the blank target doesn't have it as its own.
                        return d ? Object.assign({}, d, { configurable: true }) : undefined;
                    },
                    set(_, prop, value) {
                        try { real[prop] = value; } catch (_) {}
                        return true;
                    },
                    defineProperty() { return true; },
                    deleteProperty() { return true; }
                });
                return proxy;
            }

            function userOverrides(real) {
                const c = cfgFor(real && real.id), o = {};
                if (!c) return o;
                const self = real.id === state.selfId;
                if (c.username) o.username = c.username;
                if (c.displayName) o.globalName = c.displayName;
                if (c.avatar) {
                    o.avatar = AVATAR_TOKEN;
                    o.getAvatarURL = () => c.avatar;
                    o.getAvatarSource = () => ({ uri: c.avatar });
                }
                if (c.simulateNitro) o.premiumType = 2;
                if (c.decoration) {
                    const deco = { asset: c.decoration.asset, skuId: c.decoration.skuId };
                    o.avatarDecorationData = deco;
                    o.avatarDecoration = deco;
                }
                if (c.createdAt) {
                    const d = new Date(c.createdAt + "T12:00:00");
                    if (!isNaN(d)) o.createdAt = d;
                }
                if (c.simulateNitro && c.displayNameStyles) o.displayNameStyles = c.displayNameStyles;
                if (c.simulateNitro && c.nameplateSku) {
                    const plate = shopItem(c.nameplateSku);
                    if (plate) o.collectibles = Object.assign({}, (real && real.collectibles) || {}, { nameplate: plate });
                }
                if (self && c.email) o.email = c.email;
                if (self && c.phone) o.phone = c.phone;
                return o;
            }

            function buildBadges(c, realUsername) {
                const out = [];
                BADGES.forEach(b => {
                    if (c.badges.includes(b.id)) out.push({ id: b.id, description: b.description, icon: b.icon, link: b.link });
                });
                const nitro = NITRO.find(n => n.id === c.nitroBadge);
                if (nitro) out.push({ id: nitro.id, description: "Subscriber since " + formatDate(monthsAgo(nitro.months)), icon: nitro.icon, link: "https://discord.com/settings/premium" });
                const boost = BOOST.find(b => b.id === c.boostBadge);
                if (boost) out.push({ id: boost.id, description: "Server boosting since " + formatDate(monthsAgo(boost.months)), icon: boost.icon, link: "https://discord.com/settings/premium" });
                SPECIAL.forEach(s => {
                    if (!c.special.includes(s.id)) return;
                    const description = s.id === "legacy_username" ? "Originally known as " + (realUsername || "you") : s.description;
                    out.push({ id: s.id, description, icon: s.icon, link: s.link });
                });
                return out;
            }

            // The same badges, in the shape Discord's badge browser ("Your badges") shows.
            function browserBadges(profile) {
                if (!profile || profile.userId !== state.selfId) return [];
                const c = cfg();
                const users = ctx.findStore("UserStore");
                const realUser = users && state.origGetUser ? state.origGetUser.call(users, profile.userId) : null;
                const all = BADGES.concat(NITRO, BOOST, SPECIAL);
                return buildBadges(c, realUser && realUser.username).map(b => {
                    const meta = all.find(x => x.id === b.id) || {};
                    const nitro = NITRO.find(n => n.id === b.id), boost = BOOST.find(x => x.id === b.id);
                    const months = nitro ? nitro.months : boost ? boost.months : null;
                    const name = nitro ? (nitro.id === "premium" ? "Nitro" : "Nitro " + meta.label.replace(/\s*\(.*\)$/, ""))
                        : boost ? "Server Booster (" + meta.label + ")"
                        : b.id === "legacy_username" ? "Originally known as" : (meta.description || meta.label);
                    return {
                        id: "idiscord-profile-" + b.id,
                        name,
                        description: b.description || name,
                        detail: b.description || name,
                        infoLabel: "Custom Profile",
                        iconSrc: iconUrl(b.icon),
                        obtainedAt: months != null ? monthsAgo(months).toISOString() : undefined
                    };
                });
            }

            function profileOverrides(real) {
                const c = cfgFor(real && real.userId), o = {};
                if (!c) return o;
                if (c.bio) o.bio = c.bio;
                if (c.pronouns) o.pronouns = c.pronouns;
                if (c.simulateNitro) {
                    o.premiumType = 2;
                    if (c.banner) o.banner = BANNER_TOKEN;
                    const c1 = hexToInt(c.color1), c2 = hexToInt(c.color2);
                    if (c1 != null || c2 != null) {
                        o.themeColors = [c1 != null ? c1 : c2, c2 != null ? c2 : c1];
                        o.accentColor = c1 != null ? c1 : c2;
                    }
                }
                if (c.simulateNitro && c.frameSku) {
                    const frame = shopItem(c.frameSku);
                    if (frame) o.profileFrame = frame;
                }
                if (c.simulateNitro && c.profileEffectId) {
                    const fx = catalog.effects.get(String(c.profileEffectId));
                    o.profileEffect = { skuId: String(c.profileEffectId), id: fx ? fx.id : String(c.profileEffectId) };
                    o.profileEffectId = fx ? fx.id : String(c.profileEffectId);
                }
                const nitro = NITRO.find(n => n.id === c.nitroBadge);
                if (nitro) o.premiumSince = monthsAgo(nitro.months);
                const boost = BOOST.find(b => b.id === c.boostBadge);
                if (boost) o.premiumGuildSince = monthsAgo(boost.months);
                const custom = c.badges.length || c.nitroBadge || c.boostBadge || c.special.length;
                if (custom) {
                    const users = ctx.findStore("UserStore");
                    const realUser = users && state.origGetUser ? state.origGetUser.call(users, real.userId) : null;
                    o.badges = buildBadges(c, realUser && realUser.username);
                }
                return o;
            }

            function cached(obj, make) {
                let p = state.cache.get(obj);
                if (!p) { p = make(obj); state.cache.set(obj, p); }
                return p;
            }

            function wrap(store, method, shouldWrap, make) {
                const orig = store[method];
                if (typeof orig !== "function") return;
                store[method] = function () {
                    const r = orig.apply(this, arguments);
                    try { return r && shouldWrap(r) ? cached(r, make) : r; } catch (_) { return r; }
                };
                state.restore.push(() => { store[method] = orig; });
                return orig;
            }

            // ---- Swap CDN avatar/banner images for the local ones
            function swapAttr(el, attr, c, id) {
                const v = el.getAttribute(attr);
                if (!v || v.indexOf(CDN) === -1 && v.indexOf("/avatars/") === -1 && v.indexOf("/banners/") === -1) return;
                let next = v;
                if (c.avatar && v.indexOf("/avatars/" + id + "/") !== -1) {
                    next = attr === "style" ? v.replace(/url\((["']?)[^)"']*\/avatars\/\d+\/[^)"']*\1\)/g, 'url("' + c.avatar + '")') : c.avatar;
                } else if (c.banner && c.simulateNitro && v.indexOf("/banners/" + id + "/") !== -1) {
                    next = attr === "style" ? v.replace(/url\((["']?)[^)"']*\/banners\/\d+\/[^)"']*\1\)/g, 'url("' + c.banner + '")') : c.banner;
                }
                if (next !== v) el.setAttribute(attr, next);
            }

            function sweep(root) {
                if (!state.selfId || root.nodeType !== 1) return;
                [state.selfId].concat(Array.from(remote.keys())).forEach(id => {
                    const c = cfgFor(id);
                    if (!c || (!c.avatar && !c.banner)) return;
                    const sel = '[src*="/avatars/' + id + '/"],[src*="/banners/' + id + '/"],[href*="/avatars/' + id + '/"],[style*="/banners/' + id + '/"],[style*="/avatars/' + id + '/"],[srcset*="/avatars/' + id + '/"]';
                    const nodes = [root].concat(Array.from(root.querySelectorAll(sel)));
                    nodes.forEach(el => {
                        if (el.nodeType !== 1) return;
                        ["src", "href", "style"].forEach(a => { if (el.hasAttribute(a)) swapAttr(el, a, c, id); });
                        if (el.hasAttribute("srcset") && c.avatar && el.getAttribute("srcset").indexOf("/avatars/" + id + "/") !== -1) el.removeAttribute("srcset");
                    });
                });
            }

            function startObserver() {
                if (state.observer || typeof MutationObserver !== "function" || !document.body) return;
                state.observer = new MutationObserver(records => {
                    for (const r of records) {
                        if (r.type === "attributes") sweep(r.target);
                        else r.addedNodes.forEach(n => { if (n.nodeType === 1) sweep(n); });
                    }
                });
                state.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "href", "style", "srcset"] });
                sweep(document.body);
            }

            // ---- Fake Nitro, saving: with Simulate Nitro on, Discord's own profile editor lets you set Nitro
            // things, but its servers refuse them and the editor snaps back. The Nitro parts of the save
            // are kept here instead; the rest still goes to Discord, so Discord gets a real response.
            //
            // This is done on the outgoing network request itself, because Discord's editor doesn't
            // always go through the same helper; every save ends up there.
            const SAVE_PATHS = [/^\/users\/@me$/, /^\/users\/@me\/profile$/];
            const NITRO_KEYS = [
                "banner", "accent_color", "theme_colors",
                "avatar_decoration_id", "avatar_decoration_sku_id",
                "profile_effect_id", "profile_effect_sku_id",
                "profile_frame_id", "profile_frame_sku_id",
                "display_name_font_id", "display_name_effect_id", "display_name_colors",
                "collectibles"
            ];

            function hasRealNitro() {
                const users = ctx.findStore("UserStore");
                const real = users && state.origGetUser ? state.origGetUser.call(users, state.selfId) : null;
                return !!(real && real.premiumType > 0);
            }

            function toHex(n) {
                return typeof n === "number" ? "#" + (n >>> 0).toString(16).padStart(6, "0").slice(-6).toUpperCase() : "";
            }

            // Shop item for a SKU, shaped the way Discord's records name things (camelCase).
            function shopItem(sku) {
                const raw = catalog.items.get(String(sku));
                if (!raw) return null;
                const out = {};
                Object.keys(raw).forEach(k => { out[k.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase())] = raw[k]; });
                out.skuId = String(raw.sku_id);
                return out;
            }

            // Takes a parsed request body; returns { body, kept } with the Nitro parts removed, or null.
            function interceptBody(path, input) {
                if (!SAVE_PATHS.some(re => re.test(path)) || !input || typeof input !== "object") return null;
                const c = cfg();
                if (!c.simulateNitro || hasRealNitro()) return null;

                const body = Object.assign({}, input);
                const next = Object.assign({}, c);
                const kept = [];
                const has = key => Object.prototype.hasOwnProperty.call(body, key);
                const take = key => { const v = body[key]; delete body[key]; kept.push(key); return v; };

                NITRO_KEYS.forEach(key => {
                    if (!has(key)) return;
                    const v = take(key);
                    if (key === "banner") next.banner = typeof v === "string" ? v : "";
                    if (key === "accent_color" && !Object.prototype.hasOwnProperty.call(input, "theme_colors")) { next.color1 = toHex(v); next.color2 = ""; }
                    if (key === "theme_colors") { next.color1 = Array.isArray(v) ? toHex(v[0]) : ""; next.color2 = Array.isArray(v) ? toHex(v[1]) : ""; }
                    if (key === "profile_effect_id" || key === "profile_effect_sku_id") {
                        if (!v) next.profileEffectId = null;
                        else {
                            const byId = Array.from(catalog.effects.values()).find(fx => fx.id === String(v));
                            next.profileEffectId = byId ? byId.skuId : String(v);
                        }
                    }
                    if (key === "profile_frame_id" || key === "profile_frame_sku_id") next.frameSku = v ? String(v) : null;
                    if (key === "avatar_decoration_sku_id") {
                        if (!v) next.decoration = null;
                        else {
                            const known = (decorationsCache || []).find(d => d.skuId === String(v));
                            if (known) next.decoration = { asset: known.asset, skuId: known.skuId };
                            else {
                                loadDecorations(ctx).then(list => {
                                    const d = list.find(x => x.skuId === String(v));
                                    if (!d) return ctx.log("couldn't find decoration " + v + " in the Shop catalog");
                                    ctx.settings.set("profile", Object.assign({}, cfg(), { decoration: { asset: d.asset, skuId: d.skuId } }));
                                    refresh();
                                }).catch(() => {});
                            }
                        }
                    }
                    if (key === "display_name_font_id" || key === "display_name_effect_id" || key === "display_name_colors") {
                        const st = Object.assign({}, next.displayNameStyles || {});
                        if (key === "display_name_font_id") st.fontId = v;
                        if (key === "display_name_effect_id") st.effectId = v;
                        if (key === "display_name_colors") st.colors = v;
                        next.displayNameStyles = st.fontId == null && st.effectId == null && (!st.colors || !st.colors.length) ? null : st;
                    }
                    if (key === "collectibles" && v && typeof v === "object") {
                        if (Object.prototype.hasOwnProperty.call(v, "nameplate")) {
                            next.nameplateSku = v.nameplate && v.nameplate.sku_id ? String(v.nameplate.sku_id) : null;
                        }
                        // Any other collectible in there (not Nitro-gated) goes on to Discord.
                        const rest = Object.assign({}, v);
                        delete rest.nameplate;
                        if (Object.keys(rest).length) body.collectibles = rest;
                    }
                });
                // Animated avatars are Nitro-only; keep a GIF upload here and send the rest on.
                if (typeof body.avatar === "string" && /^data:image\/gif/i.test(body.avatar)) {
                    next.avatar = body.avatar;
                    delete body.avatar;
                    kept.push("avatar (animated)");
                }
                ctx.log("profile save fields: " + Object.keys(input).join(", ") + (kept.length ? " (kept on this client: " + kept.join(", ") + ")" : ""));
                if (!kept.length) return null;
                ctx.settings.set("profile", next);
                refresh();
                return { body, kept };
            }
            state.interceptBody = interceptBody;

            // Uses iDiscord's shared network rules (hooked on fetch and XMLHttpRequest before Discord loads).
            function installNetwork() {
                ctx.api.network.add("custom-profile-saves", req => {
                    // Method and path only (never contents) of profile/Shop requests, to find endpoints
                    // that still need handling.
                    if (req.method !== "GET" && /^\/users\/@me|collectible|\/store\/|entitlement/.test(req.path || "")) {
                        ctx.log("request: " + req.method + " " + req.path.replace(/\d{15,}/g, "{id}"));
                    }
                    if (req.method !== "PATCH" || !req.body) return;
                    const out = interceptBody(req.path, req.body);
                    return out ? { body: out.body } : undefined;
                });
                state.restore.push(() => ctx.api.network.remove("custom-profile-saves"));
            }

            // ---- "Unlock all": Discord's decoration/effect pickers treat an item as yours when
            // CollectiblesPurchaseStore has a purchase for it. Answer for every Shop item, using the
            // product record from CollectiblesCategoryStore (so the picker gets the real data).
            const fakePurchases = new Map();
            function fakePurchase(sku) {
                if (!catalog.productSkus.has(String(sku))) return undefined;
                if (fakePurchases.has(sku)) return fakePurchases.get(sku);
                const products = ctx.findStore("CollectiblesCategoryStore");
                const product = products && products.getProduct ? products.getProduct(sku) : null;
                if (!product) return undefined; // not loaded yet; Discord loads it when the picker opens
                const purchase = Object.create(product);
                Object.defineProperty(purchase, "purchasedAt", { value: new Date(), enumerable: true });
                Object.defineProperty(purchase, "purchaseType", { value: 1, enumerable: true });
                Object.defineProperty(purchase, "idiscordUnlocked", { value: true });
                fakePurchases.set(sku, purchase);
                return purchase;
            }

            function installUnlockAll() {
                const purchases = ctx.findStore("CollectiblesPurchaseStore");
                if (!purchases) return false;
                const origOne = purchases.getPurchase, origAll = purchases.getPurchases;
                if (typeof origOne === "function") {
                    purchases.getPurchase = function (sku) {
                        const real = origOne.apply(this, arguments);
                        if (real) return real;
                        try { return fakePurchase(sku); } catch (_) { return real; }
                    };
                }
                if (typeof origAll === "function") {
                    let last = null, lastKey = "";
                    purchases.getPurchases = function () {
                        const real = origAll.apply(this, arguments);
                        try {
                            const isMap = real instanceof Map;
                            const key = catalog.productSkus.size + ":" + fakePurchases.size + ":" + (isMap ? real.size : Object.keys(real || {}).length);
                            if (last && key === lastKey && last.real === real) return last.value; // same object until something changes
                            const merged = isMap ? new Map(real) : Object.assign({}, real || {});
                            catalog.productSkus.forEach(sku => {
                                const has = isMap ? merged.has(sku) : Object.prototype.hasOwnProperty.call(merged, sku);
                                if (has) return;
                                const fake = fakePurchase(sku);
                                if (!fake) return;
                                if (isMap) merged.set(sku, fake); else merged[sku] = fake;
                            });
                            last = { real, value: merged };
                            lastKey = catalog.productSkus.size + ":" + fakePurchases.size + ":" + (isMap ? real.size : Object.keys(real || {}).length);
                            return merged;
                        } catch (_) {
                            return real;
                        }
                    };
                }
                state.restore.push(() => { purchases.getPurchase = origOne; purchases.getPurchases = origAll; });
                state.purchases = purchases;
                // Once the catalog arrives, tell the pickers to look again.
                loadCatalog(ctx).then(() => { try { purchases.emitChange(); } catch (_) {} }, () => {});
                return true;
            }

            // Discord's own developer override for Nitro type and account creation date. Answering
            // through it reaches the places that check it instead of the user record.
            function installOverrideStore() {
                const ov = ctx.findStore("OverridePremiumTypeStore");
                if (!ov) return false;
                const orig = { has: ov.hasPremiumTypeOverride, get: ov.getPremiumTypeOverride, created: ov.getCreatedAtOverride };
                if (typeof orig.has === "function") ov.hasPremiumTypeOverride = function () { return (cfg().simulateNitro && !hasRealNitro()) || orig.has.apply(this, arguments); };
                if (typeof orig.get === "function") ov.getPremiumTypeOverride = function () { return cfg().simulateNitro && !hasRealNitro() ? 2 : orig.get.apply(this, arguments); };
                if (typeof orig.created === "function") ov.getCreatedAtOverride = function () {
                    const c = cfg();
                    if (c.createdAt) { const d = new Date(c.createdAt + "T12:00:00"); if (!isNaN(d)) return d; }
                    return orig.created.apply(this, arguments);
                };
                state.restore.push(() => { ov.hasPremiumTypeOverride = orig.has; ov.getPremiumTypeOverride = orig.get; ov.getCreatedAtOverride = orig.created; });
                state.overrides = ov;
                return true;
            }

            // ---- Install once Discord's stores exist (they load a little after iDiscord starts)
            function install() {
                const users = ctx.findStore("UserStore");
                const profiles = ctx.findStore("UserProfileStore");
                const auth = ctx.findStore("AuthenticationStore");
                if (!users || !profiles || !auth || !auth.getId || !auth.getId()) return false;
                state.selfId = auth.getId();
                // Your account, plus anyone whose profile is shared with you (iCord Profiles).
                const isOurUser = u => u && isOurs(u.id);
                const isOurProfile = p => p && isOurs(p.userId);
                state.origGetUser = wrap(users, "getUser", isOurUser, u => layered(u, () => userOverrides(u)));
                wrap(users, "getCurrentUser", isOurUser, u => layered(u, () => userOverrides(u)));
                wrap(profiles, "getUserProfile", isOurProfile, p => layered(p, () => profileOverrides(p)));
                state.users = users;
                state.profiles = profiles;
                if (!installUnlockAll()) ctx.log("couldn't find CollectiblesPurchaseStore; Discord's own pickers won't show everything unlocked");
                if (!installOverrideStore()) ctx.log("couldn't find OverridePremiumTypeStore");
                // Also list them in Discord's badge browser (the profile row already gets them above).
                ctx.api.badges.add("custom-profile", browserBadges, { where: "directory" });
                startObserver();
                refresh();
                ctx.log("installed for your account");
                return true;
            }

            function refresh() {
                state.gen++;
                state.cache = new WeakMap(); // new copies, so Discord sees a change and re-renders
                try { state.users && state.users.emitChange && state.users.emitChange(); } catch (_) {}
                try { state.profiles && state.profiles.emitChange && state.profiles.emitChange(); } catch (_) {}
                try { state.overrides && state.overrides.emitChange && state.overrides.emitChange(); } catch (_) {}
                if (typeof document !== "undefined" && document.body) sweep(document.body);
            }
            state.refresh = refresh;

            installNetwork();

            if (!install()) {
                let tries = 0;
                state.timer = setInterval(() => {
                    if (install() || ++tries > 120) { clearInterval(state.timer); state.timer = null; }
                }, 1000);
            }
        },

        stop(ctx) {
            const state = this._state;
            if (!state) return;
            if (state.timer) clearInterval(state.timer);
            if (state.observer) state.observer.disconnect();
            ctx.api.badges.remove("custom-profile");
            state.restore.reverse().forEach(fn => fn());
            state.restore = [];
            state.cache = new WeakMap();
            try { state.users && state.users.emitChange && state.users.emitChange(); } catch (_) {}
            try { state.profiles && state.profiles.emitChange && state.profiles.emitChange(); } catch (_) {}
            try { state.purchases && state.purchases.emitChange && state.purchases.emitChange(); } catch (_) {}
            try { state.overrides && state.overrides.emitChange && state.overrides.emitChange(); } catch (_) {}
            this._state = null;
        }
    });

    const plugin = iDiscord.plugins.get("CustomProfile");

    // For iCord Profiles: show other people's shared profiles. Each value is Custom Profile settings
    // (the same shape as yours). Only applied while Custom Profile is on.
    function remoteChanged() {
        const st = plugin._state;
        if (st && st.refresh) st.refresh();
    }
    plugin.shared = {
        set(id, settings) { if (!id) return; remote.set(String(id), Object.assign({}, settings || {}, { email: "", phone: "" })); remoteChanged(); },
        setAll(entries) { remote.clear(); (entries || []).forEach(([id, settings]) => remote.set(String(id), Object.assign({}, settings || {}, { email: "", phone: "" }))); remoteChanged(); },
        delete(id) { if (remote.delete(String(id))) remoteChanged(); },
        clear() { if (remote.size) { remote.clear(); remoteChanged(); } },
        has: id => remote.has(String(id)),
        ids: () => Array.from(remote.keys())
    };

    // ------------------------------------------------------------------------------------------
    // Avatar decorations: read from Discord's shop catalog through Discord's own request client.
    // ------------------------------------------------------------------------------------------
    let decorationsCache = null;
    // Every decoration and profile effect product in the Shop, by product SKU (for "unlock all").
    const catalog = { productSkus: new Set(), effects: new Map(), items: new Map() };
    let catalogPromise = null;

    function loadCatalog(ctx) {
        if (catalogPromise) return catalogPromise;
        const rest = ctx.findModule(e => typeof e.getAPIBaseURL === "function" && typeof e.get === "function");
        if (!rest) return Promise.reject(new Error("Couldn't reach Discord's shop from here."));
        const found = new Map();
        // Shop JSON: categories -> products { sku_id, items: [{ type, sku_id, asset, label }] }
        // item type 0 = avatar decoration, 1 = profile effect.
        function walk(node, label, productSku) {
            if (!node || typeof node !== "object") return;
            if (Array.isArray(node)) return node.forEach(n => walk(n, label, productSku));
            const name = typeof node.name === "string" ? node.name : label;
            const isProduct = Array.isArray(node.items) && node.sku_id;
            const parentSku = isProduct ? String(node.sku_id) : productSku;
            if (node.type === 0 && typeof node.asset === "string" && node.sku_id) {
                if (!found.has(node.asset)) found.set(node.asset, { asset: node.asset, skuId: String(node.sku_id), label: node.label || name || "Decoration" });
                catalog.productSkus.add(parentSku || String(node.sku_id));
            }
            if (node.type === 1 && node.sku_id) {
                catalog.effects.set(String(node.sku_id), { skuId: String(node.sku_id), id: node.id != null ? String(node.id) : String(node.sku_id), label: node.label || name || "Profile effect" });
                catalog.productSkus.add(parentSku || String(node.sku_id));
            }
            // Every other collectible item (nameplates, profile frames, ...): unlock it and remember it.
            if (typeof node.type === "number" && node.sku_id && productSku != null) {
                catalog.items.set(String(node.sku_id), node);
                catalog.productSkus.add(productSku);
            }
            for (const k in node) if (node[k] && typeof node[k] === "object") walk(node[k], name, parentSku);
        }
        const tryUrl = url => Promise.resolve(rest.get({ url, query: { include_unpublished: false, include_bundles: true } })).then(r => r && r.body);
        catalogPromise = tryUrl("/collectibles-categories/v2").catch(() => tryUrl("/collectibles-categories")).then(body => {
            walk(body);
            decorationsCache = Array.from(found.values());
            return decorationsCache;
        });
        catalogPromise.catch(() => { catalogPromise = null; });
        return catalogPromise;
    }

    function loadDecorations(ctx) {
        return decorationsCache ? Promise.resolve(decorationsCache) : loadCatalog(ctx);
    }

    // ------------------------------------------------------------------------------------------
    // The editor window
    // ------------------------------------------------------------------------------------------
    iDiscord.setStyle("custom-profile", [
        ".icp{display:flex;flex-direction:column;min-height:0;max-height:calc(100vh - 64px);color:var(--text-default,#dbdee1)}",
        ".icp-head{display:flex;align-items:center;gap:12px;padding:18px 20px 14px}",
        ".icp-title{flex:1;display:flex;align-items:center;gap:10px;font-size:17px;font-weight:700;color:var(--header-primary,#f2f3f5)}",
        ".icp-account{display:flex;align-items:center;gap:8px;height:38px;padding:0 12px 0 6px;border-radius:10px;max-width:200px;",
        "background:rgba(0,0,0,.22);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);font-size:14px;color:var(--header-primary,#f2f3f5)}",
        ".icp-account img{width:26px;height:26px;border-radius:50%;object-fit:cover}",
        ".icp-account span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
        ".icp-close{width:32px;height:32px;display:grid;place-items:center;border:0;border-radius:8px;background:none;cursor:pointer;color:var(--interactive-normal,#b5bac1)}",
        ".icp-close:hover{background:rgba(255,255,255,.08);color:var(--interactive-hover,#f2f3f5)}",
        ".icp-body{flex:1;min-height:0;overflow-y:auto;padding:2px 20px 16px}",
        ".icp-label{margin:16px 0 7px;font-size:12px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;color:var(--header-secondary,#b5bac1)}",
        ".icp-label:first-child{margin-top:4px}",
        ".icp-input{width:100%;box-sizing:border-box;height:40px;padding:0 12px;border:0;outline:0;border-radius:10px;font:inherit;font-size:14px;",
        "color:var(--header-primary,#f2f3f5);background:rgba(0,0,0,.22);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);transition:box-shadow .15s;color-scheme:dark}",
        ".icp-input::placeholder{color:var(--text-muted,#949ba4)}",
        ".icp-input:focus{box-shadow:inset 0 0 0 1px rgba(255,255,255,.07),0 0 0 2px var(--idc-accent,#0a84ff)}",
        "textarea.icp-input{height:auto;min-height:40px;padding:10px 12px;resize:vertical;line-height:1.4}",
        ".icp-row{display:flex;align-items:center;gap:8px}",
        ".icp-row .icp-input{flex:1;min-width:0}",
        ".icp-icon-btn{flex-shrink:0;width:44px;height:40px;display:grid;place-items:center;border:0;border-radius:10px;cursor:pointer;",
        "color:var(--header-primary,#f2f3f5);background:rgba(255,255,255,.08);transition:background .15s}",
        ".icp-icon-btn:hover{background:rgba(255,255,255,.13)}",
        ".icp-icon-btn:disabled{opacity:.5;cursor:default}",
        ".icp-x{flex-shrink:0;width:28px;height:28px;display:grid;place-items:center;border:0;border-radius:7px;background:none;cursor:pointer;color:var(--interactive-normal,#b5bac1)}",
        ".icp-x:hover{background:rgba(255,255,255,.08);color:var(--interactive-hover,#f2f3f5)}",
        ".icp-thumb{flex-shrink:0;width:36px;height:36px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 1px rgba(255,255,255,.1)}",
        ".icp-thumb-wide{border-radius:8px;width:64px}",
        ".icp-card{display:flex;align-items:center;gap:12px;margin-top:16px;padding:12px 14px;border-radius:12px;",
        "background:rgba(255,255,255,.04);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07)}",
        ".icp-card-text{flex:1;min-width:0}",
        ".icp-card-title{font-size:15px;font-weight:600;color:var(--header-primary,#f2f3f5)}",
        ".icp-card-sub{margin-top:2px;font-size:12px;color:var(--text-muted,#949ba4)}",
        ".icp-dim{opacity:.45;pointer-events:none}",
        ".icp-color{display:flex;align-items:center;gap:10px;margin-bottom:8px}",
        ".icp-color-label{width:56px;flex-shrink:0;font-size:12px;color:var(--text-muted,#949ba4)}",
        ".icp-swatch{position:relative;flex-shrink:0;width:40px;height:40px;border-radius:10px;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12);cursor:pointer}",
        ".icp-swatch input{position:absolute;inset:-8px;width:calc(100% + 16px);height:calc(100% + 16px);border:0;padding:0;cursor:pointer;opacity:0}",
        ".icp-swatch div{position:absolute;inset:6px;border-radius:6px}",
        ".icp-chips{display:flex;flex-wrap:wrap;gap:7px}",
        ".icp-chip{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 12px 0 9px;border:0;border-radius:16px;cursor:pointer;font:inherit;font-size:13px;font-weight:500;",
        "color:var(--interactive-normal,#b5bac1);background:rgba(255,255,255,.05);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08);transition:background .15s,color .15s,box-shadow .15s}",
        ".icp-chip:hover{background:rgba(255,255,255,.09);color:var(--interactive-hover,#f2f3f5)}",
        ".icp-chip[aria-pressed=true]{color:var(--header-primary,#f2f3f5);background:rgba(10,132,255,.16);box-shadow:inset 0 0 0 1.5px var(--idc-accent,#0a84ff)}",
        ".icp-chip img{width:18px;height:18px;object-fit:contain}",
        ".icp-chip-text{padding-left:3px}",
        ".icp-decos{display:grid;grid-template-columns:repeat(auto-fill,minmax(58px,1fr));gap:8px}",
        ".icp-deco{aspect-ratio:1;display:grid;place-items:center;padding:0;border:0;border-radius:12px;cursor:pointer;font:inherit;font-size:13px;font-weight:600;",
        "color:var(--header-primary,#f2f3f5);background:rgba(255,255,255,.05);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08);transition:background .15s,box-shadow .15s}",
        ".icp-deco:hover{background:rgba(255,255,255,.09)}",
        ".icp-deco[aria-pressed=true]{background:rgba(10,132,255,.16);box-shadow:inset 0 0 0 2px var(--idc-accent,#0a84ff)}",
        ".icp-deco-none{border-radius:50%}",
        ".icp-deco img{width:88%;height:88%;object-fit:contain}",
        ".icp-hint{margin-top:6px;font-size:12px;color:var(--text-muted,#949ba4)}",
        ".icp-error{margin-top:6px;font-size:12px;color:var(--text-feedback-critical,#f23f43)}",
        ".icp-foot{display:flex;align-items:center;gap:10px;padding:14px 20px 18px;border-top:1px solid rgba(255,255,255,.06)}",
        ".icp-foot-note{flex:1;text-align:right;font-size:12px;color:var(--text-muted,#949ba4)}",
        ".icp-btn{display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 18px;border:0;border-radius:10px;cursor:pointer;font:inherit;font-size:14px;font-weight:600;transition:filter .15s,background .15s}",
        ".icp-btn-primary{color:#fff;background:var(--idc-accent,#0a84ff)}",
        ".icp-btn-primary:hover{filter:brightness(1.1)}",
        ".icp-btn-danger{color:var(--text-feedback-critical,#f23f43);background:rgba(242,63,67,.1);box-shadow:inset 0 0 0 1px rgba(242,63,67,.3)}",
        ".icp-btn-danger:hover{background:rgba(242,63,67,.16)}",
        ".icp-btn-plain{color:var(--header-primary,#f2f3f5);background:rgba(255,255,255,.08)}",
        ".icp-btn-plain:hover{background:rgba(255,255,255,.13)}"
    ].join(""));

    function Editor({ ctx, onClose }) {
        const R = ctx.getReact();
        const h = R.createElement;
        const saved = () => Object.assign({}, EMPTY, ctx.settings.get("profile") || {});
        const [draft, setDraft] = R.useState(saved);
        const [imgText, setImgText] = R.useState({ avatar: "", banner: "" });
        const [errors, setErrors] = R.useState({});
        const [busy, setBusy] = R.useState({});
        const [decos, setDecos] = R.useState({ list: null, error: null });
        const fileRefs = { avatar: R.useRef(null), banner: R.useRef(null) };

        // Your real account, for the header chip.
        const users = ctx.findStore("UserStore");
        const me = users && users.getCurrentUser ? users.getCurrentUser() : null;
        let myAvatar = null;
        try { myAvatar = me && me.getAvatarURL ? me.getAvatarURL(undefined, 64) : null; } catch (_) {}

        R.useEffect(() => {
            loadDecorations(ctx).then(list => setDecos({ list, error: null }), err => setDecos({ list: [], error: err.message }));
        }, []);

        const set = patch => setDraft(d => Object.assign({}, d, patch));
        const toggleIn = (key, id) => setDraft(d => Object.assign({}, d, { [key]: d[key].includes(id) ? d[key].filter(x => x !== id) : d[key].concat([id]) }));

        function loadImage(which, promise) {
            setBusy(b => Object.assign({}, b, { [which]: true }));
            setErrors(e => Object.assign({}, e, { [which]: null }));
            const size = which === "avatar" ? [256, 256, "png"] : [960, 384, "jpeg"];
            promise
                .then(url => normalizeImage(url, size[0], size[1], size[2]))
                .then(data => { set({ [which]: data }); setImgText(t => Object.assign({}, t, { [which]: "" })); })
                .catch(err => setErrors(e => Object.assign({}, e, { [which]: (err && err.message) || "Couldn't load that image." })))
                .finally(() => setBusy(b => Object.assign({}, b, { [which]: false })));
        }

        function fromText(which) {
            const text = imgText[which].trim();
            if (!text) return;
            if (/^data:image\//i.test(text)) return loadImage(which, Promise.resolve(text));
            if (!/^https?:\/\//i.test(text)) return setErrors(e => Object.assign({}, e, { [which]: "Paste an image link that starts with https://" }));
            loadImage(which, ctx.fetchImage(text));
        }

        function save() {
            const next = {};
            if (draft.color1 && hexToInt(draft.color1) == null) next.color1 = "Use a hex color like #1e1f22.";
            if (draft.color2 && hexToInt(draft.color2) == null) next.color2 = "Use a hex color like #1e1f22.";
            setErrors(next);
            if (Object.keys(next).length) return;
            ctx.settings.set("profile", draft);
            const st = plugin._state;
            if (st && st.refresh) st.refresh();
            onClose();
        }

        const svg = (d, size, extra) => h("svg", Object.assign({ width: size || 16, height: size || 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }, extra || {}),
            [].concat(d).map((p, i) => h("path", { key: i, d: p })));
        const pencil = svg(["M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z", "M13.5 6.5l4 4"], 18);
        const folder = svg("M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", 17, { fill: "currentColor", stroke: "none" });
        const xIcon = svg("M6 6l12 12M18 6L6 18", 14);
        const disk = svg(["M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z", "M8 3v5h7V3", "M8 21v-6h8v6"], 16);
        const trash = svg(["M4 7h16", "M10 11v6M14 11v6", "M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12", "M9 7V4h6v3"], 16);

        const label = text => h("div", { className: "icp-label" }, text);
        const textField = (key, placeholder, extra) => h("input", Object.assign({
            className: "icp-input", placeholder, value: draft[key], "aria-label": placeholder,
            onChange: ev => set({ [key]: ev.target.value })
        }, extra || {}));

        function imageField(which, wide) {
            return [
                h("div", { key: "row", className: "icp-row" },
                    h("input", {
                        className: "icp-input", placeholder: "Image URL...", "aria-label": (which === "avatar" ? "Profile picture" : "Banner") + " image URL",
                        value: imgText[which],
                        onChange: ev => setImgText(t => Object.assign({}, t, { [which]: ev.target.value })),
                        onKeyDown: ev => { if (ev.key === "Enter") { ev.preventDefault(); fromText(which); } },
                        onBlur: () => fromText(which)
                    }),
                    h("button", {
                        type: "button", className: "icp-icon-btn", disabled: !!busy[which], title: "Import an image", "aria-label": "Import an image",
                        onClick: () => fileRefs[which].current && fileRefs[which].current.click()
                    }, folder),
                    draft[which] ? h("img", { className: "icp-thumb" + (wide ? " icp-thumb-wide" : ""), src: draft[which], alt: "" }) : null,
                    draft[which] ? h("button", { type: "button", className: "icp-x", "aria-label": "Remove image", onClick: () => set({ [which]: "" }) }, xIcon) : null,
                    h("input", {
                        ref: fileRefs[which], type: "file", accept: "image/*", style: { display: "none" },
                        onChange: ev => { const f = ev.target.files && ev.target.files[0]; ev.target.value = ""; if (f) loadImage(which, readFile(f)); }
                    })
                ),
                busy[which] ? h("div", { key: "busy", className: "icp-hint" }, "Loading image...") : null,
                errors[which] ? h("div", { key: "err", className: "icp-error", role: "alert" }, errors[which]) : null
            ];
        }

        function colorField(key, name) {
            const valid = hexToInt(draft[key]) != null;
            return h("div", { key, className: "icp-color" },
                h("div", { className: "icp-color-label" }, name),
                h("label", { className: "icp-swatch", title: "Pick a color" },
                    h("div", { style: { background: valid ? "#" + draft[key].replace("#", "") : "transparent" } }),
                    h("input", { type: "color", value: valid ? "#" + draft[key].replace("#", "").toLowerCase() : "#000000", "aria-label": name + " picker", onChange: ev => set({ [key]: ev.target.value.toUpperCase() }) })),
                h("input", { className: "icp-input", placeholder: "#000000", value: draft[key], "aria-label": name, onChange: ev => set({ [key]: ev.target.value }) }),
                h("button", { type: "button", className: "icp-x", "aria-label": "Clear " + name, onClick: () => set({ [key]: "" }) }, xIcon),
                errors[key] ? h("div", { className: "icp-error" }, errors[key]) : null
            );
        }

        const chip = (item, pressed, onClick) => h("button", { key: item.id, type: "button", className: "icp-chip", "aria-pressed": pressed, onClick },
            item.icon ? h("img", { src: iconUrl(item.icon), alt: "" }) : null, h("span", { className: item.icon ? "" : "icp-chip-text" }, item.label));
        const none = (pressed, onClick) => h("button", { key: "none", type: "button", className: "icp-chip", "aria-pressed": pressed, onClick }, h("span", { className: "icp-chip-text" }, "None"));

        const nitroOnly = draft.simulateNitro ? null : "icp-dim";

        const body = h("div", { className: "icp-body" },
            label("Username"), textField("username", me ? me.username : "username"),
            h("div", { className: "icp-hint" }, "Everything here is shown only to you. Turn Custom Profile off before editing your real account details in Discord's settings."),
            label("Display name"), textField("displayName", "Display name"),
            label("Profile picture"), imageField("avatar"),

            h("div", { className: "icp-card" },
                h("div", { className: "icp-card-text" },
                    h("div", { className: "icp-card-title" }, "Simulate Nitro"),
                    h("div", { className: "icp-card-sub" }, "Enables banner and profile color")),
                h("div", {
                    className: "idc-switch", role: "switch", tabIndex: 0, "aria-checked": draft.simulateNitro, "aria-label": "Simulate Nitro",
                    "data-on": draft.simulateNitro ? "true" : "false",
                    onClick: () => set({ simulateNitro: !draft.simulateNitro }),
                    onKeyDown: ev => { if (ev.key === " " || ev.key === "Enter") { ev.preventDefault(); set({ simulateNitro: !draft.simulateNitro }); } }
                }, h("div", { className: "idc-switch-knob" },
                    h("svg", { width: 12, height: 12, viewBox: "0 0 12 12", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" },
                        draft.simulateNitro ? h("path", { d: "M2.6 6.3l2.2 2.2 4.6-4.9" }) : h("path", { d: "M3.4 3.4l5.2 5.2M8.6 3.4l-5.2 5.2" }))))),

            h("div", { className: nitroOnly }, label("Banner"), imageField("banner", true)),
            label("Bio"), h("textarea", { className: "icp-input", rows: 2, placeholder: "My description...", "aria-label": "Bio", value: draft.bio, maxLength: 190, onChange: ev => set({ bio: ev.target.value }) }),
            label("Pronouns"), textField("pronouns", "he/him", { maxLength: 40 }),
            h("div", { className: nitroOnly },
                label("Profile color (Nitro — gradient possible)"),
                colorField("color1", "Color 1"),
                colorField("color2", "Color 2")),
            label("Account creation date"), textField("createdAt", "", { type: "date", "aria-label": "Account creation date" }),
            label("Email address (local display)"), textField("email", "example@mail.com", { type: "email" }),
            label("Phone (local display)"), textField("phone", "+1 555 000 0000", { type: "tel" }),

            label("Badges"),
            h("div", { className: "icp-chips" }, BADGES.map(b => chip(b, draft.badges.includes(b.id), () => toggleIn("badges", b.id)))),
            label("Evolving Nitro badge"),
            h("div", { className: "icp-chips" }, none(!draft.nitroBadge, () => set({ nitroBadge: null })),
                NITRO.map(n => chip(n, draft.nitroBadge === n.id, () => set({ nitroBadge: n.id })))),
            label("Special badges"),
            h("div", { className: "icp-chips" }, SPECIAL.map(s => chip(s, draft.special.includes(s.id), () => toggleIn("special", s.id)))),
            label("Boost badge (server booster)"),
            h("div", { className: "icp-chips" }, none(!draft.boostBadge, () => set({ boostBadge: null })),
                BOOST.map(b => chip(b, draft.boostBadge === b.id, () => set({ boostBadge: b.id })))),

            label("Avatar decoration \u2014 all unlocked"),
            h("div", { className: "icp-hint", style: { marginTop: -2, marginBottom: 8 } },
                "Every decoration and profile effect in the Shop shows as yours, here and in Discord's own pickers. With Simulate Nitro on, saving a banner, profile colors, decoration or profile effect in Discord's own profile settings keeps it on this client."),
            h("div", { className: "icp-decos" },
                h("button", { type: "button", className: "icp-deco icp-deco-none", "aria-pressed": !draft.decoration, onClick: () => set({ decoration: null }) }, "None"),
                (decos.list || []).map(d => h("button", {
                    key: d.asset, type: "button", className: "icp-deco", title: d.label, "aria-label": d.label,
                    "aria-pressed": !!(draft.decoration && draft.decoration.asset === d.asset),
                    onClick: () => set({ decoration: { asset: d.asset, skuId: d.skuId } })
                }, h("img", { src: decorationUrl(d.asset), alt: "", loading: "lazy" })))),
            decos.list === null ? h("div", { className: "icp-hint" }, "Loading decorations from the Shop...") : null,
            decos.error ? h("div", { className: "icp-hint" }, decos.error) : null
        );

        return h("div", { className: "icp" },
            h("div", { className: "icp-head" },
                h("div", { className: "icp-title" }, pencil, "Custom Profile"),
                me ? h("div", { className: "icp-account", title: "Editing your profile" },
                    myAvatar ? h("img", { src: myAvatar, alt: "" }) : null,
                    h("span", null, me.globalName || me.username)) : null,
                h("button", { type: "button", className: "icp-close", "aria-label": "Close", onClick: onClose }, svg("M6 6l12 12M18 6L6 18", 20))),
            body,
            h("div", { className: "icp-foot" },
                h("button", { type: "button", className: "icp-btn icp-btn-primary", onClick: save }, disk, "Save"),
                h("button", { type: "button", className: "icp-btn icp-btn-danger", onClick: () => { setDraft(Object.assign({}, EMPTY)); setImgText({ avatar: "", banner: "" }); setErrors({}); } }, trash, "Reset"),
                h("button", { type: "button", className: "icp-btn icp-btn-plain", onClick: onClose }, "Cancel"),
                h("div", { className: "icp-foot-note" }, "Only you see this, on this client."))
        );
    }

    plugin.settingsWindow = Editor;
})();
