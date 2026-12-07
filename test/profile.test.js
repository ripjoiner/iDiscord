// Custom Profile: store wrapping (your account only), overrides, badges, restore on stop, editor.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

globalThis.window = globalThis;
// Network: what actually leaves the client (fetch and XMLHttpRequest)
const sent = [];
const realFetch = function (url, init) { sent.push({ url, body: init && init.body ? JSON.parse(init.body) : undefined, via: "fetch" }); return Promise.resolve({ ok: true }); };
globalThis.fetch = realFetch;
class FakeXHR { open(method, url) { this.m = method; this.u = url; } send(body) { sent.push({ url: this.u, body: body ? JSON.parse(body) : undefined, via: "xhr" }); } }
globalThis.XMLHttpRequest = FakeXHR;
const realXhrSend = FakeXHR.prototype.send;
const save = (url, body) => fetch("https://canary.discord.com/api/v9" + url, { method: "PATCH", body: JSON.stringify(body), headers: {} });
const logs = [];
let stored = {};
globalThis.iDiscordNative = { getSettings: () => stored, setSettings: o => { stored = o; return true; }, log: m => logs.push(m), getVersions: () => ({}), paths: {} };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
const fetchAfterRenderer = globalThis.fetch, xhrSendAfterRenderer = FakeXHR.prototype.send; // iDiscord's own network hook
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/plugins/custom-profile.js"), "utf8"));
const mod = window.iDiscord;

