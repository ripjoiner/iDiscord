// Network-rule plugins: Silent Typing, No Track, Clear URLs, No Reply Mention, Anonymise File Names,
// plus Show Me Your Name (message decoration). Requests go through fake fetch/XMLHttpRequest.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const React = require("react");
const { renderToString } = require("react-dom/server");

globalThis.window = globalThis;
const winEvents = new EventTarget();
["addEventListener", "removeEventListener", "dispatchEvent"].forEach(k => { globalThis[k] = winEvents[k].bind(winEvents); });
const sent = [];
globalThis.fetch = (url, init) => { sent.push({ via: "fetch", url, body: init && init.body, method: (init && init.method) || "GET" }); return Promise.resolve({ ok: true, status: 200 }); };
class FakeXHR extends EventTarget {
    open(method, url) { this.m = method; this.u = url; }
    send(body) { sent.push({ via: "xhr", url: this.u, body, method: this.m }); }
}
globalThis.XMLHttpRequest = FakeXHR;
globalThis.Response = class { constructor(body, init) { this.status = init.status; } };
let stored = {};
globalThis.iDiscordNative = { getSettings: () => stored, setSettings: o => { stored = o; return true; }, log() {}, getVersions: () => ({}), paths: {} };
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"));
for (const f of ["silent-typing", "no-track", "clear-urls", "no-reply-mention", "anonymise-file-names", "show-me-your-name", "nitro-emojis", "unindent"]) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../src/plugins/" + f + ".js"), "utf8"));
}
const mod = window.iDiscord;
const API = "https://canary.discord.com/api/v9";
const post = (p, body, method = "POST") => fetch(API + p, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const last = () => sent[sent.length - 1];
const lastBody = () => JSON.parse(last().body);

(async () => {
    // ---- defaults: only No Track on (nothing that changes what you send turns on by itself)
    assert.deepStrictEqual(["SilentTyping", "NoTrack", "ClearURLs", "NoReplyMention", "AnonymiseFileNames", "ShowMeYourName", "NitroEmojis", "Unindent"].map(n => mod.plugins.isEnabled(n)),
        [false, true, false, false, false, false, false, false]);
    mod.plugins.setEnabled("ClearURLs", true);
    mod.plugins.setEnabled("Unindent", true);

    // ---- Silent Typing
    sent.length = 0;
    await post("/channels/1/typing", undefined);
    assert.strictEqual(sent.length, 1, "off: typing goes out");
    mod.plugins.setEnabled("SilentTyping", true);
    sent.length = 0;
    const blocked = await post("/channels/1/typing", undefined);
    assert.strictEqual(sent.length, 0, "on: typing never leaves");
    assert.strictEqual(blocked.status, 204, "Discord sees a normal success");
    // through XMLHttpRequest too
    const x = new XMLHttpRequest();
    let loaded = false;
    x.addEventListener("load", () => { loaded = true; });
    x.open("POST", "/api/v9/channels/2/typing");
    x.send();
    await new Promise(r => setTimeout(r, 5));
    assert.strictEqual(sent.length, 0);
    assert.ok(loaded && x.status === 204 && x.readyState === 4, "blocked XHR completes like a success");
    await post("/channels/1/messages", { content: "hi" });
    assert.strictEqual(sent.length, 1, "messages still send");

    // ---- No Track
    sent.length = 0;
    await post("/science", { events: [] });
    await post("/metrics/v2", { metrics: [] });
    await fetch("https://o64374.ingest.sentry.io/api/123/envelope/", { method: "POST", body: "x" });
    assert.strictEqual(sent.length, 0, "analytics, metrics and crash reports blocked");
    await fetch("https://example.com/science", { method: "POST", body: "{}" });
    assert.strictEqual(sent.length, 1, "other sites untouched");

    // ---- Clear URLs
    sent.length = 0;
    await post("/channels/1/messages", { content: "look https://www.youtube.com/watch?v=abc123&si=TRACK and <https://shop.example.com/item?id=5&utm_source=x&utm_medium=y> `https://keep.example?utm_source=code`" });
    assert.strictEqual(lastBody().content, "look https://www.youtube.com/watch?v=abc123 and <https://shop.example.com/item?id=5> `https://keep.example?utm_source=code`");
    await post("/channels/1/messages", { content: "https://open.spotify.com/track/1?si=abc" });
    assert.strictEqual(lastBody().content, "https://open.spotify.com/track/1", "no leftover ?");
    await post("/channels/1/messages/9", { content: "edit https://a.example/?fbclid=1&q=2" }, "PATCH");
    assert.strictEqual(lastBody().content, "edit https://a.example/?q=2", "edits cleaned too");
    await post("/channels/1/messages", { content: "https://example.com/page?q=keep." });
    assert.strictEqual(lastBody().content, "https://example.com/page?q=keep.", "normal links untouched");
    // multipart message (with a file): payload_json is cleaned, the file kept
    const fd = new FormData();
    fd.append("files[0]", new Blob(["x"]), "a.png");
    fd.append("payload_json", JSON.stringify({ content: "https://x.example/?utm_campaign=z" }));
    await fetch(API + "/channels/1/messages", { method: "POST", body: fd });
    assert.strictEqual(JSON.parse(last().body.get("payload_json")).content, "https://x.example/");
    assert.ok(last().body.get("files[0]"), "file still attached");

    // ---- No Reply Mention
    mod.plugins.setEnabled("NoReplyMention", true);
    await post("/channels/1/messages", { content: "reply", message_reference: { message_id: "5" }, allowed_mentions: { parse: ["users"], replied_user: true } });
    assert.deepStrictEqual(lastBody().allowed_mentions, { parse: ["users"], replied_user: false });
    await post("/channels/1/messages", { content: "not a reply" });
    assert.strictEqual(lastBody().allowed_mentions, undefined, "normal messages untouched");
    window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Shift" }));
    await post("/channels/1/messages", { content: "reply", message_reference: { message_id: "5" }, allowed_mentions: { replied_user: true } });
    assert.strictEqual(lastBody().allowed_mentions.replied_user, true, "Shift = ping anyway");
    window.dispatchEvent(Object.assign(new Event("keyup"), { key: "Shift" }));

    // ---- Anonymise File Names (same new name in both upload steps; extension and SPOILER_ kept)
    mod.plugins.setEnabled("AnonymiseFileNames", true);
    await post("/channels/1/attachments", { files: [{ id: "0", filename: "My Secret Plans.PNG", file_size: 10 }, { id: "1", filename: "SPOILER_ending.mp4", file_size: 5 }] });
    const up = lastBody().files.map(f => f.filename);
    assert.ok(/^[a-z0-9]{8}\.png$/.test(up[0]), up[0]);
    assert.ok(/^SPOILER_[a-z0-9]{8}\.mp4$/.test(up[1]), up[1]);
    await post("/channels/1/messages", { content: "", attachments: [{ id: "0", filename: "My Secret Plans.PNG", uploaded_filename: "abc/My Secret Plans.PNG" }] });
    assert.strictEqual(lastBody().attachments[0].filename, up[0], "same name in the message");
    assert.strictEqual(lastBody().attachments[0].uploaded_filename, "abc/My Secret Plans.PNG", "upload reference untouched");

    // ---- Show Me Your Name
    const fakeWreq = function () {}; fakeWreq.c = { 1: { exports: React } };
    globalThis.webpackChunkdiscord_app = []; globalThis.webpackChunkdiscord_app.push = c => { if (c[2]) c[2](fakeWreq); return 0; };
    mod.plugins.setEnabled("ShowMeYourName", true);
    const deco = props => renderToString(mod.api.messages.render(props, "message") || React.createElement("span"));
    assert.ok(deco({ message: { author: { username: "realname" } }, author: { nick: "Cool Nick" } }).includes("@realname"));
    assert.ok(!deco({ message: { author: { username: "same" } }, author: { nick: "Same" } }).includes("@same"), "hidden when it matches");

    // ---- Unindent (on by default)
    await post("/channels/1/messages", { content: "code:\n```js\n        if (x) {\n            y();\n        }\n```" });
    assert.strictEqual(lastBody().content, "code:\n```js\nif (x) {\n    y();\n}\n```");

    // ---- Nitro Emojis: emojis from other servers / animated become links; this server's stay
    const store = (n, m) => Object.assign({ getName: () => n, addChangeListener() {}, removeChangeListener() {} }, m);
    fakeWreq.c[2] = { exports: {
        a: store("ChannelStore", { getChannel: id => ({ id, guild_id: "G1" }) }),
        b: store("EmojiStore", { getCustomEmojiById: id => ({ "111111111111111111": { guildId: "G1" }, "222222222222222222": { guildId: "G2" } })[id] }),
        c: store("OverridePremiumTypeStore", { getPremiumTypeActual: () => 0 })
    } };
    mod.plugins.setEnabled("NitroEmojis", true);
    await post("/channels/1/messages", { content: "<:here:111111111111111111> <:elsewhere:222222222222222222> <a:dance:333333333333333333> `<:code:222222222222222222>`" });
    assert.strictEqual(lastBody().content, "<:here:111111111111111111> https://cdn.discordapp.com/emojis/222222222222222222.webp?size=48&name=elsewhere https://cdn.discordapp.com/emojis/333333333333333333.gif?size=48&name=dance&animated=true `<:code:222222222222222222>`");
    fakeWreq.c[2].exports.c.getPremiumTypeActual = () => 2;
    await post("/channels/1/messages", { content: "<:elsewhere:222222222222222222>" });
    assert.strictEqual(lastBody().content, "<:elsewhere:222222222222222222>", "real Nitro: left alone");

    // ---- turning plugins off stops them right away
    mod.plugins.setEnabled("SilentTyping", false);
    mod.plugins.setEnabled("ClearURLs", false);
    sent.length = 0;
    await post("/channels/1/typing", undefined);
    await post("/channels/1/messages", { content: "https://a.example/?utm_source=x" });
    assert.strictEqual(sent.length, 2);
    assert.strictEqual(lastBody().content, "https://a.example/?utm_source=x");

    console.log("network plugins (Silent Typing, No Track, Clear URLs, No Reply Mention, Anonymise File Names, Show Me Your Name): OK");
})().catch(e => { console.error(e); process.exit(1); });
