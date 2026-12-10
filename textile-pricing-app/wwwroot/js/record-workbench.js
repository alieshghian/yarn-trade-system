export function attachRecordWorkbench(form, actions, { canLeaveInvalid } = {}) {
    const buttons = new Map([...form.querySelectorAll("[data-record-action]")]
        .map(button => [button.dataset.recordAction, button]));
    const commandKeys = new Map([["F2", "copy-last"], ["F4", "copy-selected"],
        ["Insert", "edit"], ["Delete", "delete"]]);

    for (const [command, run] of Object.entries(actions)) {
        buttons.get(command)?.addEventListener("click", run);
    }

    const editorSelector = "[data-record-fields], .record-workbench-fields";
    const extraFieldsSelector = "[data-record-extra-fields]";
    const controls = "input:not([type=hidden], [type=button], [type=submit], [type=reset], [type=image]), select, textarea, [data-record-entry-control]";
    function editorOf(field) {
        return field.closest(editorSelector) || (field.closest(extraFieldsSelector) && form.querySelector(editorSelector));
    }

    function orderedFields(editor) {
        const extraFields = [...form.querySelectorAll(extraFieldsSelector)].flatMap(section => [...section.querySelectorAll(controls)]);
        return [...editor.querySelectorAll(controls), ...extraFields]
            .filter(field => !field.matches(':disabled, [readonly], [aria-disabled="true"]') &&
                !field.closest('[hidden], [inert], [aria-hidden="true"], [popover], .system-calendar') &&
                field.getClientRects().length && getComputedStyle(field).visibility === "visible")
            .map(field => {
                const layout = field.closest("[data-layout-id]");
                const section = (layout ?? field).parentElement.closest("[data-layout-section]") ?? layout;
                return { field, sectionOrder: field.closest(extraFieldsSelector) ? Infinity : Number(section?.dataset.focusOrder) || 0,
                    localOrder: Number(layout?.dataset.focusOrder) || 0, grid: layout?.closest(".layout-grid") };
            })
            .sort((a, b) => a.sectionOrder - b.sectionOrder || (a.grid === b.grid ? a.localOrder - b.localOrder : 0))
            .map(item => item.field);
    }

    function focusField(field, confirmChoice = false) {
        if (!field) return;
        field.focus();
        if (confirmChoice && document.activeElement === field) field.dispatchEvent(new Event("record:enter-field"));
    }

    function canAdvance(field) {
        if (!field?.willValidate || field.closest(".system-date-input") || field.matches('[type="date"]') || field.validity.valid) return true;
        const message = field.parentElement.querySelector("[data-field-error]");
        if (message?.textContent.trim()) {
            field.focus();
        } else field.reportValidity();
        return false;
    }

    function focusNextField(field, confirmChoice = true) {
        const editor = editorOf(field);
        if (!editor || !canAdvance(field)) return;
        const fields = orderedFields(editor);
        const index = fields.indexOf(field);
        if (index >= 0) {
            const next = fields.slice(index + 1).find(next => !next.closest('[data-enter-enabled="false"]'));
            focusField(next, confirmChoice);
        }
    }

    function guardPointerAdvance(event) {
        if (event.button !== 0 || form.dataset.recordMode !== "entry") return;
        const field = document.activeElement;
        const target = event.target.closest(controls) ?? event.target.closest("label")?.control;
        const editor = editorOf(field);
        if (!target || !editor || editorOf(target) !== editor || !field.willValidate || field.validity.valid) return;
        if (target !== field && orderedFields(editor).includes(target) && !canLeaveInvalid?.(field, target) && !canAdvance(field)) {
            event.preventDefault();
            event.stopPropagation();
        }
    }
    form.addEventListener("pointerdown", guardPointerAdvance, true);
    form.addEventListener("click", guardPointerAdvance, true);
    form.addEventListener("focusout", event => {
        const field = event.target, next = event.relatedTarget;
        if (form.dataset.recordMode !== "entry" || !field.willValidate || field.validity.valid ||
            !(next instanceof HTMLElement) || !form.contains(next) || !next.matches(controls) || !editorOf(next) ||
            canLeaveInvalid?.(field, next)) return;
        queueMicrotask(() => { if (field.isConnected && form.dataset.recordMode === "entry") canAdvance(field); });
    });

    form.addEventListener("keydown", event => {
        const editor = editorOf(event.target);
        if (!editor || form.dataset.recordMode !== "entry") return;
        const field = event.target;
        if (field instanceof HTMLSelectElement && !field.disabled && !event.defaultPrevented && !event.isComposing) {
            const plainEnter = event.key === "Enter" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
            const openShortcut = event.key === "ArrowDown" && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
            if ((plainEnter && (!field.value || form.hasAttribute("data-enter-opens-selects"))) || openShortcut) {
                event.preventDefault();
                openEntrySelect(field, focusNextField);
                return;
            }
        }
        if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey &&
            !event.defaultPrevented && !event.isComposing) {
            const previous = event.shiftKey && canLeaveInvalid ? orderedFields(editor) : [];
            const target = previous[previous.indexOf(field) - 1];
            if (!(target && canLeaveInvalid(field, target)) && !canAdvance(field)) event.preventDefault();
            return;
        }
        if (field instanceof HTMLTextAreaElement && event.key === "Enter") return;
        const navigation = ["Enter", "ArrowLeft", "ArrowRight"];
        if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            !navigation.includes(event.key)) return;
        const fields = orderedFields(editor);
        const eligible = fields.filter(field => !field.closest('[data-enter-enabled="false"]'));
        const index = fields.indexOf(field);
        if (index === -1 || (event.key === "Enter" && field.hasAttribute("data-record-entry-control"))) return;
        const backward = event.key === "ArrowRight";
        const closedLookup = field.matches('[role="combobox"][aria-expanded="false"]') && field.value === field.defaultValue;
        if (field.matches('[role="combobox"][aria-expanded="true"]')) return;
        if (event.key !== "Enter" && field instanceof HTMLInputElement && field.selectionStart !== null && !closedLookup) {
            const towardEnd = event.key === (getComputedStyle(field).direction === "rtl" ? "ArrowLeft" : "ArrowRight");
            const atEdge = field.selectionStart === field.selectionEnd &&
                field.selectionStart === (towardEnd ? field.value.length : 0);
            if (!atEdge && !(field.selectionStart === 0 && field.selectionEnd === field.value.length)) return;
        }
        event.preventDefault();
        if (event.key === "Enter" && event.repeat) return;
        const adjacent = backward ? fields.slice(0, index).reverse() : fields.slice(index + 1);
        const next = adjacent.find(field => eligible.includes(field));
        if (!(backward && next && canLeaveInvalid?.(field, next)) && !canAdvance(field)) return;
        focusField(next, event.key === "Enter");
    });

    form.addEventListener("keydown", event => {
        if (event.defaultPrevented || event.repeat || event.isComposing ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const key = event.key;
        if (["Insert", "Delete"].includes(key) && event.target.closest("input,select,textarea,[contenteditable]")) return;
        const button = buttons.get(commandKeys.get(key));
        if (!button || button.disabled || button.hidden) return;
        event.preventDefault();
        button.click();
    });

    setupPaneGrips(form);
    setupRecordSplit(form);
    return {
        buttons,
        focusNextField,
        focusEntryField(field) {
            if (!field) return;
            field.focus({ preventScroll: true });
            const viewport = field.closest(".record-editor-viewport");
            if (!viewport) return;
            const bounds = viewport.getBoundingClientRect();
            const fieldBounds = field.getBoundingClientRect();
            if (fieldBounds.top < bounds.top) viewport.scrollTop += fieldBounds.top - bounds.top;
            else if (fieldBounds.bottom > bounds.bottom) viewport.scrollTop += fieldBounds.bottom - bounds.bottom;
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

// The browser's native popup consumes the confirming Enter. Use an in-page
// list for keyboard activation so confirmation also advances an unchanged value.
function openEntrySelect(field, advance) {
    const popup = document.createElement("div");
    const choices = document.createElement("select");
    const options = [...field.options];
    if (!options.some(option => !option.matches(":disabled"))) return;
    popup.setAttribute("popover", "auto");
    popup.setAttribute("data-no-f3", "");
    popup.className = "record-entry-select-menu";
    choices.className = "form-select";
    choices.size = Math.min(8, Math.max(2, options.length));
    choices.setAttribute("aria-label", field.getAttribute("aria-label") ||
        [...field.labels].map(label => label.textContent.trim()).join(" ") || "گزینه‌ها");
    choices.replaceChildren(...[...field.children].map(child => child.cloneNode(true)));
    choices.selectedIndex = field.selectedIndex;
    popup.append(choices);
    field.parentElement.append(popup);

    function close() {
        if (popup.matches(":popover-open")) popup.hidePopover();
        popup.remove();
        field.focus({ preventScroll: true });
    }

    function commit() {
        const option = options[choices.selectedIndex];
        if (!option || option.matches(":disabled")) return;
        const changed = field.selectedIndex !== choices.selectedIndex;
        field.selectedIndex = choices.selectedIndex;
        close();
        if (changed) {
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (field.reportValidity()) advance(field);
    }

    popup.addEventListener("toggle", () => {
        if (!popup.matches(":popover-open")) popup.remove();
    });
    choices.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === "Escape" || event.key === "Tab") {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Enter") commit();
            else close();
        }
    });
    choices.addEventListener("click", event => {
        if (event.target instanceof HTMLOptionElement) commit();
    });

    const rect = field.getBoundingClientRect();
    popup.style.width = Math.min(Math.max(rect.width, 160), window.innerWidth - 16) + "px";
    popup.showPopover();
    const width = popup.offsetWidth;
    const height = popup.offsetHeight;
    popup.style.left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)) + "px";
    popup.style.top = (rect.bottom + height + 4 <= window.innerHeight
        ? rect.bottom + 4 : Math.max(4, rect.top - height - 4)) + "px";
    choices.focus({ preventScroll: true });
}