// ---- fake Discord records and stores
class User {
    #secret = "private-ok";
    constructor(id, username, avatar) { this.id = id; this.username = username; this.globalName = null; this.avatar = avatar; this.premiumType = 0; }
    getAvatarURL() { return "https://cdn.discordapp.com/avatars/" + this.id + "/" + this.avatar + ".webp"; }
    get tag() { return this.username; }
    readSecret() { return this.#secret; }   // a method using a private field
}
class Profile {
    constructor(userId) { this.userId = userId; this.bio = "real bio"; this.badges = [{ id: "real", description: "Real badge" }]; this.premiumType = 0; this.banner = null; this.themeColors = null; }
    getBadges() { return [...this.badges]; }
}
function store(name, methods) {
    const l = new Set(); let emits = 0;
    return Object.assign({ getName: () => name, addChangeListener: f => l.add(f), removeChangeListener: f => l.delete(f), emitChange() { emits++; l.forEach(f => f()); }, get emits() { return emits; } }, methods);
}
const me = new User("100", "realme", "abc"), other = new User("200", "friend", "def");
const myProfile = new Profile("100"), otherProfile = new Profile("200");
const UserStore = store("UserStore", { getUser: id => ({ 100: me, 200: other })[id], getCurrentUser: () => me });
const UserProfileStore = store("UserProfileStore", { getUserProfile: id => ({ 100: myProfile, 200: otherProfile })[id] });
const AuthenticationStore = store("AuthenticationStore", { getId: () => "100" });
// Discord's request client (used to read the Shop catalog)
const rest = {
    getAPIBaseURL: () => "https://discord.com/api/v9",
    patch() { throw new Error("saves are checked at the network level now"); },
    get: () => Promise.resolve({ body: { categories: [{ name: "Shop", products: [
        { name: "Cat Ears", sku_id: "777", items: [{ type: 0, asset: "a_cat", sku_id: "777", label: "Cat Ears" }] },
        { name: "Sparkles", sku_id: "888", items: [{ type: 1, id: "fx-888", sku_id: "888", label: "Sparkles" }] },
        { name: "Night Sky", sku_id: "901", items: [{ type: 2, sku_id: "901", asset: "nameplates/night", label: "Night Sky", palette: "violet" }] },
        { name: "Gold Frame", sku_id: "902", items: [{ type: 3, sku_id: "902", asset: "frames/gold", label: "Gold Frame" }] }
    ] }] } })
};
// What you really own / Shop products / Discord's dev override store
const realPurchase = Object.freeze({ skuId: "555", name: "Owned for real" });
const CollectiblesPurchaseStore = store("CollectiblesPurchaseStore", { getPurchase: sku => (sku === "555" ? realPurchase : undefined), getPurchases: (() => { const m = new Map([["555", realPurchase]]); return () => m; })() });
const products = { 777: Object.freeze({ skuId: "777", name: "Cat Ears", type: 0 }), 888: Object.freeze({ skuId: "888", name: "Sparkles", type: 1 }), 901: Object.freeze({ skuId: "901", name: "Night Sky", type: 2 }), 902: Object.freeze({ skuId: "902", name: "Gold Frame", type: 3 }) };
const CollectiblesCategoryStore = store("CollectiblesCategoryStore", { getProduct: sku => products[sku] });
const OverridePremiumTypeStore = store("OverridePremiumTypeStore", { hasPremiumTypeOverride: () => false, getPremiumTypeOverride: () => null, getCreatedAtOverride: () => null });
const origGetPurchases = CollectiblesPurchaseStore.getPurchases;
const fakeWreq = function () {};
fakeWreq.c = { 1: { exports: React }, 2: { exports: { a: UserStore, b: UserProfileStore, c: AuthenticationStore } }, 3: { exports: { Z: rest } },
    4: { exports: { a: CollectiblesPurchaseStore, b: CollectiblesCategoryStore, c: OverridePremiumTypeStore } } };
globalThis.webpackChunkdiscord_app = []; globalThis.webpackChunkdiscord_app.push = c => { if (c[2]) c[2](fakeWreq); return 0; };

const origGetUser = UserStore.getUser;
assert.strictEqual(mod.plugins.isEnabled("CustomProfile"), false, "off by default");

// ---- configure, then turn on
const AVATAR = "data:image/png;base64,AVATAR", BANNER = "data:image/jpeg;base64,BANNER";
function setProfile(p) { const all = Object.assign({}, stored.plugins); all.CustomProfile = Object.assign({}, all.CustomProfile, { profile: p }); mod.store.set("plugins", all); }
setProfile({
    username: "newname", displayName: "New Name", avatar: AVATAR, simulateNitro: true, banner: BANNER, bio: "custom bio", pronouns: "they/them",
    color1: "#112233", color2: "#445566", createdAt: "2016-05-23", email: "me@example.com", phone: "+1 555",
    badges: ["staff", "hypesquad_house_1", "early_supporter"], nitroBadge: "premium_tenure_72_month_v2", special: ["quest_completed", "legacy_username"], boostBadge: "guild_booster_lvl9",
    decoration: { asset: "a_deco", skuId: "999" }
});
mod.plugins.setEnabled("CustomProfile", true);
assert.ok(logs.some(l => l.includes("[CustomProfile] installed")), logs.join("\n"));

// ---- your user
const u = UserStore.getUser("100");
assert.notStrictEqual(u, me, "your user is a layered copy");
assert.strictEqual(u.username, "newname");
assert.strictEqual(u.globalName, "New Name");
assert.strictEqual(u.getAvatarURL(), AVATAR);
assert.strictEqual(u.avatar, "idiscord_avatar", "placeholder hash so CDN links can be swapped");
assert.strictEqual(u.premiumType, 2, "Nitro simulated");
assert.deepStrictEqual(u.avatarDecorationData, { asset: "a_deco", skuId: "999" });
assert.strictEqual(u.createdAt.getFullYear(), 2016);
assert.strictEqual(u.email, "me@example.com");
assert.strictEqual(u.tag, "newname", "getters see the overrides");
assert.strictEqual(u.readSecret(), "private-ok", "methods using private fields still work");
assert.ok(u instanceof User, "still looks like Discord's class");
assert.strictEqual(UserStore.getUser("100"), u, "same copy each call until something changes (no needless re-renders)");
assert.strictEqual(UserStore.getCurrentUser().username, "newname");
assert.strictEqual(me.username, "realme", "Discord's real record is untouched");

// ---- other people are never touched
assert.strictEqual(UserStore.getUser("200"), other);
assert.strictEqual(UserProfileStore.getUserProfile("200"), otherProfile);

// ---- your profile
const p = UserProfileStore.getUserProfile("100");
assert.strictEqual(p.bio, "custom bio");
assert.strictEqual(p.pronouns, "they/them");
assert.strictEqual(p.banner, "idiscord_banner");
assert.deepStrictEqual(p.themeColors, [0x112233, 0x445566]);
assert.strictEqual(p.premiumType, 2);
const badges = p.getBadges();
assert.deepStrictEqual(badges.map(b => b.id), ["staff", "hypesquad_house_1", "early_supporter", "premium_tenure_72_month_v2", "guild_booster_lvl9", "quest_completed", "legacy_username"], "badges in Discord's order");
assert.ok(badges[3].description.startsWith("Subscriber since "));
assert.ok(badges[4].description.startsWith("Server boosting since "));
assert.strictEqual(badges[6].description, "Originally known as realme", "old username badge uses your real username");
assert.strictEqual(badges[0].icon, "5e74e9b61934fc1f67c65515d1f7e60d");
assert.ok(p.premiumSince instanceof Date && p.premiumGuildSince instanceof Date);

// ---- badge browser ("Your badges"): Custom Profile's badges are listed there too, but only there
// (the profile row already has them, so they must not be added to it a second time)
const dirBadges = mod.api.badges.directoryFor("100");
assert.deepStrictEqual(dirBadges.map(b => b.badge_id), ["idiscord-profile-staff", "idiscord-profile-hypesquad_house_1", "idiscord-profile-early_supporter",
    "idiscord-profile-premium_tenure_72_month_v2", "idiscord-profile-guild_booster_lvl9", "idiscord-profile-quest_completed", "idiscord-profile-legacy_username"]);
assert.strictEqual(dirBadges[0].name, "Discord Staff");
assert.strictEqual(dirBadges[0].simple_icon_url, "https://cdn.discordapp.com/badge-icons/5e74e9b61934fc1f67c65515d1f7e60d.png");
assert.strictEqual(dirBadges[0].info_label, "Custom Profile");
assert.strictEqual(dirBadges[3].name, "Nitro Opal");
assert.ok(dirBadges[3].description.startsWith("Subscriber since") && dirBadges[3].obtained_at, "Nitro tier shows since-date and unlocked date");
assert.strictEqual(dirBadges[4].name, "Server Booster (24 Months)");
assert.strictEqual(dirBadges[6].description, "Originally known as realme");
assert.strictEqual(mod.api.badges.getDirectoryBadge("idiscord-profile-staff").name, "Discord Staff", "the browser can look each one up");
assert.deepStrictEqual(mod.api.badges.directoryFor("200"), [], "nobody else's browser");
assert.deepStrictEqual(mod.api.badges.list({ userId: "100", guildId: "" }), [], "not added to the profile row a second time");

// ---- Fake Nitro saving: Nitro-only fields are kept locally, the rest still goes to Discord.
// Checked on the real outgoing request (fetch and XMLHttpRequest), whatever helper Discord used.
sent.length = 0;
save("/users/@me/profile", { bio: "server bio", banner: "data:image/png;base64,NEWBANNER", theme_colors: [0x0000ff, 0xff0000], profile_effect_id: "fx1" });
assert.deepStrictEqual(sent[0].body, { bio: "server bio" }, "only the non-Nitro part is sent to Discord");
let saved = stored.plugins.CustomProfile.profile;
assert.strictEqual(saved.banner, "data:image/png;base64,NEWBANNER");
assert.strictEqual(saved.color1, "#0000FF");
assert.strictEqual(saved.color2, "#FF0000");
assert.ok(logs.some(l => l.includes("profile save fields: bio, banner, theme_colors, profile_effect_id (kept on this client: banner, theme_colors, profile_effect_id)")), logs.slice(-3).join("\n"));

// XMLHttpRequest path, animated avatar, decoration removal
sent.length = 0;
const x = new XMLHttpRequest();
x.open("PATCH", "/api/v9/users/@me?with=1");
x.send(JSON.stringify({ global_name: "Real Name", avatar: "data:image/gif;base64,ANIM", avatar_decoration_sku_id: null, avatar_decoration_id: null }));
assert.strictEqual(sent[0].via, "xhr");
assert.deepStrictEqual(sent[0].body, { global_name: "Real Name" });
saved = stored.plugins.CustomProfile.profile;
assert.strictEqual(saved.avatar, "data:image/gif;base64,ANIM");
assert.strictEqual(saved.decoration, null);

// equipping a decoration from Discord's own picker (looked up in the Shop catalog)
sent.length = 0;
save("/users/@me", { avatar_decoration_id: "777", avatar_decoration_sku_id: "777" });
assert.deepStrictEqual(sent[0].body, {});
(async () => {
    await new Promise(r => setTimeout(r, 20));
    assert.deepStrictEqual(stored.plugins.CustomProfile.profile.decoration, { asset: "a_cat", skuId: "777" }, "decoration equipped locally");
    console.log("  (decoration from Discord's picker applied)");
})().catch(e => { console.error(e); process.exit(1); });

// nameplate, profile frame, display name style (what you tried that snapped back)
(async () => {
    await new Promise(r => setTimeout(r, 10)); // Shop catalog loaded
    sent.length = 0;
    save("/users/@me", { collectibles: { nameplate: { sku_id: "901" } }, display_name_font_id: 3, display_name_effect_id: 2, display_name_colors: [0xff00ff] });
    save("/users/@me/profile", { profile_frame_sku_id: "902", pronouns: "they/them" });
    assert.deepStrictEqual(sent.map(r => r.body), [{}, { pronouns: "they/them" }]);
    const u = UserStore.getUser("100");
    assert.deepStrictEqual(u.collectibles.nameplate, { type: 2, skuId: "901", asset: "nameplates/night", label: "Night Sky", palette: "violet" }, "nameplate on your user");
    assert.deepStrictEqual(u.displayNameStyles, { fontId: 3, effectId: 2, colors: [0xff00ff] }, "display name style on your user");
    assert.strictEqual(UserProfileStore.getUserProfile("100").profileFrame.asset, "frames/gold", "frame on your profile");
    console.log("  (nameplate, frame and display name style kept)");
})().catch(e => { console.error(e); process.exit(1); });

// left alone: other endpoints, GET requests, non-Nitro fields only, multipart bodies
sent.length = 0;
save("/users/@me/settings", { theme: "dark" });
save("/users/@me/profile", { pronouns: "he/him" });
fetch("/api/v9/users/@me", { method: "GET" });
assert.deepStrictEqual(sent.map(x => x.body), [{ theme: "dark" }, { pronouns: "he/him" }, undefined]);

// left alone when you really have Nitro (Discord will accept it)
me.premiumType = 2;
sent.length = 0;
save("/users/@me/profile", { banner: "data:image/png;base64,REAL" });
assert.deepStrictEqual(sent[0].body, { banner: "data:image/png;base64,REAL" }, "real Nitro: saved to Discord as usual");
me.premiumType = 0;

// ---- "unlock all": Discord's pickers see every Shop decoration and effect as yours
(async () => {
    await new Promise(r => setTimeout(r, 30)); // catalog arrives
    const owned = CollectiblesPurchaseStore.getPurchases();
    assert.ok(owned instanceof Map);
    assert.deepStrictEqual(Array.from(owned.keys()).sort(), ["555", "777", "888", "901", "902"], "real purchases kept, every Shop item added (decorations, effects, nameplates, frames)");
    assert.strictEqual(owned.get("555"), realPurchase, "real purchases untouched");
    assert.strictEqual(owned.get("777").name, "Cat Ears", "unlocked item carries Discord's product data");
    assert.ok(owned.get("777").purchasedAt instanceof Date);
    assert.strictEqual(CollectiblesPurchaseStore.getPurchase("888").name, "Sparkles");
    assert.strictEqual(CollectiblesPurchaseStore.getPurchase("999"), undefined, "things not in the Shop stay locked");
    assert.strictEqual(CollectiblesPurchaseStore.getPurchases(), owned, "same object until something changes");
    console.log("  (unlock all: pickers see everything as owned)");
    await new Promise(r => setTimeout(r, 30)); // let the other async checks finish first
    // ---- turning it off restores Discord's stores exactly
    mod.plugins.setEnabled("CustomProfile", false);
    assert.deepStrictEqual(mod.api.badges.directoryFor("100"), [], "badge browser entries removed too");
    assert.strictEqual(UserStore.getUser, origGetUser, "original method restored");
    assert.strictEqual(globalThis.fetch, fetchAfterRenderer, "fetch restored");
    assert.strictEqual(FakeXHR.prototype.send, xhrSendAfterRenderer, "XMLHttpRequest restored");
    assert.strictEqual(CollectiblesPurchaseStore.getPurchases, origGetPurchases, "purchase store restored");
    assert.strictEqual(OverridePremiumTypeStore.hasPremiumTypeOverride(), false, "override store restored");
    assert.strictEqual(UserStore.getUser("100"), me);
    assert.strictEqual(UserProfileStore.getUserProfile("100"), myProfile);
    console.log("  (turning it off restores everything)");
})().catch(e => { console.error(e); process.exit(1); });

// ---- Discord's own override store answers too (Nitro type, account creation date)
assert.strictEqual(OverridePremiumTypeStore.hasPremiumTypeOverride(), true);
assert.strictEqual(OverridePremiumTypeStore.getPremiumTypeOverride(), 2);
assert.strictEqual(OverridePremiumTypeStore.getCreatedAtOverride().getFullYear(), 2016);

// ---- profile effect from Discord's own editor (sent as an effect id or SKU)
sent.length = 0;
save("/users/@me/profile", { profile_effect_sku_id: "888" });
assert.deepStrictEqual(sent[0].body, {});
assert.deepStrictEqual(UserProfileStore.getUserProfile("100").profileEffect.skuId, "888", "Discord reads profile.profileEffect.skuId");

// ---- without Simulate Nitro: no banner or colors, and saves aren't touched
setProfile(Object.assign({}, stored.plugins.CustomProfile.profile, { simulateNitro: false }));
sent.length = 0;
save("/users/@me/profile", { banner: "data:image/png;base64,X" });
assert.deepStrictEqual(sent[0].body, { banner: "data:image/png;base64,X" }, "Simulate Nitro off: saves go to Discord unchanged");
mod.plugins.get("CustomProfile")._state.refresh();
const p2 = UserProfileStore.getUserProfile("100");
assert.notStrictEqual(p2, p, "new copy after a change, so Discord re-renders");
assert.strictEqual(p2.banner, null);
assert.strictEqual(p2.themeColors, null);
assert.strictEqual(UserStore.getUser("100").premiumType, 0);
assert.ok(UserProfileStore.emits > 0 && UserStore.emits > 0, "stores told to re-render");

// ---- no badge choices: Discord's real badges stay
setProfile({ bio: "only bio" });
mod.plugins.get("CustomProfile")._state.refresh();
assert.deepStrictEqual(UserProfileStore.getUserProfile("100").getBadges().map(b => b.id), ["real"]);

// ---- editor window
const pages = mod._makePages();
const html = renderToString(React.createElement(pages.PluginModal, { def: mod.plugins.get("CustomProfile"), onClose() {}, onChange() {} }));
for (const t of ["Avatar decoration \u2014 all unlocked", "Custom Profile", "Username", "Display name", "Profile picture", "Image URL...", "Simulate Nitro", "Enables banner and profile color", "Banner", "Bio",
    "My description...", "Pronouns", "Profile color (Nitro — gradient possible)", "Color 1", "Color 2", "Account creation date", "Email address (local display)",
    "Phone (local display)", "Badges", "Discord Staff", "Owner of a partner server", "HypeSquad Events", "Bug Hunter Lvl 1", "HypeSquad Bravery", "HypeSquad Brilliance",
    "HypeSquad Balance", "Early Supporter", "Former Moderator", "Bug Hunter Lvl 2", "Verified Developer", "Active Developer", "Evolving Nitro badge", "Opal (72 months)",
    "Special badges", "Completed a quest", "Old username", "Boost badge (server booster)", "24 Months", "None", "Save", "Reset", "Cancel", "idc-modal-custom"]) {
    assert.ok(html.includes(t.replace(/&/g, "&amp;")), "editor shows " + t);
}
assert.ok(html.includes("cdn.discordapp.com/badge-icons/5e74e9b61934fc1f67c65515d1f7e60d.png"), "badge chips show real icons");
assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(html), "no emoji");

