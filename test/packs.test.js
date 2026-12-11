// Plugin packs: Chat, Links, Fun, Declutter, Appearance/Privacy, Tools.
// Messages go through fake fetch; Discord's event bus and stores are fakes in a fake webpack cache.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

globalThis.window = globalThis;
const winEvents = new EventTarget();
["addEventListener", "removeEventListener", "dispatchEvent"].forEach(k => { globalThis[k] = winEvents[k].bind(winEvents); });

// ---- tiny DOM: enough for setStyle and toasts
function el(tag) {
    return {
        tagName: tag, id: "", className: "", textContent: "", children: [], attrs: {}, parentNode: null, isConnected: true,
        setAttribute(k, v) { this.attrs[k] = String(v); if (k === "id") this.id = String(v); },
        getAttribute(k) { return this.attrs[k]; },
        removeAttribute(k) { delete this.attrs[k]; },
        appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
        remove() { if (this.parentNode) { const p = this.parentNode; p.children.splice(p.children.indexOf(this), 1); this.parentNode = null; } },
        get firstChild() { return this.children[0]; },
        get lastElementChild() { return this.children[this.children.length - 1] || null; }
    };
}
const html = el("html"), head = el("head"), body = el("body");
html.appendChild(head); html.appendChild(body);
function findById(n, id) { if (n.id === id) return n; for (const c of n.children) { const f = findById(c, id); if (f) return f; } return null; }
let onScreen = new Set();
globalThis.document = {
    documentElement: html, head, body,
    createElement: el, createElementNS: (ns, tag) => el(tag),
    getElementById: id => findById(html, id),
    querySelector: sel => onScreen.has(sel) ? {} : null,
    addEventListener() {}
};
globalThis.MutationObserver = function () { this.observe = function () {}; };

// ---- network
const sent = [];
globalThis.fetch = (url, init) => { sent.push({ url, body: init && init.body, method: (init && init.method) || "GET" }); return Promise.resolve({ ok: true, status: 200 }); };
globalThis.XMLHttpRequest = class extends EventTarget { open(m, u) { this.m = m; this.u = u; } send(b) { sent.push({ url: this.u, body: b, method: this.m }); } };
globalThis.Response = class { constructor(b, init) { this.status = init.status; } };

// ---- fake Discord: event bus + stores in a webpack cache
const subs = {};
const dispatcher = {
    dispatch(action) { (subs[action.type] || []).forEach(f => f(action)); },
    subscribe(type, fn) { (subs[type] = subs[type] || []).push(fn); },
    unsubscribe(type, fn) { subs[type] = (subs[type] || []).filter(f => f !== fn); },
    isDispatching() { return false; }
};
const store = (name, methods) => Object.assign({ getName: () => name, addChangeListener() {}, removeChangeListener() {} }, methods);
const messages = new Map();
const users = { "1": { id: "1", username: "me" }, "2": { id: "2", username: "alex", globalName: "Alex" }, "3": { id: "3", username: "sam" } };
const fakeStores = [
    store("MessageStore", { getMessage: (c, id) => messages.get(c + "/" + id) || null }),
    store("ChannelStore", { getChannel: id => ({ id, name: id === "9" ? null : "general", guild_id: id === "9" ? null : "100", type: id === "9" ? 1 : 0,
        isPrivate: () => id === "9", isThread: () => id === "77", recipients: ["2"] }) }),
    store("GuildStore", { getGuild: id => ({ id, name: "Test Server" }) }),
    store("UserStore", { getCurrentUser: () => users["1"], getUser: id => users[id] || null }),
    store("SelectedChannelStore", { getChannelId: () => "50", getVoiceChannelId: () => "700" }),
    store("RelationshipStore", { getRelationshipType: id => (id === "2" ? 1 : 0), isFriend: id => id === "2" }),
    store("PresenceStore", { getStatus: () => "offline" }),
    store("VoiceStateStore", { getVoiceStateForUser: () => null })
];
const fakeWreq = function () {};
// Discord's lazy placeholders answer every property with a function; one sits before the real bus.
const lazy = new Proxy({}, { get: (t, k) => (k === Symbol.toPrimitive ? undefined : function () {}) });
fakeWreq.c = { 0: { exports: { lazy } }, 1: { exports: React }, 2: { exports: { dispatcher } } };
fakeStores.forEach((s, i) => { fakeWreq.c[10 + i] = { exports: { default: s } }; });
globalThis.webpackChunkdiscord_app = [];
globalThis.webpackChunkdiscord_app.push = c => { if (c[2]) c[2](fakeWreq); return 0; };