function setupRecordSplit(form) {
    const grip = form.querySelector(":scope > [data-record-split-grip]");
    if (!grip) return;
    const editor = form.querySelector(":scope > .record-workbench-editor");
    const key = form.dataset.preferencesKey + ".splitHeightV2";
    const property = "--record-split-height";
    try {
        const saved = Number(localStorage.getItem(key));
        if (saved > 0) resize(saved);
    } catch { /* Use the natural height. */ }

    function resize(height, interactive = false) {
        const frame = form.parentElement;
        if (interactive && form.hasAttribute("data-fabric-expanded"))
            form.setAttribute("data-fabric-split-override", "");
        // If the natural form already extends past a short frame, keep its
        // measured space available while the divider redistributes it.
        if (!form.hasAttribute("data-record-split-adjusted") && frame.scrollHeight > frame.clientHeight + 2) {
            form.style.setProperty("--record-split-floor", form.getBoundingClientRect().height + "px");
        }
        form.setAttribute("data-record-split-adjusted", "");
        editor.style.setProperty(property, Math.max(0, Math.round(height)) + "px");
    }

    function save() {
        try { localStorage.setItem(key, String(Math.round(editor.getBoundingClientRect().height))); }
        catch { /* Keep the session height. */ }
    }

    grip.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        event.preventDefault();
        grip.focus({ preventScroll: true });
        grip.setPointerCapture(event.pointerId);
        const initial = editor.getBoundingClientRect().height;
        const start = event.clientY;
        let moved = false;
        function move(next) {
            if (next.clientY === start && !moved) return;
            moved = true;
            resize(initial + next.clientY - start, true);
        }
        grip.addEventListener("pointermove", move);
        grip.addEventListener("lostpointercapture", () => {
            grip.removeEventListener("pointermove", move);
            if (moved) save();
        }, { once: true });
    });
    grip.addEventListener("keydown", event => {
        if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
        event.preventDefault();
        resize(editor.getBoundingClientRect().height + (event.key === "ArrowDown" ? 8 : -8), true);
        save();
    });
    grip.addEventListener("dblclick", () => {
        form.removeAttribute("data-record-split-adjusted");
        form.removeAttribute("data-fabric-split-override");
        editor.style.removeProperty(property);
        form.style.removeProperty("--record-split-floor");
        const viewport = editor.querySelector(".record-editor-viewport") ?? editor;
        viewport.scrollTop = 0;
        try { localStorage.removeItem(key); } catch { /* Keep the default for this session. */ }
    });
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
