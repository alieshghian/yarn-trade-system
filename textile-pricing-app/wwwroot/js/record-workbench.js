export function attachRecordWorkbench(form, actions) {
    const editor = form.querySelector("[data-record-fields]");
    const buttons = new Map([...form.querySelectorAll("[data-record-action]")]
        .map(button => [button.dataset.recordAction, button]));
    const commandKeys = new Map([["Space", "new"], ["F2", "copy-last"], ["F4", "copy-selected"]]);

    for (const [command, run] of Object.entries(actions)) {
        buttons.get(command)?.addEventListener("click", run);
    }

    editor.addEventListener("keydown", event => {
        const navigation = ["Enter", "ArrowLeft", "ArrowRight"];
        if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            !navigation.includes(event.key)) return;
        const fields = [...editor.querySelectorAll("input:not([type=hidden]), select")]
            .filter(field => !field.disabled && !field.readOnly && field.getClientRects().length);
        const field = event.target;
        const index = fields.indexOf(field);
        if (index === -1) return;
        const backward = event.key === "ArrowRight";
        if (event.key !== "Enter" && field instanceof HTMLInputElement && field.selectionStart !== null) {
            const towardEnd = event.key === (getComputedStyle(field).direction === "rtl" ? "ArrowLeft" : "ArrowRight");
            const atEdge = field.selectionStart === field.selectionEnd &&
                field.selectionStart === (towardEnd ? field.value.length : 0);
            if (!atEdge && !(field.selectionStart === 0 && field.selectionEnd === field.value.length)) return;
        }
        event.preventDefault();
        if ((!backward || index === 0) && !field.reportValidity()) return;
        fields[index + (backward ? -1 : 1)]?.focus();
    });

    form.addEventListener("keydown", event => {
        if (event.defaultPrevented || event.repeat || event.isComposing ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const key = event.code === "Space" ? "Space" : event.key;
        if (key === "Space" && event.target.closest("input,select,textarea,button,summary,[contenteditable],[role=menu]")) return;
        const button = buttons.get(commandKeys.get(key));
        if (!button || button.disabled) return;
        event.preventDefault();
        button.click();
    });

    return buttons;
}
