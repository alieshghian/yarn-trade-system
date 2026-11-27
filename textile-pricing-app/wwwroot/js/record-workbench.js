export function attachRecordWorkbench(form, actions) {
    const buttons = new Map([...form.querySelectorAll("[data-record-action]")]
        .map(button => [button.dataset.recordAction, button]));
    const commandKeys = new Map([["Space", "new"], ["F2", "copy-last"], ["F4", "copy-selected"],
        ["Insert", "edit"], ["Delete", "delete"]]);

    for (const [command, run] of Object.entries(actions)) {
        buttons.get(command)?.addEventListener("click", run);
    }

    function orderedFields(editor) {
        return [...editor.querySelectorAll("input:not([type=hidden]), select, [data-record-entry-control]")]
            .filter(field => !field.disabled && !field.readOnly && !field.closest("[popover], .system-calendar") && field.getClientRects().length)
            .map(field => {
                const layout = field.closest("[data-layout-id]");
                const section = layout?.parentElement.closest("[data-layout-section]") ?? layout;
                return { field, sectionOrder: Number(section?.dataset.focusOrder) || 0,
                    localOrder: Number(layout?.dataset.focusOrder) || 0, grid: layout?.closest(".layout-grid") };
            })
            .sort((a, b) => a.sectionOrder - b.sectionOrder || (a.grid === b.grid ? a.localOrder - b.localOrder : 0))
            .map(item => item.field);
    }

    function focusField(field) {
        if (!field) return;
        field.focus();
        if (field instanceof HTMLInputElement && field.type === "number" && field.value !== "") field.select();
    }

    form.addEventListener("keydown", event => {
        const editor = event.target.closest("[data-record-fields], .record-workbench-fields");
        if (!editor || form.dataset.recordMode !== "entry") return;
        const field = event.target;
        if (field instanceof HTMLSelectElement && !field.disabled && !event.defaultPrevented && !event.isComposing) {
            const plainEnter = event.key === "Enter" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
            const openShortcut = event.key === "ArrowDown" && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
            if ((plainEnter && (!field.value || form.hasAttribute("data-enter-opens-selects"))) || openShortcut) {
                try {
                    field.showPicker();
                    event.preventDefault();
                } catch {
                    if (plainEnter) {
                        event.preventDefault();
                        field.reportValidity();
                    }
                }
                return;
            }
        }
        const navigation = ["Enter", "ArrowLeft", "ArrowRight"];
        if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            !navigation.includes(event.key)) return;
        const fields = orderedFields(editor);
        const eligible = fields.filter(field => !field.closest('[data-enter-enabled="false"]'));
        const index = fields.indexOf(field);
        if (index === -1 || (event.key === "Enter" && field.hasAttribute("data-record-entry-control"))) return;
        const backward = event.key === "ArrowRight";
        if (event.key !== "Enter" && field instanceof HTMLInputElement && field.selectionStart !== null) {
            const towardEnd = event.key === (getComputedStyle(field).direction === "rtl" ? "ArrowLeft" : "ArrowRight");
            const atEdge = field.selectionStart === field.selectionEnd &&
                field.selectionStart === (towardEnd ? field.value.length : 0);
            if (!atEdge && !(field.selectionStart === 0 && field.selectionEnd === field.value.length)) return;
        }
        event.preventDefault();
        if ((!backward || index === 0) && field.reportValidity && !field.reportValidity()) return;
        const adjacent = backward ? fields.slice(0, index).reverse() : fields.slice(index + 1);
        focusField(adjacent.find(field => eligible.includes(field)));
    });

    form.addEventListener("keydown", event => {
        if (event.defaultPrevented || event.repeat || event.isComposing ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const key = event.code === "Space" ? "Space" : event.key;
        if (key === "Space" && event.target.closest("button,summary,[role=menu]") ||
            ["Space", "Insert", "Delete"].includes(key) && event.target.closest("input,select,textarea,[contenteditable]")) return;
        const button = buttons.get(commandKeys.get(key));
        if (!button || button.disabled || button.hidden) return;
        event.preventDefault();
        button.click();
    });

    setupPaneGrips(form);
    return {
        buttons,
        focusNextField(field) {
            const editor = field.closest("[data-record-fields], .record-workbench-fields");
            if (!editor) return;
            const fields = orderedFields(editor);
            const index = fields.indexOf(field);
            if (index >= 0) focusField(fields.slice(index + 1).find(next => !next.closest('[data-enter-enabled="false"]')));
        },
        setMode(mode) {
            form.dataset.recordMode = mode;
            form.toggleAttribute("data-no-f3", mode !== "entry");
            for (const button of buttons.values()) {
                const actionMode = button.dataset.recordActionMode;
                button.hidden = actionMode !== "both" && actionMode !== mode;
            }
        }
    };
}

function setupPaneGrips(form) {
    for (const grip of form.querySelectorAll("[data-record-resize]")) {
        const selector = grip.dataset.recordResize;
        const storage = form.dataset.preferencesKey + ".height." + selector;
        let height;
        try { height = Number(localStorage.getItem(storage)) || undefined; } catch { /* Session settings remain usable. */ }
        const observer = new MutationObserver(apply);
        if (height) observer.observe(form, { childList: true, subtree: true });
        function apply() {
            const pane = form.querySelector(selector);
            if (pane && height) {
                pane.style.setProperty("--record-pane-height", height + "px");
                observer.disconnect();
            }
        }
        apply();
        function update(next, save) {
            height = Math.round(Math.max(100, Math.min(window.innerHeight - 100, next)));
            apply();
            if (save) try { localStorage.setItem(storage, String(height)); } catch { /* Keep the current size. */ }
        }
        grip.addEventListener("pointerdown", event => {
            const pane = form.querySelector(selector);
            if (event.button !== 0 || !pane) return;
            event.preventDefault();
            const initial = pane.getBoundingClientRect().height;
            const start = event.clientY;
            grip.setPointerCapture(event.pointerId);
            grip.onpointermove = move => update(initial + move.clientY - start, false);
            grip.onpointerup = end => update(initial + end.clientY - start, true);
            grip.onlostpointercapture = () => { grip.onpointermove = null; grip.onpointerup = null; };
        });
        grip.addEventListener("keydown", event => {
            const pane = form.querySelector(selector);
            if (!pane || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            update(pane.getBoundingClientRect().height + (event.key === "ArrowDown" ? 8 : -8), true);
        });
        grip.addEventListener("dblclick", () => {
            height = undefined;
            observer.disconnect();
            form.querySelector(selector)?.style.removeProperty("--record-pane-height");
            try { localStorage.removeItem(storage); } catch { /* Keep the default for this session. */ }
        });
    }
}
