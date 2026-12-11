const IS_MAC = /Mac/i.test(navigator.platform || navigator.userAgent || "");
const DEVICE = IS_MAC ? "Mac" : "PC";
document.addEventListener("DOMContentLoaded", () => {
    const t = document.querySelector(".tagline");
    if (t) t.textContent = "A calmer, faster Discord for " + (IS_MAC ? "Mac." : "Windows.");
});
// iDiscord Launcher page. Everything that touches files goes through window.launcher (preload.js).
"use strict";

const L = window.launcher;
const $ = id => document.getElementById(id);
const BUBBLE = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-3.6 3v-3A2.4 2.4 0 0 1 5 13.5z" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linejoin="round"/></svg>';
const DOTS = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/></svg>';

let state = null;
let pending = null; // what the confirm screen will do

function show(view) {
    for (const v of ["home", "confirm", "working", "done", "failed"]) $(v).hidden = v !== view;
    closeMenu();
}

function cmp(a, b) {
    const pa = String(a || "0").split(".").map(n => parseInt(n, 10) || 0), pb = String(b || "0").split(".").map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
    return 0;
}

// What each Discord needs: "update", "install", "repair", "ok" or "none".
function need(app) {
    if (!app.present || app.state === "missing" || app.state === "other-mod" || app.state === "blocked" || app.state === "not-set-up") return "none";
    if (app.state === "not-installed") return "install";
    if (app.state === "broken") return "repair";
    if (state.latest && (!app.version || cmp(app.version, state.latest) < 0)) return "update";
    if (!app.managed) return "update"; // installed from another folder: move it to the launcher's copy
    return "ok";
}

function statusOf(app) {
    const n = need(app);
    if (!app.present) return ["Not on this " + DEVICE, ""];
    if (app.state === "other-mod") return ["Another mod is installed", ""];
    if (app.state === "blocked") return ["macOS is blocking access. Allow Full Disk Access for iDiscord Launcher in System Settings > Privacy & Security, then reopen it.", "bad"];
    if (app.state === "not-set-up") return ["Open " + app.name + " once and sign in, then come back", ""];
    if (app.state === "missing") return ["Couldn't find " + app.name + "'s files", "bad"];
    if (app.state === "not-installed") return ["Not installed", ""];
    if (n === "repair") return ["Needs repair", "bad"];
    if (n === "update") return ["Installed" + (app.version ? " · " + app.version : "") + " · update ready", "ready"];
    return ["Installed · " + (app.version || "") + " · up to date", "good"];
}

function renderHome() {
    const list = $("list");
    list.textContent = "";
    const present = state.apps.filter(a => a.present);
    if (!present.length) {
        const e = document.createElement("div");
        e.className = "empty";
        e.textContent = "Discord isn't installed on this " + DEVICE + ". Install Discord from discord.com, open it once, then come back here.";
        list.appendChild(e);
    }
    for (const app of state.apps) {
        const n = need(app);
        const row = document.createElement("div");
        row.className = "app" + (n === "none" ? " off" : "");
        const icon = document.createElement("div");
        icon.className = "icon " + app.id;
        icon.innerHTML = BUBBLE;
        icon.style.color = n === "none" ? "#a59cbf" : "#fff";
        const text = document.createElement("div");
        text.className = "text";
        const name = document.createElement("div"); name.className = "name"; name.textContent = app.name;
        const [label, tone] = statusOf(app);
        const st = document.createElement("div"); st.className = "status " + tone; st.textContent = label;
        text.appendChild(name); text.appendChild(st);
        row.appendChild(icon); row.appendChild(text);
        if (n !== "none") {
            const b = document.createElement("button");
            b.className = "small" + (n === "ok" ? "" : " go");
            b.textContent = { install: "Install", update: "Update", repair: "Repair", ok: "Repair" }[n];
            b.addEventListener("click", () => run("install", [app.id]));
            row.appendChild(b);
        }
        if (app.state === "installed" || app.state === "broken") {
            const m = document.createElement("button");
            m.className = "more"; m.innerHTML = DOTS; m.setAttribute("aria-label", "More for " + app.name); m.setAttribute("aria-haspopup", "menu");
            m.addEventListener("click", e => { e.stopPropagation(); openMenu(m, app); });
            row.appendChild(m);
        }
        list.appendChild(row);
    }

    // The big button does the most useful thing for everything at once.
    const needs = state.apps.map(a => ({ a, n: need(a) }));
    const toUpdate = needs.filter(x => x.n === "update" || x.n === "repair").map(x => x.a.id);
    const toInstall = needs.filter(x => x.n === "install").map(x => x.a.id);
    const installed = state.apps.filter(a => a.state === "installed" || a.state === "broken");
    const primary = $("primary");
    primary.onclick = null;
    if (!present.length) { primary.disabled = true; primary.textContent = "Discord not found"; }
    else if (toUpdate.length) { primary.disabled = false; primary.textContent = "Update everywhere"; primary.onclick = () => run("install", toUpdate); }
    else if (!installed.length && toInstall.length) { primary.disabled = false; primary.textContent = "Install iDiscord"; primary.onclick = () => run("install", toInstall); }
    else if (!installed.length) { primary.disabled = true; primary.textContent = "Nothing to install yet"; }
    else { primary.disabled = true; primary.textContent = "Everything is up to date"; }
    $("uninstallAll").hidden = !installed.length;

    const pill = $("pill");
    pill.className = "pill";
    if (state.error && !state.latest) $("pillText").textContent = "Can't reach GitHub right now";
    else if (state.source === "offline") $("pillText").textContent = "Offline · using built-in " + state.latest;
    else if (toUpdate.length && state.latest) { pill.classList.add("ready"); $("pillText").textContent = "Version " + state.latest + " is ready"; }
    else if (installed.length) { pill.classList.add("good"); $("pillText").textContent = "Up to date · " + (state.latest || installed[0].version); }
    else $("pillText").textContent = "Version " + (state.latest || "");
}

