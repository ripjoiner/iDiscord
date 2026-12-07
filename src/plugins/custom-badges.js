// Custom Badges: add your own badges to your profile. Local only: nothing is sent to Discord,
// so they show on this client and nobody else sees them.

(function () {
    const MAX_BADGES = 12;
    const MAX_NAME = 40;
    const ICON_SIZE = 96; // stored size in px; Discord draws badges at 22-24px, so this stays sharp on HiDPI

    iDiscord.setStyle("custom-badges", [
        ".icb{display:grid;grid-template-columns:240px 1fr;gap:24px;padding-bottom:4px}",
        ".icb-left{display:flex;flex-direction:column;min-width:0}",
        ".icb-title{font-size:18px;font-weight:700;color:var(--header-primary,#f2f3f5)}",
        ".icb-sub{margin:4px 0 14px;font-size:13px;line-height:1.4;color:var(--text-muted,#949ba4)}",
        ".icb-tiles{display:flex;flex-wrap:wrap;gap:8px;min-height:48px}",
        ".icb-tile{width:48px;height:48px;display:grid;place-items:center;border-radius:12px;cursor:pointer;border:0;padding:0;",
        "background:rgba(255,255,255,.05);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);transition:background .15s,box-shadow .15s,opacity .15s}",
        ".icb-tile:hover{background:rgba(255,255,255,.09)}",
        ".icb-tile[data-selected=true]{box-shadow:inset 0 0 0 2px var(--idc-accent,#0a84ff)}",
        ".icb-tile[data-dragging=true]{opacity:.35}",
        ".icb-tile[data-drop=true]{box-shadow:inset 0 0 0 2px rgba(255,255,255,.35)}",
        ".icb-tile img{width:26px;height:26px;object-fit:contain;pointer-events:none}",
        ".icb-tile svg{color:var(--interactive-normal,#b5bac1)}",
        ".icb-empty{font-size:13px;color:var(--text-muted,#949ba4);padding:14px 0}",
        ".icb-label{margin:18px 0 8px;font-size:12px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;color:var(--header-secondary,#b5bac1)}",
        ".icb-note{margin-top:auto;padding-top:18px;display:flex;align-items:center;gap:7px;font-size:12px;color:var(--text-muted,#949ba4)}",
        ".icb-right{min-width:0;display:flex;flex-direction:column}",
        ".icb-preview{display:flex;align-items:center;gap:14px;padding:14px;border-radius:14px;margin-bottom:16px;",
        "background:rgba(255,255,255,.035);box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}",
        ".icb-preview-icon{flex-shrink:0;width:56px;height:56px;display:grid;place-items:center;border-radius:16px;background:rgba(255,255,255,.05);color:var(--text-muted,#949ba4);font-size:28px;font-weight:600}",
        ".icb-preview-icon img{width:44px;height:44px;object-fit:contain}",
        ".icb-preview-text{min-width:0}",
        ".icb-preview-kind{font-size:12px;color:var(--text-muted,#949ba4)}",
        ".icb-preview-name{font-size:20px;font-weight:700;color:var(--header-primary,#f2f3f5);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
        ".icb-field{margin-bottom:14px}",
        ".icb-field-label{display:block;margin-bottom:6px;font-size:13px;font-weight:600;color:var(--header-secondary,#b5bac1)}",
        ".icb-row{display:flex;gap:8px}",
        ".icb-input{flex:1;min-width:0;width:100%;box-sizing:border-box;height:38px;padding:0 12px;border:0;outline:0;border-radius:10px;font:inherit;font-size:14px;",
        "color:var(--header-primary,#f2f3f5);background:rgba(0,0,0,.22);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);transition:box-shadow .15s}",
        ".icb-input::placeholder{color:var(--text-muted,#949ba4)}",
        ".icb-input:focus{box-shadow:inset 0 0 0 1px rgba(255,255,255,.07),0 0 0 2px var(--idc-accent,#0a84ff)}",
        ".icb-input[aria-invalid=true]{box-shadow:inset 0 0 0 1px var(--text-feedback-critical,#f23f43)}",
        ".icb-btn{height:38px;padding:0 14px;border:0;border-radius:10px;cursor:pointer;font:inherit;font-size:14px;font-weight:600;white-space:nowrap;",
        "color:var(--header-primary,#f2f3f5);background:rgba(255,255,255,.08);transition:background .15s,filter .15s,opacity .15s}",
        ".icb-btn:hover{background:rgba(255,255,255,.12)}",
        ".icb-btn:disabled{opacity:.5;cursor:default}",
        ".icb-btn-primary{color:#fff;background:var(--idc-accent,#0a84ff)}",
        ".icb-btn-primary:hover{background:var(--idc-accent,#0a84ff);filter:brightness(1.1)}",
        ".icb-btn-danger{color:var(--text-feedback-critical,#f23f43);background:none}",
        ".icb-btn-danger:hover{background:rgba(242,63,67,.1)}",
        ".icb-error{margin-top:6px;font-size:12px;color:var(--text-feedback-critical,#f23f43)}",
        ".icb-hint{margin-top:6px;font-size:12px;color:var(--text-muted,#949ba4)}",
        ".icb-actions{display:flex;gap:8px;align-items:center;margin-top:4px}",
        ".icb-actions .icb-spacer{flex:1}",
        "@media (max-width:720px){.icb{grid-template-columns:1fr}}"
    ].join(""));

    function newId() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }

    function isHttpUrl(text) {
        try {
            const u = new URL(text);
            return u.protocol === "https:" || u.protocol === "http:";
        } catch (_) {
            return false;
        }
    }

    // Shrink any image to a small square PNG data: URL. Small GIFs are kept as-is so they still animate.
    function normalizeImage(dataUrl) {
        if (/^data:image\/gif/i.test(dataUrl) && dataUrl.length < 350000) return Promise.resolve(dataUrl);
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                try {
                    const scale = Math.min(1, ICON_SIZE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
                    const w = Math.max(1, Math.round((img.naturalWidth || ICON_SIZE) * scale));
                    const hgt = Math.max(1, Math.round((img.naturalHeight || ICON_SIZE) * scale));
                    const canvas = document.createElement("canvas");
                    canvas.width = w;
                    canvas.height = hgt;
                    const g = canvas.getContext("2d");
                    g.imageSmoothingQuality = "high";
                    g.drawImage(img, 0, 0, w, hgt);
                    resolve(canvas.toDataURL("image/png"));
                } catch (e) {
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
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error("Couldn't read that file."));
            reader.readAsDataURL(file);
        });
    }

    function BadgesEditor({ ctx }) {
        const R = ctx.getReact();
        const h = R.createElement;

        const [badges, setBadgesState] = R.useState(() => (ctx.settings.get("badges") || []).slice());
        const [selected, setSelected] = R.useState("new");
        const empty = { name: "", link: "", icon: "", iconText: "" };
        const [form, setForm] = R.useState(empty);
        const [errors, setErrors] = R.useState({});
        const [busy, setBusy] = R.useState(false);
        const [drag, setDrag] = R.useState({ from: null, over: null });
        const fileRef = R.useRef(null);

        function saveList(next) {
            setBadgesState(next);
            ctx.settings.set("badges", next);
        }

        function select(id) {
            setSelected(id);
            setErrors({});
            if (id === "new") return setForm(empty);
            const b = badges.find(x => x.id === id);
            if (b) setForm({ name: b.name, link: b.link || "", icon: b.icon, iconText: "" });
        }

        function update(patch) {
            setForm(f => Object.assign({}, f, patch));
        }

        function useImage(promise) {
            setBusy(true);
            setErrors(e => Object.assign({}, e, { icon: null }));
            promise
                .then(normalizeImage)
                .then(icon => update({ icon, iconText: "" }))
                .catch(err => setErrors(e => Object.assign({}, e, { icon: (err && err.message) || "Couldn't load that image." })))
                .finally(() => setBusy(false));
        }

        function loadIconFromText() {
            const text = form.iconText.trim();
            if (!text) return;
            if (/^data:image\//i.test(text)) return useImage(Promise.resolve(text));
            if (!isHttpUrl(text)) return setErrors(e => Object.assign({}, e, { icon: "Paste an image link that starts with https://" }));
            useImage(ctx.fetchImage(text));
        }

        function submit() {
            const name = form.name.trim();
            const link = form.link.trim();
            const next = {};
            if (!name) next.name = "Give your badge a name.";
            else if (name.length > MAX_NAME) next.name = "Keep it under " + MAX_NAME + " characters.";
            if (link && !isHttpUrl(link)) next.link = "Links need to start with https://";
            if (!form.icon) next.icon = form.iconText.trim() ? "Press Load to fetch that image first." : "Add an icon: paste a link or import an image.";
            setErrors(next);
            if (Object.keys(next).length) return;

            if (selected === "new") {
                if (badges.length >= MAX_BADGES) return setErrors({ name: "You can have up to " + MAX_BADGES + " badges." });
                const badge = { id: newId(), name, link, icon: form.icon, createdAt: new Date().toISOString() };
                saveList(badges.concat([badge]));
                setSelected(badge.id);
                setForm({ name, link, icon: form.icon, iconText: "" });
            } else {
                saveList(badges.map(b => (b.id === selected ? Object.assign({}, b, { name, link, icon: form.icon }) : b)));
            }
        }

        function remove() {
            saveList(badges.filter(b => b.id !== selected));
            select("new");
        }

        function drop(toId) {
            const from = badges.findIndex(b => b.id === drag.from);
            const to = badges.findIndex(b => b.id === toId);
            setDrag({ from: null, over: null });
            if (from < 0 || to < 0 || from === to) return;
            const next = badges.slice();
            const moved = next.splice(from, 1)[0];
            next.splice(to, 0, moved);
            saveList(next);
        }

        const isNew = selected === "new";
        const current = isNew ? null : badges.find(b => b.id === selected);
        const dirty = !isNew && current && (current.name !== form.name.trim() || (current.link || "") !== form.link.trim() || current.icon !== form.icon);

        const eye = h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
            h("path", { d: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" }),
            h("circle", { cx: 12, cy: 12, r: 3 }));
        const plus = h("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", "aria-hidden": true },
            h("path", { d: "M12 5v14M5 12h14" }));

        const left = h("div", { className: "icb-left" },
            h("div", { className: "icb-title" }, "Your Badges"),
            h("div", { className: "icb-sub" }, "Drag to rearrange your badges, or select one to edit it."),
            badges.length
                ? h("div", { className: "icb-tiles", role: "listbox", "aria-label": "Your badges" }, badges.map(b => h("button", {
                    key: b.id,
                    type: "button",
                    className: "icb-tile",
                    role: "option",
                    "aria-selected": selected === b.id,
                    "aria-label": b.name,
                    title: b.name,
                    draggable: true,
                    "data-selected": selected === b.id ? "true" : "false",
                    "data-dragging": drag.from === b.id ? "true" : "false",
                    "data-drop": drag.over === b.id && drag.from !== b.id ? "true" : "false",
                    onClick: () => select(b.id),
                    onDragStart: ev => { ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", b.id); setDrag({ from: b.id, over: null }); },
                    onDragOver: ev => { ev.preventDefault(); if (drag.over !== b.id) setDrag(d => Object.assign({}, d, { over: b.id })); },
                    onDragEnd: () => setDrag({ from: null, over: null }),
                    onDrop: ev => { ev.preventDefault(); drop(b.id); }
                }, h("img", { src: b.icon, alt: "" }))))
                : h("div", { className: "icb-empty" }, "No badges yet."),
            h("div", { className: "icb-label" }, "Add"),
            h("div", { className: "icb-tiles" },
                h("button", {
                    type: "button", className: "icb-tile", "aria-label": "New badge",
                    "data-selected": isNew ? "true" : "false",
                    disabled: badges.length >= MAX_BADGES,
                    onClick: () => select("new")
                }, plus)),
            h("div", { className: "icb-note" }, eye, "Your badges are only visible to you, on this client.")
        );

        const fieldError = key => (errors[key] ? h("div", { className: "icb-error", role: "alert" }, errors[key]) : null);

        const right = h("div", { className: "icb-right" },
            h("div", { className: "icb-preview" },
                h("div", { className: "icb-preview-icon" }, form.icon ? h("img", { src: form.icon, alt: "" }) : "?"),
                h("div", { className: "icb-preview-text" },
                    h("div", { className: "icb-preview-kind" }, isNew ? "New badge" : "Editing badge"),
                    h("div", { className: "icb-preview-name" }, form.name.trim() || (isNew ? "New badge" : "")))
            ),
            h("div", { className: "icb-field" },
                h("label", { className: "icb-field-label", htmlFor: "icb-name" }, "Name"),
                h("input", {
                    id: "icb-name", className: "icb-input", placeholder: "My super badge", maxLength: MAX_NAME + 10,
                    value: form.name, "aria-invalid": errors.name ? "true" : "false",
                    onChange: ev => update({ name: ev.target.value })
                }),
                fieldError("name")),
            h("div", { className: "icb-field" },
                h("label", { className: "icb-field-label", htmlFor: "icb-link" }, "Clickable link (optional)"),
                h("input", {
                    id: "icb-link", className: "icb-input", placeholder: "https://example.com",
                    value: form.link, "aria-invalid": errors.link ? "true" : "false",
                    onChange: ev => update({ link: ev.target.value })
                }),
                fieldError("link")),
            h("div", { className: "icb-field" },
                h("label", { className: "icb-field-label", htmlFor: "icb-icon" }, "Icon"),
                h("div", { className: "icb-row" },
                    h("input", {
                        id: "icb-icon", className: "icb-input", placeholder: "https://... or import an image",
                        value: form.iconText, "aria-invalid": errors.icon ? "true" : "false",
                        onChange: ev => update({ iconText: ev.target.value }),
                        onKeyDown: ev => { if (ev.key === "Enter") { ev.preventDefault(); loadIconFromText(); } }
                    }),
                    form.iconText.trim()
                        ? h("button", { type: "button", className: "icb-btn", disabled: busy, onClick: loadIconFromText }, busy ? "Loading..." : "Load")
                        : h("button", { type: "button", className: "icb-btn", disabled: busy, onClick: () => fileRef.current && fileRef.current.click() }, busy ? "Loading..." : "Import"),
                    h("input", {
                        ref: fileRef, type: "file", accept: "image/*", style: { display: "none" },
                        onChange: ev => { const f = ev.target.files && ev.target.files[0]; ev.target.value = ""; if (f) useImage(readFile(f)); }
                    })),
                fieldError("icon") || (form.icon && !errors.icon ? h("div", { className: "icb-hint" }, "Icon ready. Paste another link or import to replace it.") : null)),
            h("div", { className: "icb-actions" },
                isNew
                    ? h("button", { type: "button", className: "icb-btn icb-btn-primary", disabled: busy, onClick: submit }, "Add badge")
                    : h("button", { type: "button", className: "icb-btn icb-btn-primary", disabled: busy || !dirty, onClick: submit }, dirty ? "Save changes" : "Saved"),
                h("div", { className: "icb-spacer" }),
                !isNew ? h("button", { type: "button", className: "icb-btn icb-btn-danger", onClick: remove }, "Delete badge") : null)
        );

        return h("div", { className: "icb" }, left, right);
    }

    iDiscord.definePlugin({
        name: "CustomBadges",
        displayName: "Custom Badges",
        description: "Add your own badges to your profile. Only you can see them, on this client.",
        defaultEnabled: false,
        uses: ["badges"],
        settingsPanel: BadgesEditor,

        start(ctx) {
            ctx.api.badges.add("custom-badges", profile => {
                const auth = ctx.findStore("AuthenticationStore");
                if (!auth || !auth.getId || profile.userId !== auth.getId()) return [];
                return (ctx.settings.get("badges") || [])
                    .filter(b => b && b.icon && b.name)
                    .map(b => ({
                        id: "idiscord-badge-" + b.id,
                        description: b.name,
                        iconSrc: b.icon,
                        link: b.link || undefined,
                        // shown in Discord's badge browser
                        name: b.name,
                        infoLabel: "Custom badge",
                        detail: "A badge you made with iDiscord. Only you can see it, on this client.",
                        obtainedAt: b.createdAt || undefined
                    }));
            });
        },

        stop(ctx) {
            ctx.api.badges.remove("custom-badges");
        }
    });
})();
