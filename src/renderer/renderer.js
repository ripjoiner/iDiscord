// Runs inside Discord's page (main world), before Discord's own scripts.
// Plain JavaScript (no JSX/build step): React elements are made with React.createElement.
//
// Two jobs:
//   1. Hook Discord's webpack so the module that builds the settings sidebar calls US first.
//   2. When it does, add our own section ("iDiscord Settings") with its own pages.

(function () {
    "use strict";

    var NAME = "iDiscord";
    if (window[NAME]) return; // already running

    var SECTION_KEY = "idiscord_section";
    var native = window.iDiscordNative; // bridge from preload.js (may be missing in odd windows)

    var state = { patchedModules: 0, patchFailed: false, hookInstalled: false, layoutCalls: 0, errors: [] };

    function log(message) {
        try {
            if (native && native.log) native.log(message);
        } catch (_) {}
    }

    function fail(where, err) {
        var text = where + ": " + (err && err.stack ? err.stack : err);
        if (state.errors.length < 20) state.errors.push(text);
        log(text);
    }

    // Logs a reason ONCE per tag, so a failure leaves a trace without flooding the log.
    var diagSeen = {};
    var diagCount = 0;
    function diag(tag, text) {
        if (diagSeen[tag] || diagCount >= 40) return;
        diagSeen[tag] = true;
        diagCount++;
        log("diag " + tag + ": " + text);
    }

    // Every webpack instance we see being created (Discord now runs several).
    var instances = [];
    // The instance that owns Discord's settings module. Its React is the one that renders settings,
    // so anything we hand to settings (elements, hooks) must come from this instance.
    var settingsOwner = null;

    // ---------------------------------------------------------------------------------------
    // Crash capture: copy uncaught errors and React's error reports into our log file.
    // Without this a settings crash leaves no trace in loader.log.
    // ---------------------------------------------------------------------------------------
    var captured = 0;
    function capture(kind, text) {
        if (captured >= 30) return;
        captured++;
        log("captured " + kind + ": " + text);
    }
    function describe(v) {
        if (v && v.stack) return v.stack;
        try { return typeof v === "string" ? v : JSON.stringify(v); } catch (_) { return String(v); }
    }
    try {
        window.addEventListener("error", function (ev) {
            capture("error", describe(ev && (ev.error || ev.message)));
        });
        window.addEventListener("unhandledrejection", function (ev) {
            capture("rejection", describe(ev && ev.reason));
        });
        var origConsoleError = console.error;
        console.error = function () {
            try {
                var parts = [];
                for (var i = 0; i < arguments.length; i++) parts.push(describe(arguments[i]));
                var line = parts.join(" ");
                // React's crash reports and anything that names us; skip Discord's routine noise.
                if (/react|minified|component stack|invalid hook|not valid as a react child|iDiscord/i.test(line)) {
                    capture("console.error", line);
                }
            } catch (_) {}
            return origConsoleError.apply(this, arguments);
        };
    } catch (_) {}

    // ---------------------------------------------------------------------------------------
    // Settings store (backed by settings.json through the preload bridge)
    // ---------------------------------------------------------------------------------------
    var DEFAULTS = {
        enabled: true,
        developerMode: false,
        theme: "liquid-glass", // file name in src/themes without .css, or "none"
        wallpaper: "dusk",
        refraction: true,
        reduceTransparency: false,
        notch: true,                 // MacBook-style notch with quick DMs (full screen and windowed)
        menuBar: true,               // Discord's title bar as a macOS-style menu bar
        menuBarPins: [],             // servers pinned to the menu bar (right-click a server > Pin to menu bar)
        startupScreen: true,         // a Mac-style lock screen each time Discord starts
        smoothStartup: true,         // without the lock screen: Discord fades in once it's drawn
        fullScreen: false,           // open Discord in full screen (F11 switches); off unless you turn it on
        // Performance (see "Performance" below)
        perfMode: "auto",            // auto | quality | balanced | light
        pauseInBackground: true,     // stop animations while Discord isn't the active window
        reduceMotion: false,
        lighterChat: false,          // skip drawing messages that are scrolled out of view
        gpuRasterization: false,     // main process, needs a restart
        highPriority: false,         // main process, needs a restart
        autoUpdate: true,            // check GitHub for a new version now and then
        lastUpdateCheck: 0,
        communityPlugins: {}         // file -> { enabled, sha256 } for plugins you've allowed
    };
    var cache = null;

    var store = {
        all: function () {
            if (!cache) {
                var saved = {};
                try {
                    saved = (native && native.getSettings && native.getSettings()) || {};
                } catch (e) {
                    fail("getSettings", e);
                }
                cache = Object.assign({}, DEFAULTS, saved);
                // Full screen used to be on for everyone. It's now only on if you turned it on
                // yourself (fullScreenChoice is saved when you flip the switch).
                if (saved.fullScreenChoice !== true) cache.fullScreen = false;
            }
            return cache;
        },
        set: function (key, value) {
            var next = Object.assign({}, store.all());
            next[key] = value;
            cache = next;
            try {
                if (native && native.setSettings) native.setSettings(next);
            } catch (e) {
                fail("setSettings", e);
            }
            applyAppearance();
            if (key === "enabled" && typeof syncPlugins === "function") syncPlugins();
        }
    };

    // ---------------------------------------------------------------------------------------
    // Appearance: theme CSS, wallpaper, glass options
    // ---------------------------------------------------------------------------------------
    var STYLE_ID = "idiscord-theme";

    var WALLPAPERS = [
        { id: "dusk", name: "Dusk", preview: "radial-gradient(120% 90% at 12% 8%, #3a2a6b, transparent 55%), radial-gradient(90% 80% at 92% 20%, #6b2f4f, transparent 52%), radial-gradient(110% 90% at 70% 100%, #1d3b6b, transparent 60%), #0e0f16" },
        { id: "lagoon", name: "Lagoon", preview: "radial-gradient(120% 90% at 10% 10%, #0f4c5c, transparent 55%), radial-gradient(90% 80% at 95% 15%, #1b3f7a, transparent 55%), radial-gradient(110% 90% at 60% 105%, #0d5e57, transparent 60%), #0a1116" },
        { id: "graphite", name: "Graphite", preview: "radial-gradient(120% 90% at 15% 0%, #2c2f38, transparent 60%), radial-gradient(100% 90% at 100% 100%, #23252c, transparent 60%), #121317" },
        { id: "none", name: "Solid", preview: "#111218" }
    ];

    var themeList = null;
    function getThemes(fresh) {
        if (!themeList || fresh) {
            try {
                themeList = (native && native.getThemes && native.getThemes()) || [];
            } catch (e) {
                fail("getThemes", e);
                themeList = [];
            }
        }
        return themeList;
    }

    function onDomReady(fn) {
        if (typeof document === "undefined") return;
        if (document.head && document.body) return fn();
        document.addEventListener("DOMContentLoaded", fn, { once: true });
    }

    // Discord keeps adding stylesheets as chunks load. Keep ours last so equal-specificity rules win.
    var headObserver = null;
    function keepStyleLast(style) {
        if (headObserver || typeof MutationObserver !== "function") return;
        headObserver = new MutationObserver(function () {
            if (style.isConnected && style.parentNode.lastElementChild !== style) style.parentNode.appendChild(style);
        });
        headObserver.observe(document.head, { childList: true });
    }

    // ---------------------------------------------------------------------------------------
    // Liquid glass
    // ---------------------------------------------------------------------------------------
    // Each floating glass surface becomes a lens, following the model of ybouane/liquidglass:
    // a rounded rectangle whose edge is a curved bevel. Content behind the bevel is bent inward
    // (refraction), its colours split slightly at the rim (chromatic aberration), and light catches
    // the curve (specular highlights, rim light, fresnel). Instead of re-rendering the page in
    // WebGL, iDiscord bakes the lens into two small images per surface size, a displacement map and
    // a highlight map, and applies them with an SVG filter on backdrop-filter, which Chromium runs
    // on the GPU. Only at the Quality performance level.
    var LIQUID = {
        refraction: 1.0,   // how strongly the bevel bends what's behind it
        chroma: 0.16,      // colour split at the rim (fraction of the bend)
        specular: 0.45,    // highlights where light catches the curve
        edge: 0.45,        // rim light and inner stroke
        fresnel: 0.5,      // brightening at grazing angles
        saturation: 1.35
    };
    // What becomes glass, with its blur (px) and how deep its bevel is (px, capped by size).
    var LIQUID_TARGETS = [
        { sel: '[class^="panels_"],[class*=" panels_"]', blur: 1.5, bevel: 20 },
        { sel: '[class^="menu_"],[class*=" menu_"]', blur: 2, bevel: 16 },
        { sel: '[class^="popout_"],[class*=" popout_"]', blur: 2, bevel: 20 },
        { sel: '[class^="tooltip_"],[class*=" tooltip_"]', blur: 5, bevel: 10 },
        { sel: ':is([class^="base_"],[class*=" base_"])>:is([class^="content_"],[class*=" content_"])>:is([class^="sidebar_"],[class*=" sidebar_"])', blur: 2.5, bevel: 24 }
    ];
    var LIQUID_MAX_AREA = 1400 * 1000; // bigger surfaces keep the plain blur

    function rrSDF(px, py, bx, by, r) {
        var qx = Math.abs(px) - bx + r, qy = Math.abs(py) - by + r;
        return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
    }
    // Builds the displacement map and the highlight map for one surface size.
    // Returns { dispUrl, specUrl, scale }.
    function lensMaps(w, h, radius, bevel) {
        var hw = w / 2, hh = h / 2, r = Math.min(radius, hw, hh);
        var zR = Math.max(4, Math.min(bevel, Math.min(hw, hh) * 0.6));
        var R = LIQUID.refraction, refrPow = 1 - 1 / 1.5;
        var maxOff = zR * 1.4, scale = maxOff * 2;
        var disp = new Uint8ClampedArray(w * h * 4), spec = new Uint8ClampedArray(w * h * 4);
        var maxD = Math.min(hw, hh);
        // Light directions in screen space (y down), from the library's four-light setup.
        function nrm(x, y, z) { var l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; }
        var L1 = nrm(-0.6, -0.6, 1), H1 = nrm(L1[0], L1[1], L1[2] + 1);
        var L2 = nrm(0.6, 0.6, 1), H2 = nrm(L2[0], L2[1], L2[2] + 1);
        var L3 = nrm(0.1, -0.3, 1);
        var L4 = nrm(0, -0.9, 0.4), H4 = nrm(L4[0], L4[1], L4[2] + 1);
        for (var y = 0; y < h; y++) {
            for (var x = 0; x < w; x++) {
                var px = x + 0.5 - hw, py = y + 0.5 - hh;
                var sdf = rrSDF(px, py, hw, hh, r);
                var i = (y * w + x) * 4;
                var d = -sdf;
                var ox = 0, oy = 0, a = 0;
                if (d > 0) {
                    // Direction into the shape (gradient of the inside distance).
                    var gx = -(rrSDF(px + 1, py, hw, hh, r) - rrSDF(px - 1, py, hw, hh, r)) / 2;
                    var gy = -(rrSDF(px, py + 1, hw, hh, r) - rrSDF(px, py - 1, hw, hh, r)) / 2;
                    // Slope of the half-circle bevel: steep at the edge, flat past zR.
                    var slope = d >= zR ? 0 : Math.min(6, (zR - d) / Math.sqrt(d * (2 * zR - d)));
                    var hx = slope * gx, hy = slope * gy;
                    var depth = Math.min(1, d / zR);
                    // Biconvex refraction: entry + exit surface, plus a slight pull toward the centre.
                    ox = hx * refrPow * 2 * R * 16 + (-px / hw) * R * 5 * depth;
                    oy = hy * refrPow * 2 * R * 16 + (-py / hh) * R * 5 * depth;
                    var m = Math.hypot(ox, oy);
                    if (m > maxOff) { ox *= maxOff / m; oy *= maxOff / m; }
                    // Lighting on the bevel's surface normal.
                    var N = nrm(-hx, -hy, 1);
                    function dot(v) { return Math.max(0, N[0] * v[0] + N[1] * v[1] + N[2] * v[2]); }
                    // Highlights only where the edge turns a corner: a straight edge facing the light
                    // would otherwise light up as a fixed bar along the whole side.
                    var corner = Math.min(1, Math.abs(gx * gy) * 3.2);
                    var specT = (Math.pow(dot(H1), 40) + Math.pow(dot(H2), 40) * 0.6) * corner * LIQUID.specular;
                    var edge = Math.max(0, Math.min(1, 1 - d / (maxD * 0.35)));
                    var stroke = d <= 1.5 ? Math.min(1, d) : 0;
                    var glow = Math.max(0, 1 - d / 4) * 0.12 * LIQUID.edge;
                    var fres = Math.pow(1 - Math.abs(N[2]), 4) * LIQUID.fresnel * 0.5;
                    a = specT * 0.9 + edge * LIQUID.edge * 0.04 + glow + stroke * LIQUID.edge * 0.35 + fres * 0.25;
                }
                disp[i] = 128 + Math.round(ox / scale * 255);
                disp[i + 1] = 128 + Math.round(oy / scale * 255);
                disp[i + 2] = 128;
                disp[i + 3] = 255;
                spec[i] = spec[i + 1] = spec[i + 2] = 255;
                spec[i + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
            }
        }
        return { disp: disp, spec: spec, scale: scale };
    }
    function bakeLens(w, h, radius, bevel) {
        var m = lensMaps(w, h, radius, bevel);
        function toUrl(data) {
            var c = document.createElement("canvas");
            c.width = w; c.height = h;
            c.getContext("2d").putImageData(new ImageData(data, w, h), 0, 0);
            return c.toDataURL("image/png");
        }
        return { dispUrl: toUrl(m.disp), specUrl: toUrl(m.spec), scale: m.scale };
    }

    var liquid = { on: false, svg: null, lenses: {}, order: [], tracked: new Map(), ro: null, mo: null, timer: null };
    var SVGNS = "http://www.w3.org/2000/svg";
    function svgEl(tag, attrs) {
        var n = document.createElementNS(SVGNS, tag);
        for (var k in attrs) n.setAttribute(k, attrs[k]);
        return n;
    }
    // One <filter> per size: blur, bend each colour channel a little differently, recombine,
    // lift saturation, then lay the highlights on top.
    function lensFor(w, h, radius, target) {
        var key = w + "x" + h + "r" + radius + "b" + target.blur + "z" + target.bevel;
        if (liquid.lenses[key]) return liquid.lenses[key];
        var baked = bakeLens(w, h, radius, target.bevel);
        var id = "idiscord-lens-" + liquid.order.length + "-" + w + "x" + h;
        var f = svgEl("filter", { id: id, x: "0", y: "0", width: String(w), height: String(h), filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
        f.appendChild(svgEl("feGaussianBlur", { "in": "SourceGraphic", stdDeviation: String(target.blur), edgeMode: "duplicate", result: "blur" }));
        f.appendChild(svgEl("feImage", { href: baked.dispUrl, x: "0", y: "0", width: String(w), height: String(h), preserveAspectRatio: "none", result: "map" }));
        var c = LIQUID.chroma;
        [["r", 1 + c, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"], ["g", 1, "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"], ["b", 1 - c, "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"]].forEach(function (ch) {
            f.appendChild(svgEl("feDisplacementMap", { "in": "blur", in2: "map", scale: String(baked.scale * ch[1]), xChannelSelector: "R", yChannelSelector: "G", result: "d" + ch[0] }));
            f.appendChild(svgEl("feColorMatrix", { "in": "d" + ch[0], type: "matrix", values: ch[2], result: ch[0] }));
        });
        f.appendChild(svgEl("feBlend", { "in": "r", in2: "g", mode: "screen", result: "rg" }));
        f.appendChild(svgEl("feBlend", { "in": "rg", in2: "b", mode: "screen", result: "rgb" }));
        f.appendChild(svgEl("feColorMatrix", { "in": "rgb", type: "saturate", values: String(LIQUID.saturation), result: "glass" }));
        f.appendChild(svgEl("feImage", { href: baked.specUrl, x: "0", y: "0", width: String(w), height: String(h), preserveAspectRatio: "none", result: "spec" }));
        f.appendChild(svgEl("feComposite", { "in": "spec", in2: "glass", operator: "over" }));
        liquid.svg.appendChild(f);
        liquid.lenses[key] = id;
        liquid.order.push(key);
        // Keep the number of baked sizes small.
        while (liquid.order.length > 40) {
            var old = liquid.order.shift(), oldId = liquid.lenses[old];
            delete liquid.lenses[old];
            var node = document.getElementById(oldId);
            if (node) node.remove();
        }
        return id;
    }
    function lensUp(el) {
        var t = liquid.tracked.get(el);
        if (!t || !el.isConnected) return;
        // Layout size, not the on-screen box: Discord scales menus in as they open, and the lens
        // should be built once for the final size rather than for every animation frame.
        var w = el.offsetWidth, h = el.offsetHeight;
        if (w < 8 || h < 8 || w * h > LIQUID_MAX_AREA) { el.style.removeProperty("backdrop-filter"); return; }
        var radius = Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12);
        var id = lensFor(w, h, radius, t.target);
        if (t.id !== id) {
            t.id = id;
            el.style.setProperty("backdrop-filter", "url(#" + id + ")", "important");
            el.style.setProperty("-webkit-backdrop-filter", "url(#" + id + ")", "important");
        }
    }
    function lensScan() {
        if (!liquid.on) return;
        LIQUID_TARGETS.forEach(function (target) {
            var list;
            try { list = document.querySelectorAll(target.sel); } catch (_) { return; }
            for (var i = 0; i < list.length; i++) {
                var el = list[i];
                if (liquid.tracked.has(el)) continue;
                if (el.closest && el.closest("[class*=\"modal_\"]") && !/menu_|popout_|tooltip_/.test(el.className)) continue;
                liquid.tracked.set(el, { target: target, id: null });
                liquid.ro.observe(el);
                lensUp(el);
            }
        });
        liquid.tracked.forEach(function (t, el) { if (!el.isConnected) { liquid.ro.unobserve(el); liquid.tracked.delete(el); } });
    }
    function startLiquid() {
        if (liquid.on || typeof ResizeObserver === "undefined" || !document.body) return;
        liquid.on = true;
        liquid.svg = svgEl("svg", { id: "idiscord-lenses", width: "0", height: "0", "aria-hidden": "true", style: "position:absolute;width:0;height:0;pointer-events:none" });
        document.body.appendChild(liquid.svg);
        liquid.ro = new ResizeObserver(function (entries) { entries.forEach(function (e) { lensUp(e.target); }); });
        // New menus, popouts and tooltips appear all the time; look for them when the page changes.
        liquid.mo = new MutationObserver(function () {
            if (liquid.timer) return;
            liquid.timer = setTimeout(function () { liquid.timer = null; lensScan(); }, 16);
        });
        liquid.mo.observe(document.body, { childList: true, subtree: true });
        document.documentElement.setAttribute("data-idiscord-liquid", "on");
        lensScan();
        log("liquid glass on");
    }
    function stopLiquid() {
        if (!liquid.on) return;
        liquid.on = false;
        if (liquid.mo) liquid.mo.disconnect();
        if (liquid.ro) liquid.ro.disconnect();
        liquid.tracked.forEach(function (t, el) { el.style.removeProperty("backdrop-filter"); el.style.removeProperty("-webkit-backdrop-filter"); });
        liquid.tracked.clear();
        if (liquid.svg) liquid.svg.remove();
        liquid.svg = null; liquid.lenses = {}; liquid.order = [];
        document.documentElement.removeAttribute("data-idiscord-liquid");
    }

    // ---------------------------------------------------------------------------------------
    // Notch
    // ---------------------------------------------------------------------------------------
    // A MacBook-style notch at the top centre of the window: black, flush with the top edge, with
    // rounded lower corners and the small inward curves where it meets the edge. It shows who is
    // typing to you and pops out with new direct messages; click it for quick DMs and servers.
    // Your servers in Discord's order (folders opened up), with unread and mention counts.
    function guildModel() {
        var sorted = findStore("SortedGuildStore"), guilds = findStore("GuildStore");
        var reads = findStore("GuildReadStateStore"), sel = findStore("SelectedGuildStore");
        var groups = [];
        try {
            if (sorted && typeof sorted.getGuildFolders === "function") {
                (sorted.getGuildFolders() || []).forEach(function (f) {
                    groups.push({ folderId: f.folderId, name: f.folderName, color: f.folderColor, ids: (f.guildIds || []).slice() });
                });
            } else {
                var flat = sorted && typeof sorted.getFlatGuildIds === "function" ? sorted.getFlatGuildIds() || [] :
                    guilds && typeof guilds.getGuilds === "function" ? Object.keys(guilds.getGuilds() || {}) : [];
                flat.forEach(function (id) { groups.push({ ids: [id] }); });
            }
        } catch (_) {}
        var current = null;
        try { current = sel && sel.getGuildId ? sel.getGuildId() : null; } catch (_) {}
        function guild(id) {
            var g = null;
            try { g = guilds && guilds.getGuild ? guilds.getGuild(id) : null; } catch (_) {}
            if (!g) return null;
            var unread = false, mentions = 0;
            try { unread = !!(reads && reads.hasUnread && reads.hasUnread(id)); } catch (_) {}
            try { mentions = (reads && reads.getMentionCount && reads.getMentionCount(id)) || 0; } catch (_) {}
            return { type: "guild", id: String(id), name: g.name || "Server", icon: guildIconURL(g), selected: String(id) === String(current), unread: unread, mentions: mentions };
        }
        var items = [];
        groups.forEach(function (gr) {
            var list = gr.ids.map(guild).filter(Boolean);
            if (!list.length) return;
            if (gr.folderId === undefined || gr.folderId === null || list.length < 2) { list.forEach(function (x) { items.push(x); }); return; }
            items.push({
                type: "folder", id: "folder-" + gr.folderId, name: gr.name || list.slice(0, 3).map(function (x) { return x.name; }).join(", "),
                color: gr.color, guilds: list,
                selected: list.some(function (x) { return x.selected; }), unread: list.some(function (x) { return x.unread; }),
                mentions: list.reduce(function (n, x) { return n + x.mentions; }, 0)
            });
        });
        return { home: !current, items: items };
    }
    function guildIconURL(g) {
        try {
            if (typeof g.getIconURL === "function") {
                var u = g.getIconURL(128, false);
                if (typeof u === "string" && /^(https?|data|blob):/.test(u)) return u;
            }
        } catch (_) {}
        return g.icon ? "https://cdn.discordapp.com/icons/" + g.id + "/" + g.icon + ".webp?size=128" : null;
    }
    function initialsOf(name) {
        return String(name).split(/\s+/).filter(Boolean).slice(0, 3).map(function (w) { return w[0]; }).join("").toUpperCase() || "?";
    }


    function navigatePath(path) {
        var go = discordRouter();
        if (go) { try { go(path); return; } catch (e) { fail("navigate", e); } }
        try { history.pushState(null, "", path); window.dispatchEvent(new PopStateEvent("popstate")); } catch (_) {}
    }
    // Opens a server the way Discord's own column does, so it returns you to your last channel.
    function openGuild(id) {
        var nav = document.querySelector('[data-list-item-id="guildsnav___' + id + '"]');
        if (nav) { nav.click(); return; }
        var path = "/channels/" + id;
        try {
            var sc = findStore("SelectedChannelStore");
            var last = sc && sc.getLastSelectedChannelId ? sc.getLastSelectedChannelId(id) : null;
            if (last) path += "/" + last;
        } catch (_) {}
        navigatePath(path);
    }
    var routerFn;
    function discordRouter() {
        if (routerFn !== undefined) return routerFn;
        routerFn = null;
        findExports(function (e) {
            if (!e || typeof e !== "object") return false;
            for (var k in e) {
                try {
                    var v = e[k];
                    if (typeof v === "function" && Function.prototype.toString.call(v).indexOf("transitionTo - Transitioning to") !== -1) { routerFn = v; return true; }
                } catch (_) {}
            }
            return false;
        });
        return routerFn;
    }


    // What a message says, in one line.
    function notchPreview(m) {
        if (!m) return "";
        var t = String(m.content || "").replace(/\s+/g, " ").trim();
        if (t) return t.length > 140 ? t.slice(0, 139) + "\u2026" : t;
        if (m.attachments && m.attachments.length) return "Sent an attachment";
        if (m.sticker_items && m.sticker_items.length || m.stickerItems && m.stickerItems.length) return "Sent a sticker";
        if (m.embeds && m.embeds.length) return "Sent a link";
        return "Sent a message";
    }
    function notchMe() {
        try { var u = findStore("UserStore"); var me = u && u.getCurrentUser && u.getCurrentUser(); return me ? me.id : null; } catch (_) { return null; }
    }
    function notchUserName(u) { return u ? (u.globalName || u.global_name || u.username || "Someone") : "Someone"; }
    function notchAvatar(u, size) {
        try { if (u && typeof u.getAvatarURL === "function") { var a = u.getAvatarURL(undefined, size || 64); if (typeof a === "string") return a; } } catch (_) {}
        return null;
    }
    // A DM or group DM as the notch shows it.
    function notchChannel(ch) {
        var users = findStore("UserStore"), reads = findStore("ReadStateStore"), typing = findStore("TypingStore"), msgs = findStore("MessageStore");
        var me = notchMe();
        var ids = (ch.recipients || ch.rawRecipients || []).map(function (r) { return r && r.id ? r.id : r; });
        var people = ids.map(function (id) { try { return users && users.getUser ? users.getUser(id) : null; } catch (_) { return null; } }).filter(Boolean);
        var name = ch.name || people.map(notchUserName).join(", ") || "Direct Message";
        var avatar = null;
        if (ch.type === 3 && ch.icon) avatar = "https://cdn.discordapp.com/channel-icons/" + ch.id + "/" + ch.icon + ".webp?size=64";
        else if (people[0]) avatar = notchAvatar(people[0], 64);
        var who = [];
        try {
            var t = typing && typing.getTypingUsers ? typing.getTypingUsers(ch.id) || {} : {};
            Object.keys(t).forEach(function (uid) { if (uid !== me) { var u = users && users.getUser ? users.getUser(uid) : null; who.push(notchUserName(u)); } });
        } catch (_) {}
        var mentions = 0, unread = false, last = "";
        try { mentions = (reads && reads.getMentionCount && reads.getMentionCount(ch.id)) || 0; } catch (_) {}
        try { unread = !!(reads && reads.hasUnread && reads.hasUnread(ch.id)); } catch (_) {}
        try {
            var list = msgs && msgs.getMessages ? msgs.getMessages(ch.id) : null;
            var lm = list && (typeof list.last === "function" ? list.last() : (list._array && list._array[list._array.length - 1]));
            if (lm) last = (lm.author && lm.author.id === me ? "You: " : "") + notchPreview(lm);
        } catch (_) {}
        return { id: ch.id, name: name, avatar: avatar, typing: who, mentions: mentions, unread: unread, last: last, sort: String(ch.lastMessageId || ch.last_message_id || ch.id) };
    }
    function snowflakeDesc(a, b) { return a.length !== b.length ? b.length - a.length : (a < b ? 1 : a > b ? -1 : 0); }
    function notchDMs(limit) {
        var chans = findStore("ChannelStore"), list = [];
        try {
            var raw = chans && chans.getSortedPrivateChannels ? chans.getSortedPrivateChannels() :
                chans && chans.getMutablePrivateChannels ? Object.values(chans.getMutablePrivateChannels()) : [];
            list = (raw || []).filter(function (c) { return c && (c.type === 1 || c.type === 3); }).map(notchChannel);
        } catch (e) { diag("notchDMs", "couldn't read DMs: " + (e && e.message)); }
        list.sort(function (a, b) { return (b.mentions > 0) - (a.mentions > 0) || snowflakeDesc(a.sort, b.sort); });
        return list.slice(0, limit || 6);
    }
    // Discord's own "send message" action, for quick replies.
    var sendFn;
    function notchSender() {
        if (sendFn !== undefined) return sendFn;
        sendFn = null;
        var mod = findExports(function (e) {
            return e && typeof e === "object" && e["__idiscordProbe" + Math.random()] === undefined &&
                typeof e.sendMessage === "function" && typeof e.editMessage === "function" && typeof e.deleteMessage === "function";
        }, true);
        if (mod) sendFn = function (channelId, text) { return mod.sendMessage(channelId, { content: text, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] }, undefined, {}); };
        return sendFn;
    }

    var NOTCH_CSS = [
        '#idiscord-notch{position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:1003;font-family:var(--font-primary,system-ui);color:#fff;pointer-events:none}',
        '.idn-shape{position:relative;pointer-events:auto;background:#000;width:186px;height:32px;border-radius:0 0 12px 12px;overflow:visible;cursor:pointer;',
        'transition:width .42s cubic-bezier(.32,.72,0,1),height .42s cubic-bezier(.32,.72,0,1),border-radius .42s cubic-bezier(.32,.72,0,1),box-shadow .3s}',
        // The inward curves where the notch meets the top edge.
        '.idn-shape::before,.idn-shape::after{content:"";position:absolute;top:0;width:10px;height:10px;pointer-events:none}',
        '.idn-shape::before{left:-10px;background:radial-gradient(circle at 0 100%,transparent 9.5px,#000 10px)}',
        '.idn-shape::after{right:-10px;background:radial-gradient(circle at 100% 100%,transparent 9.5px,#000 10px)}',
        '.idn-clip{position:absolute;inset:0;overflow:hidden;border-radius:inherit}',
        '#idiscord-notch[data-mode="live"] .idn-shape{width:300px}',
        // In a normal window: just below Discord's title bar (which stays draggable).
        '#idiscord-notch[data-window="windowed"]{top:var(--idn-top,0px)}',
        // In a window with nothing to show: a thin pill under the bar; full size on hover.
        '#idiscord-notch[data-window="windowed"][data-mode="rest"] .idn-shape{width:120px;height:5px;border-radius:0 0 5px 5px;opacity:.7}',
        '#idiscord-notch[data-window="windowed"][data-mode="rest"] .idn-shape::before,#idiscord-notch[data-window="windowed"][data-mode="rest"] .idn-shape::after{display:none}',
        '#idiscord-notch[data-window="windowed"][data-mode="rest"] .idn-shape:hover{width:186px;height:32px;border-radius:0 0 12px 12px;opacity:1}',
        '#idiscord-notch[data-mode="peek"] .idn-shape{width:440px;height:64px;border-radius:0 0 24px 24px;box-shadow:0 10px 28px rgba(0,0,0,.35)}',
        '#idiscord-notch[data-mode="open"] .idn-shape{width:480px;border-radius:0 0 28px 28px;cursor:default;box-shadow:0 18px 50px rgba(0,0,0,.5)}',
        '.idn-part{position:absolute;left:0;right:0;top:0;opacity:0;pointer-events:none;transition:opacity .18s}',
        '#idiscord-notch[data-mode="live"] .idn-live,#idiscord-notch[data-mode="peek"] .idn-peek,#idiscord-notch[data-mode="open"] .idn-open{opacity:1;pointer-events:auto;transition-delay:.12s}',
        '.idn-live{height:32px;display:flex;align-items:center;gap:8px;padding:0 12px 0 10px;box-sizing:border-box;font-size:12px;font-weight:500;color:#d9d6e6}',
        '.idn-av{border-radius:50%;flex:none;object-fit:cover;background:#3a3a44;display:flex;align-items:center;justify-content:center;font-weight:700;color:#fff;overflow:hidden}',
        '.idn-sq{border-radius:28%}',
        '.idn-grow{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}',
        '.idn-dots{display:flex;gap:3px}.idn-dots i{width:4px;height:4px;border-radius:50%;background:#fff;animation:idnType 1.2s infinite}',
        '.idn-dots i:nth-child(2){animation-delay:.2s}.idn-dots i:nth-child(3){animation-delay:.4s}',
        '@keyframes idnType{0%,80%,100%{opacity:.25}40%{opacity:1}}',
        '.idn-badge{min-width:18px;height:18px;padding:0 5px;box-sizing:border-box;border-radius:9px;background:#ff3b30;font-size:11px;font-weight:700;line-height:18px;text-align:center;color:#fff;flex:none}',
        '.idn-peek{height:64px;display:flex;align-items:center;gap:12px;padding:0 18px 0 14px;box-sizing:border-box}',
        '.idn-name{font-size:13px;font-weight:600;color:#fff}.idn-sub{font-size:12.5px;color:#c9c6d6;margin-top:2px}',
        '.idn-time{font-size:11px;color:#9a96aa;flex:none}',
        '.idn-open{padding:12px 14px 16px;box-sizing:border-box;display:flex;flex-direction:column;gap:4px}',
        '.idn-head{display:flex;align-items:center;justify-content:space-between;padding:0 4px 8px}',
        '.idn-tabs{display:flex;padding:3px;border-radius:12px;background:rgba(255,255,255,.08);gap:2px}',
        '.idn-tab{height:28px;padding:0 15px;border:0;border-radius:9px;font:600 13px var(--font-primary,system-ui);cursor:pointer;background:transparent;color:#d9d6e6}',
        '.idn-tab[aria-selected="true"]{background:rgba(255,255,255,.92);color:#0b0b10}',
        '.idn-x{width:28px;height:28px;border:0;border-radius:50%;background:rgba(255,255,255,.1);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}',
        '.idn-row{display:flex;align-items:center;gap:12px;padding:8px 10px;border-radius:14px;cursor:pointer;border:0;background:transparent;color:inherit;font:inherit;text-align:left;width:100%}',
        '.idn-row:hover,.idn-row:focus-visible,.idn-row[data-current]{background:rgba(255,255,255,.1);outline:none}',
        '.idn-dot{width:8px;height:8px;border-radius:50%;background:#fff;flex:none}',
        '.idn-empty{font-size:12.5px;color:#9a96aa;padding:10px;text-align:center}',
        '.idn-input{display:flex;gap:8px;margin-top:8px}',
        '.idn-input input{flex:1;height:40px;border:0;border-radius:20px;background:rgba(255,255,255,.1);color:#fff;font:13px var(--font-primary,system-ui);padding:0 16px;outline:none;min-width:0}',
        '.idn-input input::placeholder{color:#9a96aa}',
        '.idn-send{width:40px;height:40px;border:0;border-radius:50%;background:#5865f2;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;flex:none}',
        // Live Activities
        '#idiscord-notch[data-mode="live"][data-act] .idn-shape{width:240px}',
        '.idn-live.idn-split{justify-content:space-between;color:#fff}',
        '.idn-side{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}',
        '.idn-green{color:#3fd28a}.idn-blue{color:#8fb4ff}.idn-red{color:#ff6a60}',
        '.idn-stack{display:flex}.idn-stack .idn-av{box-shadow:0 0 0 2px #000}.idn-stack .idn-av+.idn-av{margin-left:-6px}',
        '.idn-stack .idn-av[data-speaking],.idn-people .idn-av[data-speaking]{box-shadow:0 0 0 2px #3fd28a}',
        '.idn-eq{display:flex;align-items:center;gap:2px;height:14px}.idn-eq i{width:3px;height:14px;border-radius:2px;background:#1ed760;animation:idnBar .9s ease-in-out infinite}',
        '.idn-eq i:nth-child(2){animation-delay:.15s}.idn-eq i:nth-child(3){animation-delay:.3s}.idn-eq i:nth-child(4){animation-delay:.45s}',
        '@keyframes idnBar{0%,100%{transform:scaleY(.35)}50%{transform:scaleY(1)}}',
        '.idn-livedot{width:7px;height:7px;border-radius:50%;background:#ff3b30;animation:idnPulse 1.6s ease-in-out infinite}',
        '@keyframes idnPulse{0%,100%{opacity:1}50%{opacity:.35}}',
        '.idn-ring{width:18px;height:18px;border-radius:50%;display:flex;align-items:center;justify-content:center}.idn-ring::after{content:"";width:12px;height:12px;border-radius:50%;background:#000}',
        '.idn-now{padding:2px 4px 2px}',
        '.idn-nowhead{display:flex;align-items:center;justify-content:space-between;gap:12px}',
        '.idn-people{display:flex;gap:12px;margin-top:14px;flex-wrap:wrap}',
        '.idn-person{display:flex;flex-direction:column;align-items:center;gap:6px;width:56px;font-size:11px;color:#d9d6e6;text-align:center}',
        '.idn-person span{max-width:56px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.idn-btns{display:flex;gap:10px;margin-top:16px}',
        '.idn-btn{flex:1;height:40px;border:0;border-radius:12px;background:rgba(255,255,255,.12);color:#fff;font:600 13px var(--font-primary,system-ui);display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer}',
        '.idn-btn:hover{background:rgba(255,255,255,.18)}.idn-btn[aria-pressed="true"]{background:#fff;color:#000}',
        '.idn-btn.idn-leave{background:#ff3b30}.idn-btn.idn-leave:hover{background:#ff5247}',
        '.idn-art{width:64px;height:64px;border-radius:14px;flex:none;object-fit:cover;background:linear-gradient(135deg,#ff7a59,#b03aa8)}',
        '.idn-progress{margin-top:16px;height:5px;border-radius:3px;background:rgba(255,255,255,.15);overflow:hidden}.idn-progress i{display:block;height:100%;border-radius:3px;background:#fff;transition:width .9s linear}',
        '.idn-times{display:flex;justify-content:space-between;margin-top:6px;font-size:11px;color:#9a96aa;font-variant-numeric:tabular-nums}',
        '.idn-switch{display:flex;justify-content:center;gap:6px;margin-top:14px}.idn-switch button{width:7px;height:7px;padding:0;border:0;border-radius:50%;background:rgba(255,255,255,.3);cursor:pointer}.idn-switch button[aria-current="true"]{background:#fff}'
    ].join("\n");

    var notch = { on: false, root: null, mode: "rest", tab: "friends", peek: null, peekT: 0, current: null, unsub: [], style: null };

    function nEl(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
    function nAvatar(url, name, size, square) {
        var box = nEl("div", "idn-av" + (square ? " idn-sq" : ""));
        box.style.width = box.style.height = size + "px";
        box.style.fontSize = Math.round(size * 0.36) + "px";
        if (url) { var img = nEl("img"); img.alt = ""; img.src = url; img.style.width = img.style.height = "100%"; img.style.objectFit = "cover"; img.draggable = false; box.appendChild(img); }
        else box.textContent = initialsOf(name || "?");
        return box;
    }
    function nTyping() { var d = nEl("div", "idn-dots"); d.appendChild(nEl("i")); d.appendChild(nEl("i")); d.appendChild(nEl("i")); d.setAttribute("aria-hidden", "true"); return d; }
    function nBadge(n) { return nEl("div", "idn-badge", n > 99 ? "99+" : String(n)); }

    // ---- Live Activities: what's happening right now, shown in the notch.
    // Voice calls, a stream you're watching (or giving), a file uploading and your Spotify song.
    // Each comes from Discord's own data; anything Discord doesn't expose here is simply left out.
    var SVG = {
        speaker: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6.5v3h2.5L9 12.5v-9L5.5 6.5z" fill="currentColor"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>',
        mic: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="6" y="2" width="4" height="8" rx="2" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>',
        deaf: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 10V8a5.5 5.5 0 0 1 11 0v2" stroke="currentColor" stroke-width="1.5" fill="none"/><rect x="2" y="9" width="3" height="5" rx="1.2" fill="currentColor"/><rect x="11" y="9" width="3" height="5" rx="1.2" fill="currentColor"/></svg>',
        screen: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="9" rx="1.5" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M5.5 14h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
        leave: '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9.2c-2.5 0-4.8.5-6.8 1.5-.6.3-.9.9-.9 1.5v2.2c0 .5.5.9 1 .8l3.1-.7c.4-.1.7-.5.7-.9V12c1.9-.6 3.9-.6 5.8 0v1.6c0 .4.3.8.7.9l3.1.7c.5.1 1-.3 1-.8v-2.2c0-.6-.3-1.2-.9-1.5-2-1-4.3-1.5-6.8-1.5z" fill="currentColor"/></svg>',
        eye: '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" stroke="currentColor" stroke-width="1.4" fill="none"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
        up: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    };
    function nHtml(tag, cls, html) { var n = nEl(tag, cls); n.innerHTML = html; return n; }
    function clock(ms) {
        var t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = t % 60;
        return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (sec < 10 ? "0" : "") + sec;
    }
    function storeCall(name, fn) {
        var st = findStore(name);
        if (!st || typeof st[fn] !== "function") return undefined;
        try { return st[fn].apply(st, Array.prototype.slice.call(arguments, 2)); } catch (_) { return undefined; }
    }
    // Discord's own action modules (mute, deafen, leave), found once.
    var actionMods = {};
    function actionModule(key, fns) {
        if (actionMods[key] !== undefined) return actionMods[key];
        actionMods[key] = findExports(function (e) {
            if (!e || typeof e !== "object" || e["__idiscordProbe" + Math.random()] !== undefined) return false;
            return fns.every(function (f) { return typeof e[f] === "function"; });
        }, true) || null;
        return actionMods[key];
    }
    function clickDiscord(labels) {
        for (var i = 0; i < labels.length; i++) {
            var all = document.querySelectorAll('[aria-label="' + labels[i] + '"]');
            for (var j = 0; j < all.length; j++) {
                if (all[j].closest("#idiscord-menubar")) continue;     // Discord's own, not ours
                all[j].click(); return true;
            }
        }
        return false;
    }

    var voiceSince = {};
    function voiceActivity() {
        var vc = storeCall("SelectedChannelStore", "getVoiceChannelId");
        if (!vc) return null;
        var ch = storeCall("ChannelStore", "getChannel", vc);
        var states = storeCall("VoiceStateStore", "getVoiceStatesForChannel", vc) || {};
        var ids = Array.isArray(states) ? states.map(function (v) { return v.userId || v.user_id; }) : Object.keys(states);
        var me = notchMe();
        ids.sort(function (a, b) { return (a === me) - (b === me); });
        var people = ids.slice(0, 8).map(function (id) {
            var u = storeCall("UserStore", "getUser", id);
            return { id: id, name: id === me ? "You" : notchUserName(u), avatar: notchAvatar(u, 64), speaking: !!storeCall("SpeakingStore", "isSpeaking", id) };
        });
        if (!voiceSince[vc]) {
            var saved = 0;
            try { saved = parseInt(sessionStorage.getItem("idiscord-voice-" + vc), 10) || 0; } catch (_) {}
            voiceSince[vc] = saved || Date.now();
            try { sessionStorage.setItem("idiscord-voice-" + vc, String(voiceSince[vc])); } catch (_) {}
        }
        var guild = ch && (ch.guild_id || ch.guildId) ? storeCall("GuildStore", "getGuild", ch.guild_id || ch.guildId) : null;
        return {
            kind: "voice", key: "voice:" + vc + ":" + ids.join(","),
            title: ch ? (ch.name || (ch.type === 1 || ch.type === 3 ? "Call" : "Voice")) : "Voice",
            sub: guild ? guild.name + " · voice" : "Call",
            since: voiceSince[vc], people: people,
            muted: !!storeCall("MediaEngineStore", "isSelfMute"), deafened: !!storeCall("MediaEngineStore", "isSelfDeaf"),
            channelId: vc, guildId: ch ? (ch.guild_id || ch.guildId) : null
        };
    }
    function streamActivity() {
        var me = notchMe();
        var all = storeCall("ApplicationStreamingStore", "getAllActiveStreams") || [];
        var mine = storeCall("ApplicationStreamingStore", "getCurrentUserActiveStream");
        var watching = (all || []).filter(function (st) { return st && st.ownerId && st.ownerId !== me && st.state !== "ENDED"; })[0];
        var stream = watching || mine;
        if (!stream || !stream.ownerId) return null;
        var own = stream.ownerId === me;
        var owner = storeCall("UserStore", "getUser", stream.ownerId);
        var viewers = (storeCall("ApplicationStreamingStore", "getViewerIds", stream) || []).length;
        var acts = storeCall("PresenceStore", "getActivities", stream.ownerId) || [];
        var game = (acts.filter(function (a) { return a && a.type === 0; })[0] || {}).name;
        return {
            kind: "stream", key: "stream:" + stream.ownerId + ":" + stream.channelId,
            title: own ? "You're live" : notchUserName(owner) + "'s stream", sub: game ? "Playing " + game : "Screen share",
            avatar: notchAvatar(owner, 64), viewers: viewers, own: own, channelId: stream.channelId, guildId: stream.guildId
        };
    }
    var uploads = {};
    function uploadActivity() {
        var list = Object.keys(uploads).map(function (k) { return uploads[k]; });
        if (!list.length) return null;
        var u = list[list.length - 1];
        return { kind: "upload", key: "upload:" + u.id, title: u.name, sub: u.where || "Uploading", pct: u.pct, size: u.size, sent: u.sent, more: list.length - 1 };
    }
    function musicActivity() {
        var me = notchMe();
        var a = storeCall("SpotifyStore", "getActivity", false) || storeCall("SpotifyStore", "getActivity");
        if (!a) a = (storeCall("PresenceStore", "getActivities", me) || []).filter(function (x) { return x && x.type === 2 && /spotify/i.test(x.name || ""); })[0];
        if (!a || !a.details) return null;
        var img = a.assets && a.assets.large_image ? String(a.assets.large_image) : "";
        var art = /^spotify:/.test(img) ? "https://i.scdn.co/image/" + img.slice(8) : null;
        var ts = a.timestamps || {};
        return {
            kind: "music", key: "music:" + (a.sync_id || a.details), title: a.details, sub: String(a.state || "").replace(/;\s*/g, ", "),
            art: art, start: Number(ts.start) || 0, end: Number(ts.end) || 0, track: a.sync_id || null
        };
    }
    // Most important first: a call, then an upload in progress, then a stream, then music.
    function liveActivities() {
        var out = [];
        [voiceActivity, uploadActivity, streamActivity, musicActivity].forEach(function (f) {
            try { var a = f(); if (a) out.push(a); } catch (e) { diag("live:" + f.name, (e && e.message) || String(e)); }
        });
        return out;
    }

    // Compact: one thing on each side of the notch.
    function liveCompact(a, box) {
        box.className = "idn-part idn-live idn-split";
        var left, right;
        if (a.kind === "voice") {
            left = nEl("div", "idn-side idn-green"); left.innerHTML = SVG.speaker; left.appendChild(nEl("span", "idn-timer", clock(Date.now() - a.since)));
            right = nEl("div", "idn-stack");
            a.people.slice(0, 3).forEach(function (p) { var av = nAvatar(p.avatar, p.name, 20); if (p.speaking) av.setAttribute("data-speaking", ""); right.appendChild(av); });
        } else if (a.kind === "music") {
            left = a.art ? nEl("img", "idn-av idn-sq") : nEl("div", "idn-av idn-sq");
            left.style.cssText = "width:20px;height:20px;border-radius:5px;background:linear-gradient(135deg,#ff7a59,#b03aa8)";
            if (a.art) { left.src = a.art; left.alt = ""; }
            right = nHtml("div", "idn-eq", "<i></i><i></i><i></i><i></i>");
        } else if (a.kind === "stream") {
            left = nEl("div", "idn-side idn-red"); left.appendChild(nEl("div", "idn-livedot")); left.appendChild(nEl("span", null, "LIVE"));
            right = nEl("div", "idn-side"); right.innerHTML = SVG.eye; right.appendChild(nEl("span", null, String(a.viewers)));
        } else {
            left = nEl("div", "idn-side idn-blue"); left.innerHTML = SVG.up;
            right = nEl("div", "idn-ring"); right.style.background = "conic-gradient(#8fb4ff 0 " + (a.pct || 0) + "%, rgba(255,255,255,.15) " + (a.pct || 0) + "% 100%)";
        }
        box.appendChild(left); box.appendChild(right);
    }

    // Opened: the full activity, with its controls.
    function liveFull(a, box) {
        var wrap = nEl("div", "idn-now");
        var head = nEl("div", "idn-nowhead");
        if (a.kind === "voice") {
            var t = nEl("div", "idn-grow"); t.appendChild(nEl("div", "idn-name", a.title)); t.appendChild(nEl("div", "idn-sub", a.sub));
            head.appendChild(t);
            var timer = nEl("div", "idn-side idn-green idn-timer", clock(Date.now() - a.since)); timer.style.fontSize = "14px";
            head.appendChild(timer);
            wrap.appendChild(head);
            var people = nEl("div", "idn-people");
            a.people.slice(0, 6).forEach(function (p) {
                var d = nEl("div", "idn-person"); var av = nAvatar(p.avatar, p.name, 44);
                if (p.speaking) av.setAttribute("data-speaking", "");
                d.appendChild(av); d.appendChild(nEl("span", null, p.name)); people.appendChild(d);
            });
            wrap.appendChild(people);
            var btns = nEl("div", "idn-btns");
            var mute = nHtml("button", "idn-btn", SVG.mic); mute.setAttribute("aria-label", a.muted ? "Unmute" : "Mute"); mute.setAttribute("aria-pressed", a.muted ? "true" : "false");
            mute.addEventListener("click", function (e) { e.stopPropagation(); var m = actionModule("audio", ["toggleSelfMute", "toggleSelfDeaf"]); if (m) m.toggleSelfMute(); else clickDiscord(["Mute", "Unmute"]); setTimeout(notchRefresh, 150); });
            var deaf = nHtml("button", "idn-btn", SVG.deaf); deaf.setAttribute("aria-label", a.deafened ? "Undeafen" : "Deafen"); deaf.setAttribute("aria-pressed", a.deafened ? "true" : "false");
            deaf.addEventListener("click", function (e) { e.stopPropagation(); var m = actionModule("audio", ["toggleSelfMute", "toggleSelfDeaf"]); if (m) m.toggleSelfDeaf(); else clickDiscord(["Deafen", "Undeafen"]); setTimeout(notchRefresh, 150); });
            var share = nHtml("button", "idn-btn", SVG.screen); share.setAttribute("aria-label", "Share your screen");
            share.addEventListener("click", function (e) { e.stopPropagation(); notchClose(); if (!clickDiscord(["Share Your Screen", "Share your screen", "Screen"])) toast("Open the call to share your screen."); });
            var leave = nHtml("button", "idn-btn idn-leave", SVG.leave); leave.setAttribute("aria-label", "Leave call");
            leave.addEventListener("click", function (e) {
                e.stopPropagation(); notchClose();
                var m = actionModule("voice", ["selectVoiceChannel", "selectChannel"]);
                if (m) { try { m.selectVoiceChannel(null); return; } catch (_) {} }
                if (!clickDiscord(["Disconnect"])) toast("Couldn't leave from here. Use Disconnect in Discord.");
            });
            [mute, deaf, share, leave].forEach(function (b) { btns.appendChild(b); });
            wrap.appendChild(btns);
        } else if (a.kind === "music") {
            var art = a.art ? nEl("img", "idn-art") : nEl("div", "idn-art");
            if (a.art) { art.src = a.art; art.alt = ""; }
            head.style.justifyContent = "flex-start"; head.style.gap = "14px";
            head.appendChild(art);
            var mt = nEl("div", "idn-grow"); mt.appendChild(nEl("div", "idn-name", a.title)); mt.appendChild(nEl("div", "idn-sub", a.sub));
            var on = nEl("div", "idn-sub", "Listening on Spotify"); on.style.cssText = "color:#1ed760;font-weight:600;margin-top:6px"; mt.appendChild(on);
            head.appendChild(mt); wrap.appendChild(head);
            if (a.start && a.end > a.start) {
                var bar = nEl("div", "idn-progress"); var fill = nEl("i", "idn-fill"); bar.appendChild(fill); wrap.appendChild(bar);
                var times = nEl("div", "idn-times"); times.appendChild(nEl("span", "idn-elapsed")); times.appendChild(nEl("span", "idn-left")); wrap.appendChild(times);
                liveTickMusic(a, wrap);
            }
            var mb = nEl("div", "idn-btns");
            if (a.track) {
                var url = "https://open.spotify.com/track/" + a.track;
                var sh = nEl("button", "idn-btn", "Copy song link");
                sh.addEventListener("click", function (e) { e.stopPropagation(); copyText(url); toast("Song link copied"); });
                var op = nEl("button", "idn-btn", "Open in Spotify");
                op.addEventListener("click", function (e) { e.stopPropagation(); notchClose(); window.open(url, "_blank"); });
                mb.appendChild(sh); mb.appendChild(op); wrap.appendChild(mb);
            }
        } else if (a.kind === "stream") {
            head.style.justifyContent = "flex-start"; head.style.gap = "14px";
            head.appendChild(nAvatar(a.avatar, a.title, 56));
            var st = nEl("div", "idn-grow"); st.appendChild(nEl("div", "idn-name", a.title)); st.appendChild(nEl("div", "idn-sub", a.sub));
            var vw = nEl("div", "idn-sub", (a.viewers === 1 ? "1 watching" : a.viewers + " watching")); vw.style.marginTop = "6px"; st.appendChild(vw);
            head.appendChild(st);
            var live = nEl("div", "idn-side idn-red"); live.appendChild(nEl("div", "idn-livedot")); live.appendChild(nEl("span", null, "LIVE")); head.appendChild(live);
            wrap.appendChild(head);
            var sb = nEl("div", "idn-btns");
            var go = nEl("button", "idn-btn", a.own ? "Go to call" : "Open stream");
            go.addEventListener("click", function (e) { e.stopPropagation(); notchClose(); navigatePath("/channels/" + (a.guildId || "@me") + "/" + a.channelId); });
            sb.appendChild(go); wrap.appendChild(sb);
        } else {
            head.style.justifyContent = "flex-start"; head.style.gap = "14px";
            var ic = nHtml("div", "idn-av idn-sq idn-blue", SVG.up); ic.style.cssText = "width:48px;height:48px;border-radius:12px;background:rgba(143,180,255,.15);display:flex;align-items:center;justify-content:center";
            head.appendChild(ic);
            var ut = nEl("div", "idn-grow"); ut.appendChild(nEl("div", "idn-name", a.title));
            ut.appendChild(nEl("div", "idn-sub", a.sub + (a.more ? " · " + a.more + " more" : "")));
            head.appendChild(ut);
            if (a.pct !== null && a.pct !== undefined) { var pc = nEl("div", "idn-side idn-blue", Math.round(a.pct) + "%"); pc.style.fontSize = "14px"; head.appendChild(pc); }
            wrap.appendChild(head);
            var ub = nEl("div", "idn-progress"); var uf = nEl("i"); uf.style.width = (a.pct || 3) + "%"; uf.style.background = "#8fb4ff"; ub.appendChild(uf); wrap.appendChild(ub);
        }
        box.appendChild(wrap);
    }
    function liveTickMusic(a, root) {
        var fill = root.querySelector(".idn-fill"), el = root.querySelector(".idn-elapsed"), left = root.querySelector(".idn-left");
        if (!fill || !a.start || !a.end) return;
        var now = Date.now(), total = a.end - a.start, done = Math.min(total, Math.max(0, now - a.start));
        fill.style.width = (done / total * 100).toFixed(2) + "%";
        el.textContent = clock(done); left.textContent = "-" + clock(total - done);
    }
    function copyText(text) {
        try { if (window.DiscordNative && DiscordNative.clipboard && DiscordNative.clipboard.copy) { DiscordNative.clipboard.copy(text); return; } } catch (_) {}
        try { navigator.clipboard.writeText(text); } catch (_) {}
    }
    // Every second: timers and progress move without rebuilding anything.
    function liveTick() {
        if (!notch.on || !notch.root) return;
        var acts = liveActivities();
        var sig = acts.map(function (a) { return a.key + (a.kind === "voice" ? (a.muted ? "m" : "") + (a.deafened ? "d" : "") + a.people.map(function (p) { return p.speaking ? 1 : 0; }).join("") : a.kind === "upload" ? Math.round(a.pct || 0) : ""); }).join("|");
        if (sig !== notch.liveSig) { notch.liveSig = sig; notchRefresh(); return; }
        var a = notch.mode === "open" && notch.tab === "now" ? acts[notch.actIndex || 0] : notch.mode === "live" ? acts[0] : null;
        if (!a) return;
        var scope = notch.mode === "open" ? notch.open : notch.live;
        if (a.kind === "voice") Array.prototype.forEach.call(scope.querySelectorAll(".idn-timer"), function (n) { if (n.tagName === "SPAN" || n.classList.contains("idn-side")) n.textContent = clock(Date.now() - a.since); });
        if (a.kind === "music" && notch.mode === "open") liveTickMusic(a, scope);
    }
    // Uploads come from Discord's events; their exact shape varies, so read them loosely.
    function uploadEvent(action) {
        try {
            var f = action.file || (action.files && action.files[0]) || {};
            var id = String(f.id || action.id || action.uploadId || (f.items && f.items[0] && f.items[0].id) || action.channelId || "upload");
            if (/COMPLETE|FAIL|CANCEL/.test(action.type)) { delete uploads[id]; if (/FAIL|CANCEL/.test(action.type)) Object.keys(uploads).forEach(function (k) { if (k === "upload") delete uploads[k]; }); }
            else {
                var u = uploads[id] || (uploads[id] = { id: id, name: "File", pct: null });
                var item = f.items && f.items[0];
                u.name = f.name || f.filename || (item && (item.filename || (item.file && item.file.name))) || u.name;
                var total = Number(f.totalPostCompressionSize || f.totalPreCompressionSize || action.total || 0);
                var cur = Number(f.currentSize || action.loaded || 0);
                if (total && cur) u.pct = Math.min(100, cur / total * 100);
                else if (typeof action.progress === "number") u.pct = action.progress <= 1 ? action.progress * 100 : action.progress;
                var ch = action.channelId || f.channelId;
                if (ch) { var c = storeCall("ChannelStore", "getChannel", ch); if (c && c.name) u.where = "Sending to #" + c.name; }
            }
            liveTick();
        } catch (e) { fail("uploadEvent", e); }
    }

    // Resting notch: plain black, or the most useful live thing: someone typing, else unread DMs.
    function notchLive() {
        var acts = liveActivities();
        if (acts.length) {
            notch.root.setAttribute("data-act", acts[0].kind);
            notch.live.textContent = "";
            liveCompact(acts[0], notch.live);
            return true;
        }
        notch.root.removeAttribute("data-act");
        notch.live.className = "idn-part idn-live";
        var dms = notchDMs(30);
        var typing = dms.filter(function (d) { return d.typing.length; })[0];
        var unread = dms.filter(function (d) { return d.mentions > 0; });
        var total = unread.reduce(function (n, d) { return n + d.mentions; }, 0);
        var box = notch.live;
        box.textContent = "";
        if (typing) {
            box.appendChild(nAvatar(typing.avatar, typing.name, 20));
            box.appendChild(nEl("div", "idn-grow", (typing.typing.length > 1 ? typing.name : typing.typing[0]) + " is typing"));
            box.appendChild(nTyping());
            if (total) box.appendChild(nBadge(total));
            return true;
        }
        if (unread.length) {
            box.appendChild(nAvatar(unread[0].avatar, unread[0].name, 20));
            box.appendChild(nEl("div", "idn-grow", unread.length === 1 ? unread[0].name : unread[0].name + " and " + (unread.length - 1) + " more"));
            box.appendChild(nBadge(total));
            return true;
        }
        return false;
    }
    function notchSetMode(mode) {
        notch.mode = mode;
        notch.root.setAttribute("data-mode", mode);
        var shape = notch.shape;
        if (mode === "open") {
            notchFillOpen();
            shape.style.height = (notch.open.scrollHeight || 360) + "px";
        } else shape.style.height = "";
    }
    function notchRefresh() {
        if (!notch.on || !notch.root) return;
        if (notch.mode === "open") {
            // Don't rebuild under someone typing a reply or a search; catch up once they stop.
            var ae = document.activeElement;
            if (ae && ae.tagName === "INPUT" && notch.open.contains(ae)) { clearTimeout(notch.deferT); notch.deferT = setTimeout(notchRefresh, 1500); return; }
            notchFillOpen(); notch.shape.style.height = notch.open.scrollHeight + "px"; return;
        }
        if (notch.mode === "peek") return;
        notchSetMode(notchLive() ? "live" : "rest");
    }

    function notchFillPeek(p) {
        var box = notch.peekBox;
        box.textContent = "";
        box.appendChild(nAvatar(p.avatar, p.name, 38));
        var mid = nEl("div", "idn-grow");
        mid.appendChild(nEl("div", "idn-name", p.name));
        var sub = nEl("div", "idn-sub", p.text); sub.style.overflow = "hidden"; sub.style.textOverflow = "ellipsis";
        mid.appendChild(sub);
        box.appendChild(mid);
        box.appendChild(nEl("div", "idn-time", "now"));
    }
    function notchShowPeek(p) {
        if (notch.mode === "open") return;
        notch.peek = p;
        notchFillPeek(p);
        notchSetMode("peek");
        clearTimeout(notch.peekT);
        notch.peekT = setTimeout(function () { notch.peek = null; if (notch.mode === "peek") notchRefresh(); }, 5000);
    }

    function notchFillOpen() {
        var box = notch.open;
        box.textContent = "";
        var head = nEl("div", "idn-head");
        var tabs = nEl("div", "idn-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", "Show");
        var acts = liveActivities();
        if (!acts.length && notch.tab === "now") notch.tab = "friends";
        (acts.length ? [["now", "Now"], ["friends", "Friends"], ["servers", "Servers"]] : [["friends", "Friends"], ["servers", "Servers"]]).forEach(function (t) {
            var b = nEl("button", "idn-tab", t[1]); b.setAttribute("role", "tab"); b.setAttribute("aria-selected", notch.tab === t[0] ? "true" : "false");
            b.addEventListener("click", function (e) { e.stopPropagation(); notch.tab = t[0]; notchRefresh(); });
            tabs.appendChild(b);
        });
        var x = nEl("button", "idn-x"); x.setAttribute("aria-label", "Close");
        x.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>';
        x.addEventListener("click", function (e) { e.stopPropagation(); notchClose(); });
        head.appendChild(tabs); head.appendChild(x);
        box.appendChild(head);
        if (notch.tab === "now") {
            var i = Math.min(notch.actIndex || 0, acts.length - 1);
            liveFull(acts[i], box);
            if (acts.length > 1) {
                var sw = nEl("div", "idn-switch");
                acts.forEach(function (a, n) {
                    var d = nEl("button"); d.setAttribute("aria-label", "Show " + a.kind); d.setAttribute("aria-current", n === i ? "true" : "false");
                    d.addEventListener("click", function (e) { e.stopPropagation(); notch.actIndex = n; notchRefresh(); });
                    sw.appendChild(d);
                });
                box.appendChild(sw);
            }
        } else if (notch.tab === "servers") notchFillServers(box); else notchFillFriends(box);
    }
    function notchRow(avatar, name, sub, right, onOpen, square) {
        var row = nEl("button", "idn-row");
        row.appendChild(nAvatar(avatar, name, 36, square));
        var mid = nEl("div", "idn-grow");
        mid.appendChild(nEl("div", "idn-name", name));
        if (sub) { var s = nEl("div", "idn-sub", sub); s.style.overflow = "hidden"; s.style.textOverflow = "ellipsis"; mid.appendChild(s); }
        row.appendChild(mid);
        if (right) row.appendChild(right);
        row.addEventListener("click", function (e) { e.stopPropagation(); onOpen(); });
        return row;
    }
    function notchFillFriends(box) {
        var dms = notchDMs(6);
        if (!notch.current || !dms.some(function (d) { return d.id === notch.current; })) notch.current = dms[0] ? dms[0].id : null;
        if (!dms.length) box.appendChild(nEl("div", "idn-empty", "No direct messages yet."));
        dms.forEach(function (d) {
            var sub = d.typing.length ? (d.typing.length > 1 ? "Several people are typing" : d.typing[0] + " is typing") :
                d.mentions ? d.mentions + (d.mentions === 1 ? " new message" : " new messages") : d.last;
            var right = d.mentions ? nBadge(d.mentions) : d.typing.length ? nTyping() : null;
            var row = notchRow(d.avatar, d.name, sub, right, function () { notchClose(); navigatePath("/channels/@me/" + d.id); });
            if (d.id === notch.current) row.setAttribute("data-current", "");
            // Hovering a row picks who the reply goes to.
            row.addEventListener("mouseenter", function () {
                if (notch.current === d.id) return;
                notch.current = d.id;
                Array.prototype.forEach.call(box.querySelectorAll(".idn-row[data-current]"), function (n) { n.removeAttribute("data-current"); });
                row.setAttribute("data-current", "");
                var inp = box.querySelector(".idn-input input"); if (inp) inp.placeholder = "Reply to " + d.name;
            });
            box.appendChild(row);
        });
        var cur = dms.filter(function (d) { return d.id === notch.current; })[0];
        if (!cur) return;
        var form = nEl("form", "idn-input");
        var label = nEl("label", null, "Reply"); label.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)";
        var input = nEl("input"); input.placeholder = "Reply to " + cur.name; input.id = "idn-reply"; label.htmlFor = "idn-reply";
        input.value = notch.draft || "";
        input.addEventListener("input", function () { notch.draft = input.value; });
        var send = nEl("button", "idn-send"); send.type = "submit"; send.setAttribute("aria-label", "Send");
        send.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';
        form.addEventListener("submit", function (e) {
            e.preventDefault(); e.stopPropagation();
            var text = input.value.trim();
            if (!text || !notch.current) return;
            var go = notchSender();
            if (!go) { toast("Couldn't send from here. Opening the conversation instead."); notchClose(); navigatePath("/channels/@me/" + notch.current); return; }
            try { go(notch.current, text); notch.draft = ""; input.value = ""; toast("Sent"); }
            catch (err) { fail("notchSend", err); toast("Couldn't send that message."); }
        });
        form.appendChild(label); form.appendChild(input); form.appendChild(send);
        box.appendChild(form);
        if (notch.focusReply) { notch.focusReply = false; setTimeout(function () { try { input.focus(); } catch (_) {} }, 60); }
    }
    function notchFillServers(box) {
        var all = guildModel().items.filter(function (it) { return it.type === "guild"; });
        var q = (notch.query || "").toLowerCase();
        var list = q ? all.filter(function (g) { return g.name.toLowerCase().indexOf(q) !== -1; }) :
            all.slice().sort(function (a, b) { return (b.mentions > 0) - (a.mentions > 0) || (b.unread - a.unread); });
        list.slice(0, 6).forEach(function (g) {
            var sub = g.mentions ? g.mentions + (g.mentions === 1 ? " mention" : " mentions") : g.unread ? "New messages" : "No new messages";
            var right = g.mentions ? nBadge(g.mentions) : g.unread ? nEl("div", "idn-dot") : null;
            box.appendChild(notchRow(g.icon, g.name, sub, right, function () { notchClose(); openGuild(g.id); }, true));
        });
        if (!list.length) box.appendChild(nEl("div", "idn-empty", q ? "No servers match." : "You're not in any servers yet."));
        var form = nEl("form", "idn-input");
        var label = nEl("label", null, "Find a server"); label.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)";
        var input = nEl("input"); input.placeholder = "Find a server"; input.id = "idn-find"; label.htmlFor = "idn-find";
        input.value = notch.query || "";
        input.addEventListener("input", function () {
            notch.query = input.value;
            notchFillOpen();
            notch.shape.style.height = notch.open.scrollHeight + "px";
            var again = notch.open.querySelector("#idn-find"); if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
        });
        form.addEventListener("submit", function (e) { e.preventDefault(); e.stopPropagation(); if (list[0]) { notchClose(); openGuild(list[0].id); } });
        form.appendChild(label); form.appendChild(input);
        box.appendChild(form);
    }

    function notchOpen(channelId) {
        clearTimeout(notch.peekT);
        notch.peek = null;
        notch.tab = !channelId && liveActivities().length ? "now" : "friends";
        notch.actIndex = 0;
        notch.query = "";
        if (channelId) { notch.current = channelId; notch.focusReply = true; }
        notchSetMode("open");
    }
    function notchClose() {
        if (!notch.root) return;
        notch.mode = "rest";
        notchRefresh();
    }

    function startNotch() {
        if (notch.on || typeof document === "undefined" || !document.body) return;
        notch.on = true;
        notch.style = document.createElement("style");
        notch.style.id = "idiscord-notch-style";
        notch.style.textContent = NOTCH_CSS;
        document.head.appendChild(notch.style);
        var root = nEl("div"); root.id = "idiscord-notch"; root.setAttribute("data-mode", "rest");
        var shape = nEl("div", "idn-shape");
        shape.setAttribute("role", "button"); shape.setAttribute("aria-label", "Quick messages"); shape.tabIndex = 0;
        var clip = nEl("div", "idn-clip");
        notch.live = nEl("div", "idn-part idn-live");
        notch.peekBox = nEl("div", "idn-part idn-peek");
        notch.open = nEl("div", "idn-part idn-open");
        clip.appendChild(notch.live); clip.appendChild(notch.peekBox); clip.appendChild(notch.open);
        shape.appendChild(clip); root.appendChild(shape);
        document.body.appendChild(root);
        notch.root = root; notch.shape = shape;
        shape.addEventListener("click", function () {
            if (notch.mode === "open") return;
            notchOpen(notch.mode === "peek" && notch.peek ? notch.peek.channelId : null);
        });
        shape.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.key === " ") && notch.mode !== "open" && e.target === shape) { e.preventDefault(); notchOpen(); } });
        notch.away = function (e) { if (notch.mode === "open" && !root.contains(e.target)) notchClose(); };
        notch.esc = function (e) { if (e.key === "Escape" && notch.mode === "open") { e.stopPropagation(); notchClose(); } };
        document.addEventListener("mousedown", notch.away, true);
        document.addEventListener("keydown", notch.esc, true);

        // New direct messages pop the notch out for a moment.
        notch.onMessage = function (action) {
            try {
                var m = action && action.message;
                if (!m || action.optimistic) return;
                var chId = action.channelId || m.channel_id;
                var ch = findStore("ChannelStore"); ch = ch && ch.getChannel ? ch.getChannel(chId) : null;
                if (!ch || (ch.type !== 1 && ch.type !== 3)) return;
                if (m.author && m.author.id === notchMe()) return;
                var sel = findStore("SelectedChannelStore");
                if (sel && sel.getChannelId && sel.getChannelId() === chId && document.hasFocus()) return;
                var users = findStore("UserStore");
                var author = users && users.getUser && m.author ? users.getUser(m.author.id) || m.author : m.author;
                var name = ch.type === 3 ? (ch.name ? notchUserName(author) + " in " + ch.name : notchUserName(author)) : notchUserName(author);
                notchShowPeek({ channelId: chId, name: name, avatar: notchAvatar(author, 64), text: notchPreview(m) });
            } catch (e) { fail("notchMessage", e); }
        };
        if (typeof api !== "undefined" && api && api.flux) api.flux.on("MESSAGE_CREATE", notch.onMessage);
        var pending = false;
        notch.changed = function () { if (pending) return; pending = true; setTimeout(function () { pending = false; notchRefresh(); }, 120); };
        notchSubscribe();
        notch.tick = setInterval(liveTick, 1000);
        notch.onUpload = uploadEvent;
        if (typeof api !== "undefined" && api && api.flux) ["UPLOAD_START", "UPLOAD_PROGRESS", "UPLOAD_COMPLETE", "UPLOAD_FAIL", "UPLOAD_CANCEL_REQUEST"].forEach(function (t) { api.flux.on(t, notch.onUpload); });
        notch.watch = setInterval(function () { if (notch.on) { notchSubscribe(); if (!notch.root.isConnected) document.body.appendChild(notch.root); if (!notch.style.isConnected) document.head.appendChild(notch.style); } }, 2000);
        notchRefresh();
        log("notch on");
    }
    function notchSubscribe() {
        ["TypingStore", "ReadStateStore", "ChannelStore", "SelectedChannelStore", "MediaEngineStore", "ApplicationStreamingStore", "SpotifyStore"].forEach(function (n) {
            var st = findStore(n);
            if (st && st.addChangeListener && !notch.unsub.some(function (u) { return u.store === st; })) {
                st.addChangeListener(notch.changed);
                notch.unsub.push({ store: st });
            }
        });
    }
    function stopNotch() {
        if (!notch.on) return;
        notch.on = false;
        clearInterval(notch.watch); clearInterval(notch.tick); clearTimeout(notch.peekT);
        if (typeof api !== "undefined" && api && api.flux && notch.onUpload) ["UPLOAD_START", "UPLOAD_PROGRESS", "UPLOAD_COMPLETE", "UPLOAD_FAIL", "UPLOAD_CANCEL_REQUEST"].forEach(function (t) { api.flux.off(t, notch.onUpload); });
        notch.unsub.forEach(function (u) { try { u.store.removeChangeListener(notch.changed); } catch (_) {} });
        notch.unsub = [];
        if (typeof api !== "undefined" && api && api.flux && notch.onMessage) api.flux.off("MESSAGE_CREATE", notch.onMessage);
        document.removeEventListener("mousedown", notch.away, true);
        document.removeEventListener("keydown", notch.esc, true);
        if (notch.root) notch.root.remove();
        if (notch.style) notch.style.remove();
        notch.root = notch.style = null; notch.mode = "rest";
    }
    // The notch belongs to full screen, where the top edge is free; in a window it would sit on
    // Discord's title bar.
    function applyNotch(s) {
        if (!ready.done) { if (!notch.queued) { notch.queued = true; whenReady(function () { applyNotch(store.all()); }); } return; }
        try {
            if (s.enabled && s.notch) { startNotch(); notchFit(); } else { stopNotch(); notchFit(); }
        } catch (e) { fail("notch", e); }
    }

    // In a normal window the notch hangs just below Discord's title bar, so the bar stays free to
    // drag. In full screen the bar is hidden and the notch is at the very top.
    var notchFitT = null;
    if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("resize", function () {
        clearTimeout(notchFitT); notchFitT = setTimeout(function () { try { notchFit(); } catch (_) {} }, 150);
    });
    function notchFit() {
        if (!notch.on || !notch.root) return;
        var full = isFullScreen();
        notch.root.setAttribute("data-window", full ? "full" : "windowed");
        if (full) { notch.root.style.removeProperty("--idn-top"); return; }
        var bar = findTitleBar();
        var br = bar ? bar.getBoundingClientRect() : null;
        var top = br && br.height ? Math.max(0, Math.min(60, Math.round(br.bottom))) : 0;
        notch.root.style.setProperty("--idn-top", top + "px");
    }

    // ---------------------------------------------------------------------------------------
    // Discord ready
    // ---------------------------------------------------------------------------------------
    // Discord builds its window in bursts for a second or two after it appears. "Ready" is when
    // its main parts are on screen and the page has stopped changing much for a moment. iDiscord's
    // own extras wait for it, so they don't compete with Discord while it is still drawing.
    var ready = { done: false, queue: [], t0: Date.now() };
    function whenReady(fn) { if (ready.done) { try { fn(); } catch (e) { fail("whenReady", e); } } else ready.queue.push(fn); }
    function markReady(why) {
        if (ready.done) return;
        ready.done = true;
        if (ready.mo && ready.mo.disconnect) ready.mo.disconnect();
        clearTimeout(ready.cap); clearInterval(ready.tick);
        log("startup: Discord ready after " + (Date.now() - ready.t0) + " ms (" + why + ")");
        var q = ready.queue; ready.queue = [];
        q.forEach(function (fn) { try { fn(); } catch (e) { fail("whenReady", e); } });
    }
    function readyLayout() {
        var has = function (sel) { return !!document.querySelector(sel); };
        var main = has(':is([class^="sidebar_"],[class*=" sidebar_"])') && has(':is([class^="page_"],[class*=" page_"],[class^="chat_"],[class*=" chat_"])');
        var guilds = has(':is(nav[class^="guilds_"],nav[class*=" guilds_"],[data-list-item-id="guildsnav___home"])');
        return main && guilds;
    }
    function watchReady() {
        if (ready.done || ready.mo || typeof MutationObserver === "undefined" || !document.body) return;
        // Count nodes added in 150 ms slices. A live Discord never goes completely still (presence,
        // typing), so "settled" means the big bursts are over and only a trickle is left.
        var slices = [0, 0, 0], start = Date.now(), layoutAt = 0;
        ready.mo = new MutationObserver(function (list) {
            for (var i = 0; i < list.length; i++) slices[slices.length - 1] += list[i].addedNodes.length;
        });
        ready.mo.observe(document.body, { childList: true, subtree: true });
        ready.tick = setInterval(function () { try { readyTick(); } catch (_) {} }, 150);
        function readyTick() {
            if (ready.done) { clearInterval(ready.tick); return; }
            var recent = slices[0] + slices[1] + slices[2];
            slices.shift(); slices.push(0);
            var quiet = recent < 25, now = Date.now();
            if (readyLayout()) {
                if (!layoutAt) layoutAt = now;
                if (quiet && now - layoutAt >= 300) markReady("settled");
                else if (now - layoutAt > 3000) markReady("settled enough");
            } else if (quiet && now - start > 4000 && document.querySelectorAll("#app-mount *").length > 40) {
                markReady("other screen"); // e.g. the login page, which has no channel list
            }
        }
        if (ready.tick && ready.tick.unref) ready.tick.unref();
        // Never hold things back for long, even if Discord is slow to connect.
        ready.cap = setTimeout(function () { markReady("time limit"); }, 12000);
        if (ready.cap && ready.cap.unref) ready.cap.unref();
    }

    // Smooth startup without the startup screen: Discord fades in once it's ready, instead of
    // appearing half drawn.
    var FADE_CSS = [
        'html[data-idiscord-loading] #app-mount{opacity:0!important}',
        'html[data-idiscord-loading-out] #app-mount{opacity:1;transition:opacity .35s ease}',
        '#idiscord-loading{position:fixed;inset:0;z-index:2147482999;display:flex;align-items:center;justify-content:center;background:var(--ig-wallpaper,#111214);transition:opacity .35s ease;pointer-events:none}',
        '#idiscord-loading i{width:26px;height:26px;border-radius:50%;border:2.5px solid rgba(255,255,255,.14);border-top-color:rgba(255,255,255,.7);animation:idlSpin .9s linear infinite;opacity:0;animation-delay:.6s;animation-fill-mode:forwards}',
        '@keyframes idlSpin{from{opacity:1}to{opacity:1;transform:rotate(360deg)}}'
    ].join("\n");
    function smoothStartup() {
        if (typeof document === "undefined" || !document.body) return;
        var s = store.all();
        if (!s.enabled || !s.smoothStartup || startup.el) return;
        var style = document.createElement("style"); style.id = "idiscord-loading-style"; style.textContent = FADE_CSS;
        document.head.appendChild(style);
        var cover = document.createElement("div"); cover.id = "idiscord-loading"; cover.setAttribute("aria-hidden", "true");
        cover.appendChild(document.createElement("i"));
        document.body.appendChild(cover);
        var root = document.documentElement;
        root.setAttribute("data-idiscord-loading", "");
        whenReady(function () {
            root.setAttribute("data-idiscord-loading-out", "");
            root.removeAttribute("data-idiscord-loading");
            cover.style.opacity = "0";
            setTimeout(function () { cover.remove(); style.remove(); root.removeAttribute("data-idiscord-loading-out"); }, 450);
        });
    }

    // ---------------------------------------------------------------------------------------
    // Startup screen
    // ---------------------------------------------------------------------------------------
    // Each time Discord starts: a lock screen with a large clock over your wallpaper, a greeting
    // written out in one language after another, and your account at the bottom. Space, Enter or a
    // click unlocks it: the clock and greeting lift away, the blur clears and Discord settles in.
    var HELLOS = ["hello", "hola", "bonjour", "hallo", "ciao", "olá", "こんにちは", "你好", "안녕하세요", "привет",
        "مرحبا", "नमस्ते", "merhaba", "hej", "γειά σου", "שלום", "xin chào", "sawubona", "habari", "aloha"];
    var STARTUP_CSS = [
        '#idiscord-startup{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;color:#fff;font-family:"Segoe UI Variable Display","Segoe UI",system-ui,sans-serif;user-select:none;cursor:default;overflow:hidden}',
        '#idiscord-startup .ids-bg{position:absolute;inset:-40px;background:var(--ids-wall);transition:filter .7s cubic-bezier(.32,.72,0,1),opacity .6s ease}',
        '#idiscord-startup .ids-veil{position:absolute;inset:0;background:rgba(8,8,14,.28);-webkit-backdrop-filter:blur(28px) saturate(1.4);backdrop-filter:blur(28px) saturate(1.4);transition:opacity .6s ease}',
        '#idiscord-startup .ids-top{position:relative;margin-top:9vh;text-align:center;transition:transform .55s cubic-bezier(.32,.72,0,1),opacity .4s ease}',
        '#idiscord-startup .ids-date{font-size:22px;font-weight:600;opacity:.88;letter-spacing:.01em}',
        '#idiscord-startup .ids-time{font-size:clamp(96px,12vw,150px);font-weight:600;line-height:1;margin-top:4px;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.92);text-shadow:0 2px 30px rgba(0,0,0,.15)}',
        '#idiscord-startup .ids-hello{position:relative;flex:1;width:100%;display:flex;align-items:center;justify-content:center;transition:transform .55s cubic-bezier(.32,.72,0,1),opacity .4s ease}',
        '#idiscord-startup svg{width:min(900px,90vw);height:220px;overflow:visible}',
        '#idiscord-startup .ids-word{font-size:120px;font-weight:300;fill:transparent;stroke:#fff;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:900;stroke-dashoffset:900}',
        '#idiscord-startup .ids-word.ids-draw{animation:idsDraw 1.6s cubic-bezier(.45,.05,.25,1) forwards,idsFill .7s ease 1.05s forwards}',
        '#idiscord-startup .ids-word.ids-out{animation:idsOut .5s ease forwards}',
        '@keyframes idsDraw{to{stroke-dashoffset:0}}',
        '@keyframes idsFill{to{fill:#fff;stroke-width:0}}',
        '@keyframes idsOut{from{opacity:1;filter:blur(0)}to{opacity:0;filter:blur(8px)}}',
        '#idiscord-startup .ids-foot{position:relative;margin-bottom:7vh;display:flex;flex-direction:column;align-items:center;gap:10px;transition:transform .55s cubic-bezier(.32,.72,0,1),opacity .4s ease}',
        '#idiscord-startup .ids-av{width:64px;height:64px;border-radius:50%;background:rgba(255,255,255,.18);overflow:hidden;box-shadow:0 0 0 1px rgba(255,255,255,.25),0 8px 24px rgba(0,0,0,.25)}',
        '#idiscord-startup .ids-av img{width:100%;height:100%;object-fit:cover;display:block}',
        '#idiscord-startup .ids-name{font-size:16px;font-weight:600}',
        '#idiscord-startup .ids-hint{font-size:13px;opacity:.7;animation:idsPulse 2.6s ease-in-out infinite}',
        '@keyframes idsPulse{0%,100%{opacity:.45}50%{opacity:.85}}',
        '#idiscord-startup.ids-leaving .ids-top,#idiscord-startup.ids-leaving .ids-hello{transform:translateY(-60px);opacity:0}',
        '#idiscord-startup.ids-leaving .ids-foot{transform:translateY(30px);opacity:0}',
        '#idiscord-startup.ids-leaving .ids-veil{opacity:0;transition-delay:.2s}',
        '#idiscord-startup.ids-leaving .ids-bg{opacity:0;filter:blur(0);transition-delay:.2s}',
        'html[data-idiscord-startup] #app-mount{transform:scale(1.035);filter:blur(2px)}',
        'html[data-idiscord-startup-out] #app-mount{transition:transform .8s cubic-bezier(.32,.72,0,1) .15s,filter .6s ease .15s;transform:none;filter:none}',
        '@media (prefers-reduced-motion:reduce){#idiscord-startup .ids-word.ids-draw{animation:idsFill .4s ease forwards}}'
    ].join("\n");

    var startup = { el: null };
    function startupClock() {
        if (!startup.el) return;
        var d = new Date();
        var t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]\.?M\.?$/i, "");
        var day = d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
        if (startup.time.textContent !== t) startup.time.textContent = t;
        if (startup.date.textContent !== day) startup.date.textContent = day;
    }
    function startupAccount() {
        if (!startup.el || startup.haveUser) return;
        try {
            var us = findStore("UserStore");
            var me = us && us.getCurrentUser && us.getCurrentUser();
            if (!me) return;
            startup.haveUser = true;
            startup.name.textContent = me.globalName || me.global_name || me.username || "";
            var url = notchAvatar(me, 128);
            if (url) { var img = document.createElement("img"); img.alt = ""; img.src = url; startup.av.textContent = ""; startup.av.appendChild(img); }
        } catch (_) {}
    }
    function startupWord() {
        if (!startup.el || startup.leaving) return;
        var reduce = store.all().reduceMotion;
        var word = HELLOS[startup.i % HELLOS.length];
        startup.i++;
        var t = startup.text;
        t.classList.remove("ids-draw", "ids-out");
        t.textContent = word;
        void t.getBBox; // restart the animation
        t.getBoundingClientRect();
        t.classList.add("ids-draw");
        startup.wordT = setTimeout(function () {
            if (!startup.el || startup.leaving) return;
            t.classList.add("ids-out");
            startup.wordT = setTimeout(startupWord, 520);
        }, reduce ? 2200 : 2900);
    }
    function showStartup() {
        if (startup.el || typeof document === "undefined" || !document.body) return;
        var s = store.all();
        if (!s.enabled || !s.startupScreen) return;
        var style = document.createElement("style");
        style.id = "idiscord-startup-style";
        style.textContent = STARTUP_CSS;
        document.head.appendChild(style);
        var wall = (WALLPAPERS.filter(function (w) { return w.id === s.wallpaper; })[0] || WALLPAPERS[0]).preview;
        var el = document.createElement("div");
        el.id = "idiscord-startup";
        el.setAttribute("role", "dialog");
        el.setAttribute("aria-label", "Welcome. Press Space to continue.");
        el.style.setProperty("--ids-wall", "var(--ig-wallpaper, " + wall + ")");
        el.innerHTML = '<div class="ids-bg"></div><div class="ids-veil"></div>' +
            '<div class="ids-top"><div class="ids-date"></div><div class="ids-time"></div></div>' +
            '<div class="ids-hello"><svg viewBox="0 0 900 220" aria-hidden="true"><text class="ids-word" x="450" y="150" text-anchor="middle"></text></svg></div>' +
            '<div class="ids-foot"><div class="ids-av"></div><div class="ids-name"></div><div class="ids-hint">Getting things ready</div></div>';
        document.body.appendChild(el);
        document.documentElement.setAttribute("data-idiscord-startup", "");
        startup = { el: el, style: style, i: 0, time: el.querySelector(".ids-time"), date: el.querySelector(".ids-date"),
            text: el.querySelector(".ids-word"), av: el.querySelector(".ids-av"), name: el.querySelector(".ids-name") };
        startupClock();
        startup.clockT = setInterval(function () { startupClock(); startupAccount(); }, 1000);
        startupAccount();
        startupWord();
        startup.hint = el.querySelector(".ids-hint");
        // Discord finishes drawing behind the lock screen; unlocking before then waits for it.
        whenReady(function () {
            if (!startup.el) return;
            startup.hint.textContent = "Press Space to continue";
            startup.ready = true;
            if (startup.wantUnlock) hideStartup();
        });
        startup.key = function (e) {
            if (e.key === " " || e.key === "Enter" || e.code === "Space") { e.preventDefault(); e.stopPropagation(); hideStartup(); }
            else if (e.key !== "Tab") { e.stopPropagation(); }
        };
        document.addEventListener("keydown", startup.key, true);
        el.addEventListener("click", hideStartup);
        log("startup screen shown");
    }
    function hideStartup() {
        if (!startup.el || startup.leaving) return;
        if (!startup.ready && !startup.preview) { startup.wantUnlock = true; startup.hint.textContent = "Almost ready"; return; }
        startup.leaving = true;
        var el = startup.el, root = document.documentElement;
        clearInterval(startup.clockT); clearTimeout(startup.wordT);
        document.removeEventListener("keydown", startup.key, true);
        el.classList.add("ids-leaving");
        root.setAttribute("data-idiscord-startup-out", "");
        root.removeAttribute("data-idiscord-startup");
        setTimeout(function () {
            el.remove();
            if (startup.style) startup.style.remove();
            root.removeAttribute("data-idiscord-startup-out");
            startup = { el: null };
        }, 1100);
    }

    // ---------------------------------------------------------------------------------------
    // Mac menu bar
    // ---------------------------------------------------------------------------------------
    // Discord's title bar becomes a macOS-style menu bar: the iDiscord logo where the Apple logo
    // is (iDiscord's menu), "Discord" in bold, then Home, Friends, Servers, View and Window menus.
    // On the right: search, inbox, help and a clock. Discord's own window buttons stay as they are,
    // and the empty parts of the bar still drag the window.
    var MB_LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAQRUlEQVR42u1Ze3CcV3X/3Xu/5771XK0sybLlyLYkO45j4hAnEwMtaYGBMOkK8qAJpLVJSyaAkxAgyXopuGnpZCZuWqoQAp1OSkfLK9ChM4xLlEJ5JIQAlnDihxxZlrTyrvb57X7Pe2//kBQMCcQxgYEp959vZuf77p7f+Z17zu+cC/xh/f9cJJ1Os0wmQ3+vrM5kMlRKyX4vXT4+Pv6C4WvXrjU+ft/HL33Pe96zY5WR891X+W0ZPzo6ym/54Ad7X7tt262mab69WFrasBgp/g+AKzOZDMlms/J3EsCq8Z8fH39HKtn5IAFpf/bIEQjOxfDw5udWXqMAxPnsT38bxn/pS7lrNw8O/kez2Ww/cuRIcPzEcb+7p4ea0dD3fu1s8Js8sPv375cPPfRA78iWS6bm5+fDp2ZPicV8nq7rH5Dda3qaNd8ZfNc11yxIKQkhRP5OMbB7925KCJEdbT3vLxSXIk//4Ae8XCqzDQMb/K0XbaMh03zwXddcszA+Ps7O1/hXjYEVDwKAPGtfuWfPxerlV7x/cvrk9IZyqcR37HgNBjduVAPOn7xs587X53I5J51Oi18HwPkyQMbHx9njjz+unEW/PCt8CACMjOztmZ55vr9hWXRwcJOaTHWrhmF8vb+3982EkMbU1JTcvXs3S6fTTEpJfuMMSCnJxMQEe93rXhec/fsDDzwQu+222ywAQkpJcrkcnZqakolEz8ZCeW5KU1idUvZUR1vyM7fccvPnAeDRRx9tuf7668tn75NOp9nQ0JDMZrPiVQewmlEAIPP448qVTN9Zq5Susur1P2663s58fvGb93z4jjdSSoWUP4uIJ554sretLVQeGRmxVv/z3o8duM8P/Dtr5dIk94MJVaWHRkZGJvbu3VtdeYetpFX5qgDIZDI0m82K22+/vestb3nbjeVa+Trbdrcm4nHUqpWKboYeazTsL99wbfqxVCoV2r59e0ssFot6nqf5vu+Gw4owzYTX29tbz2azpYMHP3WJy73r6rXa21Sm9ldrFRSLhdNMUb/YmUo+/LfZ7OSrxsCq53O5L34gGo3ddXrudKfgHLFE/MlUMvWpSMQ8XFwsdtcatdcWiqUrCESf7wetXuCbggdMSsB1XLi+bwcBr9h2c75arf6gvFT81qWXXnF8aGi4++iJozdXyqU3l6tVLObzXjQSefhzjzy8b//+/d5KhZbnBWDV+IMHD77vgk2b//F/v/Vt6KZR2DI0/GgsFpmsN5tXea53laaqMcd1Ua9VYdXrqFsW6pYFyTkURQHTVEgh4NgOuBCwbQcL+QXUqjUuOH+iK7Xma5de9tqo02jcOH1yel3AJTV17V8/9c8P3rTK/isGsFqIbr311v4LL7zosKozY3p6hm7ZsvVoKBxqioBfZFk1lEpLUBSFq4oqFUUhpmkQzgURQqBarZLTc6dh27ZUqAIBAc/3pZRSqKqKUqmiuK4L27YhBKb71vYubdq4acfx48c8XTf0tq7Oq++87bbHzj5/55xGh4eHCSFEdrQnP97R0R7WVVWODG8mgvsbZ6ZPXPTcsz8VdrPJk8mk7O3tZb29vUoqlWLRaJTquk5s2ybFYhGO7YASSjRdI4QQIgJODU1XQoapBJ4HRqjo6OjgvX2967kvXvPMM89IKaXe3t7xQ1WIo1JKMjU19cpCKJ1Os1wux/fs2bP9ou07njINHZQQ0rSbxDAMGfiBbGltoZxzMMoQj8dRq9eQz+dRr9dh2zashoXAD6DrOgzTgKbpcGwbTdsGZRSl4hLK5QokJAAChTEZMsM83trCBgYGjr79Xddf1pdIlF5OZtBfAgAAkEqtuSsWi9ETJ06I4lKRhEIhbNw4SNb2r6WUUoRDYYACk0cm8eRTT2JmZgaWZYEyingsjkgkAkIpvCCAbTcBAlBG0WzaoExFJBaDbhjQNAWBCIhqqHTX5btIZ3vnB/oSidLY2Jj6clVaeanYHx0d5dddd936eKLlrcXCotRUhS3HbAmHD08iFovD81wUi0tYKi9B1TREozEIzgFCXqBVNwyokJCcQwgJAQlKFYRDEYRMCdtxYFl1+IEHxhTR19dHC4XCyUtfs+PQiueD8+kHKADR2dl1YyIe0/P5+SDV3a1omobnn5+B5/moVGqwrDoajSYSiTgikSh4EMDmTUBKgBDIlScFAVFUBDyA13TgewEYYwAkDF2DqrbCdZrwXVd2dnSgpbX96I4dO/yVflm8UgAkm83yoaEhLRwJv9N1HaiqSk3ThGM7IIRA13XU6xYaTQuEUdTrNdloNgRllDDGqKooAAh+pmwkfN+HYzuwmw445+CcC0KINEIm0XWdamoMgeFh8cwiFhYWz78jS6fTNJfL8Ut27doRi8cHq9WyjMcTlFIK27GhKCpc1wMXHnp6upFfLAjTMGlnMskcx0Gj0RBCcCKlXNamRCLgHI5tw7Yd2I4D3w9ESyJOVV1DEARwPU+oCqOqrpH5hQV4jrdBSqkQQviqqj1nNTo0NEQAIBGO/imjDEHAuWEYkFKgXrew7FaJjvY2eG4gt45spdu2XVQNR6IThLBJlTGqqRohhMBzXdRqteVsU6rAcVwwRRGX7ryE7rp81/O9fX3/zTmfFVzQcrksPc+nvhcIy2oMHDhwYBcAmclk2CuSEqsp66Mfvffbqsp2hUIGHxjYwObm5rC4WEAkHEEsHkbDaoh16zfQdevXf13XlPdu2bJlFgC9++7MTTWr9i+maTDPcYjVaBI/4JBcoKUtLoaGhmh/37r7t2x5w72pFGl85Stfif702aP3VGvlO06dnBUtLQlZrlSYGTK+87lHHtklhMCePXvUVCrFAeClZIXyi8bfcMMNnRJiy5nCEvr7+6llWfjpkSNIJFqhaAy+70vXD4jju7MXb9/2DkKINT4+zqampmQ2m33k5r17B13X+xAggoAHShD40HWddyWTTFW1b77xjX+0b1WmXH311XUAd37yk5/cWl4qX1WzqlxRFaGo+mUf/ujdn71wy8je0dFR75zOwOjoKAXA29raNtm2HbNtWx4/dow89+yz4EKg2WwiCAJ0trdx13UVEPIFQog1Njamjo6O+ul0mqXTaaab5r9Viku3U0oZYxRCCHCfS9d1kV8sflZKSR566CFldHTUHxsbU/fu3csZY48whV1l1S2EQiFaq1Z44Hs3+Z639e7M3f/U39t/xDAM+5h/7Nnsu7POS56BM2fOEACoVCpD5UoZAHihUEC5XIKiKPB9D7bdxGLhDKqVCk7NzOYzmQydn5+XK+dH5nI5ngiFKhDc5QEngc8lEQSu59GlpRKcRi0PAIcOHRKrTymltH1/0fc5KFEIFwKB77FCflHMnjq1vVyufObo0WPf+d73n3pm4fuFvwGAK6+8UvmllbjWtDYEgQ/f9yCEAKUMisJAGQFVKGzbhgRQrpQ3rqhEunKWqJSSevA62juShh8EUnBBQAkIIYIQCinlWkKIHBoaYgDI0NAQI4RIz3UHenp7oGiqICAwdBOGaVAuuCjkz/BKtRrU6jW4rr1zuUl6QrwIQGdnpwQAQzN6mKJC13SEQiGEQ2FQSgFCAEEgAVYul6TdaF7z6U9/ekM2m/UAyGw2GxBCRFdn93tVXaOcc6FqClRVgaaqpNFoIuDiLxWF4axvvD0XX6xqqnorYwyUEgq5XGvCkSiikShVFIV5vkcZY+A86FiZrYrVBPQCFbmhIQkA8VhLu+c7cBybUEpBFQar0QCRACEUAoLYjYbwPD/+3DHj65/4xH1/XauVn5TSiG7fMXzL9PTzexcXFkQsGmaRSBiu40IIyVzXFYXi0s6P3H1vbvPGwXs3bdq08MPDh9fqiv53IHLb4R//RBAhqQCWHSYBTVUghA4hONE0FZ4nEwcPHgwDqL24kK3MJoWUppRAaakEVVVhBMFy2AgBxhgYY5AABaR0XfsCIePfGLjggrymapHZ2dOR48eOykQ8Sg3DhG034bk+uJSgFLTRsGThTOHPCoXC1T/68eFiKtWVDHd3kdOz86JWq9FACJimASEEAs6hUQWUUshgWbMGATfy+by+kjVBCHkJLSTBVstDPJFAs9GAHwQIeADqE4RME5qhS8/zSH4hL+p1i8zOneqqVasgErx7TTdTFAX1Wh2VSgVCAowyAASqqhLP87huaIrve11zC3OYmzvNISlTFSY72lth2w6xHRvRWBTt7e3wPR+LZ86AUIKW1lbFr/rsV4q5gf4+Pjt/Gp3JJCilqNaqIISAKQogJNo7k2htbSWVconXajWyuJiH7/syGokimUyyesOC07DhuB4IJcselBJSroaGZDwQ0mM+iOdCShBCCWeKwqgEKPOxtr8PCmVglCHR2YKABwh8jnUD63l+Jeu9CMDqiHtuYd5pNG3ebDSlZdUhuAAIQaqrA7VaDX1r+/xYJDZfq9bWJpMpRGNRaVsN7geC5BcXqcIYURSGUMiAaZhQFAWhUBiEENRq9WXuKZEKoYKpjMZbWmlffz+KxaW5UzMzsWgsFuUBh4QAMxkadhOapiMc1nndanqapjXOlhAvAJiYmKAAxOn5hUNmyHw9VRTf9TxBGaW6pi9nhmhE1KpV4rnuY4EQP2lWKzeqCruitb1T8X0PrmvDDwJwzkXgB8JjyyxISIggIIQSGo5ESDweJ11d3RRUwm46k64vH1YVRV2zpvueyclJETZ1uqanB5IQeI4nFVX1BzcPalTIb1977bWWlJISQsSLtFAmk6HdC93sR9qRB8yQfovTsFAulYOAByyWiBNKCJYKRXR1d2NgYOBrnV1dD87NzVknT8z8CWO4gjK6mUAmFcoQjkQRiUZhmAZUxmAaJjRdAyipqap+NODiu5TiPxdm88WWtpZ3E4q/mp4+SWemT8h16/qJtxw2QWtbi1IolmHq+qGb/vzq6wcGLiwAwGqn9kunEvv2ffidperSfRBirRky4DlOsLCwQEEINXRDDgwMkLaOThSWCh/7h/vuywDA2NhYfHFxsc93nD7NjHQmEtGIYRiEgTUDGSx5Us4356szd2bvXAQg7/nIPW9uTyW/HA5H1cnJwygtFWRfby9c3+fxRKuy7cKtmH5+1lpYWPjEgY/d+/crXv85if0rm/q77jrQtlA4eYfdsPa2trQlOjracPr0rCiXy8LQjWDj5s0GF/zab01MfMGyLPL000/75zrpw+7dFBMTQ9Va/btSCsVxHWLoBjVDYTY0PIJ4IhGoCv13XQkfeMMbLn8OAFlJnfKc5kKrIADgQx/K9JUr+b8Y2bLlusELNgyUKhU0Gw1Eo7Gxd6TT712NSSkl2b9/PxkeHiZTU1PkF8Y0MpcDxseXx+mr++/bt+9mQunDXuDD9wN0JbvPrF+//kt2wx7bs+fdP1q2ZZzlci89FyIvN40eHR2lq0C++tWvhhRF2e35/luXSiU/tSt5+5sG3+TLZS3+imf8qyDe977b7ihVSls1Rfuv1tb4N+6///7iquRekenndX/2c5SfrQBf7Uvvlxppnusl+Cu+H8jlcrSjo4MUCgX5696unM3EqqSfmJjgr8aef1h/WOe4/g8RgZkJIiYxyAAAAABJRU5ErkJggg==";
    var MB_ICON = {
        search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>',
        inbox: '<path d="M4 13h4l1.5 3h5L16 13h4"/><path d="M5.5 5h13L20 13v6H4v-6z"/>',
        help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>'
    };
    var MB_CSS = [
        '[data-idiscord-menubar]{position:relative!important;background:rgba(20,18,28,.42)!important;-webkit-backdrop-filter:blur(30px) saturate(1.6);backdrop-filter:blur(30px) saturate(1.6);box-shadow:inset 0 -1px 0 rgba(255,255,255,.07)!important}',
        'html.theme-light [data-idiscord-menubar]{background:rgba(255,255,255,.55)!important;box-shadow:inset 0 -1px 0 rgba(0,0,0,.08)!important}',
        '[data-idiscord-mb-hidden]{visibility:hidden!important}',
        '#idiscord-menubar{position:absolute;left:0;top:0;bottom:0;display:flex;align-items:center;justify-content:space-between;padding-left:8px;z-index:2;font:500 13px/1 var(--font-primary,system-ui);color:#ececf1;-webkit-app-region:drag;user-select:none;letter-spacing:.1px}',
        'html.theme-light #idiscord-menubar{color:#1b1b1f}',
        '.idmb-l,.idmb-r{display:flex;align-items:center;gap:1px;height:100%}',
        '.idmb-b{-webkit-app-region:no-drag;height:calc(100% - 6px);min-height:20px;padding:0 9px;border-radius:6px;display:flex;align-items:center;gap:6px;cursor:default;background:none;border:0;color:inherit;font:inherit;white-space:nowrap}',
        '.idmb-b:hover,.idmb-b[data-open]{background:rgba(255,255,255,.14)}',
        'html.theme-light .idmb-b:hover,html.theme-light .idmb-b[data-open]{background:rgba(0,0,0,.08)}',
        '.idmb-logo{padding:0 7px}.idmb-logo img{width:16px;height:16px;filter:drop-shadow(0 1px 1px rgba(0,0,0,.35))}',
        '.idmb-app{font-weight:700}',
        '.idmb-ic{padding:0 6px}.idmb-ic svg{width:15px;height:15px}',
        '.idmb-clock{padding:0 12px 0 8px;font-variant-numeric:tabular-nums;-webkit-app-region:drag}',
        '#idiscord-mb-menu{position:fixed;z-index:1006;min-width:220px;max-width:320px;max-height:70vh;overflow:auto;padding:5px;border-radius:10px;background:rgba(32,30,42,.74);-webkit-backdrop-filter:blur(30px) saturate(1.8);backdrop-filter:blur(30px) saturate(1.8);box-shadow:0 14px 40px rgba(0,0,0,.5),inset 0 0 0 1px rgba(255,255,255,.1);font:500 13px/1.2 var(--font-primary,system-ui);color:#ececf1}',
        'html.theme-light #idiscord-mb-menu{background:rgba(246,246,250,.82);color:#1b1b1f;box-shadow:0 14px 40px rgba(0,0,0,.18),inset 0 0 0 1px rgba(0,0,0,.08)}',
        '.idmb-mi{display:flex;align-items:center;gap:8px;padding:5px 10px;border-radius:6px;cursor:default;white-space:nowrap}',
        '.idmb-mi:hover{background:#2f6fea;color:#fff}.idmb-mi:hover .idmb-k{color:#dfe8ff}',
        '.idmb-mi[data-off]{opacity:.45;pointer-events:none}',
        '.idmb-k{margin-left:auto;padding-left:18px;color:#8f92a0}',
        '.idmb-mi img,.idmb-av{width:18px;height:18px;border-radius:50%;flex:none;object-fit:cover;background:#4a4a58;display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;color:#fff}',
        '.idmb-mi .idmb-sq{border-radius:6px}',
        '.idmb-n{overflow:hidden;text-overflow:ellipsis}',
        '.idmb-dot{width:7px;height:7px;border-radius:50%;background:#f23f43;margin-left:auto;flex:none}',
        '.idmb-sep{height:1px;background:rgba(255,255,255,.1);margin:5px 8px}',
        'html.theme-light .idmb-sep{background:rgba(0,0,0,.1)}',
        '.idmb-h{padding:6px 10px 3px;font-size:11px;color:#8f92a0}',
        // macOS window buttons (close, minimize, zoom); the symbols show while the pointer is over them.
        '.idmb-tl{display:flex;align-items:center;gap:8px;padding:0 10px 0 4px;height:100%}',
        '.idmb-tl button{-webkit-app-region:no-drag;width:12px;height:12px;padding:0;border:0;border-radius:50%;display:grid;place-items:center;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.25);cursor:default}',
        '.idmb-tl svg{width:8px;height:8px;opacity:0;stroke:rgba(0,0,0,.6);stroke-width:1.6;stroke-linecap:round;fill:none}',
        '.idmb-tl:hover svg{opacity:1}',
        '.idmb-tl .c{background:#ff5f57}.idmb-tl .m{background:#febc2e}.idmb-tl .z{background:#28c840}',
        '.idmb-tl button:active{filter:brightness(.8)}',
        '.idmb-pins{display:flex;align-items:center;gap:2px;margin-left:6px;height:100%}',
        '.idmb-pin{padding:0 4px;position:relative}',
        '.idmb-pin img,.idmb-pin .idmb-pi{width:18px;height:18px;border-radius:5px;object-fit:cover;display:flex;align-items:center;justify-content:center;background:#4a4a58;color:#fff;font-size:8px;font-weight:700}',
        '.idmb-pin[data-sel] img,.idmb-pin[data-sel] .idmb-pi{box-shadow:0 0 0 1.5px currentColor}',
        '.idmb-pin i{position:absolute;top:2px;right:1px;width:7px;height:7px;border-radius:50%;background:#f23f43;box-shadow:0 0 0 1.5px rgba(20,18,28,.9)}',
        '#guild-context-idiscord-pin:hover,#guild-context-idiscord-pin:focus{background-color:var(--menu-item-default-hover-bg,var(--brand-500,#5865f2))!important;color:var(--white,#fff)!important}'
    ].join("\n");

    var mb = { on: false, root: null, bar: null, open: null, timer: 0 };
    function mbEl(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
    function mbSvg(name) {
        var wrap = document.createElement("span");
        wrap.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + MB_ICON[name] + '</svg>';
        return wrap.firstChild;
    }
    function mbKey(key, extra) {
        var o = Object.assign({ key: key, code: "Key" + key.toUpperCase(), keyCode: key.toUpperCase().charCodeAt(0), which: key.toUpperCase().charCodeAt(0), ctrlKey: true, bubbles: true, cancelable: true }, extra || {});
        try { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", o)); } catch (_) {}
    }
    function mbClickLabel(labels) {
        for (var i = 0; i < labels.length; i++) {
            var all = document.querySelectorAll('[aria-label="' + labels[i] + '"]');
            for (var j = 0; j < all.length; j++) {
                if (all[j].closest("#idiscord-menubar")) continue;     // Discord's own, not ours
                all[j].click(); return true;
            }
        }
        return false;
    }
    // Discord's settings, opened on one of iDiscord's pages (by its sidebar title).
    function mbOpenSettings(page) {
        if (!mbClickLabel(["User Settings", "User settings"])) return;
        if (!page) return;
        var tries = 0;
        var t = setInterval(function () {
            tries++;
            var items = document.querySelectorAll('[role="tab"],[role="listitem"],[data-list-item-id],[class*="item_"]');
            for (var i = 0; i < items.length; i++) {
                if ((items[i].textContent || "").trim() === page && items[i].getBoundingClientRect().width) { items[i].click(); clearInterval(t); return; }
            }
            if (tries > 30) clearInterval(t);
        }, 80);
    }
    function mbZoom(step) { try { if (native && native.zoom) native.zoom(step); } catch (_) {} }

    function mbMenus() {
        var s = store.all();
        return {
            logo: function () {
                return [
                    { label: NAME + " settings", run: function () { mbOpenSettings(NAME); } },
                    { label: "Check for updates", run: function () { try { checkForUpdates(false); } catch (_) {} mbOpenSettings(NAME); } },
                    "-",
                    { label: "Appearance", run: function () { mbOpenSettings("Appearance"); } },
                    { label: "Plugins", run: function () { mbOpenSettings("Plugins"); } },
                    "-",
                    { label: "Restart Discord", off: !(native && native.relaunch), run: function () { native.relaunch(); } },
                    { label: "Quit Discord", off: !(native && native.quit), run: function () { native.quit(); } }
                ];
            },
            app: function () {
                return [
                    { label: "Discord settings", run: function () { mbOpenSettings(null); } },
                    { label: "Keyboard shortcuts", key: "Ctrl /", run: function () { mbKey("/"); } },
                    "-",
                    { label: "Hide Discord", run: function () { mbClickLabel(["Minimize", "Minimise"]); } }
                ];
            },
            friends: function () {
                var out = [{ label: "All friends", run: function () { navigatePath("/channels/@me"); } }];
                var dms = [];
                try { dms = notchDMs(10); } catch (_) {}
                if (dms.length) {
                    out.push("-", { head: "Direct messages" });
                    dms.forEach(function (d) {
                        out.push({ label: d.name, image: d.avatar, round: true, dot: d.mentions > 0 || d.unread, run: function () { navigatePath("/channels/@me/" + d.id); } });
                    });
                }
                return out;
            },
            view: function () {
                return [
                    { label: "Zoom in", key: "Ctrl +", run: function () { mbZoom(1); } },
                    { label: "Zoom out", key: "Ctrl -", run: function () { mbZoom(-1); } },
                    { label: "Actual size", key: "Ctrl 0", run: function () { mbZoom(0); } },
                    "-",
                    { label: (isFullScreen() ? "Exit" : "Enter") + " full screen", key: "F11", run: function () { try { native.setFullScreen(!isFullScreen()); } catch (_) {} } },
                    { label: (s.notch ? "Hide" : "Show") + " the notch", run: function () { store.set("notch", !s.notch); } }
                ];
            },
            window: function () {
                return [
                    { label: "Minimize", run: function () { mbClickLabel(["Minimize", "Minimise"]); } },
                    { label: "Zoom", run: function () { mbClickLabel(["Maximize", "Maximise", "Restore"]); } },
                    { label: (isFullScreen() ? "Exit" : "Enter") + " full screen", key: "F11", run: function () { try { native.setFullScreen(!isFullScreen()); } catch (_) {} } }
                ];
            }
        };
    }

    function mbClose() {
        if (!mb.open) return;
        if (mb.open.btn) mb.open.btn.removeAttribute("data-open");
        if (mb.open.menu) mb.open.menu.remove();
        mb.open = null;
    }
    function mbShow(name, btn) { mbShowItems(btn, mbMenus()[name](), name); }
    function mbShowItems(btn, items, name) {
        mbClose();
        var menu = mbEl("div"); menu.id = "idiscord-mb-menu"; menu.setAttribute("role", "menu");
        items.forEach(function (it) {
            if (it === "-") { menu.appendChild(mbEl("div", "idmb-sep")); return; }
            if (it.head) { menu.appendChild(mbEl("div", "idmb-h", it.head)); return; }
            var row = mbEl("div", "idmb-mi"); row.setAttribute("role", "menuitem");
            if (it.off) row.setAttribute("data-off", "");
            if (it.image !== undefined) {
                if (it.image) { var img = mbEl("img", it.round ? "" : "idmb-sq"); img.src = it.image; img.alt = ""; row.appendChild(img); }
                else row.appendChild(mbEl("span", "idmb-av" + (it.round ? "" : " idmb-sq"), initialsOf(it.label)));
            }
            row.appendChild(mbEl("span", "idmb-n", it.label));
            if (it.dot) row.appendChild(mbEl("span", "idmb-dot"));
            else if (it.key) row.appendChild(mbEl("span", "idmb-k", it.key));
            row.addEventListener("click", function (e) { e.stopPropagation(); mbClose(); try { it.run && it.run(); } catch (err) { fail("menu bar", err); } });
            menu.appendChild(row);
        });
        document.body.appendChild(menu);
        var r = btn.getBoundingClientRect();
        menu.style.left = Math.max(4, Math.min(r.left, window.innerWidth - menu.offsetWidth - 4)) + "px";
        menu.style.top = Math.round(r.bottom + 2) + "px";
        btn.setAttribute("data-open", "");
        mb.open = { name: name, btn: btn, menu: menu };
    }
    function mbButton(cls, content, name) {
        var b = mbEl("button", "idmb-b " + cls);
        b.type = "button";
        if (typeof content === "string") b.textContent = content; else b.appendChild(content);
        if (name) {
            b.addEventListener("mousedown", function (e) { e.preventDefault(); e.stopPropagation(); if (mb.open && mb.open.name === name) mbClose(); else mbShow(name, b); });
            b.addEventListener("mouseenter", function () { if (mb.open && mb.open.name !== name) mbShow(name, b); });
        }
        return b;
    }
    function mbClock() {
        if (!mb.clock) return;
        var d = new Date();
        var day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }).replace(/,/g, "");
        var time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
        var text = day + " " + time;
        if (mb.clock.textContent !== text) mb.clock.textContent = text;
    }
    // Discord on a Mac keeps the system's own window buttons, so it gets none from us.
    var MB_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || "");
    function mbLights() {
        var wrap = mbEl("div", "idmb-tl");
        var make = function (cls, path, labels, title) {
            var b = mbEl("button", cls); b.type = "button"; b.title = title; b.setAttribute("aria-label", title + " window");
            b.innerHTML = '<svg viewBox="0 0 8 8">' + path + '</svg>';
            b.addEventListener("click", function () { mbClose(); mbClickLabel(labels); });
            return b;
        };
        wrap.appendChild(make("c", '<path d="M1.5 1.5l5 5M6.5 1.5l-5 5"/>', ["Close"], "Close"));
        wrap.appendChild(make("m", '<path d="M1.2 4h5.6"/>', ["Minimize", "Minimise"], "Minimize"));
        wrap.appendChild(make("z", '<path d="M2 6L6 2M3 2h3v3"/>', ["Maximize", "Maximise", "Restore"], "Zoom"));
        return wrap;
    }
    function mbBuild() {
        var root = mbEl("div"); root.id = "idiscord-menubar";
        var l = mbEl("div", "idmb-l"), r = mbEl("div", "idmb-r");
        if (MB_MAC) root.style.paddingLeft = "78px";
        else l.appendChild(mbLights());
        var img = mbEl("img"); img.src = MB_LOGO; img.alt = NAME;
        l.appendChild(mbButton("idmb-logo", img, "logo"));
        l.appendChild(mbButton("idmb-app", "Discord", "app"));
        var home = mbButton("", "Home", null);
        home.addEventListener("click", function () { mbClose(); navigatePath("/channels/@me"); });
        l.appendChild(home);
        l.appendChild(mbButton("", "Friends", "friends"));
        l.appendChild(mbButton("", "View", "view"));
        l.appendChild(mbButton("", "Window", "window"));
        // Servers you pinned (right-click a server > Pin to menu bar), as small icons.
        mb.pins = mbEl("div", "idmb-pins");
        l.appendChild(mb.pins);
        mb.pinSig = "";
        var search = mbButton("idmb-ic", mbSvg("search"), null); search.title = "Search (Ctrl K)";
        search.addEventListener("click", function () { mbClose(); mbKey("k"); });
        var inbox = mbButton("idmb-ic", mbSvg("inbox"), null); inbox.title = "Inbox";
        inbox.addEventListener("click", function () { mbClose(); mbClickLabel(["Inbox"]); });
        var help = mbButton("idmb-ic", mbSvg("help"), null); help.title = "Help";
        help.addEventListener("click", function () { mbClose(); if (!mbClickLabel(["Help"])) { try { window.open("https://support.discord.com", "_blank"); } catch (_) {} } });
        mb.clock = mbEl("span", "idmb-clock");
        r.appendChild(search); r.appendChild(inbox); r.appendChild(help); r.appendChild(mb.clock);
        root.appendChild(l); root.appendChild(r);
        return root;
    }
    // Keep everything in Discord's bar hidden except its window buttons (and what holds them).
    var MB_CONTROLS = '[aria-label="Minimize"],[aria-label="Minimise"],[aria-label="Maximize"],[aria-label="Maximise"],[aria-label="Restore"],[aria-label="Close"]';
    // Everything of Discord's in the bar is hidden; its window buttons stay in the page (hidden),
    // and the macOS-style buttons press them.
    function mbHideBar(bar) {
        for (var k = bar.firstElementChild; k; k = k.nextElementSibling) {
            if (k.id !== "idiscord-menubar") k.setAttribute("data-idiscord-mb-hidden", "");
        }
        mb.root.style.right = "0px";
    }
    var MB_MAX_PINS = 10;
    function mbPins() { var p = store.all().menuBarPins; return Array.isArray(p) ? p.filter(function (x) { return /^\d{15,21}$/.test(String(x)); }).map(String) : []; }
    function mbSetPin(id, on) {
        var pins = mbPins().filter(function (x) { return x !== id; });
        if (on) pins.push(id);
        store.set("menuBarPins", pins.slice(-MB_MAX_PINS));
        mb.pinSig = "";
        mbRenderPins();
    }
    function mbRenderPins() {
        if (!mb.pins) return;
        var guilds = findStore("GuildStore"), reads = findStore("GuildReadStateStore"), sel = findStore("SelectedGuildStore");
        var current = null;
        try { current = sel && sel.getGuildId ? sel.getGuildId() : null; } catch (_) {}
        var list = mbPins().map(function (id) {
            var g = null, mentions = 0;
            try { g = guilds && guilds.getGuild ? guilds.getGuild(id) : null; } catch (_) {}
            if (!g) return null;
            try { mentions = (reads && reads.getMentionCount && reads.getMentionCount(id)) || 0; } catch (_) {}
            return { id: id, name: g.name || "Server", icon: guildIconURL(g), mentions: mentions, sel: String(current) === id };
        }).filter(Boolean);
        var sig = JSON.stringify(list);
        if (sig === mb.pinSig) return;
        mb.pinSig = sig;
        mb.pins.textContent = "";
        list.forEach(function (g) {
            var b = mbButton("idmb-pin", g.icon ? (function () { var im = mbEl("img"); im.src = g.icon; im.alt = ""; return im; })() : mbEl("span", "idmb-pi", initialsOf(g.name)), null);
            b.title = g.name;
            if (g.sel) b.setAttribute("data-sel", "");
            if (g.mentions > 0) b.appendChild(mbEl("i"));
            b.addEventListener("click", function () { mbClose(); openGuild(g.id); });
            b.addEventListener("contextmenu", function (e) {
                e.preventDefault(); e.stopPropagation();
                mbShowItems(b, [
                    { label: "Open " + g.name, run: function () { openGuild(g.id); } },
                    "-",
                    { label: "Unpin from menu bar", run: function () { mbSetPin(g.id, false); } }
                ], "pin-" + g.id);
            });
            mb.pins.appendChild(b);
        });
    }
    // Discord's right-click menu for a server gets "Pin to menu bar" (built from one of Discord's
    // own menu items, so it looks the same).
    function mbGuildContext(e) {
        var nav = e.target && e.target.closest ? e.target.closest('[data-list-item-id^="guildsnav___"]') : null;
        var m = nav && /^guildsnav___(\d{15,21})$/.exec(nav.getAttribute("data-list-item-id") || "");
        if (!m) return;
        var id = m[1], tries = 0;
        var look = function () {
            var menu = document.getElementById("guild-context");
            if (menu) { mbInjectPin(menu, id); return; }
            if (++tries < 30) setTimeout(look, 30);
        };
        setTimeout(look, 0);
    }
    function mbInjectPin(menu, id) {
        if (menu.querySelector("#guild-context-idiscord-pin")) return;
        var items = menu.querySelectorAll('[role="menuitem"]'), tpl = null;
        for (var i = 0; i < items.length; i++) { if (!items[i].hasAttribute("aria-haspopup") && !items[i].querySelector("svg,img,input")) { tpl = items[i]; break; } }
        if (!tpl) tpl = items[0];
        if (!tpl) return;
        var item = tpl.cloneNode(true);
        item.id = "guild-context-idiscord-pin";
        item.removeAttribute("aria-disabled");
        item.setAttribute("tabindex", "-1");
        Array.prototype.forEach.call(item.querySelectorAll("svg,img,[class*='iconContainer'],[class*='hint']"), function (x) { x.remove(); });
        var label = item.querySelector('[class*="label"]') || item;
        var pinned = mbPins().indexOf(id) !== -1;
        label.textContent = pinned ? "Unpin from menu bar" : "Pin to menu bar";
        item.addEventListener("click", function (ev) {
            ev.preventDefault(); ev.stopPropagation();
            mbSetPin(id, !pinned);
            try { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true })); } catch (_) {}
        }, true);
        var group = tpl.parentElement;
        group.insertBefore(item, tpl.nextSibling);
    }
    function mbTick() {
        if (!mb.on) return;
        var bar = findTitleBar();
        if (bar !== mb.bar) {
            if (mb.bar) { mb.bar.removeAttribute("data-idiscord-menubar"); mbUnhide(mb.bar); }
            mb.bar = bar;
        }
        if (!bar) { if (mb.root) mb.root.remove(); return; }
        bar.setAttribute("data-idiscord-menubar", "");
        if (!mb.root) mb.root = mbBuild();
        if (mb.root.parentNode !== bar) bar.insertBefore(mb.root, bar.firstChild);
        mbHideBar(bar);
        mbClock();
        mbRenderPins();
    }
    function mbUnhide(bar) {
        var hidden = (bar || document).querySelectorAll("[data-idiscord-mb-hidden]");
        for (var i = 0; i < hidden.length; i++) hidden[i].removeAttribute("data-idiscord-mb-hidden");
    }
    function startMenuBar() {
        if (mb.on || typeof document === "undefined" || !document.head) return;
        mb.on = true;
        mb.style = document.createElement("style"); mb.style.id = "idiscord-menubar-style"; mb.style.textContent = MB_CSS;
        document.head.appendChild(mb.style);
        mb.away = function (e) { if (mb.open && !mb.open.menu.contains(e.target) && !mb.open.btn.contains(e.target)) mbClose(); };
        mb.esc = function (e) { if (e.key === "Escape" && mb.open) { mbClose(); e.stopPropagation(); } };
        document.addEventListener("mousedown", mb.away, true);
        document.addEventListener("keydown", mb.esc, true);
        document.addEventListener("contextmenu", mbGuildContext, true);
        window.addEventListener("blur", mbClose);
        mb.timer = setInterval(function () { try { mbTick(); } catch (e) { fail("menu bar", e); } }, 1000);
        mbTick();
        try { notchFit(); } catch (_) {}
    }
    function stopMenuBar() {
        if (!mb.on) return;
        mb.on = false;
        clearInterval(mb.timer);
        mbClose();
        document.removeEventListener("mousedown", mb.away, true);
        document.removeEventListener("keydown", mb.esc, true);
        document.removeEventListener("contextmenu", mbGuildContext, true);
        window.removeEventListener("blur", mbClose);
        if (mb.root) mb.root.remove();
        if (mb.bar) { mb.bar.removeAttribute("data-idiscord-menubar"); mbUnhide(mb.bar); }
        if (mb.style) mb.style.remove();
        mb.root = mb.bar = mb.style = null;
    }
    function applyMenuBar(s) {
        if (!ready.done) { if (!mb.queued) { mb.queued = true; whenReady(function () { applyMenuBar(store.all()); }); } return; }
        try { if (s.enabled && s.menuBar) startMenuBar(); else stopMenuBar(); } catch (e) { fail("menu bar", e); }
    }

    // ---------------------------------------------------------------------------------------
    // Account panel alignment
    // ---------------------------------------------------------------------------------------
    // In Discord the account panel's bottom lines up with the message box's. The Glass themes add
    // spacing around both, so measure them and lower the panel to match. This changes the space
    // under the panel (the list above it grows to fill), rather than shifting the panel visually,
    // which left an empty dark patch where it had been.
    var panelAlign = { timer: 0 };
    // One bottom line for the account panel and the message box: a small, even gap above the
    // bottom of the chat pane (the same on every page, so the panel doesn't jump between pages).
    // Both are moved by changing the space under them, so nothing is left uncovered.
    function alignPanel() {
        var root = document.documentElement;
        var panel = document.querySelector(':is([class^="panels_"],[class*=" panels_"])');
        var form = null, boxes = document.querySelectorAll(':is([class^="page_"],[class*=" page_"]) :is([class^="channelTextArea_"],[class*=" channelTextArea_"])');
        var box = boxes.length ? boxes[boxes.length - 1] : null;
        if (box) form = box.closest("form") || box.parentElement;
        if (!root.hasAttribute("data-idiscord-theme")) {
            if (panel && panel.style.marginBottom) panel.style.removeProperty("margin-bottom");
            if (form && form.style.paddingBottom) form.style.removeProperty("padding-bottom");
            return;
        }
        var pane = document.querySelector(':is([class^="base_"],[class*=" base_"]) > :is([class^="content_"],[class*=" content_"]) > :is([class^="page_"],[class*=" page_"])');
        if (!pane) return;
        var gap = parseFloat(getComputedStyle(root).getPropertyValue("--ig-gap")) || 8;
        var target = Math.round(pane.getBoundingClientRect().bottom - gap * 1.5);
        var move = function (el, prop, bottom) {
            var diff = Math.round(target - bottom);               // > 0: needs to go lower
            if (!diff) return;
            var cur = parseFloat(getComputedStyle(el)[prop === "margin-bottom" ? "marginBottom" : "paddingBottom"]) || 0;
            var next = cur - diff;
            if (next < 0 || next > 80) return;                    // not the layout we know; leave it alone
            el.style.setProperty(prop, next + "px", "important");
        };
        if (panel) { var pr = panel.getBoundingClientRect(); if (pr.height) move(panel, "margin-bottom", pr.bottom); }
        if (box && form) { var br = box.getBoundingClientRect(); if (br.height) move(form, "padding-bottom", br.bottom); }
    }
    function startPanelAlign() {
        if (panelAlign.timer || typeof window === "undefined") return;
        panelAlign.timer = setInterval(function () { try { alignPanel(); } catch (_) {} }, 1000);
        if (panelAlign.timer.unref) panelAlign.timer.unref();
        window.addEventListener("resize", function () { setTimeout(function () { try { alignPanel(); } catch (_) {} }, 80); });
    }

    // ---------------------------------------------------------------------------------------
    // Full screen title bar
    // ---------------------------------------------------------------------------------------
    // Discord draws its own title bar, so in full screen it would stay on screen. Like a Mac app in
    // full screen, it hides and slides down when the pointer reaches the top edge.
    var fsBar = { on: false, bar: null, timer: 0, hideT: 0, style: null };
    var FS_CSS = [
        'html[data-idiscord-full="on"] [data-idiscord-titlebar]{position:fixed!important;top:0;left:0;right:0;z-index:1001;transform:translateY(-100%);transition:transform .22s cubic-bezier(.2,.8,.2,1),box-shadow .22s;',
        'background:var(--idiscord-fsbar-bg,rgba(30,30,36,.72))!important;-webkit-backdrop-filter:blur(18px) saturate(1.6);backdrop-filter:blur(18px) saturate(1.6)}',
        // Discord reserves the bar's height for the layout below it; give that space back.
        'html[data-idiscord-full="on"],html[data-idiscord-full="on"] [data-idiscord-titlebar-host]{--custom-app-top-bar-height:0px!important}',
        'html[data-idiscord-full="on"] [data-idiscord-titlebar]{min-height:var(--idiscord-bar-h,32px)!important;height:var(--idiscord-bar-h,32px)!important}',
        'html[data-idiscord-full="on"] [data-idiscord-titlebar-host][data-idiscord-gap]{margin-top:calc(var(--idiscord-gap) * -1)!important;height:calc(100% + var(--idiscord-gap))!important}',
        'html[data-idiscord-full="on"][data-idiscord-titlebar-peek] [data-idiscord-titlebar]{transform:none;box-shadow:0 1px 0 rgba(255,255,255,.08),0 8px 24px rgba(0,0,0,.25)}',
        'html[data-idiscord-full="on"][data-idiscord-theme="daylight-glass"] [data-idiscord-titlebar]{--idiscord-fsbar-bg:rgba(250,250,252,.78)}'
    ].join("\n");
    // The title bar is the full-width strip that holds the window's Minimise button.
    function findTitleBar() {
        var info = { buttons: 0, path: [] };
        fsBar.info = info;
        var btns = document.querySelectorAll('[aria-label="Minimize"],[aria-label="Minimise"],[aria-label="Maximize"],[aria-label="Maximise"],[aria-label="Restore"]');
        info.buttons = btns.length;
        var w = window.innerWidth;
        for (var b = 0; b < btns.length; b++) {
            var el = btns[b].parentElement, steps = 0;
            while (el && el !== document.body && steps < 12) {
                var r = el.getBoundingClientRect();
                if (b === 0) info.path.push(Math.round(r.width) + "x" + Math.round(r.height));
                if (r.width >= w * 0.9 && r.height > 0 && r.height <= 80) { info.found = "button"; return el; }
                el = el.parentElement; steps++;
            }
        }
        // Fallback: a thin full-width strip at the very top of the page.
        var candidates = document.querySelectorAll(':is([class^="bar_"],[class*=" bar_"],[class^="titleBar_"],[class*=" titleBar_"])');
        for (var c = 0; c < candidates.length; c++) {
            var cr = candidates[c].getBoundingClientRect();
            if (cr.top <= 1 && cr.width >= w * 0.9 && cr.height > 0 && cr.height <= 80) { info.found = "class"; return candidates[c]; }
        }
        info.found = "none";
        return null;
    }
    function isFullScreen() {
        try { if (native && native.isFullScreen) { var st = native.isFullScreen(); if (st === true || st === false) return st; } } catch (_) {}
        if (typeof screen === "undefined" || !screen) return false;
        // Window size in screen units (unaffected by Discord's zoom level).
        if (window.outerWidth && window.outerHeight) return Math.abs(window.outerWidth - screen.width) <= 2 && Math.abs(window.outerHeight - screen.height) <= 2;
        return Math.abs(window.innerWidth - screen.width) <= 2 && Math.abs(window.innerHeight - screen.height) <= 2;
    }
    function fsUpdate() {
        var root = document.documentElement;
        // Hide Discord's title bar whenever the window is in full screen (F11 or the setting).
        var want = isFullScreen();
        if (want) {
            if (!fsBar.style) { fsBar.style = document.createElement("style"); fsBar.style.id = "idiscord-fullscreen-style"; fsBar.style.textContent = FS_CSS; }
            if (!fsBar.style.isConnected) document.head.appendChild(fsBar.style);
            if (!fsBar.bar || !fsBar.bar.isConnected) {
                // Measure with the bar back in the page, then mark it.
                root.removeAttribute("data-idiscord-full");
                if (fsBar.bar) fsBar.bar.removeAttribute("data-idiscord-titlebar");
                if (fsBar.host) { fsBar.host.removeAttribute("data-idiscord-titlebar-host"); fsBar.host.removeAttribute("data-idiscord-gap"); }
                fsBar.bar = findTitleBar();
                fsBar.host = fsBar.bar ? fsBar.bar.parentElement : null;
                if (fsBar.bar) {
                    var bh = Math.round(fsBar.bar.getBoundingClientRect().height) || 32;
                    fsBar.bar.setAttribute("data-idiscord-titlebar", "");
                    fsBar.bar.style.setProperty("--idiscord-bar-h", bh + "px");
                    fsBar.host.setAttribute("data-idiscord-titlebar-host", "");
                }
                fsBar.gapChecked = false;
            }
            if (fsBar.bar) root.setAttribute("data-idiscord-full", "on");
            // If something still holds the bar's space open, pull the layout up by that much.
            if (fsBar.bar && fsBar.host && !fsBar.gapChecked) {
                fsBar.gapChecked = true;
                var hostTop = fsBar.host.getBoundingClientRect().top, top = Infinity;
                for (var k = fsBar.host.firstElementChild; k; k = k.nextElementSibling) {
                    if (k === fsBar.bar || k.offsetParent === null) continue;
                    var kr = k.getBoundingClientRect();
                    if (kr.height > 0) top = Math.min(top, kr.top);
                }
                var gap = isFinite(top) ? Math.round(top - hostTop) : 0;
                if (gap > 2 && gap <= 80) { fsBar.host.style.setProperty("--idiscord-gap", gap + "px"); fsBar.host.setAttribute("data-idiscord-gap", ""); }
                fsBar.gap = gap;
            }
        } else {
            root.removeAttribute("data-idiscord-full");
            root.removeAttribute("data-idiscord-titlebar-peek");
            if (fsBar.host) fsBar.host.removeAttribute("data-idiscord-gap");
            fsBar.gapChecked = false;
        }
        fsBar.on = want && !!fsBar.bar;
        try { applyNotch(store.all()); } catch (_) {}
        var nf = null; try { nf = native && native.isFullScreen ? native.isFullScreen() : "no bridge"; } catch (_) { nf = "error"; }
        fsBar.status = "setting " + !!store.all().fullScreen + ", window " + nf + ", size " + window.outerWidth + "x" + window.outerHeight +
            " / screen " + (typeof screen !== "undefined" ? screen.width + "x" + screen.height : "?") + ", bar " +
            (fsBar.bar ? "found (" + ((fsBar.info && fsBar.info.found) || "kept") + "), gap " + (fsBar.gap || 0) : "not found" + (fsBar.info ? " (" + fsBar.info.buttons + " buttons, " + fsBar.info.path.join(" > ") + ")" : ""));
        if (fsBar.lastStatus !== fsBar.status) { fsBar.lastStatus = fsBar.status; log("full screen: " + fsBar.status); }
    }
    function fsPeek(show) {
        var root = document.documentElement;
        clearTimeout(fsBar.hideT);
        if (show) root.setAttribute("data-idiscord-titlebar-peek", "");
        else fsBar.hideT = setTimeout(function () { root.removeAttribute("data-idiscord-titlebar-peek"); }, 350);
    }
    function startFullScreenBar() {
        if (fsBar.started || typeof window === "undefined" || !window.addEventListener) return;
        fsBar.started = true;
        window.addEventListener("resize", function () { setTimeout(fsUpdate, 60); });
        window.addEventListener("idiscord-fullscreen", function () { setTimeout(fsUpdate, 30); });
        document.addEventListener("mousemove", function (e) {
            if (!fsBar.on) return;
            var inBar = fsBar.bar && fsBar.bar.contains(e.target);
            var atNotch = false;
            if (notch.root && e.clientY <= 40) { var nr = notch.shape.getBoundingClientRect(); atNotch = e.clientX >= nr.left - 24 && e.clientX <= nr.right + 24; }
            if ((e.clientY <= 3 && !atNotch) || inBar) fsPeek(true);
            else if (document.documentElement.hasAttribute("data-idiscord-titlebar-peek")) fsPeek(false);
        }, true);
        fsBar.timer = setInterval(function () { try { fsUpdate(); } catch (_) {} }, 2000);
        if (fsBar.timer && fsBar.timer.unref) fsBar.timer.unref();
        fsUpdate();
    }

    // ---------------------------------------------------------------------------------------
    // Performance
    // ---------------------------------------------------------------------------------------
    // Levels: quality (all glass effects), balanced (blur only on small floating surfaces),
    // light (no blur, solid surfaces). "auto" picks from the hardware, then checks real smoothness
    // a little after startup and steps down if Discord isn't keeping up.
    var autoLevel = null, autoReason = "";
    function hardwareLevel() {
        var cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 8;
        var mem = (typeof navigator !== "undefined" && navigator.deviceMemory) || 8;
        if (cores <= 2 || mem <= 2) return ["light", cores + " CPU threads, " + mem + " GB memory"];
        if (cores <= 4 || mem <= 4) return ["balanced", cores + " CPU threads, " + mem + " GB memory"];
        return ["quality", cores + " CPU threads, " + mem + " GB memory"];
    }
    function perfLevel() {
        var mode = store.all().perfMode || "auto";
        if (mode !== "auto") return mode;
        if (!autoLevel) { var hw = hardwareLevel(); autoLevel = hw[0]; autoReason = "Picked from your hardware (" + hw[1] + ")."; }
        return autoLevel;
    }

    // Counts frames for ms milliseconds: { fps, slowFrames } (slow = over 50 ms, a visible hitch).
    function sampleFrames(ms, done) {
        if (typeof requestAnimationFrame !== "function" || typeof performance === "undefined") return done(null);
        var start = performance.now(), last = start, frames = 0, slow = 0;
        function tick(now) {
            frames++;
            if (now - last > 50) slow++;
            last = now;
            if (now - start < ms) requestAnimationFrame(tick);
            else done({ fps: Math.round(frames * 1000 / (now - start)), slowFrames: slow });
        }
        requestAnimationFrame(tick);
    }

    // Automatic level: measured fairly. Discord is busiest while it starts and while you click
    // around, so it waits until things settle, samples only while the window is visible, focused
    // and idle, and decides on the median of three samples, so one busy moment can't downgrade you.
    var perfChecked = false, lastInput = 0;
    function noteInput() { lastInput = Date.now(); }
    function quietNow() {
        return !document.hidden && (typeof document.hasFocus !== "function" || document.hasFocus()) && Date.now() - lastInput > 3000;
    }
    function median(list) { var s = list.slice().sort(function (a, b) { return a - b; }); return s[Math.floor(s.length / 2)]; }
    function checkSmoothness() {
        if (perfChecked || typeof document === "undefined") return;
        perfChecked = true;
        var samples = [], tries = 0;
        function next() {
            if (samples.length >= 3 || tries > 40) return decide();
            tries++;
            if (!quietNow()) { setTimeout(next, 5000); return; }
            sampleFrames(2000, function (r) {
                if (r && quietNow()) samples.push(r.fps);
                setTimeout(next, samples.length ? 15000 : 1000);
            });
        }
        function decide() {
            if (samples.length < 3) { log("performance: not enough quiet time to measure; level unchanged"); return; }
            var fps = median(samples);
            log("performance: " + samples.join(", ") + " fps while idle (median " + fps + ") at level " + perfLevel());
            if ((store.all().perfMode || "auto") !== "auto") return;
            var nextLevel = null;
            if (fps < 25 && autoLevel !== "light") nextLevel = "light";
            else if (fps < 45 && autoLevel === "quality") nextLevel = "balanced";
            if (nextLevel) {
                autoLevel = nextLevel;
                autoReason = "Stepped down after measuring " + fps + " frames per second while Discord was idle.";
                log("performance: auto level now " + nextLevel);
                applyAppearance();
            }
        }
        next();
    }

    var perfListeners = false;
    function setBackground() {
        var root = document.documentElement;
        if (!root) return;
        var away = store.all().pauseInBackground && (document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus()));
        if (away) root.setAttribute("data-idiscord-bg", "paused"); else root.removeAttribute("data-idiscord-bg");
    }
    function applyPerformance(s) {
        var root = document.documentElement;
        root.setAttribute("data-idiscord-perf", perfLevel());
        if (s.reduceMotion) { root.setAttribute("data-idiscord-motion", "reduced"); root.classList && root.classList.add("reduce-motion"); }
        else if (root.getAttribute && root.getAttribute("data-idiscord-motion")) { root.removeAttribute("data-idiscord-motion"); root.classList && root.classList.remove("reduce-motion"); }
        if (s.lighterChat) root.setAttribute("data-idiscord-lighter-chat", "on"); else root.removeAttribute("data-idiscord-lighter-chat");
        if (!perfListeners && typeof window !== "undefined" && window.addEventListener) {
            perfListeners = true;
            window.addEventListener("blur", setBackground);
            window.addEventListener("focus", setBackground);
            document.addEventListener("visibilitychange", setBackground);
            if (typeof setTimeout === "function") {
                ["keydown", "mousedown", "wheel", "pointermove"].forEach(function (t) { window.addEventListener(t, noteInput, { capture: true, passive: true }); });
            var t = setTimeout(checkSmoothness, 45000);
                if (t && t.unref) t.unref();
            }
        }
        setBackground();
    }

    function applyAppearance() {
        try {
            if (typeof document === "undefined") return;
            var root = document.documentElement;
            if (!root || !document.head) return;
            var s = store.all();
            applyPerformance(s);
            applyNotch(s);
            applyMenuBar(s);
            try { startPanelAlign(); } catch (_) {}
            try { startFullScreenBar(); fsUpdate(); } catch (e) { fail("fullScreenBar", e); }
            var level = perfLevel();
            var theme = null;
            if (s.enabled && s.theme && s.theme !== "none") {
                var list = getThemes();
                for (var i = 0; i < list.length; i++) if (list[i].id === s.theme) theme = list[i];
                if (!theme) diag("themeMissing", "theme '" + s.theme + "' not found in the themes folder");
            }

            var style = document.getElementById(STYLE_ID);
            if (!theme) {
                stopLiquid();
                if (style) style.remove();
                root.removeAttribute("data-idiscord-theme");
                root.removeAttribute("data-idiscord-wallpaper");
                root.removeAttribute("data-idiscord-refraction");
                root.removeAttribute("data-idiscord-transparency");
                return;
            }

            root.setAttribute("data-idiscord-theme", theme.id);
            root.setAttribute("data-idiscord-wallpaper", s.wallpaper || "dusk");
            // Lighter performance levels turn the costliest glass effects off on their own.
            var refraction = !!s.refraction && level === "quality";
            root.setAttribute("data-idiscord-refraction", refraction ? "on" : "off");
            root.setAttribute("data-idiscord-transparency", s.reduceTransparency || level === "light" ? "reduced" : "full");

            if (!style) {
                style = document.createElement("style");
                style.id = STYLE_ID;
            }
            if (style.textContent !== theme.css) style.textContent = theme.css;
            if (style.parentNode !== document.head || document.head.lastElementChild !== style) document.head.appendChild(style);
            keepStyleLast(style);
            // Liquid glass: Glass themes at the Quality level, with Refraction on.
            if (refraction && theme && /glass/i.test(theme.id || "")) whenReady(function () { var t = store.all(); if (t.refraction && perfLevel() === "quality") startLiquid(); }); else stopLiquid();
            diag("theme", "applied theme '" + theme.id + "', wallpaper=" + (s.wallpaper || "dusk") + ", refraction=" + !!s.refraction);
        } catch (e) {
            fail("applyAppearance", e);
        }
    }

    function reloadThemes() {
        getThemes(true);
        applyAppearance();
        return themeList.length;
    }

    // ---------------------------------------------------------------------------------------
    // Finding things inside Discord's webpack
    // ---------------------------------------------------------------------------------------
    var wreq = null;

    function getWreq() {
        if (wreq) return wreq;
        var chunks = window.webpackChunkdiscord_app;
        if (!chunks || typeof chunks.push !== "function") return null;
        try {
            // A fake chunk whose "runtime" callback receives webpack's require function.
            chunks.push([[Symbol(NAME)], {}, function (r) { wreq = r; }]);
        } catch (e) {
            fail("getWreq", e);
        }
        return wreq;
    }

    function moduleCaches() {
        var caches = [];
        // Settings owner first, so we pick ITS React and layout types over other instances' copies.
        if (settingsOwner && settingsOwner.c) caches.push(settingsOwner.c);
        for (var i = 0; i < instances.length; i++) {
            if (instances[i].c && caches.indexOf(instances[i].c) === -1) caches.push(instances[i].c);
        }
        var r = getWreq(); // fallback: ask the chunk array
        if (r && r.c && caches.indexOf(r.c) === -1) caches.push(r.c);
        return caches;
    }

    // Discord has many "lazy" proxy modules that return a function for ANY property you ask for.
    // They pass naive checks like `typeof e.createElement === "function"`, so predicates must check
    // real values (strings, numbers), not just "is a function".
    //
    // nested: also look one level into an ES module's named exports (webpack mangles them to
    // short names like `e.Z`), which is where enums such as the layout types live.
    function findExports(predicate, nested) {
        var caches = moduleCaches();
        for (var k = 0; k < caches.length; k++) {
            var cache = caches[k];
            for (var id in cache) {
                try {
                    var mod = cache[id];
                    var e = mod && mod.exports;
                    if (!e) continue;
                    if (predicate(e)) return e;
                    if (e.default && predicate(e.default)) return e.default;
                    if (nested && typeof e === "object") {
                        for (var key in e) {
                            try {
                                var v = e[key];
                                if (v && typeof v === "object" && predicate(v)) return v;
                            } catch (_) {}
                        }
                    }
                } catch (_) {
                    // some modules throw when touched; skip them
                }
            }
        }
        return null;
    }

    // Real React has a version string like "19.2.3" and a Component class marked isReactComponent.
    // Lazy proxies fail both checks (their .version is a function).
    function isReact(e) {
        return typeof e.version === "string" && /^\d+\./.test(e.version) &&
            typeof e.createElement === "function" && typeof e.useState === "function" &&
            typeof e.Component === "function" && !!e.Component.prototype &&
            typeof e.Component.prototype.isReactComponent === "object";
    }

    // Every distinct React copy across all instances, for the log.
    function reactCandidates() {
        var found = [];
        var caches = moduleCaches();
        for (var k = 0; k < caches.length; k++) {
            for (var id in caches[k]) {
                try {
                    var e = caches[k][id] && caches[k][id].exports;
                    if (!e) continue;
                    var r = isReact(e) ? e : (e.default && isReact(e.default) ? e.default : null);
                    if (r && found.indexOf(r) === -1) found.push(r);
                } catch (_) {}
            }
        }
        return found;
    }

    var React = null;
    var reactTries = 0;
    function getReact() {
        if (!React && reactTries < 5) {
            reactTries++;
            React = findExports(isReact);
            if (React) {
                var all = reactCandidates();
                diag("reactPick", "React copies found = " + all.length + " (versions " +
                    JSON.stringify(all.map(function (r) { return r.version; })) + "), using " + React.version +
                    ", from settings owner = " + !!(settingsOwner && settingsOwner.c && findIn(settingsOwner.c, React)));
            }
        }
        return React;
    }

    function findIn(cache, value) {
        for (var id in cache) {
            try {
                var e = cache[id] && cache[id].exports;
                if (e === value || (e && e.default === value)) return true;
            } catch (_) {}
        }
        return false;
    }

    // Numbers Discord uses for layout node types. Looked up live when possible; these are the fallback.
    var LayoutTypes = { SECTION: 1, SIDEBAR_ITEM: 2, PANEL: 3, CATEGORY: 5, CUSTOM: 19 };
    var layoutTypesResolved = false;
    var layoutTypeTries = 0;
    function resolveLayoutTypes() {
        if (layoutTypesResolved || layoutTypeTries >= 3) return;
        layoutTypeTries++;
        var found = findExports(function (e) {
            return typeof e === "object" &&
                typeof e.SECTION === "number" && typeof e.SIDEBAR_ITEM === "number" &&
                typeof e.PANEL === "number" && typeof e.CATEGORY === "number" && typeof e.CUSTOM === "number";
        }, true);
        if (found) {
            LayoutTypes = found;
            layoutTypesResolved = true;
        }
    }

    // ---------------------------------------------------------------------------------------
    // Diagnostics: what's inside Discord right now, written to the log on request (About page).
    // Used to point plugins at the right places after Discord changes something.
    // ---------------------------------------------------------------------------------------
    function writeDiagnostics() {
        try {
            var caches = moduleCaches();
            var stores = {};
            caches.forEach(function (cache) {
                for (var id in cache) {
                    try {
                        var e = cache[id] && cache[id].exports;
                        if (!e || typeof e !== "object") continue;
                        var cands = [e];
                        for (var k in e) { try { if (e[k] && typeof e[k] === "object") cands.push(e[k]); } catch (_) {} }
                        cands.forEach(function (c) {
                            if (typeof c.getName !== "function" || typeof c.addChangeListener !== "function") return;
                            var name = c.getName();
                            if (typeof name !== "string" || stores[name]) return;
                            var methods = [];
                            var proto = Object.getPrototypeOf(c);
                            Object.getOwnPropertyNames(proto || {}).forEach(function (m) {
                                if (m !== "constructor") { try { if (typeof proto[m] === "function") methods.push(m); } catch (_) {} }
                            });
                            stores[name] = methods;
                        });
                    } catch (_) {}
                }
            });
            var names = Object.keys(stores).sort();
            log("diagnostics: build " + ((window.GLOBAL_ENV && window.GLOBAL_ENV.BUILD_NUMBER) || "?") + ", " + names.length + " stores");
            var chunk = [];
            names.forEach(function (n) {
                chunk.push(n);
                if (chunk.join(",").length > 1500) { log("diagnostics stores: " + chunk.join(",")); chunk = []; }
            });
            if (chunk.length) log("diagnostics stores: " + chunk.join(","));
            // Full method lists for the stores plugins touch.
            names.filter(function (n) { return /Collectible|Premium|Entitlement|Sku|Profile|User(Store|Settings)|Badge|Purchase|Subscription|Effect|Decoration/i.test(n); })
                .forEach(function (n) { log("diagnostics store " + n + ": " + stores[n].join(",")); });

            // Where the code mentions things plugins care about (first few modules each, short excerpts).
            var keywords = ["avatar_decoration", "COLLECTIBLES", "profile_effect", "isPremium", "premiumType", "/users/@me/profile"];
            var seenIds = {};
            instances.forEach(function (inst) {
                var m = inst.m;
                if (!m) return;
                Object.keys(m).forEach(function (id) {
                    if (seenIds[id]) return;
                    seenIds[id] = true;
                    var src;
                    try { src = Function.prototype.toString.call(m[id]); } catch (_) { return; }
                    keywords.forEach(function (kw) {
                        var at = src.indexOf(kw);
                        if (at === -1) return;
                        var key = "kw:" + kw;
                        seenIds[key] = (seenIds[key] || 0) + 1;
                        if (seenIds[key] > 6) return;
                        log("diagnostics code [" + kw + "] module " + id + ": " + src.slice(Math.max(0, at - 300), at + 500));
                    });
                });
            });
            // What's on screen: class names (without their hashes) and backgrounds under a few points,
            // so theme selectors can target the real elements.
            var snapshot = function (when) {
                var w = window.innerWidth, hgt = window.innerHeight;
                var nm = function (el) {
                    var c = typeof el.className === "string" ? el.className : "";
                    var parts = c.split(" ").filter(function (x) { return /_[\w-]{6}$/.test(x); }).map(function (x) { return x.replace(/_[\w-]{6}$/, ""); });
                    return parts.join(".") || el.tagName.toLowerCase() + (el.id ? "#" + el.id : "");
                };
                [["center", 0.5, 0.45], ["left-list", 0.12, 0.55], ["bottom-left", 0.1, 0.93], ["top-right", 0.85, 0.25], ["right-middle", 0.85, 0.6], ["top-bar", 0.5, 0.02]].forEach(function (pt) {
                    var chain = document.elementsFromPoint(Math.round(w * pt[1]), Math.round(hgt * pt[2])).slice(0, 18).map(function (el) {
                        var cs = getComputedStyle(el);
                        var bg = cs.backgroundColor !== "rgba(0, 0, 0, 0)" ? "[" + cs.backgroundColor + "]" : "";
                        var img = cs.backgroundImage !== "none" ? "{img}" : "";
                        var bf = cs.backdropFilter && cs.backdropFilter !== "none" ? "{blur}" : "";
                        return nm(el) + bg + img + bf;
                    });
                    log("diagnostics dom " + when + " " + pt[0] + " (" + w + "x" + hgt + "): " + chain.join(" > "));
                });
            };
            if (typeof document !== "undefined" && document.elementsFromPoint) {
                snapshot("now");
                // A second look a few seconds later, so closing settings first captures the main window.
                setTimeout(function () { try { snapshot("later"); } catch (_) {} }, 3000);
            }
            return "Written to the log: " + names.length + " stores.";
        } catch (e) {
            fail("writeDiagnostics", e);
            return "Something went wrong; the error is in the log.";
        }
    }

    // ---------------------------------------------------------------------------------------
    // Shared UI pieces (need Discord's React, so built on first use)
    // ---------------------------------------------------------------------------------------
    var uiCache = null;
    function getUI() {
        if (uiCache) return uiCache;
        var R = getReact();
        if (!R) return null;
        var h = R.createElement;

        // Error boundary: if one of our components throws while rendering, show a short note (or
        // nothing, for small inline things) instead of letting the error crash Discord.
        function Boundary(props) {
            R.Component.call(this, props);
            this.state = { error: null };
        }
        Boundary.prototype = Object.create(R.Component.prototype);
        Boundary.prototype.constructor = Boundary;
        Boundary.getDerivedStateFromError = function (error) { return { error: error }; };
        Boundary.prototype.componentDidCatch = function (error, info) {
            fail("render " + this.props.name, error);
            if (info && info.componentStack) log("component stack (" + this.props.name + "):" + info.componentStack);
        };
        Boundary.prototype.render = function () {
            if (this.state.error) {
                return this.props.small ? null : h("div", { style: { color: C.muted, fontSize: 14, padding: "8px 0" } },
                    NAME + " could not show this page. The error was written to the log file.");
            }
            return this.props.children;
        };

        function safe(name, Comp, small) {
            function Safe(props) { return h(Boundary, { name: name, small: small }, h(Comp, props)); }
            Safe.displayName = NAME + "Safe(" + name + ")";
            return Safe;
        }

        uiCache = { R: R, h: h, Boundary: Boundary, safe: safe };
        return uiCache;
    }

    // ---------------------------------------------------------------------------------------
    // Discord's data stores (Flux). Found by name, cached.
    // ---------------------------------------------------------------------------------------
    // One index of every store, built as Discord loads its code: each module is looked at once,
    // instead of scanning all of Discord's ~10,000 modules again for each store name. That repeated
    // scanning used to block the page while Discord was still drawing itself at startup.
    var storeCache = {};
    var storeSeen = new WeakMap(); // module cache -> { id: true } already looked at
    var storeLastFull = 0;         // last full rescan, for stores still missing
    function indexModule(e) {
        if (!e || typeof e !== "object") return;
        try {
            if (typeof e.getName === "function" && typeof e.addChangeListener === "function") {
                var n = e.getName();
                if (typeof n === "string" && n && !storeCache[n]) storeCache[n] = e;
            }
        } catch (_) {}
    }
    function indexStores(full) {
        var caches = moduleCaches();
        for (var k = 0; k < caches.length; k++) {
            var cache = caches[k];
            var seen = storeSeen.get(cache);
            if (!seen || full) { seen = {}; storeSeen.set(cache, seen); }
            for (var id in cache) {
                if (seen[id]) continue;
                var mod = cache[id];
                var e = mod && mod.exports;
                if (!e) continue; // not run yet: look again next time
                seen[id] = true;
                try {
                    indexModule(e);
                    if (e.default) indexModule(e.default);
                    if (typeof e === "object") for (var key in e) { try { var v = e[key]; if (v && typeof v === "object") indexModule(v); } catch (_) {} }
                } catch (_) {}
            }
        }
    }
    function findStore(name) {
        if (storeCache[name]) return storeCache[name];
        indexStores(false);
        if (storeCache[name]) return storeCache[name];
        // Rarely a module is seen before its exports are filled in: look everything over again,
        // at most once every few seconds, whichever stores are missing.
        var now = Date.now();
        if (now - storeLastFull > 5000) {
            storeLastFull = now;
            indexStores(true);
            if (storeCache[name]) return storeCache[name];
            diag("store:" + name, "store " + name + " not found (yet)");
        }
        return null;
    }

    // React hook: re-render when any of the stores change AND the value actually differs.
    // Presence changes constantly; comparing the value keeps a big member list from re-rendering on every one.
    function useStores(stores, getValue) {
        var R = getReact();
        var tick = R.useReducer(function (n) { return n + 1; }, 0);
        var valueRef = R.useRef(undefined);
        var getRef = R.useRef(getValue);
        getRef.current = getValue;
        var value = getValue();
        valueRef.current = value;
        R.useEffect(function () {
            var list = stores.filter(Boolean);
            function onChange() {
                var next;
                try { next = getRef.current(); } catch (_) { return; }
                if (!sameValue(next, valueRef.current)) tick[1]();
            }
            list.forEach(function (st) { st.addChangeListener(onChange); });
            return function () { list.forEach(function (st) { st.removeChangeListener(onChange); }); };
        }, stores);
        return value;
    }

    function sameValue(a, b) {
        if (a === b) return true;
        try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; }
    }

    // ---------------------------------------------------------------------------------------
    // Tooltip: one shared floating label, positioned above the hovered element.
    // Lives on <body>, so it is never clipped by Discord's scroll containers.
    // ---------------------------------------------------------------------------------------
    var tipEl = null;
    function showTip(target, text) {
        if (!document.body || !target || !target.getBoundingClientRect) return;
        if (!tipEl) {
            tipEl = document.createElement("div");
            tipEl.className = "idiscord-tooltip";
            tipEl.setAttribute("role", "tooltip");
            document.body.appendChild(tipEl);
        }
        tipEl.textContent = text;
        var r = target.getBoundingClientRect();
        tipEl.style.left = Math.round(r.left + r.width / 2) + "px";
        tipEl.style.top = Math.round(r.top - 6) + "px";
        tipEl.setAttribute("data-visible", "true");
    }
    function hideTip() {
        if (tipEl) tipEl.removeAttribute("data-visible");
    }

    var coreCss = [
        ".idiscord-tooltip{position:fixed;z-index:10000;transform:translate(-50%,-100%);pointer-events:none;",
        "padding:5px 9px;border-radius:9px;font:500 12px/1.3 var(--font-primary,sans-serif);white-space:nowrap;",
        "color:var(--header-primary,#f2f3f5);background:rgba(28,30,38,.82);-webkit-backdrop-filter:blur(16px) saturate(170%);",
        "backdrop-filter:blur(16px) saturate(170%);box-shadow:inset 0 1px 0 rgba(255,255,255,.14),inset 0 0 0 1px rgba(255,255,255,.07),0 6px 18px rgba(0,0,0,.35);",
        "opacity:0;transition:opacity .12s}",
        ".idiscord-tooltip[data-visible=true]{opacity:1}",
        ".idiscord-decorations{display:inline-flex;align-items:center;gap:3px}",
        ".idiscord-decorations:not(:empty){margin-left:4px}",
        ".idiscord-message-decorations{display:inline-flex;align-items:center;gap:3px;vertical-align:top;position:relative;top:.1rem;height:calc(1rem + 4px)}",
        ".idiscord-message-decorations:not(:empty){margin-left:4px}",

        /* switch */
        ".idc-switch{position:relative;flex-shrink:0;width:38px;height:22px;border-radius:11px;cursor:pointer;background:var(--idc-off,rgba(120,120,128,.36));",
        "box-shadow:inset 0 0 0 .5px rgba(0,0,0,.12);transition:background .18s}",
        ".idc-switch[data-on=true]{background:var(--ig-accent,var(--idc-on,#0a84ff))}",
        ".idc-switch:focus-visible{outline:2px solid var(--idc-accent,#0a84ff);outline-offset:2px}",
        ".idc-switch-knob{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;",
        "box-shadow:0 1px 2px rgba(0,0,0,.25),0 0 0 .5px rgba(0,0,0,.06);transition:transform .18s cubic-bezier(.3,.7,.4,1)}",
        ".idc-switch[data-on=true] .idc-switch-knob{transform:translateX(16px)}",

        /* performance */
        "html[data-idiscord-bg=paused] *,html[data-idiscord-bg=paused] *::before,html[data-idiscord-bg=paused] *::after{animation-play-state:paused!important}",
        "html[data-idiscord-motion=reduced] *,html[data-idiscord-motion=reduced] *::before,html[data-idiscord-motion=reduced] *::after{",
        "animation-duration:.01ms!important;animation-iteration-count:1!important;animation-delay:0s!important;transition-duration:.01ms!important;transition-delay:0s!important;scroll-behavior:auto!important}",
        "html[data-idiscord-lighter-chat=on] li[id^=chat-messages-]{content-visibility:auto;contain-intrinsic-size:auto 64px}",
        "html[data-idiscord-lighter-chat=on] [class*=membersWrap_] [class*=member_]{contain:layout style}",
        ".idc-meter{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:8px}",
        ".idc-stat{padding:12px 14px;border-radius:12px;background:var(--ig-fill,rgba(255,255,255,.04));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07))}",
        ".idc-stat-value{font-size:20px;font-weight:600;color:var(--header-primary,#f2f3f5);font-variant-numeric:tabular-nums}",
        ".idc-stat-label{font-size:12px;color:var(--text-muted,#949ba4);margin-top:2px}",
        ".idc-segment{display:inline-flex;padding:2px;border-radius:9px;background:var(--ig-fill,rgba(255,255,255,.05));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07))}",
        ".idc-segment button{height:26px;padding:0 12px;border:0;border-radius:7px;background:none;cursor:pointer;font:inherit;font-size:13px;color:var(--interactive-normal,#b5bac1)}",
        ".idc-segment button[aria-pressed=true]{background:var(--ig-selected,rgba(255,255,255,.12));color:var(--header-primary,#f2f3f5);box-shadow:0 1px 2px rgba(0,0,0,.2)}",

        /* toasts */
        ".idiscord-toasts{position:fixed;z-index:10001;top:44px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none}",
        ".idiscord-toast{max-width:min(420px,80vw);padding:9px 14px;border-radius:14px;font:13px/1.4 var(--font-primary,sans-serif);color:var(--text-default,#dbdee1);",
        "background:var(--ig-menu,rgba(38,39,46,.9));-webkit-backdrop-filter:blur(30px) saturate(180%);backdrop-filter:blur(30px) saturate(180%);",
        "box-shadow:inset 0 0 0 1px rgba(255,255,255,.08),0 10px 30px rgba(0,0,0,.35);animation:idc-pop .18s cubic-bezier(.3,.7,.4,1);transition:opacity .2s,transform .2s}",
        ".idiscord-toast[data-leaving=true]{opacity:0;transform:translateY(-6px)}",
        ".idiscord-toast-title{font-weight:600;color:var(--header-primary,#f2f3f5);margin-bottom:1px}",
        ".idiscord-toast-body{overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical}",
        /* setting inputs */
        ".idc-input{width:220px;max-width:100%;height:30px;padding:0 10px;border:0;outline:0;border-radius:7px;font:inherit;font-size:13px;color:var(--header-primary,#f2f3f5);",
        "background:var(--ig-fill,rgba(0,0,0,.22));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07))}",
        ".idc-input:focus{box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07)),0 0 0 2px var(--ig-accent,#0a84ff)}",
        "textarea.idc-input{width:100%;height:auto;min-height:96px;padding:8px 10px;resize:vertical;font-family:var(--font-code,monospace);line-height:1.45}",
        "select.idc-input{width:auto;cursor:pointer}",
        ".idc-row-stack{flex-direction:column;align-items:stretch}",
        ".idc-summary{color:var(--text-muted,#949ba4);font-size:13px;margin:0 2px 12px}",
        ".idc-chips{display:flex;flex-wrap:wrap;gap:5px;margin:2px 0 16px}",
        ".idc-chip{height:26px;padding:0 10px;border:0;border-radius:13px;cursor:pointer;font:inherit;font-size:12.5px;color:var(--interactive-normal,#b5bac1);",
        "background:var(--ig-fill,rgba(255,255,255,.05));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07));transition:background .12s,color .12s}",
        ".idc-chip:hover{color:var(--interactive-hover,#f2f3f5)}",
        ".idc-chip[aria-pressed=true]{background:var(--ig-accent,#0a84ff);color:#fff;box-shadow:none}",
        ".idc-count{color:var(--text-muted,#949ba4);font-weight:400}",
        ".idc-log{display:flex;flex-direction:column;gap:8px}",
        ".idc-log-item{padding:10px 12px;border-radius:10px;background:var(--ig-fill,rgba(255,255,255,.04));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07))}",
        ".idc-log-meta{font-size:12px;color:var(--text-muted,#949ba4);margin-bottom:3px}",
        ".idc-log-text{font-size:14px;color:var(--text-default,#dbdee1);white-space:pre-wrap;word-break:break-word}",

        ".idc-notes{margin:8px 0 0;padding:0 0 0 18px;color:var(--text-muted,#949ba4);font-size:13px;line-height:1.5}",
        ".idc-notes li{margin:0 0 6px}",
        ".idc-notes p{margin:0 0 6px}",
        ".idc-notes code{font-family:var(--font-code,monospace);font-size:12px;padding:1px 4px;border-radius:4px;background:rgba(255,255,255,.07)}",
        /* about */
        ".idc-hero{display:flex;align-items:center;gap:14px;padding:16px;border-radius:14px;margin-bottom:6px;background:var(--ig-fill,rgba(255,255,255,.04));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07))}",
        ".idc-hero-mark{width:52px;height:52px;border-radius:13px;display:grid;place-items:center;flex-shrink:0;color:#fff;",
        "background:linear-gradient(160deg,var(--ig-accent,#0a84ff),color-mix(in srgb,var(--ig-accent,#0a84ff) 55%,#5e5ce6));box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 4px 14px rgba(0,0,0,.3)}",
        ".idc-hero-mark svg circle{stroke:transparent!important}",
        ".idc-hero-name{font-size:20px;font-weight:600;color:var(--header-primary,#f2f3f5);letter-spacing:-.01em}",
        ".idc-hero-sub{font-size:13px;color:var(--text-muted,#949ba4);margin-top:2px}",
        ".idc-hero-actions{margin-left:auto;display:flex;gap:8px;flex-shrink:0}",
        ".idc-value{color:var(--text-muted,#949ba4);font-size:13px;text-align:right;word-break:break-all;max-width:60%;font-variant-numeric:tabular-nums}",
        ".idc-legal{color:var(--text-muted,#949ba4);font-size:12px;line-height:1.5;margin:22px 4px 4px;opacity:.8}",

        /* grouped lists, as in macOS System Settings */
        ".idc-heading{color:var(--text-muted,#949ba4);font-size:13px;font-weight:600;margin:24px 0 8px 4px}",
        ".idc-heading:first-child{margin-top:4px}",
        ".idc-group{border-radius:12px;overflow:hidden;background:var(--ig-fill,rgba(255,255,255,.04));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07))}",
        ".idc-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 0;border-bottom:1px solid var(--ig-hairline,rgba(255,255,255,.08))}",
        ".idc-group>.idc-row{padding:12px 14px;border-bottom:0}",
        ".idc-group>.idc-row+.idc-row{border-top:1px solid var(--ig-hairline,rgba(255,255,255,.07))}",
        ".idc-row-title{color:var(--header-primary,#f2f3f5);font-size:15px;font-weight:500}",
        ".idc-row-desc{color:var(--text-muted,#949ba4);font-size:13px;line-height:1.4;margin-top:2px}",
        ".idc-row[role=radio]{cursor:pointer;transition:background .12s}",
        ".idc-row[role=radio]:hover{background:var(--ig-hover,rgba(255,255,255,.04))}",
        ".idc-row[role=radio]:focus-visible{outline:2px solid var(--ig-accent,#0a84ff);outline-offset:-2px}",
        ".idc-check{flex-shrink:0;color:var(--ig-accent,#0a84ff)}",
        ".idc-note{color:var(--text-muted,#949ba4);font-size:13px;line-height:1.45;margin:8px 4px 0}",

        /* plugins page */
        ".idc-plugins{color:var(--text-default,#dbdee1);font-size:14px}",
        ".idc-label{color:var(--text-muted,#949ba4);font-size:13px;font-weight:600;margin:0 0 8px 4px}",
        ".idc-intro{padding:14px 16px;margin-bottom:20px;border-radius:12px;line-height:1.45;color:var(--text-default,#dbdee1);",
        "background:rgba(255,255,255,.04);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07)}",
        ".idc-filters{display:flex;gap:10px;margin-bottom:10px}",
        ".idc-search{flex:1;min-width:0;height:38px;padding:0 12px;border:0;outline:0;border-radius:10px;font:inherit;",
        "color:var(--header-primary,#f2f3f5);background:var(--ig-fill,rgba(0,0,0,.22));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07));transition:box-shadow .15s}",
        ".idc-search::placeholder{color:var(--text-muted,#949ba4)}",
        ".idc-search:focus{box-shadow:inset 0 0 0 1px rgba(255,255,255,.07),0 0 0 2px var(--idc-accent,#0a84ff)}",
        ".idc-select{position:relative;width:150px;flex-shrink:0}",
        ".idc-select-button{width:100%;height:38px;padding:0 10px 0 12px;display:flex;align-items:center;justify-content:space-between;cursor:pointer;",
        "border:0;border-radius:10px;font:inherit;color:var(--header-primary,#f2f3f5);background:var(--ig-fill,rgba(0,0,0,.22));box-shadow:inset 0 0 0 1px var(--ig-hairline,rgba(255,255,255,.07))}",
        ".idc-select-menu{position:absolute;z-index:20;top:calc(100% + 6px);left:0;right:0;padding:5px;border-radius:12px;",
        "background:rgba(30,32,41,.92);-webkit-backdrop-filter:blur(20px) saturate(170%);backdrop-filter:blur(20px) saturate(170%);",
        "box-shadow:inset 0 1px 0 rgba(255,255,255,.14),inset 0 0 0 1px rgba(255,255,255,.07),0 12px 28px rgba(0,0,0,.4)}",
        ".idc-select-option{padding:8px 10px;border-radius:8px;cursor:pointer;color:var(--interactive-normal,#b5bac1)}",
        ".idc-select-option:hover{background:rgba(255,255,255,.08);color:var(--interactive-hover,#dbdee1)}",
        ".idc-select-option[aria-selected=true]{color:var(--header-primary,#f2f3f5);font-weight:600}",
        ".idc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}",
        ".idc-card{display:flex;flex-direction:column;gap:6px;min-width:0;padding:12px 12px 14px 14px;border-radius:12px;",
        "background:rgba(255,255,255,.04);box-shadow:inset 0 0 0 1px rgba(255,255,255,.06);transition:background .15s,box-shadow .15s}",
        ".idc-card:hover{background:rgba(255,255,255,.065)}",
        ".idc-card[data-on=true]{box-shadow:inset 0 0 0 1px rgba(255,255,255,.1)}",
        ".idc-card-top{display:flex;align-items:center;gap:8px}",
        ".idc-card-name{flex:1;min-width:0;font-size:15px;font-weight:600;color:var(--header-primary,#f2f3f5);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
        ".idc-card-desc{font-size:13px;line-height:1.4;color:var(--text-muted,#949ba4);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}",
        ".idc-icon-button{width:30px;height:30px;flex-shrink:0;display:grid;place-items:center;padding:0;border:0;border-radius:8px;cursor:pointer;",
        "background:none;color:var(--interactive-normal,#b5bac1);transition:background .15s,color .15s}",
        ".idc-icon-button:hover{background:rgba(255,255,255,.08);color:var(--interactive-hover,#f2f3f5)}",
        ".idc-icon-button:focus-visible{outline:2px solid var(--idc-accent,#0a84ff)}",
        ".idc-status{font-size:12px;line-height:1.4;color:var(--text-muted,#949ba4)}",
        ".idc-status[data-tone=warning]{color:var(--text-feedback-warning,#f0b232)}",
        ".idc-status[data-tone=accent]{color:var(--idc-accent,#0a84ff)}",
        ".idc-empty{padding:24px 0;text-align:center;color:var(--text-muted,#949ba4)}",

        /* plugin settings window */
        ".idc-backdrop{position:fixed;inset:0;z-index:2000;pointer-events:auto;display:grid;place-items:center;background:rgba(0,0,0,.55);animation:idc-fade .14s ease-out}",
        ".idc-modal{pointer-events:auto;width:min(480px,calc(100vw - 48px));max-height:calc(100vh - 96px);display:flex;flex-direction:column;border-radius:18px;overflow:hidden;",
        "color:var(--text-default,#dbdee1);background:rgba(30,32,41,.94);-webkit-backdrop-filter:blur(28px) saturate(170%);backdrop-filter:blur(28px) saturate(170%);",
        "box-shadow:inset 0 1px 0 rgba(255,255,255,.14),inset 0 0 0 1px rgba(255,255,255,.07),0 24px 60px rgba(0,0,0,.5);animation:idc-pop .16s cubic-bezier(.3,.7,.4,1)}",
        ".idc-modal-wide{width:min(820px,calc(100vw - 48px))}",
        ".idc-modal-custom{width:min(600px,calc(100vw - 48px));max-height:calc(100vh - 64px)}",
        ".idc-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:20px 20px 12px}",
        ".idc-modal-title{font-size:20px;font-weight:700;color:var(--header-primary,#f2f3f5)}",
        ".idc-modal-desc{margin-top:4px;font-size:14px;line-height:1.45;color:var(--text-muted,#949ba4)}",
        ".idc-modal>.idc-status{padding:0 20px 8px}",
        ".idc-modal-body{padding:8px 20px 4px;overflow:auto}",
        ".idc-modal-body>div:last-child{border-bottom:0!important}",
        ".idc-hint{padding:4px 0 12px;font-size:13px;color:var(--text-muted,#949ba4)}",
        ".idc-modal-foot{display:flex;justify-content:flex-end;padding:12px 20px 16px;border-top:1px solid rgba(255,255,255,.06)}",
        ".idc-button{height:34px;padding:0 18px;border:0;border-radius:10px;cursor:pointer;font:inherit;font-weight:600;color:#fff;background:var(--idc-accent,#0a84ff);transition:filter .15s}",
        ".idc-button:hover{filter:brightness(1.1)}",
        "@keyframes idc-fade{from{opacity:0}}",
        "@keyframes idc-pop{from{opacity:0;transform:scale(.97)}}",
        "@media (prefers-reduced-motion: reduce){.idc-backdrop,.idc-modal{animation:none}.idc-switch,.idc-switch-knob{transition:none}}"
    ].join("");

    // Small helper for plugin CSS: one <style> per id, replaced on each call, removed with null.
    function setStyle(id, css) {
        if (typeof document === "undefined") return;
        var elId = "idiscord-style-" + id;
        var el = document.getElementById(elId);
        if (css == null) { if (el) el.remove(); return; }
        if (!document.head) { onDomReady(function () { setStyle(id, css); }); return; }
        if (!el) {
            el = document.createElement("style");
            el.id = elId;
            document.head.appendChild(el);
        }
        if (el.textContent !== css) el.textContent = css;
    }

    // ---------------------------------------------------------------------------------------
    // APIs that plugins draw into. Each is one small patch into Discord, applied always;
    // when no plugin uses it, it renders nothing.
    // ---------------------------------------------------------------------------------------
    function decoratorRegistry(name, wrapperClass) {
        var items = {};
        function render(props, type) {
            var keys = Object.keys(items);
            if (!keys.length) return null;
            var ui = getUI();
            if (!ui) return null;
            var children = [];
            for (var i = 0; i < keys.length; i++) {
                var item = items[keys[i]];
                if (item.onlyIn && item.onlyIn !== type) continue;
                children.push(ui.h(ui.Boundary, { key: keys[i], name: name + ":" + keys[i], small: true },
                    ui.h(item.render, Object.assign({}, props, { type: type }))));
            }
            return children.length ? ui.h("span", { className: wrapperClass }, children) : null;
        }
        return {
            add: function (id, renderFn, onlyIn) { items[id] = { render: renderFn, onlyIn: onlyIn }; },
            remove: function (id) { delete items[id]; },
            render: render
        };
    }

    // ---- Discord's event bus (Flux dispatcher): every live update (new message, deletion, friend
    // removed, voice join...) passes through it. Plugins listen here instead of patching code.
    var fluxListeners = {};   // type -> [fn]
    var fluxBefore = [];      // [{ id, fn(action) }], run before Discord handles an action
    var dispatcher = null, fluxWaiting = false;
    function getDispatcher() {
        if (dispatcher) return dispatcher;
        try {
            dispatcher = findExports(function (e) {
                // Discord's dispatcher: dispatch + subscribe/unsubscribe, plus its subscription table or
                // isDispatching. (Not "register": recent builds don't have it.)
                // Discord's lazy placeholder objects answer yes to every property, so first make sure
                // a property that can't exist really is missing.
                if (!e || typeof e !== "object" || e["__idiscordNoSuchKey" + Math.random().toString(36).slice(2)] !== undefined) return false;
                return typeof e.dispatch === "function" && typeof e.subscribe === "function" &&
                    typeof e.unsubscribe === "function" &&
                    (typeof e.isDispatching === "function" || (e._subscriptions && typeof e._subscriptions === "object"));
            }, true) || null;
        } catch (e) { dispatcher = null; log("flux: lookup failed: " + (e && e.message)); }
        if (dispatcher && !Object.prototype.hasOwnProperty.call(dispatcher, "__idiscordWrapped")) {
            log("flux: found Discord's event bus, connecting");
            var orig = dispatcher.dispatch;
            dispatcher.dispatch = function (action) {
                if (action && fluxBefore.length) {
                    for (var i = 0; i < fluxBefore.length; i++) {
                        try { fluxBefore[i].fn(action); } catch (e) { diag("flux:" + fluxBefore[i].id, "flux hook " + fluxBefore[i].id + " failed: " + (e && e.message)); }
                    }
                }
                // A plugin asked to hold this action back (after every hook has seen it): Discord's
                // stores ignore an unknown type, so nothing changes.
                if (action && action.idiscordHold) action.type = "IDISCORD_HELD_" + action.type;
                return orig.apply(this, arguments);
            };
            dispatcher.__idiscordWrapped = true;
            Object.keys(fluxListeners).forEach(function (type) {
                fluxListeners[type].forEach(function (fn) { dispatcher.subscribe(type, fn); });
            });
            log("flux dispatcher found");
        }
        return dispatcher;
    }
    function whenDispatcher() {
        if (getDispatcher() || fluxWaiting) return;
        fluxWaiting = true;
        log("flux: waiting for Discord's event bus");
        var tries = 0;
        var timer = setInterval(function () {
          try {
            if (getDispatcher()) { clearInterval(timer); fluxWaiting = false; return; }
            if (tries === 8) {
                // Not found yet: list anything that looks like an event bus, to see what changed.
                var seen = 0;
                findExports(function (e) {
                    if (seen < 6 && e && typeof e.dispatch === "function") {
                        seen++;
                        var keys = [], o = e;
                        for (var d = 0; o && d < 3; d++, o = Object.getPrototypeOf(o)) keys = keys.concat(Object.getOwnPropertyNames(o));
                        log("flux: candidate with dispatch(): " + keys.filter(function (k, i) { return keys.indexOf(k) === i && k !== "constructor"; }).slice(0, 40).join(","));
                    }
                    return false;
                }, true);
                if (!seen) log("flux: nothing with dispatch() in Discord's modules yet");
            }
            if (++tries > 90) {
                clearInterval(timer); fluxWaiting = false;
                log("flux dispatcher NOT found after 90 s; plugins that listen to live events won't work");
            }
          } catch (e) {
            log("flux: check crashed: " + (e && e.stack ? String(e.stack).slice(0, 400) : e));
            if (++tries > 90) { clearInterval(timer); fluxWaiting = false; }
          }
        }, 1000);
    }

    // ---- Toasts: small glass notifications at the top of the window.
    var toastBox = null;
    function toast(text, options) {
        if (typeof document === "undefined" || !document.body) return;
        options = options || {};
        if (!toastBox || !toastBox.isConnected) {
            toastBox = document.createElement("div");
            toastBox.className = "idiscord-toasts";
            toastBox.setAttribute("role", "status");
            toastBox.setAttribute("aria-live", "polite");
            document.body.appendChild(toastBox);
        }
        var el = document.createElement("div");
        el.className = "idiscord-toast";
        if (options.title) {
            var t = document.createElement("div");
            t.className = "idiscord-toast-title";
            t.textContent = options.title;
            el.appendChild(t);
        }
        var b = document.createElement("div");
        b.className = "idiscord-toast-body";
        b.textContent = String(text);
        el.appendChild(b);
        toastBox.appendChild(el);
        while (toastBox.children.length > 3) toastBox.firstChild.remove();
        setTimeout(function () { el.setAttribute("data-leaving", "true"); setTimeout(function () { el.remove(); }, 200); }, options.duration || 4500);
    }

    // ---- Updates (from GitHub releases, through the preload's allowlisted connection) ----------
    var updateState = { checking: false, info: null, error: "", installing: false, installed: null, subs: [] };
    function updateChanged() { updateState.subs.forEach(function (f) { try { f(); } catch (_) {} }); }
    function checkForUpdates(silent) {
        if (!native || !native.checkUpdate || updateState.checking) return Promise.resolve(updateState.info);
        updateState.checking = true; updateState.error = ""; updateChanged();
        return Promise.resolve(native.checkUpdate()).then(function (info) {
            updateState.info = info;
            store.set("lastUpdateCheck", Date.now());
            if (info.available) {
                log("update available: " + info.current + " -> " + info.latest);
                if (silent) toast("Version " + info.latest + " is ready. Open Settings, then " + NAME + ", to update.", { title: NAME + " update available", duration: 9000 });
            }
            return info;
        }, function (e) {
            updateState.error = (e && e.message) || "Couldn't reach GitHub.";
            if (!silent) log("update check failed: " + updateState.error);
        }).then(function (r) { updateState.checking = false; updateChanged(); return r; });
    }
    function installUpdate() {
        if (!native || !native.installUpdate || updateState.installing) return;
        updateState.installing = true; updateState.error = ""; updateChanged();
        Promise.resolve(native.installUpdate()).then(function (r) {
            updateState.installed = r;
            toast("Updated to " + r.to + ". Restart Discord to finish.", { title: NAME, duration: 9000 });
        }, function (e) { updateState.error = (e && e.message) || "The update failed."; })
            .then(function () { updateState.installing = false; updateChanged(); });
    }
    if (typeof setTimeout === "function") {
        var updTimer = setTimeout(function () {
            var st = store.all();
            if (st.enabled && st.autoUpdate && Date.now() - (st.lastUpdateCheck || 0) > 6 * 3600 * 1000) checkForUpdates(true);
        }, 15000);
        if (updTimer && updTimer.unref) updTimer.unref();
    }

    // ---- Crash recovery: the preload counts starts that never got healthy (see preload.js) -----
    var inSafeMode = false;
    try { inSafeMode = !!(native && native.safeMode && native.safeMode()); } catch (_) {}
    if (typeof setTimeout === "function") {
        var healthTimer = setTimeout(function () { try { native && native.markHealthy && native.markHealthy(); } catch (_) {} }, 30000);
        if (healthTimer && healthTimer.unref) healthTimer.unref();
        if (inSafeMode) setTimeout(function () {
            toast("Discord didn't start properly twice, so plugins are off for now. They'll be back next start.", { title: NAME + " safe mode", duration: 12000 });
        }, 8000);
    }

    // ---- Backup: export and import settings as a file ---------------------------------------
    function exportSettings() {
        var data = JSON.stringify(Object.assign({ idiscordExport: 1, exportedAt: new Date().toISOString() }, store.all()), null, 2);
        var a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
        a.download = "idiscord-settings.json";
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    function pickFile(accept, done) {
        var input = document.createElement("input");
        input.type = "file";
        input.accept = accept;
        input.style.display = "none";
        input.onchange = function () {
            var f = input.files && input.files[0];
            input.remove();
            if (!f) return;
            var reader = new FileReader();
            reader.onload = function () { done(String(reader.result || ""), f.name); };
            reader.readAsText(f);
        };
        document.body.appendChild(input);
        input.click();
    }
    function importSettings(text) {
        var obj;
        try { obj = JSON.parse(text); } catch (_) { return "That file isn't valid JSON."; }
        if (!obj || typeof obj !== "object" || Array.isArray(obj) || !obj.idiscordExport) return "That isn't an " + NAME + " settings file.";
        delete obj.idiscordExport; delete obj.exportedAt;
        // Community plugin approvals aren't imported: a file from elsewhere can't switch on code.
        obj.communityPlugins = store.all().communityPlugins || {};
        if (!native || !native.setSettings || !native.setSettings(obj)) return "Couldn't save the imported settings.";
        cache = null;
        setTimeout(function () { location.reload(); }, 400);
        return "";
    }

    var api = {
        // Discord's live events. on(type, fn) runs after Discord handles the action; before(id, fn)
        // runs first, while stores still hold the old state (e.g. a message that is about to be deleted).
        flux: {
            on: function (type, fn) {
                (fluxListeners[type] = fluxListeners[type] || []).push(fn);
                var d = getDispatcher();
                if (d) d.subscribe(type, fn); else whenDispatcher();
            },
            off: function (type, fn) {
                fluxListeners[type] = (fluxListeners[type] || []).filter(function (f) { return f !== fn; });
                var d = getDispatcher();
                if (d) { try { d.unsubscribe(type, fn); } catch (_) {} }
            },
            before: function (id, fn) {
                fluxBefore = fluxBefore.filter(function (r) { return r.id !== id; }).concat([{ id: id, fn: fn }]);
                if (!getDispatcher()) whenDispatcher();
            },
            removeBefore: function (id) { fluxBefore = fluxBefore.filter(function (r) { return r.id !== id; }); },
            // Send an action through Discord's bus (e.g. to finally apply a held deletion).
            dispatch: function (action) { var d = getDispatcher(); if (d) return d.dispatch(action); },
            ready: function () { return !!getDispatcher(); }
        },
        toast: toast,
        // Next to names in the server member list and the DM list. props: { user, type: "guild" | "dm", ... }
        memberList: decoratorRegistry("memberList", "idiscord-decorations"),
        // Next to the author name on messages. props: { message, author, channel, ... }
        messages: decoratorRegistry("messages", "idiscord-message-decorations"),
        // Block or rewrite outgoing API requests (see "Network rules" above).
        network: {
            // options.anyHost: also see requests to other hosts (req.discord is false, no path/body).
            add: function (id, fn, options) { netRules = netRules.filter(function (r) { return r.id !== id; }); netRules.push({ id: id, fn: fn, anyHost: !!(options && options.anyHost) }); },
            remove: function (id) { netRules = netRules.filter(function (r) { return r.id !== id; }); }
        },
        // Extra profile badges. Providers get the profile ({ userId, guildId }) and return badge objects:
        //   { id, description, iconSrc, link?,                 shown on the profile
        //     name?, detail?, infoLabel?, obtainedAt? }         shown in Discord's badge browser
        // iconSrc should be a data: URL (see ctx.fetchImage).
        badges: (function () {
            var providers = {};
            var providerWhere = {};
            var directory = {}; // directory id -> Discord "directory badge" object, for the badge browser

            // where: "profile" = the badge row on profiles, "directory" = Discord's badge browser.
            // A provider added with { where: "directory" } only shows in the browser (for plugins that
            // already put their badges on the profile some other way).
            function list(profile, where) {
                var out = [];
                if (!profile) return out;
                Object.keys(providers).forEach(function (id) {
                    var only = providerWhere[id];
                    if (only && only !== (where || "profile")) return;
                    try {
                        var got = providers[id](profile);
                        if (Array.isArray(got)) out = out.concat(got.filter(Boolean));
                    } catch (e) {
                        diag("badges:" + id, "badge provider " + id + " failed: " + (e && e.message));
                    }
                });
                return out;
            }

            // The badge browser (click the pencil on your profile) doesn't use the profile's list;
            // it looks badges up in Discord's badge directory, in this shape.
            function toDirectory(b) {
                var id = String(b.id);
                return directory[id] = {
                    badge_id: id,
                    name: b.name || b.description || "",
                    description: b.detail || b.description || b.name || "",
                    info_label: b.infoLabel || NAME,
                    rarity: b.rarity || 1, // 1 = common, which hides the rarity label
                    simple_icon_url: b.iconSrc,
                    complex_icon_static_url: b.largeIconSrc || b.iconSrc,
                    obtained_at: b.obtainedAt,
                    is_earnable: false,
                    owned: true,
                    hidden: false,
                    tiers: []
                };
            }

            function userIdOf(arg) {
                if (arg && typeof arg === "object") return arg.userId || arg.id;
                return arg;
            }

            return {
                add: function (id, fn, options) { providers[id] = fn; providerWhere[id] = options && options.where; },
                remove: function (id) { delete providers[id]; delete providerWhere[id]; },
                list: function (profile) { return list(profile, "profile"); },
                // Our badges for a user, as directory badges (badge browser list).
                directoryFor: function (user) {
                    var userId = userIdOf(user);
                    if (!userId) return [];
                    return list({ userId: String(userId), guildId: "" }, "directory").filter(function (b) { return b.iconSrc; }).map(toDirectory);
                },
                // Discord's directory store asks for a badge by id.
                getDirectoryBadge: function (id) { return directory[id]; },
                // Maps a profile badge id to its directory id when it's one of ours (else undefined).
                directoryId: function (legacyId, user) {
                    var userId = userIdOf(user);
                    if (!userId) return undefined;
                    var match = list({ userId: String(userId), guildId: "" }, "directory").filter(function (b) { return b.id === legacyId && b.iconSrc; })[0];
                    return match ? toDirectory(match).badge_id : undefined;
                }
            };
        })()
    };

    // ---------------------------------------------------------------------------------------
    // Network rules: plugins can block or rewrite Discord's outgoing API requests.
    // Hooked once, at startup (before Discord's own scripts), on both fetch and XMLHttpRequest.
    // Discord's API paths are far more stable than its minified code, so rules here rarely break.
    //
    //   api.network.add(id, function (req) { ... })   req = { method, url, path, body }
    //     path: API path without /api/vN, e.g. "/channels/123/messages"
    //     body: parsed JSON body (or the JSON inside a multipart upload's payload_json), else undefined
    //   (only Discord API requests, unless the rule is added with { anyHost: true })
    //   return nothing to leave it, { block: true } to drop it (Discord sees a 204 success),
    //   or { body: newBody } to send a changed body.
    // ---------------------------------------------------------------------------------------
    var netRules = [];

    function baseHref() {
        return typeof location !== "undefined" && location.href ? location.href : "https://discord.com/";
    }

    function apiPathOf(url) {
        var u = String(url || "");
        try { u = new URL(u, baseHref()).pathname; } catch (_) { u = u.replace(/[?#].*$/, ""); }
        return u.replace(/^\/api(\/v\d+)?(?=\/)/, "");
    }

    function hostOf(url) {
        try { return new URL(String(url || ""), baseHref()).hostname; } catch (_) { return ""; }
    }

    function isDiscordApi(url) {
        var u = String(url || "");
        if (/^\/api\//.test(u)) return true;
        try {
            var parsed = new URL(u, baseHref());
            return /(^|\.)discord(app)?\.com$/.test(parsed.hostname) && /^\/api\//.test(parsed.pathname);
        } catch (_) { return false; }
    }

    // Reads a request body as JSON: a JSON string, or FormData with a payload_json part.
    function readBody(body) {
        if (typeof body === "string") {
            try { return { kind: "json", value: JSON.parse(body) }; } catch (_) { return null; }
        }
        if (typeof FormData !== "undefined" && body instanceof FormData) {
            var pj = body.get("payload_json");
            if (typeof pj === "string") { try { return { kind: "form", value: JSON.parse(pj) }; } catch (_) {} }
        }
        return null;
    }

    function writeBody(original, kind, value) {
        if (kind === "json") return JSON.stringify(value);
        var fd = new FormData();
        original.forEach(function (v, k) { if (k !== "payload_json") fd.append(k, v); });
        fd.append("payload_json", JSON.stringify(value));
        return fd;
    }

    // Runs the rules. Returns null (send as is), { block: true } or { body } (the new raw body).
    function runNetRules(method, url, rawBody) {
        if (!netRules.length) return null;
        var discord = isDiscordApi(url);
        var rules = netRules.filter(function (r) { return discord || r.anyHost; });
        if (!rules.length) return null;
        var parsed = discord ? readBody(rawBody) : null;
        var req = { method: String(method || "GET").toUpperCase(), url: String(url), host: hostOf(url), discord: discord,
            path: discord ? apiPathOf(url) : null, body: parsed ? parsed.value : undefined };
        var changed = false;
        for (var i = 0; i < rules.length; i++) {
            var out;
            try { out = rules[i].fn(req); } catch (e) { diag("net:" + rules[i].id, "network rule " + rules[i].id + " failed: " + (e && e.message)); continue; }
            if (!out) continue;
            if (out.block) return { block: true, by: rules[i].id };
            if (out.body !== undefined && parsed) { req.body = out.body; changed = true; }
        }
        return changed ? { body: writeBody(rawBody, parsed.kind, req.body) } : null;
    }

    function blockedXhr(xhr) {
        // Act like the server said "204 No Content": Discord's code sees a normal success.
        setTimeout(function () {
            try {
                Object.defineProperty(xhr, "readyState", { value: 4, configurable: true });
                Object.defineProperty(xhr, "status", { value: 204, configurable: true });
                Object.defineProperty(xhr, "statusText", { value: "No Content", configurable: true });
                Object.defineProperty(xhr, "responseText", { value: "", configurable: true });
                Object.defineProperty(xhr, "response", { value: "", configurable: true });
                ["readystatechange", "load", "loadend"].forEach(function (type) { xhr.dispatchEvent(new Event(type)); });
            } catch (e) { diag("net:xhr", "couldn't complete a blocked request: " + (e && e.message)); }
        }, 0);
    }

    function installNetwork() {
        if (typeof window === "undefined") return;
        var XHR = window.XMLHttpRequest;
        if (XHR && XHR.prototype && !XHR.prototype.__idiscordNet) {
            var open = XHR.prototype.open, send = XHR.prototype.send;
            XHR.prototype.open = function (method, url) {
                this.__idiscordNet = { method: method, url: url };
                return open.apply(this, arguments);
            };
            XHR.prototype.send = function (body) {
                var r = this.__idiscordNet, res = null;
                try { res = r ? runNetRules(r.method, r.url, body) : null; } catch (_) {}
                if (res && res.block) { blockedXhr(this); return; }
                if (res && res.body !== undefined) return send.call(this, res.body);
                return send.apply(this, arguments);
            };
            Object.defineProperty(XHR.prototype, "__idiscordNet", { value: null, writable: true });
        }
        if (typeof window.fetch === "function" && !window.fetch.__idiscordNet) {
            var origFetch = window.fetch;
            var wrapped = function (input, init) {
                var res = null;
                try {
                    var url = typeof input === "string" ? input : input && input.url;
                    var method = (init && init.method) || (input && input.method) || "GET";
                    res = runNetRules(method, url, init ? init.body : undefined);
                } catch (_) {}
                if (res && res.block) return Promise.resolve(new Response(null, { status: 204, statusText: "No Content" }));
                if (res && res.body !== undefined) return origFetch.call(this, input, Object.assign({}, init, { body: res.body }));
                return origFetch.apply(this, arguments);
            };
            wrapped.__idiscordNet = true;
            window.fetch = wrapped;
        }
    }

    // Hooks for the plugin APIs. Called after the patcher is set up (further down).
    function registerApiPatches() {
        // The user profile model's getBadges(): our badges go first in the list Discord draws.
        // Discord's badge component already accepts an iconSrc, so nothing else needs patching.
        addPatch("api:badges", {
            find: "getLegacyUsername(){",
            replacement: {
                match: /getBadges\(\)\{.{0,100}?return\[/,
                replace: "$&...$api.badges.list(this),",
                label: "profile badges"
            }
        });
        // Badge browser: Discord's directory store answers for our badges...
        addPatch("api:badges", {
            find: '"BadgeDirectoryStore"',
            replacement: {
                match: /getBadgeById\((\i),(\i)\)\{/,
                replace: "$&var idiscordBadge=$api.badges.getDirectoryBadge($1);if(idiscordBadge)return idiscordBadge;",
                label: "badge directory"
            }
        });
        // ...lists them under "Your badges"...
        addPatch("api:badges", {
            find: "badge_directory_closed",
            replacement: {
                match: /(\i\.\i\.getBadges\((\i)\))(?=:\[\],\[\2\]\))/,
                replace: "[...$api.badges.directoryFor($2),...$1]",
                label: "badge browser list"
            }
        });
        // ...and clicking one on the profile opens it there.
        addPatch("api:badges", {
            find: "#{intl::PROFILE_USER_BADGES}",
            replacement: {
                match: /legacyBadgeId:(\i),userId:(\i),.{0,100}?=\i,\i=\(0,\i\.\i\)\(\1\)/,
                replace: "$&??$api.badges.directoryId($1,$2)",
                label: "badge details"
            }
        });
        // Server member list rows (verified against Canary, Dec 2026).
        addPatch("api:memberList", {
            find: "#{intl::GUILD_OWNER}),children:",
            replacement: {
                match: /children:\[(?=.{0,300},lostPermissionTooltipText:)/,
                replace: "children:[$api.memberList.render(arguments[0],\"guild\"),",
                label: "member list"
            }
        });
        // DM list rows.
        addPatch("api:memberList", {
            find: "PrivateChannel.renderAvatar",
            replacement: {
                match: /decorators:(\i\.isSystemDM\(\)\?.+?:null)/,
                replace: "decorators:[$api.memberList.render(arguments[0],\"dm\"),$1]",
                label: "DM list"
            }
        });
        // Message author line.
        addPatch("api:messages", {
            find: "#{intl::GUILD_COMMUNICATION_DISABLED_ICON_TOOLTIP_BODY}",
            replacement: {
                match: /#{intl::GUILD_COMMUNICATION_DISABLED_BOTTOM_SHEET_TITLE}.+?renderPopout:.+?(?=\])/,
                replace: "$&,$api.messages.render(arguments[0],\"message\")",
                label: "message header"
            }
        });
    }

    // ---------------------------------------------------------------------------------------
    // Plugins
    // ---------------------------------------------------------------------------------------
    // A plugin file (src/plugins/*.js) calls:
    //   iDiscord.definePlugin({
    //       name, description,
    //       uses: ["memberList", "messages"],       // APIs it draws into (shown on the Plugins page)
    //       settings: { key: { type: "boolean", label, description, default } },
    //       patches: [ ... ],                        // optional; changing these needs a restart
    //       start(ctx), stop(ctx)
    //   });
    var plugins = {};
    var pluginOrder = [];
    var running = {};
    var restartNeeded = {};

    function pluginState(name) {
        var all = store.all().plugins || {};
        return all[name] || {};
    }

    function isPluginEnabled(name) {
        var def = plugins[name];
        if (!def || !store.all().enabled) return false;
        var st = pluginState(name);
        return typeof st.enabled === "boolean" ? st.enabled : !!def.defaultEnabled;
    }

    function notifySettingChange(name) {
        var def = plugins[name];
        if (def && running[name] && typeof def.onSettingsChange === "function") {
            try { def.onSettingsChange(def.ctx); } catch (e) { fail("settings " + name, e); }
        }
    }

    function getPluginSetting(name, key) {
        var def = plugins[name], st = pluginState(name);
        if (key in st) return st[key];
        return def && def.settings && def.settings[key] ? def.settings[key].default : undefined;
    }

    function setPluginState(name, key, value) {
        var all = Object.assign({}, store.all().plugins || {});
        all[name] = Object.assign({}, all[name] || {});
        all[name][key] = value;
        store.set("plugins", all);
    }

    // ---- Community plugins: permissions ----------------------------------------------------
    // A community plugin declares what it needs in its header (@permissions). Its ctx.api only
    // contains those parts. This shows you what a plugin intends and keeps honest plugins honest;
    // it is not a sandbox (plugins run in Discord's page), which is why you allow each one yourself.
    var PERMISSIONS = {
        network: { label: "Change or block Discord requests", desc: "Can rewrite messages you send and block requests.", api: ["network"] },
        events: { label: "See live events", desc: "Can see new, edited and deleted messages, and friends and voice activity.", api: ["flux"] },
        ui: { label: "Add to Discord's interface", desc: "Can add things next to names, messages and badges.", api: ["memberList", "messages", "badges"] }
    };
    var communityLoading = null;
    function beginCommunity(file, permissions) { communityLoading = { file: String(file), permissions: (permissions || []).filter(function (p) { return PERMISSIONS[p]; }) }; }
    function endCommunity() { communityLoading = null; }
    function scopedApi(perms) {
        var out = { toast: api.toast };
        perms.forEach(function (p) { PERMISSIONS[p].api.forEach(function (k) { if (api[k]) out[k] = api[k]; }); });
        return out;
    }

    function makeContext(def) {
        return {
            name: def.name,
            api: def.community ? scopedApi(def.community.permissions) : api,
            log: function (m) { log("[" + def.name + "] " + m); },
            getReact: getReact,
            findStore: findStore,
            // Find any webpack export (also checks one level into ES module exports).
            findModule: function (predicate) { return findExports(predicate, true); },
            useStores: useStores,
            showTip: showTip,
            hideTip: hideTip,
            setStyle: function (css) { setStyle("plugin-" + def.name, css); },
            settings: {
                get: function (key) { return getPluginSetting(def.name, key); },
                set: function (key, value) { setPluginState(def.name, key, value); notifySettingChange(def.name); }
            },
            // Download an image and get it back as a data: URL (rejects with a readable message).
            fetchImage: function (url) {
                if (!native || !native.fetchImage) return Promise.reject(new Error("Image downloads aren't available here."));
                return Promise.resolve(native.fetchImage(url));
            }
        };
    }

    function startPlugin(name) {
        var def = plugins[name];
        if (!def || running[name]) return;
        try {
            if (typeof def.start === "function") def.start(def.ctx);
            running[name] = true;
        } catch (e) {
            fail("start " + name, e);
        }
    }

    function stopPlugin(name) {
        var def = plugins[name];
        if (!def || !running[name]) return;
        running[name] = false;
        try {
            if (typeof def.stop === "function") def.stop(def.ctx);
        } catch (e) {
            fail("stop " + name, e);
        }
        def.ctx.setStyle(null);
    }

    function setPluginEnabled(name, on) {
        setPluginState(name, "enabled", !!on);
        syncPlugins();
        var def = plugins[name];
        if (def && def.patches && def.patches.length) restartNeeded[name] = true;
    }

    // Start/stop plugins to match settings (also follows the master switch).
    function syncPlugins() {
        pluginOrder.forEach(function (name) {
            if (isPluginEnabled(name)) startPlugin(name);
            else stopPlugin(name);
        });
    }

    function definePlugin(def) {
        try {
            if (!def || typeof def.name !== "string" || !/^[A-Za-z][\w]*$/.test(def.name)) throw new Error("plugin needs a name made of letters and digits");
            if (plugins[def.name]) throw new Error("plugin " + def.name + " is defined twice");
            if (communityLoading) {
                // Community plugins can't use Discord code patches (those need a review) and are grouped together.
                def.community = communityLoading;
                def.category = "Community";
                def.patches = [];
                if (def.defaultEnabled) def.defaultEnabled = false;
            }
            def.ctx = makeContext(def);
            plugins[def.name] = def;
            pluginOrder.push(def.name);
            // A plugin's own patches only go in if it was enabled at startup. Webpack runs a module once,
            // so turning these on or off later needs a restart.
            var enabledAtStart = isPluginEnabled(def.name);
            (def.patches || []).forEach(function (patch) {
                addPatch(def.name, patch, function () { return enabledAtStart; });
            });
            if (enabledAtStart) startPlugin(def.name);
        } catch (e) {
            fail("definePlugin(" + (def && def.name) + ")", e);
        }
    }

    // ---- Shorthands for the common kinds of plugin -------------------------------------------

    // Category for plugins written before categories existed.
    var LEGACY_CATEGORY = {
        PlatformIndicators: "Tools", CustomProfile: "Profile", SilentTyping: "Privacy",
        NoTrack: "Privacy", ClearURLs: "Privacy", NoReplyMention: "Chat", AnonymiseFileNames: "Privacy",
        ShowMeYourName: "Chat", NitroEmojis: "Chat", Unindent: "Chat"
    };
    function categoryOf(def) { return def.category || LEGACY_CATEGORY[def.name] || "Other"; }

    // A plugin that is only CSS. checks: selectors for what it changes, so the Plugins page can say
    // whether it has found its target on screen.
    function defineCssPlugin(def) {
        var css = def.css;
        definePlugin(Object.assign({}, def, {
            start: function (ctx) { ctx.setStyle(typeof css === "function" ? css(ctx) : css); },
            stop: function () {},
            onSettingsChange: typeof css === "function" ? function (ctx) { ctx.setStyle(css(ctx)); } : undefined
        }));
    }

    // Splits message text into [text, code, text, code, ...] so transforms leave code alone.
    function outsideCode(content, fn) {
        return content.split(/(```[\s\S]*?```|`[^`\n]*`)/).map(function (part, i) { return i % 2 ? part : fn(part); }).join("");
    }

    // A plugin that rewrites messages as you send them (and, with edits: true, when you edit).
    //   transform(content, ctx, body) -> new content (string), or undefined for no change
    //   payload(body, ctx) -> new body object, for fields other than the text (flags, attachments...)
    function defineSendPlugin(def) {
        var id = "send:" + def.name;
        definePlugin(Object.assign({}, def, {
            start: function (ctx) {
                ctx.api.network.add(id, function (req) {
                    var isSend = req.method === "POST" && /^\/channels\/\d+\/messages$/.test(req.path || "");
                    var isEdit = def.edits && req.method === "PATCH" && /^\/channels\/\d+\/messages\/\d+$/.test(req.path || "");
                    if (!(isSend || isEdit) || !req.body || typeof req.body !== "object") return;
                    var body = req.body, changed = false;
                    if (def.transform && typeof body.content === "string" && body.content) {
                        var next = def.transform(body.content, ctx, body, isEdit, req);
                        if (typeof next === "string" && next !== body.content) { body = Object.assign({}, body, { content: next }); changed = true; }
                    }
                    if (def.payload && isSend) {
                        var nb = def.payload(body, ctx, req);
                        if (nb && nb !== body) { body = nb; changed = true; }
                    }
                    if (changed) return { body: body };
                });
                if (def.onStart) def.onStart(ctx);
            },
            stop: function (ctx) { ctx.api.network.remove(id); if (def.onStop) def.onStop(ctx); }
        }));
    }

    // A plugin that rewrites links in messages you send: rewrite(url: URL) -> new URL string or null.
    function defineLinkPlugin(def) {
        defineSendPlugin(Object.assign({ category: "Links" }, def, {
            transform: function (content, ctx) {
                return outsideCode(content, function (part) {
                    return part.replace(/<?(https?:\/\/[^\s<>"]+[^\s<>".,:;!?)\]}'])>?/g, function (m, url) {
                        var u;
                        try { u = new URL(url); } catch (_) { return m; }
                        var out = null;
                        try { out = def.rewrite(u, ctx); } catch (_) { out = null; }
                        return out && out !== url ? m.replace(url, out) : m;
                    });
                });
            }
        }));
    }

    // A text command: a message that starts with ".word " is rewritten by fn(rest).
    function defineTextCommand(def) {
        var prefix = "." + def.command + " ";
        defineSendPlugin(Object.assign({ category: "Fun" }, def, {
            description: def.description + " Start a message with " + prefix.trim() + " to use it.",
            transform: function (content) {
                var exact = content.trim().toLowerCase() === prefix.trim();
                if (!exact && content.slice(0, prefix.length).toLowerCase() !== prefix) return;
                var rest = exact ? "" : content.slice(prefix.length);
                if (!rest.trim() && !def.allowEmpty) return;
                return def.fn(rest);
            }
        }));
    }

    // ---- On-screen checks for plugins that declare `checks` (CSS selectors). Polled lightly.
    var seenOnScreen = {};
    function runChecks() {
        if (typeof document === "undefined" || !document.querySelector) return;
        pluginOrder.forEach(function (name) {
            var def = plugins[name];
            if (!def.checks || seenOnScreen[name] || !running[name]) return;
            try {
                if (def.checks.some(function (sel) { return document.querySelector(sel); })) {
                    seenOnScreen[name] = true;
                    diag("seen:" + name, name + ": found its target on screen");
                }
            } catch (e) { seenOnScreen[name] = false; diag("check:" + name, name + ": bad check selector: " + (e && e.message)); }
        });
    }
    if (typeof setInterval === "function" && typeof document !== "undefined") {
        var checkTimer = setInterval(runChecks, 4000);
        if (checkTimer && checkTimer.unref) checkTimer.unref();
    }

    // Health of a plugin's hooks into Discord: its own patches plus the APIs it uses.
    function pluginHealth(name) {
        var def = plugins[name];
        var owners = [name].concat((def && def.uses || []).map(function (u) { return "api:" + u; }));
        var total = { total: 0, applied: 0, broken: 0, waiting: 0 };
        owners.forEach(function (o) {
            var hlt = patchHealth(o);
            total.total += hlt.total; total.applied += hlt.applied; total.broken += hlt.broken; total.waiting += hlt.waiting;
        });
        return total;
    }

    // ---------------------------------------------------------------------------------------
    // UI: small self-contained components (no dependency on Discord's component library)
    // ---------------------------------------------------------------------------------------
    var C = {
        text: "var(--text-default, var(--text-normal, #dbdee1))",
        muted: "var(--text-muted, #949ba4)",
        header: "var(--header-primary, #f2f3f5)",
        divider: "var(--background-modifier-accent, rgba(255,255,255,0.08))",
        on: "#30d158",
        off: "var(--primary-500, #80848e)",
        accent: "#0a84ff"
    };

    var pagesCache = null;

    function makePages() {
        if (pagesCache) return pagesCache;
        var R = getReact();
        if (!R) return null;
        var h = R.createElement;

        function Toggle(props) {
            var checked = !!props.checked;
            function flip(ev) {
                if (ev) ev.stopPropagation();
                props.onChange(!checked);
            }
            return h("div", {
                className: "idc-switch",
                "data-on": checked ? "true" : "false",
                role: "switch",
                "aria-checked": checked,
                "aria-label": props.label,
                tabIndex: 0,
                onClick: flip,
                onKeyDown: function (ev) {
                    if (ev.key === " " || ev.key === "Enter") { ev.preventDefault(); flip(ev); }
                }
            }, h("div", { className: "idc-switch-knob" }));
        }

        function Row(props) {
            return h("div", { className: "idc-row" },
                h("div", { style: { minWidth: 0 } },
                    h("div", { className: "idc-row-title" }, props.title),
                    props.description ? h("div", { className: "idc-row-desc" }, props.description) : null
                ),
                props.control
            );
        }

        function Heading(props) {
            return h("div", { className: "idc-heading" }, props.children);
        }

        function Group(props) {
            return h("div", Object.assign({ className: "idc-group" }, props.attrs || {}), props.children);
        }

        function Note(props) {
            return h("div", { className: "idc-note" }, props.children);
        }

        function GeneralPage() {
            var useState = R.useState;
            var s = useState(function () { return store.all(); });
            var settings = s[0], setSettings = s[1];
            function update(key, value) {
                store.set(key, value);
                setSettings(store.all());
            }
            return h("div", { style: { color: C.text } },
                h(Note, null, NAME + " settings are saved to a file on your PC and apply right away."),
                h(Heading, null, "General"),
                h(Group, null, h(Row, {
                    title: "Enable " + NAME,
                    description: "Master switch for everything " + NAME + " adds, including themes.",
                    control: h(Toggle, { checked: settings.enabled, onChange: function (v) { update("enabled", v); } })
                }),
                h(Row, {
                    title: "Developer mode",
                    description: "Extra logging while you build features.",
                    control: h(Toggle, { checked: settings.developerMode, onChange: function (v) { update("developerMode", v); } })
                })),
                inSafeMode ? h(Note, null, "Safe mode: Discord didn't start properly twice in a row, so plugins are off for this start. Restart Discord to turn them back on.") : null,
                h(UpdatesGroup, { settings: settings }),
                h(BackupGroup, null)
            );
        }

        function UpdatesGroup(props) {
            var settings = props.settings;
            var tick = R.useReducer(function (n) { return n + 1; }, 0);
            R.useEffect(function () {
                var f = tick[1]; updateState.subs.push(f);
                return function () { updateState.subs = updateState.subs.filter(function (x) { return x !== f; }); };
            }, []);
            var u = updateState, info = u.info;
            var version = "";
            try { version = (native && native.getVersions && native.getVersions().idiscord) || ""; } catch (_) {}
            var status, action = null;
            if (u.installed) status = "Updated to " + u.installed.to + ". Restart Discord to finish.";
            else if (u.installing) status = "Installing...";
            else if (u.checking) status = "Checking...";
            else if (u.error) status = u.error;
            else if (info && info.available) { status = "Version " + info.latest + " is available."; action = h(Button, { onClick: installUpdate }, "Update now"); }
            else if (info) status = "You're up to date.";
            else status = "Updates come from github.com/ripjoiner/iDiscord.";
            if (!action && !u.installed) action = h(Button, { onClick: function () { checkForUpdates(false); } }, "Check now");
            return h(R.Fragment, null,
                h(Heading, null, "Updates"),
                h(Group, null,
                    h(Row, { title: NAME + " " + (version || ""), description: status, control: action }),
                    u.installed && native && native.relaunch ? h(Row, { title: "Restart to finish", description: "Discord closes and opens again with the new version.",
                        control: h(Button, { onClick: function () { native.relaunch(); } }, "Restart Discord") }) : null,
                    info && info.available && info.notes && !u.installed ? h("div", { className: "idc-row idc-row-stack", style: { textAlign: "left" } },
                        h("div", { className: "idc-row-title" }, "What's new in " + info.latest),
                        h(Notes, { text: info.notes })) : null,
                    h(Row, { title: "Check automatically", description: "Looks for a new version a few times a day and lets you know. Nothing installs without you.",
                        control: h(Toggle, { checked: settings.autoUpdate !== false, label: "Check automatically", onChange: function (v) { store.set("autoUpdate", v); tick[1](); } }) })));
        }

        // Release notes: "- " lines become bullets; **bold** and `code` are rendered, nothing else.
        function inlineMd(text) {
            return String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/).map(function (part, i) {
                if (/^\*\*[^*]+\*\*$/.test(part)) return h("strong", { key: i, style: { color: "var(--header-primary,#f2f3f5)", fontWeight: 600 } }, part.slice(2, -2));
                if (/^`[^`]+`$/.test(part)) return h("code", { key: i }, part.slice(1, -1));
                return part;
            });
        }
        // Release notes: headings, bullet lists and paragraphs, in any mix.
        function Notes(props) {
            var lines = String(props.text || "").split(/\r?\n/).filter(function (l) { return l.trim(); });
            var out = [], list = null;
            lines.forEach(function (l, i) {
                if (/^\s*[-*]\s+/.test(l)) {
                    if (!list) { list = []; out.push(h("ul", { key: "u" + i, className: "idc-notes" }, list)); }
                    list.push(h("li", { key: i }, inlineMd(l.replace(/^\s*[-*]\s+/, ""))));
                    return;
                }
                list = null;
                if (/^#+\s+/.test(l)) out.push(h("div", { key: i, className: "idc-notes-h", style: { fontWeight: 600, margin: "4px 0 6px" } }, inlineMd(l.replace(/^#+\s*/, ""))));
                else out.push(h("p", { key: i }, inlineMd(l)));
            });
            return h("div", { className: "idc-notes" }, out);
        }

        function BackupGroup() {
            var msg = R.useState("");
            var confirmReset = R.useState(false);
            return h(R.Fragment, null,
                h(Heading, null, "Your data"),
                h(Group, null,
                    h(Row, { title: "Export settings", description: "Saves all your " + NAME + " settings, theme choices and plugin settings to a file.",
                        control: h(Button, { onClick: exportSettings }, "Export") }),
                    h(Row, { title: "Import settings", description: msg[0] || "Loads a settings file you exported, here or on another PC. Discord reloads afterwards.",
                        control: h(Button, { onClick: function () { pickFile(".json,application/json", function (text) { msg[1](importSettings(text) || "Imported. Reloading..."); }); } }, "Import") }),
                    h(Row, { title: "Delete all " + NAME + " data", description: confirmReset[0] ? "This deletes your settings file. Plugins, themes and all settings go back to defaults. Click again to confirm." : "Everything " + NAME + " stores is in one folder on your PC, and nothing is sent anywhere.",
                        control: h(Button, { onClick: function () {
                            if (!confirmReset[0]) { confirmReset[1](true); return; }
                            if (native && native.resetData) native.resetData();
                            cache = null;
                            setTimeout(function () { location.reload(); }, 300);
                        } }, confirmReset[0] ? "Delete" : "Delete...") })));
        }

        function Button(props) {
            var hover = R.useState(false);
            return h("button", {
                type: "button",
                onClick: props.onClick,
                onMouseEnter: function () { hover[1](true); },
                onMouseLeave: function () { hover[1](false); },
                style: {
                    flexShrink: 0, height: 28, padding: "0 12px", borderRadius: 7, cursor: "pointer",
                    border: "1px solid " + C.divider, color: C.header, fontSize: 13, fontWeight: 500,
                    background: hover[0] ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.06)", transition: "background .15s"
                }
            }, props.children);
        }

        function ThemeCard(props) {
            var t = props.theme;
            return h("div", {
                className: "idc-row",
                role: "radio",
                "aria-checked": props.selected,
                tabIndex: 0,
                onClick: props.onSelect,
                onKeyDown: function (ev) { if (ev.key === " " || ev.key === "Enter") { ev.preventDefault(); props.onSelect(); } }
            },
                h("div", { style: { display: "flex", alignItems: "center", gap: 12, minWidth: 0 } },
                    h("div", { style: { width: 44, height: 30, borderRadius: 7, flexShrink: 0, background: props.preview, boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.10)" } }),
                    h("div", { style: { minWidth: 0 } },
                        h("div", { className: "idc-row-title" }, t.name),
                        t.description ? h("div", { className: "idc-row-desc" }, t.description) : null
                    )
                ),
                h("svg", { className: "idc-check", width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, style: { visibility: props.selected ? "visible" : "hidden" } },
                    h("path", { d: "M3.5 8.5l3 3 6-7" }))
            );
        }

        function Swatch(props) {
            var w = props.wallpaper;
            return h("div", {
                role: "radio",
                "aria-checked": props.selected,
                "aria-label": w.name,
                tabIndex: 0,
                onClick: props.onSelect,
                onKeyDown: function (ev) { if (ev.key === " " || ev.key === "Enter") { ev.preventDefault(); props.onSelect(); } },
                style: { display: "flex", flexDirection: "column", alignItems: "center", gap: 6, cursor: "pointer", width: 76 }
            },
                h("div", { style: {
                    width: 64, height: 42, borderRadius: 10, background: w.preview,
                    boxShadow: (props.selected ? "0 0 0 2px var(--ig-content, #1e1f24), 0 0 0 4px var(--ig-accent, " + C.accent + "), " : "") + "inset 0 1px 0 rgba(255,255,255,0.18), inset 0 0 0 1px rgba(255,255,255,0.08)",
                    transition: "box-shadow .15s"
                } }),
                h("div", { style: { color: props.selected ? C.header : C.muted, fontSize: 13 } }, w.name)
            );
        }

        function AppearancePage() {
            var st = R.useState(function () { return store.all(); });
            var settings = st[0], setSettings = st[1];
            var tl = R.useState(function () { return getThemes(); });
            var themes = tl[0], setThemes = tl[1];
            var msg = R.useState("");
            function update(key, value) {
                store.set(key, value);
                setSettings(store.all());
            }
            var current = WALLPAPERS.filter(function (w) { return w.id === settings.wallpaper; })[0] || WALLPAPERS[0];
            var paths = (native && native.paths) || {};
            var active = settings.enabled && settings.theme !== "none";

            return h("div", { style: { color: C.text } },
                h(Heading, null, "Theme"),
                h(Group, { attrs: { role: "radiogroup", "aria-label": "Theme" } },
                    themes.map(function (t) {
                        return h(ThemeCard, { key: t.id, theme: t, preview: t.preview || current.preview, selected: settings.theme === t.id, onSelect: function () { update("theme", t.id); } });
                    }),
                    h(ThemeCard, { key: "none", theme: { name: "Stock Discord", description: "No theme. Discord's own look." }, preview: "#313338", selected: settings.theme === "none", onSelect: function () { update("theme", "none"); } })
                ),
                !settings.enabled ? h(Note, null, "Themes are off because " + NAME + " is switched off on the " + NAME + " page.") : null,

                h(Heading, null, "Wallpaper"),
                h("div", { role: "radiogroup", "aria-label": "Wallpaper", style: { display: "flex", flexWrap: "wrap", gap: 14, padding: "6px 4px 0", opacity: active ? 1 : 0.5 } },
                    WALLPAPERS.map(function (w) {
                        return h(Swatch, { key: w.id, wallpaper: w, selected: settings.wallpaper === w.id, onSelect: function () { update("wallpaper", w.id); } });
                    })
                ),

                h(Heading, null, "Glass"),
                h(Group, null, h(Row, {
                    title: "Liquid glass",
                    description: "Menus, popouts, tooltips and the account panel become lenses: their curved edges bend and catch light. Quality level only.",
                    control: h(Toggle, { checked: settings.refraction, onChange: function (v) { update("refraction", v); } })
                }),
                h(Row, {
                    title: "Reduce transparency",
                    description: "Solid panels and no blur. Easier to read and lighter on older hardware.",
                    control: h(Toggle, { checked: settings.reduceTransparency, onChange: function (v) { update("reduceTransparency", v); } })
                })),

                h(Heading, null, "Window"),
                h(Group, null, h(Row, {
                    title: "Open in full screen",
                    description: "Off unless you turn it on. Discord fills the whole screen when it starts, and its title bar slides down when you move the pointer to the top edge, either side of the notch. F11 switches full screen any time.",
                    control: h(Toggle, { checked: settings.fullScreen, onChange: function (v) {
                        store.set("fullScreenChoice", true);
                        update("fullScreen", v);
                        try { if (native && native.setFullScreen) native.setFullScreen(v); } catch (_) {}
                    } })
                })),

                h(Heading, null, "Startup"),
                h(Group, null, h(Row, {
                    title: "Startup screen",
                    description: "Each time Discord opens: a clock over your wallpaper and a hello in many languages. Press Space to continue.",
                    control: h(Toggle, { checked: settings.startupScreen, onChange: function (v) { update("startupScreen", v); } })
                }),
                h(Row, {
                    title: "Preview",
                    description: "Show the startup screen now.",
                    control: h(Button, { onClick: function () { showStartup(); if (startup.el) startup.preview = true; } }, "Show")
                })),

                h(Heading, null, "Notch"),
                h(Group, null, h(Row, {
                    title: "Mac menu bar",
                    description: "Discord's title bar works like the macOS menu bar: the iDiscord menu under the logo, Home, Friends, View and Window menus, and a clock. Right-click a server and choose Pin to menu bar to keep it up there.",
                    control: h(Toggle, { checked: settings.menuBar, onChange: function (v) { update("menuBar", v); } })
                })),
                h(Group, null, h(Row, {
                    title: "Notch",
                    description: "A notch at the top of the window, like a MacBook. It shows who's typing to you and new direct messages; click it for quick replies and servers.",
                    control: h(Toggle, { checked: settings.notch, onChange: function (v) { update("notch", v); } })
                })),

                h(Heading, null, "Theme files"),
                h(Group, null, h(Row, {
                    title: "Themes folder",
                    description: (paths.themes || "unknown") + (msg[0] ? "  \u2014  " + msg[0] : ""),
                    control: h(Button, { onClick: function () {
                        var n = reloadThemes();
                        setThemes(getThemes());
                        msg[1]("Reloaded " + n + " theme" + (n === 1 ? "" : "s"));
                    } }, "Reload themes")
                }),
                h(Row, {
                    title: "Import a theme",
                    description: "Add a .css theme file (iDiscord, Vencord and BetterDiscord themes work). It's copied to " + (paths.userThemes || "your iDiscord folder") + ".",
                    control: h(Button, { onClick: function () {
                        pickFile(".css,text/css", function (css, fileName) {
                            try {
                                var id = native.installTheme(fileName, css);
                                reloadThemes(); setThemes(getThemes());
                                store.set("theme", id); setSettings(store.all());
                                msg[1]("Imported " + fileName);
                            } catch (e) { msg[1](e && e.message ? e.message : "Couldn't import that file."); }
                        });
                    } }, "Import")
                }),
                themes.filter(function (t) { return t.user; }).map(function (t) {
                    return h(Row, { key: "u-" + t.id, title: t.name, description: "Imported theme" + (t.author ? " by " + t.author : ""),
                        control: h(R.Fragment, null,
                            h(Button, { onClick: function () {
                                var a = document.createElement("a");
                                a.href = URL.createObjectURL(new Blob([t.css], { type: "text/css" }));
                                a.download = t.id + ".css"; document.body.appendChild(a); a.click();
                                setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
                            } }, "Export"),
                            h("span", { style: { width: 8, display: "inline-block" } }),
                            h(Button, { onClick: function () {
                                try { native.removeTheme(t.id); } catch (_) {}
                                if (settings.theme === t.id) { store.set("theme", "liquid-glass"); setSettings(store.all()); }
                                reloadThemes(); setThemes(getThemes());
                            } }, "Remove")) });
                }))
            );
        }

        function GearIcon() {
            return h("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
                h("circle", { cx: 12, cy: 12, r: 3 }),
                h("path", { d: "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" }));
        }

        function InfoIcon() {
            return h("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", "aria-hidden": true },
                h("circle", { cx: 12, cy: 12, r: 8.5 }),
                h("path", { d: "M12 11v5" }),
                h("circle", { cx: 12, cy: 7.9, r: 0.6, fill: "currentColor" }));
        }

        function ChevronIcon() {
            return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
                h("path", { d: "M6 9l6 6 6-6" }));
        }

        // One status line for a plugin, or null when everything is fine.
        // detail: include the routine "still attaching" note (settings window only, not on cards).
        function pluginStatus(def, detail) {
            var enabled = isPluginEnabled(def.name);
            if (restartNeeded[def.name]) return { text: "Restart Discord to finish turning this " + (enabled ? "on" : "off") + ".", tone: "accent" };
            if (!enabled) return null;
            if (def.checks && running[def.name]) {
                if (seenOnScreen[def.name]) return detail ? { text: "Working: found what it changes on screen.", tone: "muted" } : null;
                return { text: "Not seen on screen yet. It may only appear in some places.", tone: "muted" };
            }
            var health = pluginHealth(def.name);
            if (!health.total) return null;
            if (health.broken) return { text: "Discord changed part of the code this plugin hooks into, so some of it may not show.", tone: "warning" };
            if (detail && health.applied < health.total) return { text: "Hooked into " + health.applied + " of " + health.total + " places. The rest attach when you first open them.", tone: "muted" };
            return null;
        }

        // Settings window. Rendered inside the Plugins page itself, not in a portal: Discord's settings
        // screen traps keyboard focus inside itself, and its many "layer" wrappers can switch off mouse
        // input for everything inside them. Being part of the page avoids both; position:fixed still
        // lets it cover the screen.
        function PluginModal(props) {
            var def = props.def;
            var tick = R.useReducer(function (n) { return n + 1; }, 0);
            R.useEffect(function () {
                // Escape closes this window only, not Discord's whole settings screen behind it.
                function onKey(ev) {
                    if (ev.key !== "Escape") return;
                    ev.stopPropagation();
                    ev.preventDefault();
                    props.onClose();
                }
                window.addEventListener("keydown", onKey, true);
                return function () { window.removeEventListener("keydown", onKey, true); };
            }, []);

            if (def.settingsWindow) {
                // The plugin draws the whole window itself (header, body, footer).
                var Win = safeCache(def, "settingsWindow");
                return h("div", {
                    className: "idc-backdrop",
                    onMouseDown: function (ev) { if (ev.target === ev.currentTarget) props.onClose(); }
                }, h("div", { className: "idc-modal idc-modal-custom", role: "dialog", "aria-modal": true, "aria-label": def.displayName || def.name },
                    h(Win, { ctx: def.ctx, onClose: props.onClose })));
            }

            var keys = Object.keys(def.settings || {}).filter(function (k) { return /^(boolean|string|text|number|select)$/.test(def.settings[k].type); });
            var enabled = isPluginEnabled(def.name);
            var status = pluginStatus(def, true);
            var Panel = def.settingsPanel ? safeCache(def, "settingsPanel") : null;

            var modal = h("div", {
                className: "idc-backdrop",
                onMouseDown: function (ev) { if (ev.target === ev.currentTarget) props.onClose(); }
            },
                h("div", { className: "idc-modal" + (Panel ? " idc-modal-wide" : ""), role: "dialog", "aria-modal": true, "aria-label": def.displayName || def.name },
                    h("div", { className: "idc-modal-head" },
                        h("div", { style: { minWidth: 0 } },
                            h("div", { className: "idc-modal-title" }, def.displayName || def.name),
                            def.description ? h("div", { className: "idc-modal-desc" }, def.description) : null
                        ),
                        h(Toggle, { checked: enabled, label: "Enable " + (def.displayName || def.name), onChange: function (v) { setPluginEnabled(def.name, v); tick[1](); props.onChange(); } })
                    ),
                    status ? h("div", { className: "idc-status", "data-tone": status.tone }, status.text) : null,
                    h("div", { className: "idc-modal-body" },
                        keys.length ? [
                            h("div", { key: "label", className: "idc-label" }, "Settings"),
                            keys.map(function (key) {
                                var opt = def.settings[key];
                                var value = getPluginSetting(def.name, key);
                                function set(v) { setPluginState(def.name, key, v); notifySettingChange(def.name); tick[1](); props.onChange(); }
                                if (opt.type === "text") {
                                    return h("div", { key: key, className: "idc-row idc-row-stack" },
                                        h("div", null,
                                            h("div", { className: "idc-row-title" }, opt.label || key),
                                            opt.description ? h("div", { className: "idc-row-desc" }, opt.description) : null),
                                        h("textarea", { className: "idc-input", style: { marginTop: 10 }, spellCheck: false, "aria-label": opt.label || key,
                                            placeholder: opt.placeholder || "", value: value == null ? "" : String(value), onChange: function (ev) { set(ev.target.value); } }));
                                }
                                var control;
                                if (opt.type === "boolean") control = h(Toggle, { checked: !!value, label: opt.label || key, onChange: set });
                                else if (opt.type === "select") control = h("select", { className: "idc-input", "aria-label": opt.label || key, value: String(value),
                                    onChange: function (ev) { set(ev.target.value); } },
                                    opt.options.map(function (o) { return h("option", { key: o[0], value: o[0] }, o[1]); }));
                                else if (opt.type === "number") control = h("input", { className: "idc-input", style: { width: 90 }, type: "number", "aria-label": opt.label || key,
                                    min: opt.min, max: opt.max, step: opt.step || 1, value: value == null ? "" : value,
                                    onChange: function (ev) {
                                        var n = Number(ev.target.value);
                                        if (ev.target.value === "" || isNaN(n)) return;
                                        if (opt.min != null) n = Math.max(opt.min, n);
                                        if (opt.max != null) n = Math.min(opt.max, n);
                                        set(n);
                                    } });
                                else control = h("input", { className: "idc-input", type: "text", spellCheck: false, "aria-label": opt.label || key,
                                    placeholder: opt.placeholder || "", value: value == null ? "" : String(value), onChange: function (ev) { set(ev.target.value); } });
                                return h(Row, { key: key, title: opt.label || key, description: opt.description, control: control });
                            }),
                            !enabled ? h("div", { key: "off", className: "idc-hint" }, "These apply once the plugin is on.") : null,
                            Panel ? h("div", { key: "panel", style: { marginTop: 18 } }, h(Panel, { ctx: def.ctx })) : null
                        ] : Panel ? h(Panel, { ctx: def.ctx }) : h("div", { className: "idc-hint" }, "This plugin has no settings.")
                    ),
                    h("div", { className: "idc-modal-foot" },
                        h("button", { type: "button", className: "idc-button", onClick: props.onClose }, "Done"))
                )
            );
            return modal;
        }

        // A plugin's own settings panel, wrapped in an error boundary once.
        var panelCache = {};
        function safeCache(def, which) {
            var key = def.name + ":" + which;
            if (!panelCache[key]) panelCache[key] = getUI().safe(def.name + "Settings", def[which]);
            return panelCache[key];
        }

        function PluginCard(props) {
            var def = props.def;
            var enabled = isPluginEnabled(def.name);
            var hasSettings = Object.keys(def.settings || {}).length > 0 || !!def.settingsPanel || !!def.settingsWindow;
            var status = pluginStatus(def);
            var title = def.displayName || def.name;
            return h("div", { className: "idc-card", "data-on": enabled ? "true" : "false" },
                h("div", { className: "idc-card-top" },
                    h("div", { className: "idc-card-name", title: title }, title),
                    h("button", {
                        type: "button",
                        className: "idc-icon-button",
                        "aria-label": (hasSettings ? "Settings for " : "About ") + title,
                        onClick: function () { props.onOpen(def); }
                    }, hasSettings ? h(GearIcon) : h(InfoIcon)),
                    h(Toggle, { checked: enabled, label: "Enable " + title, onChange: function (v) { setPluginEnabled(def.name, v); props.onChange(); } })
                ),
                def.description ? h("div", { className: "idc-card-desc" }, def.description) : null,
                status ? h("div", { className: "idc-status", "data-tone": status.tone }, status.text) : null
            );
        }

        var FILTERS = [["all", "Show All"], ["enabled", "Enabled"], ["disabled", "Disabled"]];
        var CATEGORY_ORDER = ["Chat", "Links", "Privacy", "Declutter", "Appearance", "Profile", "Tools", "Fun", "Community", "Other"];

        function FilterMenu(props) {
            var open = R.useState(false);
            var ref = R.useRef(null);
            R.useEffect(function () {
                if (!open[0]) return;
                function away(ev) { if (ref.current && !ref.current.contains(ev.target)) open[1](false); }
                document.addEventListener("mousedown", away, true);
                return function () { document.removeEventListener("mousedown", away, true); };
            }, [open[0]]);
            var current = FILTERS.filter(function (f) { return f[0] === props.value; })[0] || FILTERS[0];
            return h("div", { className: "idc-select", ref: ref },
                h("button", {
                    type: "button", className: "idc-select-button", "aria-haspopup": "listbox", "aria-expanded": open[0],
                    onClick: function () { open[1](!open[0]); }
                }, h("span", null, current[1]), h(ChevronIcon)),
                open[0] ? h("div", { className: "idc-select-menu", role: "listbox" },
                    FILTERS.map(function (f) {
                        return h("div", {
                            key: f[0], role: "option", "aria-selected": f[0] === props.value, className: "idc-select-option",
                            onClick: function () { props.onChange(f[0]); open[1](false); }
                        }, f[1]);
                    })) : null
            );
        }

        function PluginsPage() {
            var tick = R.useReducer(function (n) { return n + 1; }, 0);
            var query = R.useState("");
            var filter = R.useState("all");
            var openDef = R.useState(null);
            var cat = R.useState("All");
            var q = query[0].trim().toLowerCase();
            var all = pluginOrder.map(function (n) { return plugins[n]; }).sort(function (a, b) {
                return (a.displayName || a.name).localeCompare(b.displayName || b.name);
            });
            var cats = ["All"].concat(CATEGORY_ORDER.filter(function (c) { return all.some(function (d) { return categoryOf(d) === c; }); }));
            var list = all.filter(function (d) {
                if (cat[0] !== "All" && categoryOf(d) !== cat[0]) return false;
                var on = isPluginEnabled(d.name);
                if (filter[0] === "enabled" && !on) return false;
                if (filter[0] === "disabled" && on) return false;
                return !q || (d.name + " " + (d.displayName || "") + " " + (d.description || "")).toLowerCase().indexOf(q) !== -1;
            });
            function refresh() { tick[1](); }

            return h("div", { className: "idc-plugins" },
                h("div", { className: "idc-summary" },
                    all.length + " plugins, " + all.filter(function (d) { return isPluginEnabled(d.name); }).length + " on. Click a plugin's name or the gear for its settings."),
                !store.all().enabled ? h(Note, null, "Plugins are paused because " + NAME + " is switched off on the " + NAME + " page.") : null,
                h("div", { className: "idc-filters" },
                    h("input", {
                        className: "idc-search", type: "search", placeholder: "Search for a plugin...", "aria-label": "Search plugins",
                        value: query[0], onChange: function (ev) { query[1](ev.target.value); }
                    }),
                    h(FilterMenu, { value: filter[0], onChange: filter[1] })
                ),
                h("div", { className: "idc-chips", role: "group", "aria-label": "Categories" }, cats.map(function (c) {
                    var n = c === "All" ? all.length : all.filter(function (d) { return categoryOf(d) === c; }).length;
                    return h("button", { key: c, type: "button", className: "idc-chip", "aria-pressed": cat[0] === c, onClick: function () { cat[1](c); } },
                        c, " ", h("span", { className: "idc-count" }, n));
                })),
                list.length
                    ? h("div", { className: "idc-grid" }, list.map(function (def) {
                        return h(PluginCard, { key: def.name, def: def, onChange: refresh, onOpen: openDef[1] });
                    }))
                    : h("div", { className: "idc-empty" }, q || filter[0] !== "all" ? "No plugins match." : "No plugins found in the plugins folder."),
                openDef[0] ? h(PluginModal, { def: openDef[0], onClose: function () { openDef[1](null); }, onChange: refresh }) : null,
                h(CommunitySection, null)
            );
        }

        function AboutPage() {
            var diagMsg = R.useState("");
            var versions = {};
            try { versions = (native && native.getVersions && native.getVersions()) || {}; } catch (_) {}
            var paths = (native && native.paths) || {};
            var build = (window.GLOBAL_ENV && window.GLOBAL_ENV.BUILD_NUMBER) || "unknown";
            var dev = !!store.all().developerMode;
            var REPO_URL = "https://github.com/ripjoiner/iDiscord";
            function value(v) { return h("div", { className: "idc-value" }, String(v)); }
            function open(url) { try { window.open(url, "_blank"); } catch (_) {} }
            function openFolder(which) {
                if (native && native.openPath) { var err = native.openPath(which); if (err) diagMsg[1](err); }
            }
            var plugins = pluginOrder.length, on = pluginOrder.filter(function (n) { return isPluginEnabled(n); }).length;
            return h("div", { style: { color: C.text } },
                h("div", { className: "idc-hero" },
                    h("div", { className: "idc-hero-mark", "aria-hidden": true }, h(Icon, { width: 28 })),
                    h("div", null,
                        h("div", { className: "idc-hero-name" }, NAME),
                        h("div", { className: "idc-hero-sub" }, "Version " + (versions.idiscord || "unknown") + (inSafeMode ? " \u00b7 safe mode" : "") + " \u00b7 " + on + " of " + plugins + " plugins on")),
                    h("div", { className: "idc-hero-actions" },
                        h(Button, { onClick: function () { open(REPO_URL); } }, "GitHub"),
                        h(Button, { onClick: function () { open(REPO_URL + "/issues/new/choose"); } }, "Report a problem"))),

                h(Heading, null, "Versions"),
                h(Group, null,
                    h(Row, { title: NAME, control: value(versions.idiscord || "unknown") }),
                    h(Row, { title: "Discord build", control: value(build) }),
                    h(Row, { title: "Electron", control: value(versions.electron || "unknown") }),
                    h(Row, { title: "Chromium", control: value(versions.chrome || "unknown") })),

                h(Heading, null, "Your files"),
                h(Group, null,
                    h(Row, { title: NAME + " folder", description: "Your settings, imported themes and community plugins. Nothing is stored anywhere else.",
                        control: h(Button, { onClick: function () { openFolder("data"); } }, "Open") }),
                    h(Row, { title: "Log", description: "What " + NAME + " did this session and any problems it hit. Attach it when you report a problem.",
                        control: h(Button, { onClick: function () { openFolder("log"); } }, "Open") })),

                h(Heading, null, "Troubleshooting"),
                h(Group, null,
                    h(Row, { title: "Write diagnostics to the log", description: diagMsg[0] || "Adds details about this Discord build to the log, to help fix a problem. Nothing is sent anywhere.",
                        control: h(Button, { onClick: function () { diagMsg[1](writeDiagnostics()); } }, "Write") }),
                    dev ? h(Row, { title: "Settings page hook", description: "Developer detail.", control: value(state.patchedModules > 0 ? "applied (" + state.patchedModules + ")" : "not applied") }) : null,
                    dev ? h(Row, { title: "Settings file", description: "Developer detail.", control: value(paths.settings || "unknown") }) : null,
                    dev ? h(Row, { title: "Full screen", description: fsBar.status || "not checked yet", control: value(fsBar.on ? "title bar hidden" : "title bar shown") }) : null),

                h("div", { className: "idc-legal" }, NAME + " is free software under the GPL-3.0 license. It isn't made by or affiliated with Discord. Modifying the Discord client is against Discord's Terms of Service; use it at your own risk.")
            );
        }

        // Our own icon (no emoji, no dependency): three sliders.
        function Icon(props) {
            var size = (props && props.width) || 20;
            var line = function (y, knobX) {
                return [
                    h("rect", { key: "l" + y, x: 3, y: y - 1, width: 18, height: 2, rx: 1 }),
                    h("circle", { key: "c" + y, cx: knobX, cy: y, r: 2.6, stroke: "var(--background-primary, #313338)", strokeWidth: 1.2 })
                ];
            };
            return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": true },
                [].concat(line(6, 8), line(12, 16), line(18, 10)));
        }

        // Plugins icon: four rounded tiles.
        function PluginsIcon(props) {
            var size = (props && props.width) || 20;
            function tile(x, y) { return h("rect", { key: x + "-" + y, x: x, y: y, width: 7.5, height: 7.5, rx: 2.2, stroke: "currentColor", strokeWidth: 1.8 }); }
            return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
                tile(3.5, 3.5), tile(13, 3.5), tile(3.5, 13), tile(13, 13));
        }

        function PerformancePage() {
            var st = R.useState(function () { return store.all(); });
            var settings = st[0];
            function update(key, value) { store.set(key, value); st[1](store.all()); }
            var stats = R.useState(null);
            var restart = R.useState(false);
            R.useEffect(function () {
                var alive = true, longTasks = 0, obs = null;
                try {
                    obs = new PerformanceObserver(function (list) { longTasks += list.getEntries().length; });
                    obs.observe({ entryTypes: ["longtask"] });
                } catch (_) { obs = null; }
                function round() {
                    sampleFrames(1500, function (r) {
                        if (!alive) return;
                        var mem = typeof performance !== "undefined" && performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
                        var nodes = document.getElementsByTagName ? document.getElementsByTagName("*").length : null;
                        stats[1]({ fps: r ? r.fps : null, hitches: r ? r.slowFrames : null, mem: mem, nodes: nodes, longTasks: longTasks });
                        longTasks = 0;
                        setTimeout(function () { if (alive) round(); }, 1000);
                    });
                }
                round();
                return function () { alive = false; if (obs) obs.disconnect(); };
            }, []);
            var level = perfLevel();
            var s = stats[0];
            function stat(value, label) {
                return h("div", { className: "idc-stat" }, h("div", { className: "idc-stat-value" }, value == null ? "\u2013" : value), h("div", { className: "idc-stat-label" }, label));
            }
            var MODES = [["auto", "Automatic"], ["quality", "Quality"], ["balanced", "Balanced"], ["light", "Light"]];
            var LEVEL_TEXT = {
                quality: "All glass effects: blur everywhere and liquid glass lenses.",
                balanced: "Blur only on menus and tooltips. The big panels use clear, unblurred glass, which looks almost the same and costs far less.",
                light: "No blur or transparency anywhere. Solid panels. Best for older PCs, laptops on battery, and games running beside Discord."
            };
            function restartRow(key, title, description) {
                return h(Row, { title: title, description: description, control: h(Toggle, { checked: !!settings[key], label: title, onChange: function (v) { update(key, v); restart[1](true); } }) });
            }
            return h("div", { style: { color: C.text } },
                h(Heading, null, "Right now"),
                h("div", { className: "idc-meter" },
                    stat(s && s.fps, "frames per second"),
                    stat(s && s.hitches, "hitches (last 1.5 s)"),
                    stat(s && s.mem != null ? s.mem + " MB" : null, "memory used by Discord's page"),
                    stat(s && s.nodes != null ? s.nodes.toLocaleString() : null, "elements on screen")),
                h(Note, null, "60 frames per second with no hitches is perfectly smooth. Long freezes show up as hitches."),

                h(Heading, null, "Performance level"),
                h(Group, null,
                    h(Row, {
                        title: "Level",
                        description: (settings.perfMode === "auto" ? "Using " + level[0].toUpperCase() + level.slice(1) + ". " + autoReason + " " : "") + LEVEL_TEXT[level],
                        control: h("div", { className: "idc-segment", role: "group", "aria-label": "Performance level" }, MODES.map(function (m) {
                            return h("button", { key: m[0], type: "button", "aria-pressed": (settings.perfMode || "auto") === m[0], onClick: function () { update("perfMode", m[0]); } }, m[1]);
                        }))
                    })),

                h(Heading, null, "Smoothness"),
                h(Group, null,
                    h(Row, { title: "Pause animations in the background", description: "Animated avatars, effects and loaders stop while you're in another window or game, so Discord stops drawing what nobody sees.",
                        control: h(Toggle, { checked: !!settings.pauseInBackground, label: "Pause animations in the background", onChange: function (v) { update("pauseInBackground", v); } }) }),
                    h(Row, { title: "Reduce motion", description: "Turns off Discord's sliding, fading and bouncing animations. Everything appears instantly.",
                        control: h(Toggle, { checked: !!settings.reduceMotion, label: "Reduce motion", onChange: function (v) { update("reduceMotion", v); } }) }),
                    h(Row, { title: "Lighter chat (experimental)", description: "Messages scrolled out of view aren't drawn until you scroll back to them. Helps in busy channels; if scrolling ever jumps, turn it off.",
                        control: h(Toggle, { checked: !!settings.lighterChat, label: "Lighter chat", onChange: function (v) { update("lighterChat", v); } }) })),

                h(Heading, null, "System"),
                h(Group, null,
                    restartRow("gpuRasterization", "Draw with the graphics card", "Lets the GPU draw text and images instead of the CPU, which frees the CPU for everything else. Turn off if you see flicker."),
                    restartRow("highPriority", "Higher priority for Discord", "Asks Windows to give Discord CPU time ahead of background apps, so it stays responsive while you game or work.")),
                restart[0] ? h(Note, null, "Restart Discord fully (quit from the tray, then open it) for the System settings to apply.") : null,

                h(Heading, null, "Also helps"),
                h(Note, null, "No Track (Plugins) stops Discord sending analytics in the background. Hide plugins in Declutter remove things you don't use, so there's less to draw.")
            );
        }

        // Performance icon: a gauge.
        function PerformanceIcon(props) {
            var size = (props && props.width) || 20;
            return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
                h("path", { d: "M4.6 17.5a8.25 8.25 0 1 1 14.8 0", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" }),
                h("path", { d: "M12 13.5l4-4.5", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" }),
                h("circle", { cx: 12, cy: 13.5, r: 1.6, fill: "currentColor" }));
        }

        // ---- Community plugins and the marketplace ------------------------------------------------
        var REGISTRY = "https://raw.githubusercontent.com/ripjoiner/iDiscord/main/marketplace/registry.json";
        function sha256Hex(text) {
            return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function (buf) {
                return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
            });
        }
        function CommunitySection() {
            var tick = R.useReducer(function (n) { return n + 1; }, 0);
            var installed = [];
            try { installed = (native && native.listCommunityPlugins && native.listCommunityPlugins()) || []; } catch (_) {}
            var approvals = store.all().communityPlugins || {};
            var market = R.useState(null), marketMsg = R.useState(""), msg = R.useState(""), pending = R.useState(null);
            function setApproval(p, enabled) {
                var next = Object.assign({}, store.all().communityPlugins || {});
                next[p.file] = { enabled: enabled, sha256: p.sha256 };
                store.set("communityPlugins", next);
                msg[1]((enabled ? "Allowed " : "Turned off ") + p.name + ". Restart Discord (Ctrl+R) to apply.");
                tick[1]();
            }
            function remove(p) {
                try { native.removePlugin(p.file); } catch (_) {}
                var next = Object.assign({}, store.all().communityPlugins || {});
                delete next[p.file];
                store.set("communityPlugins", next);
                msg[1]("Removed " + p.name + ". Restart Discord (Ctrl+R) to finish.");
                tick[1]();
            }
            function loadMarket() {
                marketMsg[1]("Loading...");
                Promise.resolve(native.fetchText(REGISTRY)).then(function (t) {
                    var reg = JSON.parse(t);
                    market[1]({ plugins: reg.plugins || [], themes: reg.themes || [] });
                    marketMsg[1]("");
                }, function (e) { marketMsg[1]((e && e.message) || "Couldn't load the marketplace."); });
            }
            function installFromMarket(item, kind) {
                marketMsg[1]("Installing " + item.name + "...");
                Promise.resolve(native.fetchText(item.url)).then(function (source) {
                    return sha256Hex(source).then(function (hash) {
                        if (hash !== String(item.sha256).toLowerCase()) throw new Error(item.name + " doesn't match the marketplace's checksum, so it wasn't installed.");
                        if (kind === "theme") { native.installTheme(item.file, source); reloadThemes(); return "Installed " + item.name + ". Choose it in Appearance."; }
                        native.installPlugin(item.file, source, hash);
                        return "Installed " + item.name + ". Allow it under Community plugins to turn it on.";
                    });
                }).then(function (m) { marketMsg[1](m); tick[1](); }, function (e) { marketMsg[1]((e && e.message) || "Install failed."); });
            }
            function permList(perms) {
                if (!perms || !perms.length) return "Needs no special access.";
                return perms.map(function (k) { return PERMISSIONS[k] ? PERMISSIONS[k].label : k + " (unknown)"; }).join(" \u00b7 ");
            }
            return h(R.Fragment, null,
                h(Heading, null, "Community plugins"),
                h(Note, null, "Community plugins are made by other people, not " + NAME + ". Each runs only after you allow it, and if its file changes it waits for you to allow it again. Only allow plugins you trust: they run inside Discord."),
                h(Group, null,
                    installed.length ? installed.map(function (p) {
                        var a = approvals[p.file];
                        var allowed = !!(a && a.enabled && a.sha256 === p.sha256);
                        var changed = !!(a && a.enabled && a.sha256 !== p.sha256);
                        return h(Row, { key: p.file, title: p.name + (p.version ? " " + p.version : ""),
                            description: (p.author ? "By " + p.author + ". " : "") + (p.description ? p.description + " " : "") + "Access: " + permList(p.permissions) + (changed ? " This file changed since you allowed it." : ""),
                            control: h(R.Fragment, null,
                                allowed ? h(Button, { onClick: function () { setApproval(p, false); } }, "Turn off")
                                    : h(Button, { onClick: function () { pending[1](p); } }, changed ? "Allow again" : "Allow"),
                                h("span", { style: { width: 8, display: "inline-block" } }),
                                h(Button, { onClick: function () { remove(p); } }, "Remove")) });
                    }) : h(Row, { title: "No community plugins installed", description: "Browse the marketplace, or install a .js plugin file you trust." , control: null }),
                    h(Row, { title: "Install from a file", description: msg[0] || "Adds a plugin file to " + ((native && native.paths && native.paths.userPlugins) || "your iDiscord folder") + ".",
                        control: h(Button, { onClick: function () {
                            pickFile(".js,text/javascript", function (source, name) {
                                try { native.installPlugin(name, source); msg[1]("Installed " + name + ". Allow it in the list above to turn it on."); tick[1](); }
                                catch (e) { msg[1]((e && e.message) || "Couldn't install that file."); }
                            });
                        } }, "Choose file") })),
                pending[0] ? h("div", { className: "idc-group", style: { marginTop: 10, padding: 14 } },
                    h("div", { className: "idc-row-title" }, "Allow " + pending[0].name + "?"),
                    h("div", { className: "idc-row-desc", style: { margin: "6px 0 12px" } },
                        "It asks for: " + permList(pending[0].permissions) + " " +
                        (pending[0].permissions || []).map(function (k) { return PERMISSIONS[k] ? PERMISSIONS[k].desc : ""; }).join(" ") +
                        " Like all plugins, it runs inside Discord with your account, so only allow it if you trust where it came from."),
                    h("div", { style: { display: "flex", gap: 8 } },
                        h(Button, { onClick: function () { setApproval(pending[0], true); pending[1](null); } }, "Allow"),
                        h(Button, { onClick: function () { pending[1](null); } }, "Cancel"))) : null,

                h(Heading, null, "Marketplace"),
                market[0] ? h(Group, null,
                    market[0].plugins.concat(market[0].themes).length ? market[0].plugins.map(function (it) {
                        return h(Row, { key: "p" + it.file, title: it.name + " (plugin)", description: (it.author ? "By " + it.author + ". " : "") + (it.description || "") + " Access: " + permList(it.permissions),
                            control: h(Button, { onClick: function () { installFromMarket(it, "plugin"); } }, installed.some(function (p) { return p.file === it.file; }) ? "Reinstall" : "Install") });
                    }).concat(market[0].themes.map(function (it) {
                        return h(Row, { key: "t" + it.file, title: it.name + " (theme)", description: (it.author ? "By " + it.author + ". " : "") + (it.description || ""),
                            control: h(Button, { onClick: function () { installFromMarket(it, "theme"); } }, "Install") });
                    })) : h(Row, { title: "Nothing here yet", description: "Be the first: see PLUGINS.md in the iDiscord repository.", control: null }))
                    : h(Group, null, h(Row, { title: "Browse community plugins and themes", description: marketMsg[0] || "Every file is checked against the marketplace's checksum before it's installed.",
                        control: h(Button, { onClick: loadMarket }, "Browse") })),
                market[0] && marketMsg[0] ? h(Note, null, marketMsg[0]) : null
            );
        }

        // Appearance icon: a circle, half filled.
        function AppearanceIcon(props) {
            var size = (props && props.width) || 20;
            return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
                h("circle", { cx: 12, cy: 12, r: 8.25, stroke: "currentColor", strokeWidth: 1.8 }),
                h("path", { d: "M12 3.75a8.25 8.25 0 0 1 0 16.5z", fill: "currentColor" }));
        }

        // About icon: an "i" in a circle.
        function AboutIcon(props) {
            var size = (props && props.width) || 20;
            return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": true },
                h("circle", { cx: 12, cy: 12, r: 8.25, stroke: "currentColor", strokeWidth: 1.8 }),
                h("rect", { x: 11, y: 10.5, width: 2, height: 6, rx: 1, fill: "currentColor" }),
                h("circle", { cx: 12, cy: 7.75, r: 1.15, fill: "currentColor" }));
        }

        var safe = getUI().safe;

        pagesCache = {
            GeneralPage: safe("GeneralPage", GeneralPage),
            PluginsPage: safe("PluginsPage", PluginsPage),
            PluginModal: PluginModal,
            AppearancePage: safe("AppearancePage", AppearancePage),
            PerformancePage: safe("PerformancePage", PerformancePage),
            PerformanceIcon: safe("PerformanceIcon", PerformanceIcon, true),
            AboutPage: safe("AboutPage", AboutPage),
            Icon: safe("Icon", Icon, true),
            PluginsIcon: safe("PluginsIcon", PluginsIcon, true),
            AppearanceIcon: safe("AppearanceIcon", AppearanceIcon, true),
            AboutIcon: safe("AboutIcon", AboutIcon, true)
        };
        return pagesCache;
    }

    // ---------------------------------------------------------------------------------------
    // The settings sidebar section
    // ---------------------------------------------------------------------------------------
    function buildEntry(o) {
        var panel = {
            key: o.key + "_panel",
            type: LayoutTypes.PANEL,
            useTitle: function () { return o.panelTitle || o.title; },
            buildLayout: function () {
                return [{
                    type: LayoutTypes.CATEGORY,
                    key: o.key + "_category",
                    buildLayout: function () {
                        return [{
                            type: LayoutTypes.CUSTOM,
                            key: o.key + "_custom",
                            Component: o.Component,
                            useSearchTerms: function () { return [o.title]; }
                        }];
                    }
                }];
            }
        };
        return {
            key: o.key,
            type: LayoutTypes.SIDEBAR_ITEM,
            useTitle: function () { return o.title; },
            icon: function () { return getReact().createElement(o.Icon, { width: 20, height: 20 }); },
            buildLayout: function () { return [panel]; }
        };
    }

    // Called by the patched Discord module INSTEAD of `original.buildLayout()`.
    // Must always return a layout, no matter what goes wrong here.
    function buildLayout(original) {
        var layout = original.buildLayout();
        try {
            state.layoutCalls++;
            diag("called", "buildLayout hook is being called by Discord");
            if (!original || original.key !== "$Root" || !Array.isArray(layout)) {
                diag("other:" + String(original && original.key), "buildLayout call on a non-root builder, key=" + String(original && original.key) + ", isArray=" + Array.isArray(layout));
                return layout;
            }
            diag("root", "root layout top-level keys = " + JSON.stringify(layout.map(function (x) { return x && x.key; })));
            if (!store.all().enabled) { diag("disabled", "mod is switched off in settings"); return layout; }
            if (layout.some(function (s) { return s && s.key === SECTION_KEY; })) return layout;

            resolveLayoutTypes();
            diag("types", "layout types = " + JSON.stringify(LayoutTypes) + ", foundLive=" + layoutTypesResolved);
            var pages = makePages();
            if (!pages) {
                diag("noReact", "React NOT found. webpack instances seen=" + instances.length + ", with module cache=" + instances.filter(function (i) { return i.c; }).length);
                return layout;
            }
            diag("react", "React found, building section");

            var entries = [
                buildEntry({ key: "idiscord_main", title: NAME, panelTitle: NAME + " Settings", Component: pages.GeneralPage, Icon: pages.Icon }),
                buildEntry({ key: "idiscord_plugins", title: "Plugins", panelTitle: "Plugins", Component: pages.PluginsPage, Icon: pages.PluginsIcon }),
                buildEntry({ key: "idiscord_appearance", title: "Appearance", panelTitle: "Appearance", Component: pages.AppearancePage, Icon: pages.AppearanceIcon }),
                buildEntry({ key: "idiscord_performance", title: "Performance", panelTitle: "Performance", Component: pages.PerformancePage, Icon: pages.PerformanceIcon }),
                buildEntry({ key: "idiscord_about", title: "About", panelTitle: "About " + NAME, Component: pages.AboutPage, Icon: pages.AboutIcon })
            ];

            var section = {
                key: SECTION_KEY,
                type: LayoutTypes.SECTION,
                useTitle: function () { return NAME + " Settings"; },
                buildLayout: function () { return entries; }
            };

            // Same spot Vencord uses by default: just above the Nitro/billing section.
            var idx = layout.findIndex(function (s) { return s && typeof s.key === "string" && s.key === "billing_section"; });
            var foundBilling = idx !== -1;
            if (!foundBilling) idx = 2;
            layout.splice(idx, 0, section);
            diag("inserted", "section inserted at index " + idx + " (billing_section " + (foundBilling ? "found" : "not found") + ")");
        } catch (e) {
            fail("buildLayout", e);
        }
        return layout;
    }

    // ---------------------------------------------------------------------------------------
    // Patching Discord's webpack modules
    // ---------------------------------------------------------------------------------------
    // A patch = { find, replacement: [{ match, replace }] }, same shape Vencord uses:
    //   find         plain string (fast indexOf) or RegExp that picks the module
    //   match        RegExp run on the module's source; replace is a string ($1 etc.) or function
    // Shorthands, expanded once when the patch is added:
    //   \i                 any minified identifier
    //   #{intl::KEY}       Discord's hashed translation key for KEY
    //   $self              this plugin's object        $api   window.iDiscord.api

    // xxHash64 (seed 0) over UTF-8. Discord names translation strings by this hash of their key.
    var XXH = (function () {
        if (typeof BigInt !== "function") return null;
        var P1 = BigInt("0x9E3779B185EBCA87"), P2 = BigInt("0xC2B2AE3D27D4EB4F"), P3 = BigInt("0x165667B19E3779F9"),
            P4 = BigInt("0x85EBCA77C2B2AE63"), P5 = BigInt("0x27D4EB2F165667C5"), M = BigInt("0xFFFFFFFFFFFFFFFF");
        var N0 = BigInt(0), N8 = BigInt(8);
        function rotl(x, r) { return ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M; }
        function round(acc, lane) { return (rotl((acc + lane * P2) & M, 31) * P1) & M; }
        function merge(acc, val) { return ((((acc ^ round(N0, val)) * P1) & M) + P4) & M; }
        return function (str) {
            var b = new TextEncoder().encode(str), len = b.length, i = 0, h, k;
            function u64(at) { var v = N0; for (var q = 7; q >= 0; q--) v = (v << N8) | BigInt(b[at + q]); return v; }
            function u32(at) { return BigInt(((b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) >>> 0) + b[at + 3] * 16777216); }
            if (len >= 32) {
                var v1 = (P1 + P2) & M, v2 = P2, v3 = N0, v4 = (N0 - P1) & M;
                for (; i + 32 <= len; i += 32) { v1 = round(v1, u64(i)); v2 = round(v2, u64(i + 8)); v3 = round(v3, u64(i + 16)); v4 = round(v4, u64(i + 24)); }
                h = (rotl(v1, 1) + rotl(v2, 7) + rotl(v3, 12) + rotl(v4, 18)) & M;
                h = merge(h, v1); h = merge(h, v2); h = merge(h, v3); h = merge(h, v4);
            } else h = P5;
            h = (h + BigInt(len)) & M;
            for (; i + 8 <= len; i += 8) h = (((rotl(h ^ round(N0, u64(i)), 27) * P1) & M) + P4) & M;
            if (i + 4 <= len) { h = (((rotl(h ^ ((u32(i) * P1) & M), 23) * P2) & M) + P3) & M; i += 4; }
            for (; i < len; i++) h = (rotl(h ^ ((BigInt(b[i]) * P5) & M), 11) * P1) & M;
            h ^= h >> BigInt(33); h = (h * P2) & M; h ^= h >> BigInt(29); h = (h * P3) & M; h ^= h >> BigInt(32);
            return h;
        };
    })();

    var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    function intlHash(key) {
        var h = XXH(key), b = [];
        for (var i = 0; i < 5; i++) b.push(Number((h >> BigInt(8 * i)) & BigInt(255))); // little-endian bytes
        return B64[b[0] >> 2] + B64[((b[0] & 3) << 4) | (b[1] >> 4)] + B64[((b[1] & 15) << 2) | (b[2] >> 6)] +
            B64[b[2] & 63] + B64[b[3] >> 2] + B64[((b[3] & 3) << 4) | (b[4] >> 4)];
    }

    function escapeRe(text) { return text.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&"); }

    // In code, a hash shows up as `.AbC123` or, when it starts with a digit or has + or /, as `["Ab+12/"]`.
    function intlInString(source) {
        return source.replace(/#\{intl::([\w$+\/]+)\}/g, function (_, key) {
            var hash = intlHash(key);
            return /^\d|[+\/]/.test(hash) ? '["' + hash + '"]' : "." + hash;
        });
    }

    function canonicalMatch(match) {
        if (typeof match === "string") return intlInString(match);
        var source = match.source.replace(/#\{intl::([\w$+\/]+)\}/g, function (_, key) {
            var hash = escapeRe(intlHash(key));
            return '(?:\\.' + hash + '|\\["' + hash + '"\\])';
        });
        source = source.replace(/(\\*)\\i/g, function (all, slashes) {
            return slashes.length % 2 === 0 ? slashes + "(?:[A-Za-z_$][\\w$]*)" : all.slice(1);
        });
        return new RegExp(source, match.flags);
    }

    function canonicalReplace(replace, owner) {
        var self = "window." + NAME + ".plugins.get(" + JSON.stringify(owner) + ")";
        var api = "window." + NAME + ".api";
        function fix(text) { return text.split("$self").join(self).split("$api").join(api); }
        if (typeof replace === "function") return function () { return fix(String(replace.apply(this, arguments))); };
        return fix(String(replace));
    }

    var patches = [];

    // owner: plugin name, or "core"/"api:*" for iDiscord's own. enabled(): checked when a module loads.
    function addPatch(owner, patch, enabled) {
        try {
            var replacements = Array.isArray(patch.replacement) ? patch.replacement : [patch.replacement];
            patches.push({
                owner: owner,
                find: typeof patch.find === "string" ? intlInString(patch.find) : canonicalMatch(patch.find),
                replacement: replacements.map(function (r) {
                    return { match: canonicalMatch(r.match), replace: canonicalReplace(r.replace, owner), label: r.label || "" };
                }),
                enabled: enabled || function () { return true; },
                found: 0,    // modules whose source contained `find`
                applied: 0,  // of those, modules where every replacement matched
                broken: 0    // modules where at least one replacement no longer matched
            });
        } catch (e) {
            fail("addPatch(" + owner + ")", e);
        }
    }

    // How a plugin's hooks are doing, for the Plugins page.
    function patchHealth(owner) {
        var own = patches.filter(function (p) { return p.owner === owner; });
        return {
            total: own.length,
            applied: own.filter(function (p) { return p.applied > 0; }).length,
            broken: own.filter(function (p) { return p.broken > 0 && p.applied === 0; }).length,
            waiting: own.filter(function (p) { return p.found === 0; }).length
        };
    }

    function findIsIn(src, find) {
        return typeof find === "string" ? src.indexOf(find) !== -1 : find.test(src);
    }

    // Webpack module factories come in three shapes after minification:
    //   function(e,t,n){...}      (normal function)
    //   (e,t,n)=>{...} or e=>{...} (arrow function)
    //   419954(e,t,n){...}        (object method shorthand; this is what broke the first version)
    // eval needs an expression, so turn each into one.
    function wrapFactorySource(src) {
        if (/^\s*(async\s+)?function\b/.test(src)) return "0," + src;
        if (/^\s*(\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>/.test(src)) return "0," + src;
        return "0,function" + src.slice(src.indexOf("("));
    }

    var seen = {};      // "owner|find|id" already counted (one module sits in several webpack tables)
    var patchedIds = {};

    function countOnce(key) {
        if (seen[key]) return false;
        seen[key] = true;
        return true;
    }

    function patchFactory(id, factory, owner) {
        if (typeof factory !== "function" || !patches.length) return factory;
        var src;
        try {
            src = Function.prototype.toString.call(factory);
        } catch (_) {
            return factory;
        }

        var code = src, touched = [], settingsModule = false;
        for (var i = 0; i < patches.length; i++) {
            var p = patches[i];
            if (!findIsIn(src, p.find)) continue;
            var enabled = false;
            try { enabled = p.enabled(); } catch (_) {}
            if (!enabled) continue;
            var key = p.owner + "|" + String(p.find) + "|" + String(id), first = countOnce(key);
            if (first) p.found++;

            var next = code, ok = true;
            for (var r = 0; r < p.replacement.length; r++) {
                var rep = p.replacement[r], before = next;
                next = next.replace(rep.match, rep.replace);
                if (next === before) {
                    ok = false;
                    if (first) {
                        log("Found the module for " + p.owner + " (" + String(id) + ") but its code no longer matches the patch" +
                            (rep.label ? " '" + rep.label + "'" : "") + ". Discord probably changed it.");
                    }
                }
            }
            if (!ok) {
                if (first) p.broken++;
                if (p.owner === "core") state.patchFailed = true;
                continue; // all-or-nothing per patch: a half-applied patch can break Discord's code
            }
            code = next;
            touched.push(p);
            if (p.owner === "core") settingsModule = true;
        }
        if (!touched.length) return factory;

        try {
            var patched = (0, eval)(wrapFactorySource(code) + "\n//# sourceURL=" + NAME + "-module-" + String(id));
            if (typeof patched !== "function") return factory;
            touched.forEach(function (p) {
                if (countOnce("applied|" + p.owner + "|" + String(p.find) + "|" + String(id))) {
                    p.applied++;
                    if (p.owner !== "core") log("Patched module " + String(id) + " for " + p.owner);
                }
            });
            if (settingsModule) {
                // Run-time owner check: whichever instance actually runs the settings module owns settings.
                // (The same factory can sit in several instances' tables; only the one that requires it matters.)
                var patchedRun = patched;
                patched = function (module, exports, req) {
                    if (req && req.c && settingsOwner !== req) {
                        settingsOwner = req;
                        log("settings module " + String(id) + " is run by webpack instance #" + (instances.indexOf(req) + 1) + " of " + instances.length);
                    }
                    return patchedRun.apply(this, arguments);
                };
                if (owner && !settingsOwner) settingsOwner = owner;
                if (!patchedIds[id]) {
                    patchedIds[id] = true;
                    state.patchedModules++;
                    log("Patched settings module " + String(id));
                }
            }
            return patched;
        } catch (e) {
            fail("patchFactory(" + String(id) + ", " + touched.map(function (p) { return p.owner; }).join("+") + ")", e);
            return factory;
        }
    }

    // iDiscord's own settings section.
    addPatch("core", {
        find: ".buildLayout().map",
        replacement: { match: /(\i)\.buildLayout\(\)(?=\.map)/, replace: "window." + NAME + ".buildLayout($1)", label: "settings sidebar" }
    });
    registerApiPatches();

    function hookModules(wreqFn, modules) {
        // 1) factories that already exist
        var ids = Object.keys(modules);
        for (var i = 0; i < ids.length; i++) {
            var original = modules[ids[i]];
            var patched = patchFactory(ids[i], original, wreqFn);
            if (patched !== original) modules[ids[i]] = patched;
        }
        // 2) factories webpack adds later (lazy-loaded chunks)
        return new Proxy(modules, {
            set: function (target, prop, value) {
                target[prop] = patchFactory(prop, value, wreqFn);
                return true;
            }
        });
    }

    function installHook() {
        try {
            Object.defineProperty(Function.prototype, "m", {
                configurable: true,
                enumerable: false,
                set: function (modules) {
                    var self = this;
                    var value = modules;
                    try {
                        // Only webpack's own require function looks like this.
                        var looksLikeWebpack =
                            modules && typeof modules === "object" && /exports\s*:\s*\{\s*\}/.test(String(self));
                        if (looksLikeWebpack) {
                            if (instances.indexOf(self) === -1 && instances.length < 20) instances.push(self);
                            value = hookModules(self, modules);
                        }
                    } catch (e) {
                        fail("m setter", e);
                    }
                    Object.defineProperty(self, "m", { value: value, writable: true, configurable: true, enumerable: true });
                }
            });
            state.hookInstalled = true;
            log("webpack hook installed");
        } catch (e) {
            fail("installHook", e);
        }
    }

    // Public handle (also what the patched Discord code calls into).
    window[NAME] = {
        buildLayout: buildLayout, state: state, store: store,
        applyAppearance: applyAppearance, reloadThemes: reloadThemes,
        perfLevel: perfLevel,
        _lensMaps: lensMaps,
        _notchPreview: notchPreview,
        _guildModel: function () { return guildModel(); },
        _notch: function () { return notch; },
        _startup: { show: function () { showStartup(); }, hide: function () { hideStartup(); } },
        _markReady: function (why) { markReady(why || "test"); },
        _liquid: function () { return liquid; },
        definePlugin: definePlugin,
        _beginCommunity: beginCommunity,
        _endCommunity: endCommunity,
        permissions: PERMISSIONS,
        defineCssPlugin: defineCssPlugin,
        defineSendPlugin: defineSendPlugin,
        defineLinkPlugin: defineLinkPlugin,
        defineTextCommand: defineTextCommand,
        outsideCode: outsideCode,
        toast: toast,
        setStyle: setStyle,
        plugins: { get: function (name) { return plugins[name]; }, list: function () { return pluginOrder.slice(); }, isEnabled: isPluginEnabled, setEnabled: setPluginEnabled, health: pluginHealth },
        api: api,
        diagnostics: writeDiagnostics,
        _patches: patches, _intlHash: intlHash, _findStore: findStore, _makePages: makePages,
        _instances: instances, _patchFactory: patchFactory, _wrapFactorySource: wrapFactorySource
    };

    installHook();
    installNetwork();
    onDomReady(function () {
        try { showStartup(); } catch (e) { fail("startup", e); }
        try { smoothStartup(); } catch (e) { fail("smoothStartup", e); }
        try { watchReady(); } catch (e) { fail("watchReady", e); }
        setStyle("core", coreCss);
        applyAppearance();
    });
})();
