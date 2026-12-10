import re, pathlib

here = pathlib.Path(__file__).parent
tpl = (here / "template.css").read_text()

DARK = "html:is(.theme-dark, .theme-darker, .theme-midnight)"
DARK_TAIL = ":is(.theme-dark, .theme-darker, .theme-midnight)"
LIGHT = "html:is(.theme-light)"
LIGHT_TAIL = ":is(.theme-light)"

def tokens(d):
    return "\n".join("    --ig-%s: %s;" % (k, v) for k, v in d.items())

def solid(d):
    return "\n".join("    --ig-%s: %s !important;" % (k, v) for k, v in d.items())

themes = {
    "liquid-glass": dict(
        NAME="Liquid Glass",
        DESC="A translucent sidebar and a calm content pane over a soft wallpaper, after macOS. Dark mode.",
        ORDER="1",
        PREVIEW="linear-gradient(135deg, #3b3360, #23365a 60%, #121318)",
        scope=DARK, tail=DARK_TAIL,
        t={
            "wallpaper": "radial-gradient(100% 80% at 8% 0%, #3b3360 0%, transparent 60%), radial-gradient(80% 70% at 100% 10%, #4a2e45 0%, transparent 55%), radial-gradient(100% 80% at 70% 100%, #23365a 0%, transparent 62%), #121318",
            "sidebar": "rgba(40, 41, 48, 0.52)",
            "panel": "rgba(46, 47, 55, 0.80)",
            "content": "rgba(24, 25, 30, 0.86)",
            "window": "rgba(30, 31, 37, 0.88)",
            "menu": "rgba(38, 39, 46, 0.80)",
            "tooltip": "rgba(46, 47, 54, 0.94)",
            "raised": "rgba(255, 255, 255, 0.05)",
            "raised-strong": "rgba(255, 255, 255, 0.08)",
            "well": "rgba(0, 0, 0, 0.16)",
            "fill": "rgba(255, 255, 255, 0.055)",
            "hover": "rgba(255, 255, 255, 0.05)",
            "row-hover": "rgba(255, 255, 255, 0.025)",
            "selected": "rgba(255, 255, 255, 0.10)",
            "hairline": "rgba(255, 255, 255, 0.075)",
            "hairline-strong": "rgba(255, 255, 255, 0.16)",
            "scroll": "rgba(255, 255, 255, 0.18)",
            "scrim": "rgba(0, 0, 0, 0.45)",
            "edge": "inset 0 0 0 1px rgba(255, 255, 255, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.09)",
            "lift": "0 1px 2px rgba(0, 0, 0, 0.22), 0 10px 30px rgba(0, 0, 0, 0.22)",
            "float-shadow": "0 0 0 1px rgba(0, 0, 0, 0.35), 0 12px 32px rgba(0, 0, 0, 0.38)",
            "window-shadow": "0 0 0 1px rgba(0, 0, 0, 0.4), 0 28px 80px rgba(0, 0, 0, 0.5)",
            "material": "blur(40px) saturate(180%)",
            "accent": "#0a84ff",
            "on-accent": "#ffffff",
        },
        lagoon="radial-gradient(100% 80% at 8% 0%, #1d4a55 0%, transparent 60%), radial-gradient(80% 70% at 100% 10%, #1f3a66 0%, transparent 55%), radial-gradient(100% 80% at 65% 100%, #1a4a48 0%, transparent 62%), #0f1517",
        graphite="radial-gradient(100% 80% at 10% 0%, #34363d 0%, transparent 62%), radial-gradient(90% 80% at 100% 100%, #26282e 0%, transparent 62%), #141518",
        none="#16171b",
        liquid={"panel": "rgba(40, 41, 50, 0.38)", "menu": "rgba(34, 35, 42, 0.46)", "tooltip": "rgba(40, 41, 48, 0.55)", "sidebar": "rgba(36, 37, 46, 0.34)"},
        solid={"panel": "#2a2b31", "sidebar": "#202127", "content": "#18191d", "window": "#1e1f24", "menu": "#26272d", "tooltip": "#2e2f35"},
    ),
    "midnight-glass": dict(
        NAME="Midnight Glass",
        DESC="Liquid Glass on near-black. Deep, quiet surfaces for OLED screens and late nights. Dark mode.",
        ORDER="2",
        PREVIEW="linear-gradient(135deg, #17172a, #000 70%)",
        scope=DARK, tail=DARK_TAIL,
        t={
            "wallpaper": "radial-gradient(90% 70% at 10% 0%, #17172a 0%, transparent 60%), radial-gradient(80% 70% at 100% 100%, #0e1a26 0%, transparent 60%), #000",
            "sidebar": "rgba(22, 22, 26, 0.55)",
            "panel": "rgba(24, 24, 29, 0.86)",
            "content": "rgba(6, 6, 8, 0.90)",
            "window": "rgba(12, 12, 15, 0.92)",
            "menu": "rgba(24, 24, 29, 0.84)",
            "tooltip": "rgba(30, 30, 35, 0.95)",
            "raised": "rgba(255, 255, 255, 0.04)",
            "raised-strong": "rgba(255, 255, 255, 0.07)",
            "well": "rgba(255, 255, 255, 0.03)",
            "fill": "rgba(255, 255, 255, 0.05)",
            "hover": "rgba(255, 255, 255, 0.045)",
            "row-hover": "rgba(255, 255, 255, 0.02)",
            "selected": "rgba(255, 255, 255, 0.09)",
            "hairline": "rgba(255, 255, 255, 0.07)",
            "hairline-strong": "rgba(255, 255, 255, 0.15)",
            "scroll": "rgba(255, 255, 255, 0.16)",
            "scrim": "rgba(0, 0, 0, 0.6)",
            "edge": "inset 0 0 0 1px rgba(255, 255, 255, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.07)",
            "lift": "0 1px 2px rgba(0, 0, 0, 0.4), 0 10px 30px rgba(0, 0, 0, 0.4)",
            "float-shadow": "0 0 0 1px rgba(0, 0, 0, 0.6), 0 12px 32px rgba(0, 0, 0, 0.6)",
            "window-shadow": "0 0 0 1px rgba(0, 0, 0, 0.6), 0 28px 80px rgba(0, 0, 0, 0.7)",
            "material": "blur(40px) saturate(160%)",
            "accent": "#0a84ff",
            "on-accent": "#ffffff",
        },
        lagoon="radial-gradient(90% 70% at 10% 0%, #082a33 0%, transparent 60%), radial-gradient(80% 70% at 100% 100%, #0b1f3d 0%, transparent 60%), #000",
        graphite="radial-gradient(90% 70% at 10% 0%, #1c1d22 0%, transparent 60%), #000",
        none="#000",
        liquid={"panel": "rgba(14, 14, 18, 0.45)", "menu": "rgba(14, 14, 18, 0.55)", "tooltip": "rgba(18, 18, 22, 0.62)", "sidebar": "rgba(16, 16, 20, 0.4)"},
        solid={"panel": "#18181d", "sidebar": "#111114", "content": "#060608", "window": "#0c0c0f", "menu": "#18181d", "tooltip": "#1e1e23"},
    ),
    "daylight-glass": dict(
        NAME="Daylight Glass (Beta)",
        DESC="Liquid Glass in light. Needs Discord's Appearance set to Light; does nothing in dark mode.",
        ORDER="3",
        PREVIEW="linear-gradient(135deg, #dcd8f5, #d3e4f7 60%, #eef0f4)",
        scope=LIGHT, tail=LIGHT_TAIL,
        t={
            "wallpaper": "radial-gradient(100% 80% at 8% 0%, #dcd8f5 0%, transparent 60%), radial-gradient(80% 70% at 100% 10%, #f3dbe6 0%, transparent 55%), radial-gradient(100% 80% at 70% 100%, #d3e4f7 0%, transparent 62%), #eef0f4",
            "sidebar": "rgba(246, 246, 249, 0.62)",
            "panel": "rgba(252, 252, 253, 0.84)",
            "content": "rgba(255, 255, 255, 0.90)",
            "window": "rgba(248, 248, 250, 0.92)",
            "menu": "rgba(246, 246, 249, 0.84)",
            "tooltip": "rgba(250, 250, 252, 0.96)",
            "raised": "rgba(0, 0, 0, 0.03)",
            "raised-strong": "rgba(0, 0, 0, 0.05)",
            "well": "rgba(0, 0, 0, 0.035)",
            "fill": "rgba(0, 0, 0, 0.045)",
            "hover": "rgba(0, 0, 0, 0.045)",
            "row-hover": "rgba(0, 0, 0, 0.025)",
            "selected": "rgba(0, 0, 0, 0.08)",
            "hairline": "rgba(0, 0, 0, 0.08)",
            "hairline-strong": "rgba(0, 0, 0, 0.16)",
            "scroll": "rgba(0, 0, 0, 0.2)",
            "scrim": "rgba(0, 0, 0, 0.25)",
            "edge": "inset 0 0 0 1px rgba(0, 0, 0, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.8)",
            "lift": "0 1px 2px rgba(30, 40, 70, 0.08), 0 10px 30px rgba(30, 40, 70, 0.10)",
            "float-shadow": "0 0 0 1px rgba(0, 0, 0, 0.08), 0 12px 32px rgba(30, 40, 70, 0.18)",
            "window-shadow": "0 0 0 1px rgba(0, 0, 0, 0.08), 0 28px 80px rgba(30, 40, 70, 0.25)",
            "material": "blur(40px) saturate(180%)",
            "accent": "#007aff",
            "on-accent": "#ffffff",
        },
        lagoon="radial-gradient(100% 80% at 8% 0%, #cfe9ec 0%, transparent 60%), radial-gradient(80% 70% at 100% 10%, #d3e0f6 0%, transparent 55%), radial-gradient(100% 80% at 65% 100%, #d2ece6 0%, transparent 62%), #eef2f3",
        graphite="radial-gradient(100% 80% at 10% 0%, #e2e3e7 0%, transparent 62%), #eceef1",
        none="#eef0f3",
        liquid={"panel": "rgba(255, 255, 255, 0.42)", "menu": "rgba(250, 250, 252, 0.55)", "tooltip": "rgba(252, 252, 253, 0.65)", "sidebar": "rgba(250, 250, 252, 0.45)"},
        solid={"panel": "#fbfbfc", "sidebar": "#f1f1f4", "content": "#ffffff", "window": "#f7f7f9", "menu": "#f6f6f8", "tooltip": "#fafafc"},
    ),
}

