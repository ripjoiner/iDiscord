// Clear URLs: removes tracking junk (utm_source, fbclid, si=, ...) from links before you send them.
(function () {
    // Parameters that only exist to track where a click came from. Never needed for the link to work.
    const GLOBAL = [/^utm_/, /^fbclid$/, /^gclid$/, /^gclsrc$/, /^dclid$/, /^msclkid$/, /^mc_(cid|eid)$/, /^_ga$/, /^_gl$/, /^yclid$/,
        /^igshid$/, /^igsh$/, /^ref_src$/, /^ref_url$/, /^oly_(anon|enc)_id$/, /^__s$/, /^vero_(conv|id)$/, /^wickedid$/, /^_hsenc$/, /^_hsmi$/,
        /^mkt_tok$/, /^trk$/, /^trackingId$/, /^ttclid$/, /^twclid$/, /^li_fat_id$/, /^epik$/, /^s_cid$/];
    // Per site: tracking that's safe to drop there (but might mean something elsewhere).
    const SITES = [
        [/(^|\.)youtube\.com$|^youtu\.be$/, [/^si$/, /^feature$/, /^pp$/]],
        [/(^|\.)spotify\.com$/, [/^si$/, /^context$/, /^nd$/, /^dlsi$/]],
        [/(^|\.)(twitter|x)\.com$/, [/^s$/, /^t$/]],
        [/(^|\.)instagram\.com$/, [/^utm_/, /^igsh$/, /^img_index$/]],
        [/(^|\.)tiktok\.com$/, [/^is_from_webapp$/, /^sender_device$/, /^_r$/, /^_t$/, /^web_id$/]],
        [/(^|\.)amazon\.[a-z.]+$/, [/^ref$/, /^pf_rd_/, /^pd_rd_/, /^qid$/, /^sr$/, /^crid$/, /^sprefix$/, /^_encoding$/, /^content-id$/, /^psc$/]],
        [/(^|\.)reddit\.com$/, [/^share_id$/, /^rdt$/, /^correlation_id$/, /^ref$/, /^ref_source$/]]
    ];

    function cleanUrl(text) {
        let u;
        try { u = new URL(text); } catch (_) { return text; }
        if (!/^https?:$/.test(u.protocol) || !u.search) return text;
        const host = u.hostname.toLowerCase();
        const extra = SITES.filter(([re]) => re.test(host)).flatMap(([, list]) => list);
        let changed = false;
        Array.from(u.searchParams.keys()).forEach(key => {
            if (GLOBAL.concat(extra).some(re => re.test(key))) { u.searchParams.delete(key); changed = true; }
        });
        if (!changed) return text;
        let out = u.toString();
        if (!u.search) out = out.replace("?", ""); // URL keeps an empty "?" otherwise
        return out;
    }

    // Links inside message text. Leaves code blocks and inline code alone.
    function cleanText(content) {
        return content.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, i) => i % 2 ? part
            : part.replace(/<?(https?:\/\/[^\s<>"]+[^\s<>".,:;!?)\]}'])>?/g, (m, url) => m.replace(url, cleanUrl(url)))).join("");
    }

    iDiscord.definePlugin({
        name: "ClearURLs",
        displayName: "Clear URLs",
        description: "Removes tracking parameters (utm_source, fbclid, si=, and more) from links you send.",
        defaultEnabled: false,
        start(ctx) {
            ctx.api.network.add("clear-urls", req => {
                const isSend = req.method === "POST" && /^\/channels\/\d+\/messages$/.test(req.path);
                const isEdit = req.method === "PATCH" && /^\/channels\/\d+\/messages\/\d+$/.test(req.path);
                if (!(isSend || isEdit) || !req.body || typeof req.body.content !== "string") return;
                const content = cleanText(req.body.content);
                if (content !== req.body.content) return { body: Object.assign({}, req.body, { content }) };
            });
        },
        stop(ctx) { ctx.api.network.remove("clear-urls"); }
    });
    iDiscord.plugins.get("ClearURLs")._clean = cleanText;
})();
