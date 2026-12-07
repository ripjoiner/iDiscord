// Links: fix and clean links in messages you send. Embed fixers swap in a mirror domain that gives
// Discord a proper preview (video, images, text) where the original site gives a broken one.
(function () {
    const { defineLinkPlugin } = iDiscord;

    // Swap the host for a fixer domain, keeping path and query.
    function swapHost(u, host) { u.hostname = host; return u.toString(); }
    const isHost = (u, re) => re.test(u.hostname.toLowerCase());

    defineLinkPlugin({
        name: "FixTwitterEmbeds",
        displayName: "Fix Twitter / X Embeds",
        description: "Twitter and X links get a working preview with video and full text (via fxtwitter or vxtwitter).",
        defaultEnabled: false,
        settings: {
            service: { type: "select", label: "Service", default: "fxtwitter.com", options: [["fxtwitter.com", "fxtwitter"], ["fixupx.com", "fixupx"], ["vxtwitter.com", "vxtwitter"]] }
        },
        rewrite(u, ctx) {
            if (!isHost(u, /^(www\.|mobile\.)?(twitter|x)\.com$/) || !/\/status\/\d+/.test(u.pathname)) return null;
            return swapHost(u, ctx.settings.get("service") || "fxtwitter.com");
        }
    });

    defineLinkPlugin({
        name: "FixInstagramEmbeds",
        displayName: "Fix Instagram Embeds",
        description: "Instagram posts and reels get a working preview with the image or video.",
        defaultEnabled: false,
        settings: {
            service: { type: "select", label: "Service", default: "ddinstagram.com", options: [["ddinstagram.com", "ddinstagram"]] }
        },
        rewrite(u, ctx) {
            if (!isHost(u, /^(www\.)?instagram\.com$/) || !/^\/(p|reel|reels|tv)\//.test(u.pathname)) return null;
            return swapHost(u, ctx.settings.get("service") || "ddinstagram.com");
        }
    });

    defineLinkPlugin({
        name: "FixTikTokEmbeds",
        displayName: "Fix TikTok Embeds",
        description: "TikTok links get a playable video preview.",
        defaultEnabled: false,
        settings: {
            service: { type: "select", label: "Service", default: "vxtiktok.com", options: [["vxtiktok.com", "vxtiktok"], ["tnktok.com", "tnktok"]] }
        },
        rewrite(u, ctx) {
            if (!isHost(u, /^(www\.|vm\.|vt\.|m\.)?tiktok\.com$/)) return null;
            const host = u.hostname.toLowerCase();
            const target = ctx.settings.get("service") || "vxtiktok.com";
            if (/^(vm|vt)\./.test(host)) return swapHost(u, host.slice(0, 3) + target);
            return swapHost(u, target);
        }
    });

    defineLinkPlugin({
        name: "FixRedditEmbeds",
        displayName: "Fix Reddit Embeds",
        description: "Reddit posts get a preview with the image, video or text (via rxddit).",
        defaultEnabled: false,
        rewrite(u) {
            if (!isHost(u, /^(www\.|old\.|new\.|m\.)?reddit\.com$/) || !/\/(comments|s)\//.test(u.pathname)) return null;
            return swapHost(u, "rxddit.com");
        }
    });

    defineLinkPlugin({
        name: "FixBlueskyEmbeds",
        displayName: "Fix Bluesky Embeds",
        description: "Bluesky posts get a preview with images and video (via bskx).",
        defaultEnabled: false,
        rewrite(u) {
            if (!isHost(u, /^bsky\.app$/) || !/\/post\//.test(u.pathname)) return null;
            return swapHost(u, "bskx.app");
        }
    });

    defineLinkPlugin({
        name: "FixPixivEmbeds",
        displayName: "Fix Pixiv Embeds",
        description: "Pixiv artwork links show the artwork (via phixiv).",
        defaultEnabled: false,
        rewrite(u) {
            if (!isHost(u, /^(www\.)?pixiv\.net$/) || !/\/artworks\/\d+/.test(u.pathname)) return null;
            return swapHost(u, "phixiv.net");
        }
    });

    defineLinkPlugin({
        name: "FixThreadsEmbeds",
        displayName: "Fix Threads Embeds",
        description: "Threads posts get a proper preview (via fixthreads).",
        defaultEnabled: false,
        rewrite(u) {
            if (!isHost(u, /^(www\.)?threads\.(net|com)$/) || !/\/post\//.test(u.pathname)) return null;
            return swapHost(u, "fixthreads.net");
        }
    });

    defineLinkPlugin({
        name: "ShortsToVideos",
        displayName: "YouTube Shorts to Videos",
        description: "YouTube Shorts links open as normal videos, with the full player and controls.",
        defaultEnabled: false,
        rewrite(u) {
            if (!isHost(u, /^(www\.|m\.)?youtube\.com$/)) return null;
            const m = u.pathname.match(/^\/shorts\/([\w-]{6,})/);
            return m ? "https://www.youtube.com/watch?v=" + m[1] : null;
        }
    });

    defineLinkPlugin({
        name: "YouTubeMusicToYouTube",
        displayName: "YouTube Music to YouTube",
        description: "music.youtube.com links become regular YouTube links, which everyone can play and preview.",
        defaultEnabled: false,
        rewrite(u) {
            if (!isHost(u, /^music\.youtube\.com$/) || u.pathname !== "/watch") return null;
            return swapHost(u, "www.youtube.com");
        }
    });

    defineLinkPlugin({
        name: "DesktopLinks",
        displayName: "Desktop Links",
        description: "Mobile links (m.youtube.com, en.m.wikipedia.org, mobile.twitter.com...) become their desktop versions.",
        defaultEnabled: false,
        rewrite(u) {
            const h = u.hostname.toLowerCase();
            let next = null;
            if (/^m\.(youtube|facebook|imdb|twitch|ebay|tiktok)\.com$/.test(h)) next = "www." + h.slice(2);
            else if (/^mobile\.(twitter|x)\.com$/.test(h)) next = h.slice(7);
            else if (/^([a-z-]+)\.m\.(wikipedia|wiktionary|wikiquote|wikibooks)\.org$/.test(h)) next = h.replace(".m.", ".");
            else if (/^m\.reddit\.com$/.test(h)) next = "www.reddit.com";
            return next ? swapHost(u, next) : null;
        }
    });

    defineLinkPlugin({
        name: "CleanAmazonLinks",
        displayName: "Clean Amazon Links",
        description: "Long Amazon product links are shortened to just the product (amazon.com/dp/ID).",
        defaultEnabled: false,
        rewrite(u) {
            if (!isHost(u, /^(www\.|smile\.)?amazon\.[a-z.]{2,6}$/)) return null;
            const m = u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i);
            return m ? "https://" + u.hostname.replace(/^smile\./, "www.") + "/dp/" + m[1].toUpperCase() : null;
        }
    });

    defineLinkPlugin({
        name: "UnwrapRedirects",
        displayName: "Unwrap Redirect Links",
        description: "Google, Facebook, YouTube and Steam redirect links are replaced by the address they point to.",
        defaultEnabled: false,
        rewrite(u) {
            const h = u.hostname.toLowerCase();
            let target = null;
            if (/^(www\.)?google\.[a-z.]+$/.test(h) && u.pathname === "/url") target = u.searchParams.get("q") || u.searchParams.get("url");
            else if (/^l\.(facebook|instagram)\.com$/.test(h)) target = u.searchParams.get("u");
            else if (/^(www\.)?youtube\.com$/.test(h) && u.pathname === "/redirect") target = u.searchParams.get("q");
            else if (/^steamcommunity\.com$/.test(h) && u.pathname === "/linkfilter/") target = u.searchParams.get("u") || u.searchParams.get("url");
            else if (/^out\.reddit\.com$/.test(h)) target = u.searchParams.get("url");
            return target && /^https?:\/\//.test(target) ? target : null;
        }
    });

    defineLinkPlugin({
        name: "UnwrapAmp",
        displayName: "Unwrap AMP Links",
        description: "Google AMP links are replaced by the real article address.",
        defaultEnabled: false,
        rewrite(u) {
            const h = u.hostname.toLowerCase();
            const m = u.pathname.match(/^\/amp\/s\/(.+)$/);
            if (/^(www\.)?google\.[a-z.]+$/.test(h) && m) return "https://" + m[1];
            if (/\.cdn\.ampproject\.org$/.test(h)) {
                const c = u.pathname.match(/^\/c\/s\/(.+)$/);
                return c ? "https://" + c[1] : null;
            }
            return null;
        }
    });

    defineLinkPlugin({
        name: "UniversalMusicLinks",
        displayName: "Universal Music Links",
        description: "Spotify, Apple Music, Deezer and Tidal links become song.link pages, so everyone can open them in their own app.",
        defaultEnabled: false,
        rewrite(u) {
            const h = u.hostname.toLowerCase();
            const music = /^open\.spotify\.com$/.test(h) && /^\/(track|album)\//.test(u.pathname)
                || /^music\.apple\.com$/.test(h)
                || /^(www\.)?deezer\.com$/.test(h) && /\/(track|album)\//.test(u.pathname)
                || /^(listen\.)?tidal\.com$/.test(h) && /\/(track|album)\//.test(u.pathname);
            return music ? "https://song.link/" + u.toString() : null;
        }
    });

    defineLinkPlugin({
        name: "NoLinkTextFragments",
        displayName: "Remove Highlight Fragments",
        description: "Removes #:~:text= highlight fragments that Chrome adds when you copy a link to selected text.",
        defaultEnabled: false,
        rewrite(u) {
            if (!/:~:text=/.test(u.hash)) return null;
            const keep = u.hash.split(":~:")[0];
            u.hash = keep === "#" ? "" : keep;
            return u.toString();
        }
    });

    defineLinkPlugin({
        name: "HttpsLinks",
        displayName: "HTTPS Links",
        description: "Plain http:// links are sent as https:// where the site is known to support it.",
        defaultEnabled: false,
        rewrite(u) {
            if (u.protocol !== "http:") return null;
            const known = /(^|\.)(google|youtube|wikipedia|github|reddit|twitter|x|amazon|discord|spotify|twitch|steamcommunity|steampowered|imgur|tiktok|instagram|facebook|microsoft|apple|roblox)\.(com|org|tv|net|gg)$/i;
            if (!known.test(u.hostname)) return null;
            u.protocol = "https:";
            return u.toString();
        }
    });
})();
