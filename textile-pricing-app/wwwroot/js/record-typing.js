export function setupProductCodeTyping(input, { search = false } = {}) {
    const nonLatinLetter = /(?=[^A-Za-z])\p{L}/u;
    input.addEventListener("keydown", event => {
        if (input.readOnly || input.disabled || event.defaultPrevented || event.isComposing ||
            event.ctrlKey || event.metaKey || event.altKey || !nonLatinLetter.test(event.key) || event.key.length !== 1) return;
        if (/^Key[A-Z]$/.test(event.code)) {
            const letter = event.code.slice(3);
            const text = event.shiftKey !== event.getModifierState("CapsLock") ? letter : letter.toLowerCase();
            if (document.execCommand("insertText", false, text)) event.preventDefault();
        } else if (!search) event.preventDefault();
    });
    if (search) return;
    const invalidCode = value => /^[A-Za-z]/.test(value.trimStart()) || nonLatinLetter.test(value);
    let validValue = input.value;
    const remember = () => { validValue = input.value; };
    input.addEventListener("focus", remember);
    input.addEventListener("beforeinput", event => {
        if (event.isComposing || !event.data) return;
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const next = input.value.slice(0, start) + event.data + input.value.slice(end);
        if (invalidCode(next)) event.preventDefault();
    });
    const check = () => {
        if (invalidCode(input.value)) input.value = validValue;
        else remember();
    };
    input.addEventListener("input", event => { if (!event.isComposing) check(); });
    input.addEventListener("compositionend", check);
}

export function setupCatalogTyping(input, button) {
    const rows = [
        ["KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight", "ضصثقفغعهخحجچ", "ًٌٍَُِّْ][}{"],
        ["KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote", "شسیبلاتنمکگ", "ؤئيإأآة«»:؛"],
        ["KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash", "ظطزرذدپو./", "كٓژٰ‌ٔء<>؟"]
    ];
    const persian = new Map();
    for (const [keys, plain, shifted] of rows) {
        keys.split(" ").forEach((key, index) => persian.set(key, [plain[index], shifted[index]]));
    }
    const pairs = {
        Backquote: ["`", "~"], Minus: ["-", "_"], Equal: ["=", "+"], BracketLeft: ["[", "{"], BracketRight: ["]", "}"],
        Backslash: ["\\", "|"], Semicolon: [";", ":"], Quote: ["'", '"'], Comma: [",", "<"], Period: [".", ">"], Slash: ["/", "?"]
    };
    const persianSymbols = { Backslash: ["پ", "|"], Backquote: ["\u200d", "\u200d"], Minus: ["-", "ـ"], Equal: ["=", "+"] };
    let isPersian = true;
    let altOnly = false;

    function toggleLanguage() {
        isPersian = !isPersian;
        button.textContent = isPersian ? "EN" : "فا";
        const label = "تغییر زبان تایپ به " + button.textContent;
        button.setAttribute("aria-label", label);
        button.title = label + " (Alt)";
        input.focus({ preventScroll: true });
    }

    function character(event) {
        const { code, shiftKey } = event;
        const shifted = Number(shiftKey);
        if (/^Numpad[0-9]$/.test(code)) return code.slice(-1);
        if (code === "Space") return isPersian && shiftKey ? "\u200c" : " ";
        if (/^Digit[0-9]$/.test(code)) {
            const digit = code.slice(-1);
            return shiftKey ? (isPersian ? ")!٬٫﷼٪×،*(" : ")!@#$%^&*(")[Number(digit)] : digit;
        }
        if (isPersian) return (persian.get(code) ?? persianSymbols[code])?.[shifted];
        if (/^Key[A-Z]$/.test(code)) return shiftKey !== event.getModifierState("CapsLock") ? code.slice(3) : code.slice(3).toLowerCase();
        return pairs[code]?.[shifted];
    }

    button.addEventListener("pointerdown", event => { if (event.button === 0) event.preventDefault(); });
    button.addEventListener("click", toggleLanguage);
    input.addEventListener("blur", () => { altOnly = false; });
    input.addEventListener("keydown", event => {
        altOnly = event.key === "Alt" && !event.ctrlKey && !event.metaKey && !event.shiftKey;
        if (input.readOnly || input.disabled || event.isComposing || event.defaultPrevented) return;
        if (altOnly) event.preventDefault();
        if (event.altKey || event.ctrlKey || event.metaKey || event.key.length !== 1) return;
        const mapped = character(event);
        if (mapped && mapped !== event.key && document.execCommand("insertText", false, mapped)) event.preventDefault();
    });
    input.addEventListener("keyup", event => {
        if (event.key !== "Alt" || !altOnly || input.readOnly || input.disabled) return;
        event.preventDefault();
        altOnly = false;
        toggleLanguage();
    });
}