# Writes straight into src/themes. Run: python tools/themes/build.py
out = pathlib.Path(__file__).resolve().parents[2] / "src" / "themes"
out.mkdir(exist_ok=True)
for fname, th in themes.items():
    s = tpl
    for k in ("NAME", "DESC", "ORDER", "PREVIEW"):
        s = s.replace("{{%s}}" % k, th[k])
    s = s.replace("{{TOKENS}}", tokens(th["t"]))
    s = s.replace("{{SOLID_TOKENS}}", solid(th["solid"]))
    s = s.replace("{{BALANCED_TOKENS}}", solid({k: th["solid"][k] for k in ("panel", "window")}))
    s = s.replace("{{LIQUID_TOKENS}}", solid(th["liquid"]))
    s = s.replace("{{WALL_LAGOON}}", th["lagoon"]).replace("{{WALL_GRAPHITE}}", th["graphite"]).replace("{{WALL_NONE}}", th["none"])
    s = re.sub(r"\{\{SCOPE_ATTR\((.*?)\)\}\}", lambda m: "html[%s]%s" % (m.group(1), th["tail"]), s)
    s = s.replace("{{SCOPE_TAIL}}", th["tail"]).replace("{{NESTED}}", th["tail"]).replace("{{SCOPE}}", th["scope"])
    assert "{{" not in s, fname
    (out / (fname + ".css")).write_text(s)
    print(fname, len(s))
