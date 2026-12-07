// Fun: text styles. Each is a command: start a message with ".owo hello" and "hello" is sent styled.
(function () {
    const { defineTextCommand } = iDiscord;

    function mapChars(text, from, to) {
        const a = Array.from(from), b = Array.from(to);
        const table = new Map(a.map((c, i) => [c, b[i]]));
        return Array.from(text).map(c => table.get(c) || c).join("");
    }
    const LOWER = "abcdefghijklmnopqrstuvwxyz", UPPER = LOWER.toUpperCase(), DIGITS = "0123456789";

    const styles = {
        owo: t => t.replace(/[rl]/g, "w").replace(/[RL]/g, "W").replace(/n([aeiou])/g, "ny$1").replace(/N([aeiouAEIOU])/g, "Ny$1")
            .replace(/ove/g, "uv").replace(/!+/g, " owo!") + (/[.!?]$/.test(t) ? "" : " uwu"),
        mock: t => { let up = false; return Array.from(t).map(c => /[a-z]/i.test(c) ? ((up = !up) ? c.toUpperCase() : c.toLowerCase()) : c).join(""); },
        reverse: t => Array.from(t).reverse().join(""),
        flip: t => Array.from(mapChars(t.toLowerCase(), LOWER + DIGITS + ".,!?'\"()[]{}<>&_",
            "ɐqɔpǝɟƃɥᴉɾʞןɯuodbɹsʇnʌʍxʎz" + "0ƖᄅƐㄣϛ9ㄥ86" + "˙'¡¿,„)(][}{><⅋‾")).reverse().join(""),
        smallcaps: t => mapChars(t.toLowerCase(), LOWER, "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ"),
        wide: t => Array.from(t).map(c => { const n = c.codePointAt(0); return n >= 33 && n <= 126 ? String.fromCodePoint(n + 0xfee0) : c === " " ? "　" : c; }).join(""),
        bold: t => mapChars(t, UPPER + LOWER + DIGITS, Array.from({ length: 62 }, (_, i) => String.fromCodePoint(i < 26 ? 0x1d400 + i : i < 52 ? 0x1d41a + i - 26 : 0x1d7ce + i - 52)).join("")),
        italic: t => mapChars(t, UPPER + LOWER, Array.from({ length: 52 }, (_, i) => i === 33 ? "ℎ" : String.fromCodePoint(i < 26 ? 0x1d434 + i : 0x1d44e + i - 26)).join("")),
        script: t => mapChars(t, UPPER + LOWER, Array.from({ length: 52 }, (_, i) => String.fromCodePoint(i < 26 ? 0x1d4d0 + i : 0x1d4ea + i - 26)).join("")),
        bubble: t => mapChars(t, UPPER + LOWER + "123456789", Array.from({ length: 61 }, (_, i) => String.fromCodePoint(i < 26 ? 0x24b6 + i : i < 52 ? 0x24d0 + i - 26 : 0x2460 + i - 52)).join("")),
        clap: t => t.trim().split(/\s+/).join(" 👏 ") ,
        leet: t => mapChars(t, "aAeEiIoOsStTbBgG", "4433110055778866"),
        zalgo: t => Array.from(t).map(c => /\s/.test(c) ? c : c + Array.from({ length: 3 + Math.floor(Math.random() * 4) }, () => String.fromCharCode(0x300 + Math.floor(Math.random() * 0x6f))).join("")).join(""),
        spoilerletters: t => Array.from(t).map(c => /\s/.test(c) ? c : "||" + c + "||").join(""),
        morse: t => t.toUpperCase().split("").map(c => MORSE[c] || (c === " " ? "/" : "")).filter(Boolean).join(" ")
    };
    const MORSE = { A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..", J: ".---", K: "-.-", L: ".-..", M: "--",
        N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.", S: "...", T: "-", U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..",
        0: "-----", 1: ".----", 2: "..---", 3: "...--", 4: "....-", 5: ".....", 6: "-....", 7: "--...", 8: "---..", 9: "----." };

    const list = [
        ["Owoify", "OwO Text", "owo", "Turns your message into OwO speak."],
        ["MockingText", "Mocking Text", "mock", "aLtErNaTeS tHe CaSe Of YoUr MeSsAgE."],
        ["ReverseText", "Reverse Text", "reverse", "Sends your message backwards."],
        ["UpsideDownText", "Upside-Down Text", "flip", "Sends your message upside down."],
        ["SmallCapsText", "Small Caps Text", "smallcaps", "Sends your message in small capitals."],
        ["WideText", "Wide Text", "wide", "Sends your message in full-width letters."],
        ["BoldText", "Bold Unicode Text", "bold", "Sends your message in bold letters that stay bold anywhere it's pasted."],
        ["ItalicText", "Italic Unicode Text", "italic", "Sends your message in italic letters that stay italic anywhere it's pasted."],
        ["ScriptText", "Script Text", "script", "Sends your message in a handwriting-style script."],
        ["BubbleText", "Bubble Text", "bubble", "Sends your message in circled letters."],
        ["ClapText", "Clap Text", "clap", "Puts a clap between every word."],
        ["LeetText", "Leet Text", "leet", "Sends your message in l33t sp34k."],
        ["ZalgoText", "Glitch Text", "zalgo", "Sends your message with glitchy marks above and below the letters."],
        ["SpoilerLetters", "Spoiler Every Letter", "spoilerletters", "Hides every letter of your message behind its own spoiler."],
        ["MorseText", "Morse Code", "morse", "Sends your message in Morse code."]
    ];
    list.forEach(([name, displayName, command, description]) => defineTextCommand({ name, displayName, command, description, defaultEnabled: false, fn: styles[command] }));

    iDiscord._testing = Object.assign(iDiscord._testing || {}, { styles });
})();
