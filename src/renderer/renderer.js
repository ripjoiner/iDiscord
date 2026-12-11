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
        dock: true,                  // macOS-style dock at the bottom instead of the server column
        dockMagnify: true,           // icons grow under the pointer
        dockAutoHide: true,          // dock waits below the bottom edge until the pointer reaches it
        fullScreen: true,            // open Discord in full screen (F11 switches)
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
    // Dock
    // ---------------------------------------------------------------------------------------
    // A macOS-style dock along the bottom of the window: Discord (Home), a separator, then your
    // servers in Discord's own order. It follows the Mac dock's behaviour:
    //  - magnification: the icon under the pointer grows and its neighbours grow less, with a
    //    smooth fall-off (the golden-ratio steps used by the well-known web recreations of the
    //    Dock), eased by a spring; the dock widens and icons grow upward from its floor
    //  - a name label above the hovered icon
    //  - a small dot under the server you're in and under servers with unread messages
    //  - a red badge with the number of mentions
    //  - the launch bounce when you open a server, and one bounce when a server mentions you,
    //    using the Dock's own bounce curve (three hops of 1, 1/2 and 1/4 the icon's height over
    //    32 frames at 30 fps)
    // The server column is hidden while the dock is on; Discord still renders it, and the dock
    // opens servers through it so Discord remembers your last channel in each.
    var DOCK = {
        base: 44,          // icon size at rest (px)
        peak: 2,           // size under the pointer, times base
        reach: 6,          // how far magnification spreads, in icon widths
        gapFrac: 0.14,     // space between icons, fraction of base
        pad: 6,            // dock padding
        floor: 10,         // padding under icons (where the dots sit)
        margin: 8          // space between the dock and the window edge
    };
    // Mac Dock bounce: offsets in 1/128ths of the icon height, 32 frames over 32/30 s.
    var DOCK_BOUNCE = [0, 32, 60, 83, 100, 114, 124, 128, 128, 124, 114, 100, 83, 60, 32,
        0, 24, 42, 54, 62, 64, 62, 54, 42, 24, 0, 18, 28, 32, 28, 18, 0];
    var DOCK_BOUNCE_MS = 32000 / 30;

    // Size for an icon whose centre is `dist` px from the pointer (null = pointer away).
    function dockTargetSize(dist, base, peak, reach) {
        if (dist === null || dist === undefined || !isFinite(dist)) return base;
        var d = Math.abs(dist) / base, r = reach;
        // breakpoints (in icon widths) and how much of the growth each gets
        var xs = [0, r * 0.5, r * 0.8, r], ys = [1, 0.382, 0.0618, 0];
        if (d >= r) return base;
        for (var i = 1; i < xs.length; i++) {
            if (d <= xs[i]) {
                var t = (d - xs[i - 1]) / (xs[i] - xs[i - 1]);
                var f = ys[i - 1] + (ys[i] - ys[i - 1]) * t;
                return base + (base * peak - base) * f;
            }
        }
        return base;
    }

    // What the dock shows, from Discord's stores: servers in Discord's order, with server folders
    // as stacks (one icon that opens into a grid, like a folder in the Mac dock).
    function dockModel() {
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
            return { type: "guild", id: String(id), name: g.name || "Server", icon: dockIconURL(g), selected: String(id) === String(current), unread: unread, mentions: mentions };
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
    function dockIconURL(g) {
        try {
            if (typeof g.getIconURL === "function") {
                var u = g.getIconURL(128, false);
                if (typeof u === "string" && /^(https?|data|blob):/.test(u)) return u;
            }
        } catch (_) {}
        return g.icon ? "https://cdn.discordapp.com/icons/" + g.id + "/" + g.icon + ".webp?size=128" : null;
    }
    function dockInitials(name) {
        return String(name).split(/\s+/).filter(Boolean).slice(0, 3).map(function (w) { return w[0]; }).join("").toUpperCase() || "?";
    }

    var dock = { on: false, base: DOCK.base, root: null, bar: null, label: null, items: new Map(), home: null, sep: null,
        mouseX: null, raf: 0, lastMentions: {}, selected: undefined, watch: null, unsub: [], style: null, hovered: null };

    var DOCK_CSS = [
        'html[data-idiscord-dock="on"] :is([class^="guilds_"],[class*=" guilds_"]){display:none!important}',
        // No strip of its own: like the Mac dock, it floats over the bottom of the chat pane, and the
        // pane makes room underneath with its own (themed) background, so it blends with any theme.
        'html[data-idiscord-dock="on"] [data-idiscord-dock-host]{position:relative}',
        // Nothing is reserved, so no strip of a different colour can appear: lists simply scroll under
        // the dock, and only message boxes move up so the dock never covers what you type.
        'html[data-idiscord-dock="on"]:not([data-idiscord-dock-auto]) [data-idiscord-dock-page] :is(form[class^="form_"],form[class*=" form_"]){padding-bottom:calc(var(--idiscord-dock-space,76px) - 8px)!important}',
        'html[data-idiscord-dock="on"]:not([data-idiscord-dock-auto]) [data-idiscord-dock-pad]{padding-bottom:var(--idiscord-dock-space,76px)!important;box-sizing:border-box}',
        '#idiscord-dock{position:absolute;left:0;width:100%;bottom:var(--idiscord-dock-margin,8px);display:flex;justify-content:center;pointer-events:none;z-index:50}',
        // Auto-hide: the dock rests below the bottom edge and slides up when the pointer reaches it.
        'html[data-idiscord-dock-auto] #idiscord-dock{transform:translateY(calc(100% + 40px));transition:transform .32s cubic-bezier(.32,.72,0,1)}',
        'html[data-idiscord-dock-auto] #idiscord-dock[data-shown]{transform:none;transition-duration:.26s}',
        'html[data-idiscord-dock-auto] #idiscord-dock:not([data-shown]) #idiscord-dock-bar{pointer-events:none}',
        '#idiscord-dock-bar{pointer-events:auto;display:flex;align-items:flex-end;height:var(--idiscord-dock-h,60px);box-sizing:border-box;padding:0 var(--idiscord-dock-pad,6px) var(--idiscord-dock-floor,10px);gap:var(--idiscord-dock-gap,6px);border-radius:22px;',
        'background:var(--idiscord-dock-tint,rgba(38,38,46,.32));-webkit-backdrop-filter:blur(14px) saturate(1.7);backdrop-filter:blur(14px) saturate(1.7);',
        'box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),inset 0 1px 0 rgba(255,255,255,.1),0 10px 30px rgba(0,0,0,.28)}',
        'html[data-idiscord-theme="daylight-glass"] #idiscord-dock-bar{--idiscord-dock-tint:rgba(255,255,255,.4);box-shadow:inset 0 0 0 1px rgba(255,255,255,.55),0 10px 30px rgba(0,0,0,.14)}',
        '.idiscord-dock-item{position:relative;flex:none;cursor:pointer;margin-bottom:0}',
        '.idiscord-dock-icon{position:absolute;left:0;right:0;bottom:0;height:100%;border-radius:22.5%;overflow:hidden;will-change:transform;container-type:size}',
        '.idiscord-dock-icon img{width:100%;height:100%;display:block;object-fit:cover;-webkit-user-drag:none}',
        '.idiscord-dock-tile{width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:#fff;font:600 32cqh/1 var(--font-primary,system-ui);letter-spacing:.02em;background:linear-gradient(180deg,#5b5d68,#3d3f48)}',
        '.idiscord-dock-home{background:linear-gradient(180deg,#6f7bff,#5865f2);color:#fff;display:flex;align-items:center;justify-content:center}',
        '.idiscord-dock-home svg{width:58%;height:58%}',
        '.idiscord-dock-dot{position:absolute;left:50%;bottom:calc(var(--idiscord-dock-floor,10px) * -1 + 3px);width:4px;height:4px;margin-left:-2px;border-radius:50%;background:var(--idiscord-dock-dotc,rgba(255,255,255,.78));opacity:0;transition:opacity .2s}',
        'html[data-idiscord-theme="daylight-glass"] .idiscord-dock-dot{--idiscord-dock-dotc:rgba(0,0,0,.62)}',
        '.idiscord-dock-item[data-open="1"] .idiscord-dock-dot{opacity:1}',
        '.idiscord-dock-badge{position:absolute;top:-4px;right:-5px;min-width:18px;height:18px;padding:0 5px;box-sizing:border-box;border-radius:9px;background:#ff3b30;color:#fff;font:600 11px/18px var(--font-primary,system-ui);text-align:center;box-shadow:0 1px 2px rgba(0,0,0,.3);display:none}',
        '.idiscord-dock-item[data-mentions] .idiscord-dock-badge{display:block}',
        '.idiscord-dock-sep{flex:none;align-self:center;width:1px;height:calc(var(--idiscord-dock-base,44px) * .78);margin:0 3px calc(var(--idiscord-dock-floor,10px) * -1 + var(--idiscord-dock-floor,10px) / 2 + 2px);background:rgba(255,255,255,.28)}',
        'html[data-idiscord-theme="daylight-glass"] .idiscord-dock-sep{background:rgba(0,0,0,.18)}',
        '#idiscord-dock-label{position:absolute;bottom:0;left:0;padding:4px 10px;border-radius:7px;white-space:nowrap;pointer-events:none;color:#fff;font:500 13px/16px var(--font-primary,system-ui);',
        'background:rgba(28,28,32,.78);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);box-shadow:inset 0 0 0 1px rgba(255,255,255,.12),0 4px 14px rgba(0,0,0,.25);opacity:0;transition:opacity .08s;max-width:260px;overflow:hidden;text-overflow:ellipsis}',
        '.idiscord-dock-stackicon{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:6%;padding:12%;box-sizing:border-box;background:color-mix(in srgb,var(--idiscord-stack-tint,#8e8e99) 34%,rgba(120,120,135,.35))}',
        '.idiscord-dock-stackcell{border-radius:24%;overflow:hidden;min-width:0;min-height:0;container-type:size}',
        '.idiscord-dock-stackcell img{width:100%;height:100%;display:block;object-fit:cover}',
        '#idiscord-dock-stack{position:absolute;padding:14px 14px 10px;border-radius:20px;color:#fff;pointer-events:auto;opacity:0;transform:scale(.92) translateY(8px);transition:opacity .16s ease,transform .22s cubic-bezier(.2,.9,.3,1.15);',
        'background:rgba(34,34,40,.62);-webkit-backdrop-filter:blur(18px) saturate(1.7);backdrop-filter:blur(18px) saturate(1.7);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),0 16px 40px rgba(0,0,0,.35);max-height:60vh;overflow:auto}',
        '#idiscord-dock-stack[data-shown]{opacity:1;transform:none}',
        '.idiscord-dock-stack-title{font:600 13px/18px var(--font-primary,system-ui);text-align:center;margin:0 0 10px;opacity:.9}',
        '.idiscord-dock-stack-grid{display:grid;gap:10px 6px}',
        '.idiscord-dock-stack-item{display:flex;flex-direction:column;align-items:center;gap:6px;cursor:pointer;border-radius:10px;padding:6px 2px;position:relative}',
        '.idiscord-dock-stack-item:hover,.idiscord-dock-stack-item:focus-visible{background:rgba(255,255,255,.1);outline:none}',
        '.idiscord-dock-stack-icon{position:relative;width:48px;height:48px;border-radius:22.5%;container-type:size}',
        '.idiscord-dock-stack-icon>img,.idiscord-dock-stack-icon>.idiscord-dock-tile{width:100%;height:100%;border-radius:22.5%;overflow:hidden;display:flex}',
        '.idiscord-dock-stack-icon>img{object-fit:cover}',
        '.idiscord-dock-stack-name{font:500 11px/14px var(--font-primary,system-ui);max-width:72px;text-align:center;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}',
        '.idiscord-dock-stack-item[data-open="1"] .idiscord-dock-stack-name::after{content:"";display:block;width:4px;height:4px;border-radius:50%;margin:3px auto 0;background:rgba(255,255,255,.78)}',
        'html[data-idiscord-theme="daylight-glass"] #idiscord-dock-stack{background:rgba(250,250,252,.7);color:#111;box-shadow:inset 0 0 0 1px rgba(255,255,255,.6),0 16px 40px rgba(0,0,0,.16)}',
        'html[data-idiscord-theme="daylight-glass"] #idiscord-dock-label{background:rgba(250,250,252,.82);color:#111;box-shadow:inset 0 0 0 1px rgba(0,0,0,.08),0 4px 14px rgba(0,0,0,.12)}'
    ].join("\n");

    function dockEl(tag, cls) { var n = document.createElement(tag); if (cls) n.className = cls; return n; }

    function dockMakeItem(key, kind) {
        var item = dockEl("div", "idiscord-dock-item");
        item.setAttribute("data-key", key);
        item.setAttribute("role", "button");
        item.tabIndex = 0;
        var icon = dockEl("div", "idiscord-dock-icon" + (kind === "home" ? " idiscord-dock-home" : ""));
        var dot = dockEl("div", "idiscord-dock-dot");
        var badge = dockEl("div", "idiscord-dock-badge");
        item.appendChild(icon); item.appendChild(badge); item.appendChild(dot);
        var rec = { key: key, el: item, icon: icon, badge: badge, size: dock.base, last: dock.base, target: dock.base, name: "", src: undefined, kind: kind };
        item.style.width = item.style.height = dock.base + "px";
        item.addEventListener("click", function () { dockOpen(rec); });
        item.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); dockOpen(rec); } });
        return rec;
    }

    // The Discord logo from Discord's own Home button, so it matches the client exactly.
    function dockHomeGlyph(rec) {
        if (rec.realGlyph) return;
        var src = document.querySelector('[data-list-item-id="guildsnav___home"] svg') ||
            document.querySelector(':is(nav[class^="guilds_"],nav[class*=" guilds_"]) [aria-label="Direct Messages"] svg') ||
            document.querySelector(':is(nav[class^="guilds_"],nav[class*=" guilds_"]) [class*="childWrapper_"] svg');
        if (src) {
            rec.icon.textContent = "";
            rec.icon.appendChild(src.cloneNode(true));
            rec.realGlyph = true;
            return;
        }
        if (rec.icon.firstChild) return;
        var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.innerHTML = '<path fill="currentColor" d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v9a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.4c-.5.4-1.3 0-1.3-.6V17A2.5 2.5 0 0 1 4 14.5z"/>';
        rec.icon.appendChild(svg);
    }
    function dockRender() {
        if (!dock.on || !dock.bar) return;
        var m = dockModel();
        var home = dock.home;
        home.name = "Direct Messages";
        home.el.setAttribute("aria-label", home.name);
        home.el.setAttribute("data-open", m.home ? "1" : "0");
        dockHomeGlyph(home);
        var seen = {};
        var order = [home.el, dock.sep];
        var newSelected = null;
        m.items.forEach(function (it) {
            seen[it.id] = 1;
            var rec = dock.items.get(it.id);
            if (!rec) { rec = dockMakeItem(it.id, it.type); if (it.type === "guild") rec.guildId = it.id; dock.items.set(it.id, rec); }
            if (rec.name !== it.name) { rec.name = it.name; rec.el.setAttribute("aria-label", it.name); }
            if (it.type === "folder") {
                var sig = it.guilds.slice(0, 4).map(function (x) { return x.icon || x.name; }).join("|") + "#" + (it.color || "");
                if (rec.src !== sig) { rec.src = sig; dockStackIcon(rec.icon, it); }
                rec.folder = it;
            } else if (rec.src !== it.icon) {
                rec.src = it.icon;
                rec.icon.textContent = "";
                if (it.icon) {
                    var img = dockEl("img"); img.alt = ""; img.draggable = false; img.decoding = "async"; img.src = it.icon;
                    rec.icon.appendChild(img);
                } else {
                    var tile = dockEl("div", "idiscord-dock-tile"); tile.textContent = dockInitials(it.name);
                    rec.icon.appendChild(tile);
                }
            }
            rec.el.setAttribute("data-open", it.selected || it.unread ? "1" : "0");
            if (it.mentions > 0) { rec.el.setAttribute("data-mentions", it.mentions); rec.badge.textContent = it.mentions > 99 ? "99+" : String(it.mentions); }
            else rec.el.removeAttribute("data-mentions");
            // A new mention on a server you're not in: one bounce, like an app asking for attention.
            var before = dock.lastMentions[it.id] || 0;
            if (it.mentions > before && !it.selected && dock.rendered) {
                if (dockAuto() && dock.root && !dock.root.hasAttribute("data-shown")) dockShow(2600);
                dockBounce(rec);
            }
            dock.lastMentions[it.id] = it.mentions;
            if (it.selected) newSelected = it.type === "folder" ? it.guilds.filter(function (x) { return x.selected; })[0].id : it.id;
            order.push(rec.el);
        });
        dock.items.forEach(function (rec, id) { if (!seen[id]) { rec.el.remove(); dock.items.delete(id); delete dock.lastMentions[id]; } });
        dock.sep.style.display = m.items.length ? "" : "none";
        // Re-order only when it changed (moving nodes restarts their images).
        var kids = dock.bar.children, same = kids.length === order.length;
        for (var i = 0; same && i < order.length; i++) if (kids[i] !== order[i]) same = false;
        if (!same) order.forEach(function (n) { dock.bar.appendChild(n); });
        if (dock.stack && dock.stack.rec && dock.items.get(dock.stack.rec.key)) dockStackFill(dock.stack.rec.folder);
        dockFit(m.items.length + 1);
        dock.selected = m.home ? "home" : newSelected;
        dock.rendered = true;
    }

    function dockBounce(rec) {
        if (store.all().reduceMotion || !rec.icon.animate) return;
        if (rec.bouncing) return;
        rec.bouncing = true;
        var h = dock.base;
        var frames = DOCK_BOUNCE.map(function (f) { return { transform: "translateY(" + (-(f / 128) * h).toFixed(2) + "px)" }; });
        var a = rec.icon.animate(frames, { duration: DOCK_BOUNCE_MS, easing: "linear" });
        a.onfinish = a.oncancel = function () { rec.bouncing = false; };
    }

    // Opens a server the way Discord's own column does, so it returns you to your last channel.
    function dockOpen(rec) {
        if (rec.kind === "folder") { dockStackToggle(rec); return; }
        dockStackClose();
        dockGo(rec, rec.kind === "home" ? "home" : rec.guildId);
    }
    function dockGo(rec, target) {
        if (dock.selected !== target) dockBounce(rec);
        var nav = document.querySelector('[data-list-item-id="guildsnav___' + target + '"]');
        if (nav) { nav.click(); return; }
        var path = "/channels/@me";
        if (target !== "home") {
            path = "/channels/" + target;
            try {
                var sc = findStore("SelectedChannelStore");
                var last = sc && sc.getLastSelectedChannelId ? sc.getLastSelectedChannelId(target) : null;
                if (last) path += "/" + last;
            } catch (_) {}
        }
        var go = dockRouter();
        if (go) { try { go(path); return; } catch (e) { fail("dockNavigate", e); } }
        try { history.pushState(null, "", path); window.dispatchEvent(new PopStateEvent("popstate")); } catch (_) {}
    }
    // ---- stacks (server folders)
    function dockStackIcon(box, folder) {
        box.textContent = "";
        box.classList.add("idiscord-dock-stackicon");
        if (folder.color) box.style.setProperty("--idiscord-stack-tint", "#" + ("000000" + Number(folder.color).toString(16)).slice(-6));
        folder.guilds.slice(0, 4).forEach(function (g) {
            var cell = dockEl("div", "idiscord-dock-stackcell");
            if (g.icon) { var img = dockEl("img"); img.alt = ""; img.draggable = false; img.src = g.icon; cell.appendChild(img); }
            else { var t = dockEl("div", "idiscord-dock-tile"); t.textContent = dockInitials(g.name); cell.appendChild(t); }
            box.appendChild(cell);
        });
    }
    function dockStackToggle(rec) {
        if (dock.stack && dock.stack.rec === rec) { dockStackClose(); return; }
        dockStackClose();
        var panel = dockEl("div"); panel.id = "idiscord-dock-stack";
        panel.setAttribute("role", "menu"); panel.setAttribute("aria-label", rec.name);
        var title = dockEl("div", "idiscord-dock-stack-title");
        var grid = dockEl("div", "idiscord-dock-stack-grid");
        panel.appendChild(title); panel.appendChild(grid);
        dock.root.appendChild(panel);
        dock.stack = { rec: rec, panel: panel, title: title, grid: grid };
        dockStackFill(rec.folder);
        dockStackPlace();
        requestAnimationFrame(function () { panel.setAttribute("data-shown", "1"); });
        dock.stack.away = function (e) { if (!panel.contains(e.target) && !rec.el.contains(e.target)) dockStackClose(); };
        dock.stack.key = function (e) { if (e.key === "Escape") dockStackClose(); };
        document.addEventListener("mousedown", dock.stack.away, true);
        document.addEventListener("keydown", dock.stack.key, true);
        dock.mouseX = null; dockKick();
    }
    function dockStackFill(folder) {
        var st = dock.stack;
        if (!st || !folder) return;
        st.title.textContent = folder.name;
        st.grid.textContent = "";
        folder.guilds.forEach(function (g) {
            var cell = dockEl("div", "idiscord-dock-stack-item");
            cell.setAttribute("role", "menuitem"); cell.tabIndex = 0;
            var ic = dockEl("div", "idiscord-dock-stack-icon");
            if (g.icon) { var img = dockEl("img"); img.alt = ""; img.draggable = false; img.src = g.icon; ic.appendChild(img); }
            else { var t = dockEl("div", "idiscord-dock-tile"); t.textContent = dockInitials(g.name); ic.appendChild(t); }
            if (g.mentions > 0) { var b = dockEl("div", "idiscord-dock-badge"); b.style.display = "block"; b.textContent = g.mentions > 99 ? "99+" : String(g.mentions); ic.appendChild(b); }
            var nm = dockEl("div", "idiscord-dock-stack-name"); nm.textContent = g.name;
            if (g.selected || g.unread) cell.setAttribute("data-open", "1");
            cell.appendChild(ic); cell.appendChild(nm);
            function go() { dockStackClose(); dockGo(st.rec, g.id); }
            cell.addEventListener("click", go);
            cell.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
            st.grid.appendChild(cell);
        });
        var cols = Math.min(5, Math.max(2, Math.ceil(Math.sqrt(folder.guilds.length))));
        st.grid.style.gridTemplateColumns = "repeat(" + cols + ", 76px)";
    }
    function dockStackPlace() {
        var st = dock.stack;
        if (!st) return;
        var rootRect = dock.root.getBoundingClientRect(), r = st.rec.el.getBoundingClientRect();
        var w = st.panel.offsetWidth;
        var x = Math.max(8, Math.min(rootRect.width - w - 8, r.left + r.width / 2 - rootRect.left - w / 2));
        st.panel.style.left = x + "px";
        st.panel.style.bottom = (rootRect.bottom - r.top + 12) + "px";
        st.panel.style.transformOrigin = (r.left + r.width / 2 - rootRect.left - x) + "px 100%";
    }
    function dockStackClose() {
        var st = dock.stack;
        if (!st) return;
        dock.stack = null;
        document.removeEventListener("mousedown", st.away, true);
        document.removeEventListener("keydown", st.key, true);
        st.panel.removeAttribute("data-shown");
        setTimeout(function () { st.panel.remove(); }, 160);
    }

    var dockRouterFn;
    function dockRouter() {
        if (dockRouterFn !== undefined) return dockRouterFn;
        dockRouterFn = null;
        findExports(function (e) {
            if (!e || typeof e !== "object") return false;
            for (var k in e) {
                try {
                    var v = e[k];
                    if (typeof v === "function" && Function.prototype.toString.call(v).indexOf("transitionTo - Transitioning to") !== -1) { dockRouterFn = v; return true; }
                } catch (_) {}
            }
            return false;
        });
        return dockRouterFn;
    }

    // ---- magnification
    function dockAllItems() {
        var list = [dock.home];
        var kids = dock.bar.children;
        for (var i = 0; i < kids.length; i++) {
            var key = kids[i].getAttribute("data-key");
            if (key && key !== "home") { var r = dock.items.get(key); if (r) list.push(r); }
        }
        return list;
    }
    function dockFrame() {
        dock.raf = 0;
        if (!dock.on || !dock.bar) return;
        var all = store.all();
        var magnify = all.dockMagnify && !all.reduceMotion;
        var moving = false, hovered = null;
        var list = dockAllItems();
        var rects = [], extra = 0, i, rec, r;
        for (i = 0; i < list.length; i++) {
            rec = list[i];
            r = rects[i] = rec.el.getBoundingClientRect();
            var dist = dock.mouseX === null ? null : dock.mouseX - (r.left + r.width / 2);
            rec.target = magnify ? dockTargetSize(dist, dock.base, DOCK.base * DOCK.peak / dock.base, DOCK.reach) : dock.base;
            extra += rec.target - dock.base;
        }
        // Never grow past the window: scale the bump down if there isn't room for all of it.
        var rest = list.length * dock.base * (1 + DOCK.gapFrac) + DOCK.pad * 2 + 8;
        var room = Math.max(0, (dock.avail || window.innerWidth) - rest);
        var k = extra > room && extra > 0 ? room / extra : 1;
        var half = dock.base * DOCK.gapFrac / 2;
        for (i = 0; i < list.length; i++) {
            rec = list[i]; r = rects[i];
            rec.target = dock.base + (rec.target - dock.base) * k;
            if (dock.mouseX !== null && dock.mouseX >= r.left - half && dock.mouseX < r.right + half) hovered = rec;
            // Spring toward the target (stiffness 0.1, damping 0.38 per 60 Hz frame).
            var v = rec.size - rec.last, delta = rec.target - rec.size;
            var next = rec.size + v + (0.1 * delta - 0.38 * v);
            rec.last = rec.size;
            if (Math.abs(next - rec.target) < 0.05 && Math.abs(next - rec.size) < 0.05) { next = rec.target; rec.last = next; }
            else moving = true;
            if (next !== rec.size || rec.el.style.width === "") {
                rec.size = next;
                rec.el.style.width = rec.el.style.height = next.toFixed(2) + "px";
            }
        }
        dockLabel(hovered);
        if (moving) dock.raf = requestAnimationFrame(dockFrame);
    }
    function dockKick() { if (!dock.raf) dock.raf = requestAnimationFrame(dockFrame); }
    function dockLabel(rec) {
        var label = dock.label;
        if (!rec || !rec.name || (dock.stack && dock.stack.rec === rec)) { label.style.opacity = "0"; dock.hovered = null; return; }
        if (dock.hovered !== rec) { label.textContent = rec.name; dock.hovered = rec; }
        var rootRect = dock.root.getBoundingClientRect(), r = rec.el.getBoundingClientRect();
        var w = label.offsetWidth;
        var x = Math.max(4, Math.min(rootRect.width - w - 4, r.left + r.width / 2 - rootRect.left - w / 2));
        label.style.left = x.toFixed(1) + "px";
        label.style.bottom = (rootRect.bottom - r.top + 10).toFixed(1) + "px";
        label.style.opacity = "1";
    }

    // The dock lives in the area that holds the (hidden) server column, the channel list and the
    // chat, so it sits under them, takes its own space at the bottom, and is covered by Settings
    // and other full-window layers like the rest of the app.
    function dockHost() {
        var nav = document.querySelector('nav:is([class^="guilds_"],[class*=" guilds_"])') ||
            document.querySelector(':is([class^="guilds_"],[class*=" guilds_"])');
        if (!nav) return null;
        var el = nav.parentElement, min = window.innerWidth * 0.8;
        while (el && el !== document.body && el.clientWidth < min) el = el.parentElement;
        return el && el !== document.body ? el : null;
    }
    // The chat pane: Discord's page_ element, or failing that the widest pane in the host.
    function dockPage(host) {
        var kids = host.children, best = null, bw = 0;
        for (var i = 0; i < kids.length; i++) {
            var k = kids[i];
            if (k === dock.root) continue;
            var c = typeof k.className === "string" ? k.className : "";
            if (/(^|\s)page_/.test(c)) return k;
            if (k.offsetWidth > bw) { bw = k.offsetWidth; best = k; }
        }
        return best;
    }
    // ---- auto-hide
    function dockAuto() { return !!store.all().dockAutoHide; }
    function dockShow(ms) {
        if (!dock.root) return;
        clearTimeout(dock.hideT);
        dock.root.setAttribute("data-shown", "");
        if (ms) dock.hideT = setTimeout(dockMaybeHide, ms);
    }
    function dockMaybeHide() {
        if (!dock.root || !dockAuto()) return;
        if (dock.stack || dock.over) { dock.hideT = setTimeout(dockMaybeHide, 400); return; }
        dock.root.removeAttribute("data-shown");
        dock.mouseX = null; dockKick();
    }
    function dockAutoMove(e) {
        if (!dock.on || !dockAuto() || !dock.root) return;
        var shown = dock.root.hasAttribute("data-shown");
        var area = (dock.page || dock.host);
        var r = area ? area.getBoundingClientRect() : { left: 0, right: window.innerWidth };
        // The bottom edge of the window, under the chat: like reaching the edge of the screen on a Mac.
        if (!shown && e.clientY >= window.innerHeight - 4 && e.clientX >= r.left && e.clientX <= r.right) { dockShow(); return; }
        if (shown && !dock.over && !dock.stack) {
            clearTimeout(dock.hideT);
            dock.hideT = setTimeout(dockMaybeHide, 450);
        }
    }
    function dockAutoApply() {
        var root = document.documentElement;
        if (dock.on && dockAuto()) root.setAttribute("data-idiscord-dock-auto", "");
        else { root.removeAttribute("data-idiscord-dock-auto"); if (dock.root) dock.root.removeAttribute("data-shown"); }
    }

    function dockMount() {
        if (!dock.root) return;
        var host = dockHost();
        if (!host) return;
        if (dock.host && dock.host !== host) dock.host.removeAttribute("data-idiscord-dock-host");
        dock.host = host;
        if (!host.hasAttribute("data-idiscord-dock-host")) host.setAttribute("data-idiscord-dock-host", "");
        if (dock.root.parentNode !== host || host.lastElementChild !== dock.root) host.appendChild(dock.root);
        var page = dockPage(host);
        if (page !== dock.page) {
            if (dock.page) dock.page.removeAttribute("data-idiscord-dock-page");
        Array.prototype.forEach.call(document.querySelectorAll("[data-idiscord-dock-pad]"), function (n) { n.removeAttribute("data-idiscord-dock-pad"); });
            dock.page = page;
            if (dock.pageRO) dock.pageRO.disconnect();
            if (page && typeof ResizeObserver !== "undefined") {
                dock.pageRO = new ResizeObserver(function () { dockPlace(); });
                dock.pageRO.observe(page);
            }
        }
        if (page && !page.hasAttribute("data-idiscord-dock-page")) page.setAttribute("data-idiscord-dock-page", "");
        dockPlace();
        try { dockPadScrollers(); } catch (_) {}
    }
    // Lists that reach the bottom of the chat pane get room at their end, so their last item can be
    // scrolled above the dock.
    function dockPadScrollers() {
        if (!dock.page) return;
        var pb = dock.page.getBoundingClientRect().bottom;
        var list = dock.page.querySelectorAll(':is([class^="scroller_"],[class*=" scroller_"],[class*="Scroller_"])');
        for (var i = 0; i < list.length; i++) {
            var el = list[i];
            if (el.closest("form")) continue;
            var cs = getComputedStyle(el);
            if (!/(auto|scroll)/.test(cs.overflowY)) continue;
            var on = Math.abs(el.getBoundingClientRect().bottom - pb) <= 24;
            if (on && !el.hasAttribute("data-idiscord-dock-pad")) el.setAttribute("data-idiscord-dock-pad", "");
            else if (!on && el.hasAttribute("data-idiscord-dock-pad")) el.removeAttribute("data-idiscord-dock-pad");
        }
    }
    // Centre the dock over the chat pane, so it never covers the channel list.
    function dockPlace() {
        if (!dock.root || !dock.host) return;
        var hr = dock.host.getBoundingClientRect();
        var pr = dock.page ? dock.page.getBoundingClientRect() : hr;
        var left = Math.round(pr.left - hr.left), width = Math.round(pr.width);
        var bottom = Math.max(0, Math.round(hr.bottom - pr.bottom)) + DOCK.margin;
        if (dock.placed !== left + "/" + width + "/" + bottom) {
            dock.placed = left + "/" + width + "/" + bottom;
            dock.root.style.left = left + "px";
            dock.root.style.width = width + "px";
            dock.root.style.bottom = bottom + "px";
            if (dock.rendered) dockFit(dock.items.size + 1);
        }
    }

    // Like the Mac dock, icons shrink when there are too many to fit the window.
    function dockFit(count) {
        var area = dock.page || dock.host;
        var avail = (area && area.clientWidth ? area.clientWidth : window.innerWidth) - DOCK.margin * 2 - 24;
        var per = 1 + DOCK.gapFrac;
        dock.avail = avail;
        // Leave room for the bump magnification makes under the pointer.
        var bump = store.all().dockMagnify ? DOCK.base * (DOCK.peak - 1) * 2.2 : 0;
        var base = Math.floor((avail - bump - DOCK.pad * 2 - 8) / (count * per));
        base = Math.max(20, Math.min(DOCK.base, base));
        if (base !== dock.base) {
            dock.base = base;
            dockSizeVars();
            dock.items.forEach(function (r) { r.target = base; });
            if (dock.home) dock.home.target = base;
            dockKick();
        }
    }
    // Sizes go in our own stylesheet, not on <html style>: Discord rewrites that attribute
    // (font scaling, saturation), which would wipe them and drop the dock to the top.
    function dockSizeVars() {
        var b = dock.base, h = b + DOCK.floor + DOCK.pad;
        var css = "html{--idiscord-dock-base:" + b + "px;--idiscord-dock-h:" + h + "px;--idiscord-dock-pad:" + DOCK.pad +
            "px;--idiscord-dock-floor:" + DOCK.floor + "px;--idiscord-dock-gap:" + Math.round(b * DOCK.gapFrac) +
            "px;--idiscord-dock-margin:" + DOCK.margin + "px;--idiscord-dock-space:" + (h + DOCK.margin * 2) + "px}";
        if (!dock.vars) { dock.vars = document.createElement("style"); dock.vars.id = "idiscord-dock-vars"; }
        if (dock.vars.textContent !== css) dock.vars.textContent = css;
        if (!dock.vars.isConnected) document.head.appendChild(dock.vars);
    }

    function startDock() {
        if (dock.on || typeof document === "undefined" || !document.body) return;
        dock.on = true;
        dock.rendered = false;
        var root = document.documentElement;
        dock.base = DOCK.base;
        dockSizeVars();
        dock.style = document.createElement("style");
        dock.style.id = "idiscord-dock-style";
        dock.style.textContent = DOCK_CSS;
        document.head.appendChild(dock.style);

        dock.root = dockEl("div"); dock.root.id = "idiscord-dock";
        dock.bar = dockEl("div"); dock.bar.id = "idiscord-dock-bar";
        dock.bar.setAttribute("role", "toolbar"); dock.bar.setAttribute("aria-label", "Dock");
        dock.label = dockEl("div"); dock.label.id = "idiscord-dock-label"; dock.label.setAttribute("aria-hidden", "true");
        dock.root.appendChild(dock.bar); dock.root.appendChild(dock.label);
        dock.home = dockMakeItem("home", "home");
        dock.sep = dockEl("div", "idiscord-dock-sep");
        dock.bar.appendChild(dock.home.el); dock.bar.appendChild(dock.sep);

        dock.bar.addEventListener("mousemove", function (e) { dock.mouseX = e.clientX; dockKick(); });
        dock.bar.addEventListener("mouseleave", function () { dock.mouseX = null; dockKick(); });
        dock.root.addEventListener("mouseenter", function () { dock.over = true; clearTimeout(dock.hideT); });
        dock.root.addEventListener("mouseleave", function () { dock.over = false; if (dockAuto()) { clearTimeout(dock.hideT); dock.hideT = setTimeout(dockMaybeHide, 450); } });
        dock.onMove = function (e) { dockAutoMove(e); };
        document.addEventListener("mousemove", dock.onMove, true);
        dockAutoApply();

        root.setAttribute("data-idiscord-dock", "on");
        dockMount();
        dockRender();
        dockKick();

        // Keep it in place (Discord sometimes rebuilds its layout) and up to date.
        var pending = false;
        function soon() { if (pending) return; pending = true; setTimeout(function () { pending = false; if (dock.on) { dockMount(); dockRender(); } }, 50); }
        dock.mo = new MutationObserver(function () {
            if (!dock.on) return;
            if (!dock.host || !dock.host.isConnected || dock.root.parentNode !== dock.host) soon();
            else if (!dock.padT) dock.padT = setTimeout(function () { dock.padT = 0; try { dockPadScrollers(); } catch (_) {} }, 300);
        });
        dock.mo.observe(document.body, { childList: true, subtree: true });
        dock.watch = setInterval(function () { if (!dock.on) return; dockSizeVars(); if (!dock.style.isConnected) document.head.appendChild(dock.style); dockMount(); if (!dock.unsub.length) dockSubscribe(soon); dockRender(); }, 2000);
        dock.onResize = function () { if (dock.on) dockFit(dock.items.size + 1); };
        window.addEventListener("resize", dock.onResize);
        dockSubscribe(soon);
        log("dock on");
    }
    function dockSubscribe(cb) {
        ["SortedGuildStore", "GuildStore", "GuildReadStateStore", "SelectedGuildStore"].forEach(function (n) {
            var st = findStore(n);
            if (st && st.addChangeListener && !dock.unsub.some(function (u) { return u.store === st; })) {
                st.addChangeListener(cb);
                dock.unsub.push({ store: st, cb: cb });
            }
        });
    }
    function stopDock() {
        if (!dock.on) return;
        dock.on = false;
        clearInterval(dock.watch);
        if (dock.mo) dock.mo.disconnect();
        if (dock.onResize) window.removeEventListener("resize", dock.onResize);
        if (dock.onMove) document.removeEventListener("mousemove", dock.onMove, true);
        clearTimeout(dock.hideT);
        document.documentElement.removeAttribute("data-idiscord-dock-auto");
        if (dock.raf) cancelAnimationFrame(dock.raf);
        dock.raf = 0;
        dockStackClose();
        dock.unsub.forEach(function (u) { try { u.store.removeChangeListener(u.cb); } catch (_) {} });
        dock.unsub = [];
        if (dock.root) dock.root.remove();
        if (dock.host) dock.host.removeAttribute("data-idiscord-dock-host");
        if (dock.page) dock.page.removeAttribute("data-idiscord-dock-page");
        Array.prototype.forEach.call(document.querySelectorAll("[data-idiscord-dock-pad]"), function (n) { n.removeAttribute("data-idiscord-dock-pad"); });
        if (dock.pageRO) dock.pageRO.disconnect();
        dock.host = dock.page = dock.pageRO = null; dock.placed = null;
        if (dock.style) dock.style.remove();
        dock.root = dock.bar = dock.label = dock.home = dock.sep = dock.style = null;
        dock.items = new Map(); dock.lastMentions = {}; dock.stack = null; dock.mouseX = null; dock.hovered = null;
        document.documentElement.removeAttribute("data-idiscord-dock");
        if (dock.vars) dock.vars.remove();
        dock.vars = null;
    }
    function applyDock(s) {
        try { if (s.enabled && s.dock) { startDock(); dockAutoApply(); } else stopDock(); } catch (e) { fail("dock", e); }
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
        var want = !!store.all().fullScreen && isFullScreen();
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
            if (e.clientY <= 3 || inBar) fsPeek(true);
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
            applyDock(s);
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
            if (refraction && theme && /glass/i.test(theme.id || "")) startLiquid(); else stopLiquid();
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
    var storeCache = {};
    var storeMiss = {}; // name -> time of last failed search; a full scan is expensive, so don't repeat it every render
    function findStore(name) {
        if (storeCache[name]) return storeCache[name];
        if (storeMiss[name] && Date.now() - storeMiss[name] < 5000) return null;
        var found = findExports(function (e) {
            return typeof e === "object" && typeof e.getName === "function" &&
                typeof e.addChangeListener === "function" && e.getName() === name;
        }, true);
        if (found) storeCache[name] = found;
        else {
            storeMiss[name] = Date.now();
            diag("store:" + name, "store " + name + " not found (yet)");
        }
        return found;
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
        PlatformIndicators: "Tools", CustomBadges: "Profile", CustomProfile: "Profile", SilentTyping: "Privacy",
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
                    description: "Discord fills the whole screen when it starts, and its title bar slides down when you move the pointer to the top. Press F11 to switch at any time.",
                    control: h(Toggle, { checked: settings.fullScreen, onChange: function (v) {
                        update("fullScreen", v);
                        try { if (native && native.setFullScreen) native.setFullScreen(v); } catch (_) {}
                    } })
                })),

                h(Heading, null, "Dock"),
                h(Group, null, h(Row, {
                    title: "Dock",
                    description: "Discord and your servers sit in a dock along the bottom, like the Mac. Replaces the server column.",
                    control: h(Toggle, { checked: settings.dock, onChange: function (v) { update("dock", v); } })
                }),
                h(Row, {
                    title: "Automatically hide and show the dock",
                    description: "The dock waits below the bottom edge. Move the pointer to the bottom of the screen to bring it up.",
                    control: h(Toggle, { checked: settings.dockAutoHide, onChange: function (v) { update("dockAutoHide", v); } })
                }),
                h(Row, {
                    title: "Magnification",
                    description: "Icons grow as the pointer passes over them.",
                    control: h(Toggle, { checked: settings.dockMagnify, onChange: function (v) { update("dockMagnify", v); } })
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
        _dockTargetSize: dockTargetSize,
        _dockModel: function () { return dockModel(); },
        _dock: function () { return dock; },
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
        setStyle("core", coreCss);
        applyAppearance();
    });
})();