async function refresh(fresh) {
    state = await L.state(fresh);
    renderHome();
}

// ---- the "..." menu
let menuApp = null;
function openMenu(anchor, app) {
    const menu = $("menu");
    menuApp = app;
    $("menuUninstall").textContent = "Uninstall from " + app.name;
    menu.hidden = false;
    const r = anchor.getBoundingClientRect();
    menu.style.left = Math.min(window.innerWidth - menu.offsetWidth - 12, r.right - menu.offsetWidth) + "px";
    menu.style.top = (r.bottom + 6) + "px";
    $("menuUninstall").focus();
}
function closeMenu() { $("menu").hidden = true; menuApp = null; }
document.addEventListener("click", e => { if (!$("menu").contains(e.target)) closeMenu(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
$("menuUninstall").addEventListener("click", () => { const app = menuApp; closeMenu(); if (app) confirmUninstall([app.id], app.name); });

function confirmUninstall(ids, label) {
    pending = ids;
    $("confirmTitle").textContent = "Uninstall iDiscord from " + label + "?";
    $("confirmText").textContent = (ids.length > 1 ? "They go" : label + " goes") + " back to normal. Your iDiscord settings are kept, so they come back if you install again.";
    show("confirm");
}
$("confirmNo").addEventListener("click", () => show("home"));
$("confirmYes").addEventListener("click", () => { const ids = pending; pending = null; run("uninstall", ids); });
$("uninstallAll").addEventListener("click", () => {
    const ids = state.apps.filter(a => a.state === "installed" || a.state === "broken").map(a => a.id);
    confirmUninstall(ids, ids.length > 1 ? "all your Discord apps" : state.apps.find(a => a.id === ids[0]).name);
});

// ---- running
let plan = [];
L.onProgress(msg => {
    if (msg.type === "plan") {
        plan = msg.steps;
        const ol = $("steps");
        ol.textContent = "";
        for (const s of plan) { const li = document.createElement("li"); const m = document.createElement("span"); m.className = "mark"; li.appendChild(m); li.appendChild(document.createTextNode(s)); ol.appendChild(li); }
        $("barFill").style.width = "4%";
        return;
    }
    const li = $("steps").children[msg.index];
    if (!li) return;
    if (msg.type === "active") li.className = "active";
    if (msg.type === "done") {
        li.className = "done";
        $("barFill").style.width = Math.round(((msg.index + 1) / plan.length) * 100) + "%";
    }
});

async function run(action, ids) {
    const restart = $("restart").checked;
    const names = state.apps.filter(a => ids.includes(a.id)).map(a => a.name);
    const who = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names[names.length - 1] : names[0];
    const anyUpdate = action === "install" && state.apps.some(a => ids.includes(a.id) && a.state === "installed");
    $("workTitle").textContent = (action === "uninstall" ? "Uninstalling from " : anyUpdate ? "Updating " : "Installing on ") + who;
    const running = state.apps.some(a => ids.includes(a.id) && a.running);
    $("workSub").textContent = running ? (restart ? "Discord closes for a moment and opens again by itself." : "Discord closes for a moment.") : "This only takes a few seconds.";
    show("working");
    const res = await L.run({ action, ids, restart });
    if (res.ok) {
        $("doneText").textContent = res.action === "uninstall"
            ? res.names + (ids.length > 1 ? " are" : " is") + " back to normal."
            : "iDiscord " + res.version + " is on " + res.names + "." + (res.reopened ? " Discord is open again." : " Open Discord to use it.");
        show("done");
    } else {
        $("failText").textContent = res.error;
        show("failed");
    }
    refresh(false).catch(() => {});
}

$("back").addEventListener("click", () => show("home"));
$("failBack").addEventListener("click", () => show("home"));
$("closeApp").addEventListener("click", () => L.close());
$("min").addEventListener("click", () => L.minimize());
$("close").addEventListener("click", () => L.close());
$("openFolder").addEventListener("click", () => L.openFolder());

show("home");
refresh(false).catch(err => { $("failText").textContent = String(err && err.message || err); show("failed"); });
