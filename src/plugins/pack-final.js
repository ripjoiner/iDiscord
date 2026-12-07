// Last batch for tonight: quiet hours, privacy-friendly link frontends, stream previews, emoji stripping.
(function () {
    const { definePlugin, defineSendPlugin, defineLinkPlugin, defineTextCommand, outsideCode } = iDiscord;

    definePlugin({
        name: "QuietHours",
        displayName: "Quiet Hours",
        category: "Tools",
        description: "Discord's sounds are muted between the hours you choose (voice chat is unaffected).",
        defaultEnabled: false,
        settings: {
            from: { type: "number", label: "From (hour, 0-23)", default: 23, min: 0, max: 23 },
            to: { type: "number", label: "Until (hour, 0-23)", default: 8, min: 0, max: 23 }
        },
        start(ctx) {
            const proto = HTMLMediaElement.prototype;
            const orig = this._orig = proto.play;
            const quiet = () => {
                const h = new Date().getHours(), from = Number(ctx.settings.get("from")), to = Number(ctx.settings.get("to"));
                return from === to ? false : from < to ? h >= from && h < to : h >= from || h < to;
            };
            proto.play = function () {
                try {
                    if (this instanceof HTMLAudioElement && !this.srcObject && /\/assets\//.test(this.currentSrc || this.src || "") && quiet()) return Promise.resolve();
                } catch (_) {}
                return orig.apply(this, arguments);
            };
        },
        stop() { if (this._orig) HTMLMediaElement.prototype.play = this._orig; }
    });

    definePlugin({
        name: "NoStreamPreviews",
        displayName: "No Stream Previews",
        category: "Privacy",
        description: "When you go live, Discord doesn't upload a preview picture of your screen for others to see in the channel list.",
        defaultEnabled: false,
        start(ctx) {
            ctx.api.network.add("no-stream-previews", req => {
                if (req.method === "POST" && /^\/streams\/[^/]+\/preview$/.test(req.path || "")) return { block: true };
            });
        },
        stop(ctx) { ctx.api.network.remove("no-stream-previews"); }
    });

    defineLinkPlugin({
        name: "OldRedditLinks",
        displayName: "Old Reddit Links",
        description: "Reddit links you send open on old.reddit.com, the faster classic layout.",
        defaultEnabled: false,
        rewrite(u) {
            if (!/^(www\.|new\.|m\.)?reddit\.com$/.test(u.hostname)) return null;
            u.hostname = "old.reddit.com";
            return u.toString();
        }
    });

    defineLinkPlugin({
        name: "MediumToScribe",
        displayName: "Medium Without Paywall Prompts",
        description: "Medium articles you send open on scribe.rip, a lightweight reader without sign-in walls or tracking.",
        defaultEnabled: false,
        rewrite(u) {
            if (!/^([\w-]+\.)?medium\.com$/.test(u.hostname) || u.pathname.length < 2) return null;
            const sub = u.hostname.match(/^([\w-]+)\.medium\.com$/);
            const path = sub && sub[1] !== "www" ? "/@" + sub[1] + u.pathname : u.pathname;
            return "https://scribe.rip" + path;
        }
    });

    defineLinkPlugin({
        name: "FandomToBreezeWiki",
        displayName: "Fandom Without Ads",
        description: "Fandom wiki links you send open on BreezeWiki: the same article without ads, pop-ups or autoplay video.",
        defaultEnabled: false,
        rewrite(u) {
            const m = u.hostname.match(/^([\w-]+)\.fandom\.com$/);
            const page = u.pathname.match(/^\/(?:[a-z-]{2,5}\/)?wiki\/(.+)$/);
            return m && page ? "https://breezewiki.com/" + m[1] + "/wiki/" + page[1] : null;
        }
    });

    defineSendPlugin({
        name: "StripEmoji",
        displayName: "Strip Emoji",
        category: "Chat",
        description: "Removes Unicode emoji from messages you send, for a clean, text-only style. Custom server emoji are kept.",
        defaultEnabled: false,
        edits: true,
        transform(content) {
            return outsideCode(content, part => part
                .replace(/(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:️|‍|\p{Emoji_Modifier}|\p{Extended_Pictographic})*/gu, "")
                .replace(/[ \t]{2,}/g, " ")).trim() || undefined;
        }
    });

    const NATO = { A: "Alfa", B: "Bravo", C: "Charlie", D: "Delta", E: "Echo", F: "Foxtrot", G: "Golf", H: "Hotel", I: "India", J: "Juliett", K: "Kilo",
        L: "Lima", M: "Mike", N: "November", O: "Oscar", P: "Papa", Q: "Quebec", R: "Romeo", S: "Sierra", T: "Tango", U: "Uniform", V: "Victor",
        W: "Whiskey", X: "X-ray", Y: "Yankee", Z: "Zulu", 0: "Zero", 1: "One", 2: "Two", 3: "Three", 4: "Four", 5: "Five", 6: "Six", 7: "Seven", 8: "Eight", 9: "Niner" };
    const nato = t => t.toUpperCase().split(/\s+/).map(w => Array.from(w).map(c => NATO[c]).filter(Boolean).join(" ")).filter(Boolean).join(" / ");
    defineTextCommand({
        name: "NatoText", displayName: "NATO Spelling", command: "nato", defaultEnabled: false,
        description: "Spells your message out in the NATO alphabet (Alfa Bravo Charlie), handy for codes and names over voice.",
        fn: nato
    });

    iDiscord._testing = Object.assign(iDiscord._testing || {}, { nato });
})();