let stored = {};
const logs = [];
globalThis.iDiscordNative = { getSettings: () => stored, setSettings: o => { stored = o; return true; }, log: m => logs.push(m), getVersions: () => ({}), paths: {}, getThemes: () => [] };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
const pluginDir = path.join(__dirname, "../src/plugins");
for (const f of fs.readdirSync(pluginDir).filter(f => f.endsWith(".js")).sort()) {
    vm.runInThisContext(fs.readFileSync(path.join(pluginDir, f), "utf8"), { filename: f });
}
const mod = window.iDiscord;
const T = mod._testing;
const API = "https://canary.discord.com/api/v9";
const send = (content, extra) => fetch(API + "/channels/50/messages", { method: "POST", body: JSON.stringify(Object.assign({ content }, extra)) });
const lastBody = () => JSON.parse(sent[sent.length - 1].body);
const sendOut = async (content, extra) => { await send(content, extra); return lastBody(); };

(async () => {
    // ---- every plugin loads, has a unique name, a description and a category; nothing new is on by default
    const all = mod.plugins.list().map(n => mod.plugins.get(n));
    const names = all.map(d => d.name);
    assert.strictEqual(new Set(names).size, names.length, "unique plugin names");
    assert.ok(!logs.some(l => /definePlugin\(|failed/.test(l)), "no plugin failed to load: " + logs.filter(l => /failed/.test(l)).join(" | "));
    for (const d of all) assert.ok(d.description && d.description.length > 15, d.name + " has a description");
    const before = ["PlatformIndicators", "CustomProfile", "SilentTyping", "NoTrack", "ClearURLs", "NoReplyMention", "AnonymiseFileNames", "ShowMeYourName", "NitroEmojis", "Unindent"];
    const added = all.filter(d => !before.includes(d.name));
    assert.ok(added.every(d => d.name === "iDiscordBadges" || !mod.plugins.isEnabled(d.name)), "new plugins start off (iDiscord Badges is on for everyone)");
    assert.ok(added.every(d => d.category), "new plugins have a category");
    const on = n => mod.plugins.setEnabled(n, true);
    const off = n => mod.plugins.setEnabled(n, false);
    const set = (n, k, v) => mod.plugins.get(n).ctx.settings.set(k, v);

    // ---- Chat
    assert.strictEqual((await sendOut("hello")).flags, undefined, "nothing changes with everything off");
    on("SilentMessages");
    assert.strictEqual((await sendOut("hi")).flags & 4096, 4096, "silent flag in servers");
    await fetch(API + "/channels/9/messages", { method: "POST", body: JSON.stringify({ content: "dm" }) });
    assert.strictEqual(lastBody().flags, undefined, "DMs left alone by default");
    off("SilentMessages");

    on("NoLinkPreviews");
    assert.strictEqual((await sendOut("see https://example.com")).flags & 4, 4);
    assert.strictEqual((await sendOut("no link")).flags, undefined);
    off("NoLinkPreviews");

    on("AutoSpoilerUploads");
    const up = await sendOut("", { attachments: [{ id: "0", filename: "cat.png" }, { id: "1", filename: "SPOILER_dog.png" }] });
    assert.deepStrictEqual(up.attachments.map(a => a.filename), ["SPOILER_cat.png", "SPOILER_dog.png"]);
    off("AutoSpoilerUploads");

    on("TextReplace");
    set("TextReplace", "rules", "brb => be right back\nidk => I don't know\n:) => (smile)");
    assert.strictEqual((await sendOut("brb, idk :) brbx `brb`")).content, "be right back, I don't know (smile) brbx `brb`", "whole words, code untouched");
    off("TextReplace");

    on("Kaomoji");
    assert.strictEqual((await sendOut("ok ;shrug")).content, "ok \u00af\\\\_(\u30c4)_/\u00af");
    assert.strictEqual((await sendOut("a;shrug ;notreal")).content, "a;shrug ;notreal", "only standalone known shortcuts");
    off("Kaomoji");

    on("SendTimestamps");
    const ts = (await sendOut("meet {{in 2h}} or {{3pm}}:R")).content;
    assert.ok(/^meet <t:\d+:t> or <t:\d+:R>$/.test(ts), ts);
    const now = new Date(2026, 11, 3, 20, 0, 0);
    assert.strictEqual(T.parseWhen("tomorrow 9am", now).getDate(), 4);
    assert.strictEqual(T.parseWhen("tomorrow 9am", now).getHours(), 9);
    assert.strictEqual(T.parseWhen("12am", now).getHours(), 0);
    assert.strictEqual(T.parseWhen("nonsense", now), null);
    assert.strictEqual((await sendOut("{{nonsense}}")).content, "{{nonsense}}");
    off("SendTimestamps");

    on("AutoCapitalize");
    assert.strictEqual((await sendOut("hey. i think so! ok")).content, "Hey. I think so! Ok");
    off("AutoCapitalize");
    on("AutoPunctuate");
    assert.strictEqual((await sendOut("sounds good")).content, "sounds good.");
    assert.strictEqual((await sendOut("look https://x.com/a")).content, "look https://x.com/a");
    off("AutoPunctuate");
    on("TidyMessages");
    assert.strictEqual((await sendOut("a   \n\n\n\nb  ")).content, "a\n\nb");
    off("TidyMessages");

    on("NoEveryonePing");
    assert.deepStrictEqual((await sendOut("@everyone hi")).allowed_mentions.parse, ["users", "roles"]);
    off("NoEveryonePing");
    on("NoRolePings");
    assert.deepStrictEqual((await sendOut("<@&5> hi")).allowed_mentions.parse, ["users", "everyone"]);
    off("NoRolePings");
    on("SmartQuotes");
    assert.strictEqual((await sendOut("\"hi\" it's -- ok...")).content, "\u201chi\u201d it\u2019s \u2014 ok\u2026");
    off("SmartQuotes");
    on("CodeBlockHighlighting");
    assert.strictEqual((await sendOut("```\nconst a = 1;\n```")).content, "```js\nconst a = 1;\n```");
    assert.strictEqual(T.guessLanguage("def f():\n    print(1)"), "py");
    assert.strictEqual(T.guessLanguage("{\"a\": 1}"), "json");
    assert.strictEqual(T.guessLanguage("local x = 1\nfunction a.b()\nend"), "lua");
    off("CodeBlockHighlighting");
    on("FitLongMessages");
    assert.strictEqual((await sendOut("x".repeat(2100))).content.length, 2000);
    off("FitLongMessages");
    on("QuoteLines");
    assert.strictEqual((await sendOut(">quoted\n> already")).content, "> quoted\n> already");
    off("QuoteLines");

    // ---- Links
    const link = async (plugin, url) => { on(plugin); const out = (await sendOut("look " + url + " ok")).content; off(plugin); return out.slice(5, -3); };
    assert.strictEqual(await link("FixTwitterEmbeds", "https://x.com/user/status/123?s=20"), "https://fxtwitter.com/user/status/123?s=20");
    assert.strictEqual(await link("FixTwitterEmbeds", "https://x.com/user"), "https://x.com/user", "profiles left alone");
    assert.strictEqual(await link("FixInstagramEmbeds", "https://www.instagram.com/reel/abc/"), "https://ddinstagram.com/reel/abc/");
    assert.strictEqual(await link("FixTikTokEmbeds", "https://vm.tiktok.com/ZMabc/"), "https://vm.vxtiktok.com/ZMabc/");
    assert.strictEqual(await link("FixRedditEmbeds", "https://www.reddit.com/r/a/comments/xyz/t/"), "https://rxddit.com/r/a/comments/xyz/t/");
    assert.strictEqual(await link("FixBlueskyEmbeds", "https://bsky.app/profile/a.b/post/3k"), "https://bskx.app/profile/a.b/post/3k");
    assert.strictEqual(await link("FixPixivEmbeds", "https://www.pixiv.net/en/artworks/123"), "https://phixiv.net/en/artworks/123");
    assert.strictEqual(await link("FixThreadsEmbeds", "https://www.threads.net/@a/post/C1"), "https://fixthreads.net/@a/post/C1");
    assert.strictEqual(await link("ShortsToVideos", "https://youtube.com/shorts/dQw4w9WgXcQ"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    assert.strictEqual(await link("YouTubeMusicToYouTube", "https://music.youtube.com/watch?v=abc"), "https://www.youtube.com/watch?v=abc");
    assert.strictEqual(await link("DesktopLinks", "https://en.m.wikipedia.org/wiki/Mac"), "https://en.wikipedia.org/wiki/Mac");
    assert.strictEqual(await link("DesktopLinks", "https://m.youtube.com/watch?v=a"), "https://www.youtube.com/watch?v=a");
    assert.strictEqual(await link("CleanAmazonLinks", "https://www.amazon.com/Some-Thing/dp/B0ABCDEFGH/ref=sr_1_1?k=x"), "https://www.amazon.com/dp/B0ABCDEFGH");
    assert.strictEqual(await link("UnwrapRedirects", "https://www.google.com/url?q=https://apple.com/mac&sa=D"), "https://apple.com/mac");
    assert.strictEqual(await link("UnwrapAmp", "https://www.google.com/amp/s/news.site/story"), "https://news.site/story");
    assert.strictEqual(await link("UniversalMusicLinks", "https://open.spotify.com/track/abc"), "https://song.link/https://open.spotify.com/track/abc");
    assert.strictEqual(await link("NoLinkTextFragments", "https://a.com/page#:~:text=hello"), "https://a.com/page");
    assert.strictEqual(await link("HttpsLinks", "http://github.com/a"), "https://github.com/a");
    assert.strictEqual(await link("HttpsLinks", "http://example.org/a"), "http://example.org/a", "unknown sites left alone");
    on("FixTwitterEmbeds");
    assert.strictEqual((await sendOut("`https://x.com/a/status/1` <https://x.com/a/status/2>")).content, "`https://x.com/a/status/1` <https://fxtwitter.com/a/status/2>", "code untouched, <> kept");
    off("FixTwitterEmbeds");

    // ---- Fun
    on("Owoify");
    assert.strictEqual((await sendOut(".owo hello there")).content, "hewwo thewe uwu");
    assert.strictEqual((await sendOut("hello")).content, "hello", "only with the command");
    off("Owoify");
    const S = T.styles;
    assert.strictEqual(S.mock("hello"), "HeLlO");
    assert.strictEqual(S.reverse("abc"), "cba");
    assert.strictEqual(S.wide("ab"), "\uff41\uff42");
    assert.strictEqual(S.smallcaps("ab"), "\u1d00\u0299");
    assert.strictEqual(S.bold("Ab1"), "\ud835\udc00\ud835\udc1b\ud835\udfcf");
    assert.strictEqual(S.italic("h"), "\u210e");
    assert.strictEqual(S.leet("leet"), "l337");
    assert.strictEqual(S.morse("sos"), "... --- ...");
    assert.strictEqual(S.spoilerletters("ab c"), "||a||||b|| ||c||");
    assert.ok(S.flip("hi").length === 2 && S.flip("hi") !== "hi");
    assert.ok(S.zalgo("a").length > 1);

    // ---- CSS plugins: style goes in on enable, out on disable; checks report what's on screen
    const css = all.filter(d => d.category === "Declutter");
    assert.ok(css.length >= 30, "declutter set");
    for (const d of css) {
        on(d.name);
        const style = document.getElementById("idiscord-style-plugin-" + d.name);
        assert.ok(style && /display: none !important/.test(style.textContent), d.name + " styles");
        assert.ok(Array.isArray(d.checks) && d.checks.length, d.name + " has checks");
        off(d.name);
        assert.strictEqual(document.getElementById("idiscord-style-plugin-" + d.name), null, d.name + " removed");
    }
    on("AccentColor");
    assert.ok(/--ig-accent: #bf5af2/.test(document.getElementById("idiscord-style-plugin-AccentColor").textContent));
    set("AccentColor", "color", "green");
    assert.ok(/--ig-accent: #30d158/.test(document.getElementById("idiscord-style-plugin-AccentColor").textContent), "restyles live on setting change");
    off("AccentColor");
    on("CenteredChat");
    set("CenteredChat", "width", 800);
    assert.ok(/max-width: 800px/.test(document.getElementById("idiscord-style-plugin-CenteredChat").textContent));
    off("CenteredChat");

    // ---- Privacy
    on("KeepUnread");
    sent.length = 0;
    await fetch(API + "/channels/50/messages/5/ack", { method: "POST", body: JSON.stringify({ token: null }) });
    assert.strictEqual(sent.length, 0, "read acks held");
    off("KeepUnread");
    on("NoTypingInThreads");
    sent.length = 0;
    await fetch(API + "/channels/77/typing", { method: "POST" });
    await fetch(API + "/channels/50/typing", { method: "POST" });
    assert.deepStrictEqual(sent.map(s => s.url), [API + "/channels/50/typing"], "threads only");
    off("NoTypingInThreads");

    // ---- Tools: real event flow through the fake dispatcher
    const toasts = () => (body.children.find(c => c.className === "idiscord-toasts") || { children: [] }).children;
    on("MessageLogger");
    on("GhostPingAlerts");
    const deletedSeen = [];
    dispatcher.subscribe("MESSAGE_DELETE", a => deletedSeen.push(a.id));
    messages.set("50/m1", { id: "m1", content: "secret plans", author: users["2"], attachments: [] });
    messages.set("50/m2", { id: "m2", content: "hey <@1>", author: users["2"], mentions: ["1"], attachments: [] });
    messages.set("50/m9", { id: "m9", content: "failed", author: users["1"], state: "SEND_FAILED" });
    dispatcher.dispatch({ type: "MESSAGE_DELETE", channelId: "50", id: "m1" });
    dispatcher.dispatch({ type: "MESSAGE_DELETE", channelId: "50", id: "m2" });
    dispatcher.dispatch({ type: "MESSAGE_DELETE", channelId: "50", id: "m9" });
    assert.deepStrictEqual(deletedSeen, ["m9"], "deletions held back from Discord, failed sends still removed");
    assert.deepStrictEqual(T.deletedLog.items.map(i => i.text), ["hey <@1>", "secret plans"]);
    assert.ok(/^Alex in #general in Test Server/.test(T.deletedLog.items[0].meta));
    assert.ok(toasts().some(t => /ghost-pinged you/.test(t.children[0].textContent)), "ghost ping still seen");
    let mlCss = document.getElementById("idiscord-style-plugin-MessageLogger");
    await new Promise(r => setTimeout(r, 60));
    mlCss = document.getElementById("idiscord-style-plugin-MessageLogger").textContent;
    assert.ok(mlCss.includes("#chat-messages-50-m1{background:rgba(255,69,58") && mlCss.includes("#message-content-m2::after{content:\" (deleted)\""), "deleted messages styled red");
    messages.set("50/m3", { id: "m3", content: 'old "text"\nline2', author: users["2"] });
    dispatcher.dispatch({ type: "MESSAGE_UPDATE", message: { id: "m3", channel_id: "50", content: "new text" } });
    assert.strictEqual(T.editLog.items[0].before, 'old "text"\nline2');
    await new Promise(r => setTimeout(r, 60));
    mlCss = document.getElementById("idiscord-style-plugin-MessageLogger").textContent;
    assert.ok(mlCss.includes('#message-content-m3::before{content:"old \\"text\\"\\A line2  (edited)"'), "edit history shown above: " + mlCss.slice(mlCss.indexOf("m3::before"), mlCss.indexOf("m3::before") + 80));
    off("MessageLogger");
    assert.deepStrictEqual(deletedSeen, ["m9", "m1", "m2"], "turning it off applies the held deletions");
    dispatcher.dispatch({ type: "MESSAGE_DELETE", channelId: "50", id: "m3" });
    assert.strictEqual(T.deletedLog.items.length, 2, "off: not logged");
    off("GhostPingAlerts");

    on("MentionLog");
    on("KeywordAlerts");
    set("KeywordAlerts", "words", "raid");
    dispatcher.dispatch({ type: "MESSAGE_CREATE", channelId: "51", message: { id: "x", channel_id: "51", content: "raid tonight <@1>", author: users["3"], mentions: [{ id: "1" }] } });
    dispatcher.dispatch({ type: "MESSAGE_CREATE", channelId: "51", message: { id: "y", channel_id: "51", content: "parade", author: users["3"], mentions: [] } });
    assert.strictEqual(T.mentionLog.items.length, 1);
    assert.strictEqual(T.keywordLog.items.length, 1, "whole words only");
    off("KeywordAlerts"); off("MentionLog");

    on("RelationshipNotifier");
    dispatcher.dispatch({ type: "RELATIONSHIP_REMOVE", relationship: { id: "2", type: 1 } });
    assert.ok(/Alex is no longer your friend/.test(T.relLog.items[0].text));
    await fetch(API + "/users/@me/relationships/2", { method: "DELETE" });
    dispatcher.dispatch({ type: "RELATIONSHIP_REMOVE", relationship: { id: "2", type: 1 } });
    assert.strictEqual(T.relLog.items.length, 1, "your own removals aren't reported");
    off("RelationshipNotifier");

    on("VoiceJoinAlerts");
    const n = toasts().length;
    dispatcher.dispatch({ type: "VOICE_STATE_UPDATES", voiceStates: [{ userId: "3", channelId: "700" }] });
    assert.ok(toasts().some(t => /sam joined your voice channel/.test(t.children[0].textContent)) || toasts().length > Math.min(n, 2));
    off("VoiceJoinAlerts");

    // Notification Volume scales Discord's own sounds only
    class Media { play() { return "played"; } }
    class Audio extends Media {}
    globalThis.HTMLMediaElement = Media; globalThis.HTMLAudioElement = Audio;
    on("NotificationVolume");
    const a = new Audio(); a.src = "/assets/abc.mp3"; a.volume = 0.8;
    a.play();
    assert.ok(Math.abs(a.volume - 0.4) < 1e-9, "50% of Discord's volume");
    a.play();
    assert.ok(Math.abs(a.volume - 0.4) < 1e-9, "doesn't compound");
    const stream = new Audio(); stream.srcObject = {}; stream.volume = 1; stream.play();
    assert.strictEqual(stream.volume, 1, "voice streams untouched");
    off("NotificationVolume");
    assert.strictEqual(Media.prototype.play.call(new Audio()), "played");

    // Console Janitor
    const seen = [];
    const realLog = console.log;
    console.log = m => seen.push(m);
    on("ConsoleJanitor");
    console.log("%c[GatewaySocket]", "color:x", "noise");
    console.log("mine");
    off("ConsoleJanitor");
    console.log = realLog;
    assert.deepStrictEqual(seen, ["mine"]);

    // ---- second batch
    on("MessagePrefixSuffix");
    set("MessagePrefixSuffix", "suffix", " ~w");
    assert.strictEqual((await sendOut("hi")).content, "hi ~w");
    assert.strictEqual((await sendOut("hi ~w")).content, "hi ~w", "not doubled");
    off("MessagePrefixSuffix");
    on("InvisibleCharacterCleanup");
    assert.strictEqual((await sendOut("he\u200bllo\u00a0there")).content, "hello there");
    off("InvisibleCharacterCleanup");
    on("UnitConverter");
    assert.strictEqual((await sendOut("it's 20C and 5 km away")).content, "it's 20C (68\u00b0F) and 5 km (3.1 mi) away");
    assert.strictEqual((await sendOut("see https://a.com/5km")).content, "see https://a.com/5km", "links untouched");
    assert.strictEqual((await sendOut("20C (68\u00b0F)")).content, "20C (68\u00b0F)", "not converted twice");
    off("UnitConverter");
    assert.strictEqual(await link("RemoveAffiliateCodes", "https://shop.com/item?id=5&tag=abc-20&ref=x"), "https://shop.com/item?id=5");
    assert.strictEqual(await link("RemoveAffiliateCodes", "https://github.com/a?ref=main"), "https://github.com/a?ref=main");
    assert.strictEqual(await link("SingleVideoLinks", "https://www.youtube.com/watch?v=abc&list=PL1&index=3"), "https://www.youtube.com/watch?v=abc");
    assert.strictEqual(await link("ShortYouTubeLinks", "https://www.youtube.com/watch?v=abc&t=42"), "https://youtu.be/abc?t=42");
    const M = T.more;
    assert.strictEqual(M.spoiler("x"), "||x||");
    assert.strictEqual(M.tiny("ab1"), "\u1d43\u1d47\u00b9");
    assert.ok(/^Rolled 2d6: \d \+ \d = \d+$/.test(M.roll("2d6")));
    assert.ok(/^Rolled d20: \d+$/.test(M.roll("d20")));
    assert.strictEqual(M.roll("banana"), null);
    assert.ok(/^Picked: (a|b|c) \(from a, b, c\)$/.test(M.choose("a, b or c")));
    assert.strictEqual(M.calc("12*4+3"), "12*4+3 = 51");
    assert.strictEqual(M.calc("2^3^2"), "2^3^2 = 512");
    assert.strictEqual(M.calc("(1+2)*-3"), "(1+2)*-3 = -9");
    assert.strictEqual(M.calc("alert(1)"), null, "no code, only arithmetic");
    on("CoinFlip");
    assert.ok(/^Flipped a coin: (Heads|Tails)$/.test((await sendOut(".coin")).content));
    off("CoinFlip");
    on("Calculator");
    assert.strictEqual((await sendOut(".calc 1/0")).content, ".calc 1/0", "invalid sums are sent as typed");
    off("Calculator");
    globalThis.CSSStyleSheet = undefined;
    on("CustomCSS");
    set("CustomCSS", "css", "a { color: red }");
    assert.strictEqual(document.getElementById("idiscord-style-plugin-CustomCSS").textContent, "a { color: red }");
    off("CustomCSS");
    on("CustomWallpaper");
    mod.plugins.get("CustomWallpaper").ctx.settings.set("cache", { url: "https://img/x.png", data: "data:image/png;base64,AA" });
    set("CustomWallpaper", "url", "https://img/x.png");
    assert.ok(/url\("data:image\/png;base64,AA"\)/.test(document.getElementById("idiscord-style-plugin-CustomWallpaper").textContent));
    off("CustomWallpaper");

    // ---- third batch
    on("SpotifyNoAutoPause");
    sent.length = 0;
    await fetch("https://api.spotify.com/v1/me/player/pause?device_id=1", { method: "PUT" });
    await fetch("https://api.spotify.com/v1/me/player", { method: "GET" });
    assert.deepStrictEqual(sent.map(x => x.method), ["GET"], "pause held, other Spotify calls pass");
    off("SpotifyNoAutoPause");
    on("AutoCodeBlocks");
    assert.strictEqual((await sendOut("function a() {\n  return 1;\n}")).content, "```\nfunction a() {\n  return 1;\n}\n```");
    assert.strictEqual((await sendOut("hey\nhow are you\ngood")).content, "hey\nhow are you\ngood");
    off("AutoCodeBlocks");
    on("CloseMarkdown");
    assert.strictEqual((await sendOut("```js\nx()")).content, "```js\nx()\n```");
    off("CloseMarkdown");
    on("SelfCensor");
    set("SelfCensor", "words", "darn");
    assert.strictEqual((await sendOut("Darn it, darnit")).content, "D**n it, darnit");
    off("SelfCensor");
    on("CapsLockFix");
    assert.strictEqual((await sendOut("hELLO tHERE fRIEND")).content, "Hello There Friend");
    assert.strictEqual((await sendOut("Hello NASA team")).content, "Hello NASA team");
    off("CapsLockFix");
    const F = T.fun;
    assert.ok(/^\u201cwill it snow\?\u201d .+\.$/.test(F["8ball"]("will it snow?")));
    assert.strictEqual(F.rate("pizza"), F.rate("pizza"), "same thing, same score");
    assert.strictEqual(F.binary("A"), "01000001");
    assert.strictEqual(F.base64("hi"), "aGk=");
    assert.strictEqual(F.rot13("Hello"), "Uryyb");
    assert.ok(F.cowsay("moo").includes("< moo >") && F.cowsay("moo").startsWith("```"));
    assert.strictEqual(T.duration(65 * 60000), "1 h 5 min");
    assert.strictEqual(T.duration(30000), "less than a minute");
    on("ReactionAlerts");
    messages.set("50/r1", { id: "r1", content: "my post", author: users["1"] });
    dispatcher.dispatch({ type: "MESSAGE_REACTION_ADD", channelId: "50", messageId: "r1", userId: "2", emoji: { name: "\u2b50" } });
    assert.ok(toasts().some(t => /Alex reacted/.test(t.lastElementChild.textContent)), "reaction toast");
    off("ReactionAlerts");

    // ---- final batch
    assert.strictEqual(await link("OldRedditLinks", "https://www.reddit.com/r/mac/"), "https://old.reddit.com/r/mac/");
    assert.strictEqual(await link("MediumToScribe", "https://someone.medium.com/my-post-123"), "https://scribe.rip/@someone/my-post-123");
    assert.strictEqual(await link("MediumToScribe", "https://medium.com/@a/post-1"), "https://scribe.rip/@a/post-1");
    assert.strictEqual(await link("FandomToBreezeWiki", "https://minecraft.fandom.com/wiki/Creeper"), "https://breezewiki.com/minecraft/wiki/Creeper");
    on("StripEmoji");
    assert.strictEqual((await sendOut("nice \ud83d\udc4d\ud83c\udffd work \u2764\ufe0f <:custom:1>")).content, "nice work <:custom:1>");
    assert.strictEqual((await sendOut("\ud83d\ude00")).content, "\ud83d\ude00", "an emoji-only message is sent as is");
    off("StripEmoji");
    on("NoStreamPreviews");
    sent.length = 0;
    await fetch(API + "/streams/guild:1:2:3/preview", { method: "POST", body: JSON.stringify({ thumbnail: "x" }) });
    assert.strictEqual(sent.length, 0);
    off("NoStreamPreviews");
    assert.strictEqual(T.nato("ab 1"), "Alfa Bravo / One");
    on("QuietHours");
    set("QuietHours", "from", new Date().getHours());
    set("QuietHours", "to", (new Date().getHours() + 1) % 24);
    const qa = new HTMLAudioElement(); qa.src = "/assets/ping.mp3";
    assert.notStrictEqual(qa.play(), "played", "muted during quiet hours");
    set("QuietHours", "from", (new Date().getHours() + 2) % 24);
    set("QuietHours", "to", (new Date().getHours() + 3) % 24);
    assert.strictEqual(qa.play(), "played", "plays outside quiet hours");
    off("QuietHours");

    // ---- essentials
    assert.deepStrictEqual(T.parseRowId("chat-messages-123-456"), { channelId: "123", messageId: "456" });
    assert.strictEqual(T.parseRowId("chat-messages-x"), null);
    assert.strictEqual(T.fullSize("https://cdn.discordapp.com/avatars/1/abc.webp?size=80"), "https://cdn.discordapp.com/avatars/1/abc.webp?size=4096");
    assert.strictEqual(T.fullSize("https://cdn.discordapp.com/banners/1/abc.png?size=600"), "https://cdn.discordapp.com/banners/1/abc.png?size=4096");
    assert.strictEqual(T.fullSize("https://evil.com/avatars/1/a.png"), null, "Discord's own images only");
    assert.strictEqual(T.fullSize("https://cdn.discordapp.com/emojis/1.png"), null, "not icons");
    assert.strictEqual(T.countText("﻿hello\n"), 5);
    assert.strictEqual(T.countText("😀ab"), 3, "an emoji counts once");
    // QuickCSS (brace checks; the browser-only checks run in Discord)
    assert.deepStrictEqual(T.cssProblems("a { color: red; }"), []);
    assert.deepStrictEqual(T.cssProblems("a { color: red;\n\nb { x: y }"), [{ line: 1, text: "A { here is never closed." }]);
    assert.deepStrictEqual(T.cssProblems("a { }\n}\n"), [{ line: 2, text: "There's a } without a matching {." }]);
    assert.deepStrictEqual(T.cssProblems("/* } */ a { content: \"}\" }"), [], "comments and strings ignored");
    // Translate
    assert.deepStrictEqual(T.parseTranslation('[[["Hello ","Hola ",null],["world","mundo",null]],null,"es"]'), { text: "Hello world", from: "es" });
    T.translations.set("99", { text: 'say "hi"\nok', from: "es" });
    assert.ok(T.translationCss().includes('#message-content-99::after{content:"Translated from Spanish\\A say \\"hi\\"\\A ok"'), T.translationCss().slice(0, 120));
    T.translations.clear();
    // Custom Rich Presence
    assert.strictEqual(T.buildActivity({ name: " " }, 1), null, "needs a name");
    assert.deepStrictEqual(T.buildActivity({ name: "Final Cut Pro", type: "3", details: "Editing", elapsed: true, appId: "42", largeImage: "logo" }, 1000),
        { name: "Final Cut Pro", type: 3, flags: 1, application_id: "42", details: "Editing", timestamps: { start: 1000 }, assets: { large_image: "logo" } });
    const rpc = [];
    dispatcher.subscribe("LOCAL_ACTIVITY_UPDATE", a => rpc.push(a.activity));
    on("CustomRPC");
    set("CustomRPC", "name", "Logic Pro");
    await new Promise(r => setTimeout(r, 600));
    assert.strictEqual(rpc[rpc.length - 1].name, "Logic Pro", "activity sent to Discord");
    off("CustomRPC");
    assert.strictEqual(rpc[rpc.length - 1], null, "cleared when turned off");
    // Copy Raw
    const raw = JSON.parse(T.rawData({ id: "1", content: "**hi**", author: { id: "2", username: "alex", bot: false }, timestamp: new Date(0), attachments: [] }));
    assert.deepStrictEqual(raw, { id: "1", content: "**hi**", timestamp: "1970-01-01T00:00:00.000Z", author: { id: "2", username: "alex", globalName: null, bot: false } });
    // Confirm Before Sending
    const cs = { everyone: true, long: true, longOver: 15, links: false, always: false };
    assert.deepStrictEqual(T.needsConfirm("hi", cs), []);
    assert.deepStrictEqual(T.needsConfirm("@everyone hi", cs), ["It pings @everyone or @here."]);
    assert.strictEqual(T.needsConfirm("a much longer message", cs).length, 1);
    assert.deepStrictEqual(T.needsConfirm("hi", Object.assign({}, cs, { always: true })), ["You asked to confirm every message."]);
    // Reminders
    assert.deepStrictEqual(T.dueReminders([{ at: 5 }, { at: 50 }], 10), [{ at: 5 }]);

    // ---- community plugins get only the access they declare
    mod._beginCommunity("hello.js", ["events", "bogus"]);
    mod.definePlugin({ name: "CommunityHello", description: "A community plugin for the test.", defaultEnabled: true,
        patches: [{ find: "x", replacement: { match: /x/, replace: "y" } }], start() {} });
    mod._endCommunity();
    const ch = mod.plugins.get("CommunityHello");
    assert.strictEqual(ch.category, "Community");
    assert.deepStrictEqual(ch.community, { file: "hello.js", permissions: ["events"] }, "unknown permissions dropped");
    assert.ok(ch.ctx.api.flux && ch.ctx.api.toast, "declared access present");
    assert.ok(!ch.ctx.api.network && !ch.ctx.api.messages, "undeclared access absent");
    assert.deepStrictEqual(ch.patches, [], "no code patches for community plugins");
    assert.strictEqual(mod.plugins.isEnabled("CommunityHello"), false, "never on by default");
    mod.definePlugin({ name: "AfterCommunity", description: "Defined after the scope closed.", start() {} });
    assert.ok(!mod.plugins.get("AfterCommunity").community, "scope ends with the file");

    // ---- Plugins page: categories and settings of every kind render
    const section = mod.buildLayout({ key: "$Root", buildLayout: () => [{ key: "a" }, { key: "billing_section" }] }).find(s => s.key === "idiscord_section");
    const page = section.buildLayout().find(e => e.key === "idiscord_plugins").buildLayout()[0].buildLayout()[0].buildLayout()[0].Component;
    const out = renderToString(React.createElement(page));
    for (const c of ["Chat", "Links", "Privacy", "Declutter", "Appearance", "Tools", "Fun"]) assert.ok(out.includes(">" + c + " <") || out.includes(">" + c + "<"), "category chip " + c);
    const pages = mod._makePages();
    for (const name of ["TextReplace", "SendTimestamps", "CenteredChat", "MessageLogger", "StartupTimer"]) {
        const html2 = renderToString(React.createElement(pages.PluginModal, { def: mod.plugins.get(name), onClose() {}, onChange() {} }));
        assert.ok(html2.includes("idc-modal"), name + " settings render");
    }

    console.log("packs (" + all.length + " plugins: chat, links, fun, declutter, appearance, privacy, tools): OK");
    process.exit(0);   // iDiscord Badges keeps an hourly timer
})().catch(e => { console.error(e); process.exit(1); });