// ---- Discord freezes many records: reading the copy of a frozen record must not throw
// (a Proxy over a frozen object may not report different values; this crashed Discord before)
mod.plugins.setEnabled("CustomProfile", false);
const frozenMe = Object.freeze(Object.assign(Object.create(User.prototype), { id: "100", username: "realme", avatar: "abc", globalName: null, premiumType: 0 }));
const frozenProfile = Object.freeze(Object.assign(Object.create(Profile.prototype), { userId: "100", bio: "real", badges: Object.freeze([{ id: "real" }]), premiumType: 0, banner: null, themeColors: null }));
const prevGetUser = UserStore.getUser, prevGetProfile = UserProfileStore.getUserProfile;
UserStore.getUser = id => (id === "100" ? frozenMe : other);
UserProfileStore.getUserProfile = id => (id === "100" ? frozenProfile : otherProfile);
setProfile({ username: "frozen-ok", bio: "frozen bio", simulateNitro: true, color1: "#010203", badges: ["staff"] });
mod.plugins.setEnabled("CustomProfile", true);
const fu = UserStore.getUser("100"), fp = UserProfileStore.getUserProfile("100");
assert.strictEqual(fu.username, "frozen-ok");
assert.strictEqual(({ ...fu }).username, "frozen-ok", "spreading the copy works");
assert.ok(Object.keys(fu).includes("username"));
assert.ok("username" in fu && fu instanceof User);
assert.strictEqual(fp.bio, "frozen bio");
assert.deepStrictEqual(fp.getBadges().map(b => b.id), ["staff"]);
assert.doesNotThrow(() => JSON.stringify(fu));
mod.plugins.setEnabled("CustomProfile", false);
UserStore.getUser = prevGetUser; UserProfileStore.getUserProfile = prevGetProfile;
mod.plugins.setEnabled("CustomProfile", true);

console.log("profile (your account only, overrides, badges, restore, editor): OK");
