export function attachProductionLookup(popup, { input, anchor = input, adjacent, selected, load, makeOption, noun, keepSelection = false, highlightUnfiltered = true, minimumWidth = 0, sizePreference }) {
    const results = popup.querySelector("[role=listbox]");
    const status = results.querySelector("[data-catalog-empty]");
    const isOpen = () => popup.matches(":popover-open");
    let options = [];
    let active = -1;
    let previewOnly = false;
    let request;
    let timer;
    let ready;
    let loading = false;
    let next;
    let query;
    let preferredSize;
    let drag;
    const minimumResizeWidth = 160;
    let expanded = false;
    const existingExpand = popup.querySelector("[data-lookup-expand]");
    const expand = existingExpand ?? document.createElement("button");
    const grip = popup.querySelector("[data-lookup-resize]") ?? document.createElement("button");
    if (!existingExpand) {
        const toolbar = document.createElement("div");
        toolbar.className = "production-lookup-actions";
        expand.type = "button";
        expand.dataset.lookupExpand = "";
        toolbar.append(expand);
        popup.append(toolbar);
    }
    if (!grip.parentElement) {
        grip.type = "button";
        grip.dataset.lookupResize = "";
        grip.setAttribute("aria-label", "تغییر اندازهٔ فهرست");
        popup.append(grip);
    }
    popup.classList.add("production-lookup-resizable");
    const listeners = new AbortController();

    function highlight(index, { scroll = true, preview = false } = {}) {
        if (index === active && preview === previewOnly) return;
        previewOnly = preview;
        options[active]?.removeAttribute("data-highlighted");
        active = index;
        const option = options[index];
        if (option) {
            option.dataset.highlighted = "true";
            input()?.setAttribute("aria-activedescendant", option.id);
            if (scroll) option.scrollIntoView({ block: "nearest" });
        } else input()?.removeAttribute("aria-activedescendant");
    }

    async function append(controller, cursor) {
        if (loading || !isOpen()) return;
        loading = true;
        status.hidden = options.length > 0;
        status.textContent = "در حال بارگذاری " + noun + "…";
        try {
            const page = await load(query, cursor, controller.signal);
            if (controller.signal.aborted) return;
            next = page.next;
            for (const row of page.items) {
                const option = makeOption(row);
                option.setAttribute("aria-selected", String((highlightUnfiltered || !query.trim()) && option.dataset.productId === selected()));
                status.before(option);
                options.push(option);
            }
            status.hidden = options.length > 0;
            status.textContent = "نتیجه‌ای پیدا نشد.";
            if (options.length && (active < 0 || previewOnly)) {
                const hasQuery = Boolean(query.trim());
                const committed = hasQuery ? -1 : options.findIndex(option => option.getAttribute("aria-selected") === "true");
                const preview = committed < 0 && !hasQuery && (!highlightUnfiltered || (keepSelection && Boolean(selected())));
                highlight(Math.max(0, committed), { preview });
            }
        } catch {
            if (!controller.signal.aborted) {
                status.hidden = false;
                status.textContent = "دریافت فهرست " + noun + " انجام نشد.";
            }
        } finally {
            if (!controller.signal.aborted) loading = false;
        }
    }

    function cancel() {
        request?.abort();
        clearTimeout(timer);
    }

    function followOption(event) {
        const option = event.target.closest("[role=option]");
        const index = options.indexOf(option);
        if (index >= 0) highlight(index, { scroll: false });
    }

    results.addEventListener("pointermove", followOption, { signal: listeners.signal });
    results.addEventListener("focusin", followOption, { signal: listeners.signal });
    results.addEventListener("scroll", () => {
        if (next != null && results.scrollHeight - results.scrollTop - results.clientHeight < 80)
            void append(request, next);
    });

    function savedSize() {
        try {
            const size = JSON.parse(localStorage.getItem(sizePreference));
            return Number.isFinite(size?.width) && Number.isFinite(size?.height) ? size : undefined;
        } catch { return undefined; }
    }

    function saveSize() {
        if (!sizePreference) return;
        try { localStorage.setItem(sizePreference, JSON.stringify(preferredSize)); } catch { }
    }

    function position() {
        const field = anchor();
        if (!field) return;
        const rect = field.getBoundingClientRect();
        const sibling = adjacent?.()?.getBoundingClientRect();
        const sameRow = sibling?.width && sibling.bottom > rect.top && sibling.top < rect.bottom;
        const right = sameRow ? Math.max(rect.right, sibling.right) : rect.right;
        const left = sameRow ? Math.min(rect.left, sibling.left) : rect.left;
        const viewportWidth = document.documentElement.clientWidth;
        const defaultWidth = existingExpand ? Math.max(320, right - left) : rect.width;
        const size = sizePreference && !drag ? savedSize() ?? preferredSize : preferredSize;
        const width = Math.min(viewportWidth - 16, sizePreference && size && !expanded
            ? Math.max(minimumResizeWidth, size.width)
            : Math.max(defaultWidth, minimumWidth, expanded ? 680 : size?.width ?? 0));
        const top = sameRow ? Math.min(rect.top, sibling.top) : rect.top;
        const bottom = sameRow ? Math.max(rect.bottom, sibling.bottom) : rect.bottom;
        const below = window.innerHeight - bottom;
        const above = top;
        const placeAbove = below < 240 && above > below;
        const available = placeAbove ? above : below;
        const docked = available < 115;
        const height = Math.max(0, (docked ? window.innerHeight - 16 : available - 12));
        const requestedHeight = expanded ? height : size?.height;
        popup.style.width = width + "px";
        popup.style.left = Math.max(8, Math.min(right - width, viewportWidth - width - 8)) + "px";
        popup.style.maxHeight = Math.min(requestedHeight ?? 320, height) + "px";
        popup.style.height = requestedHeight === undefined ? "" : Math.min(Math.max(180, requestedHeight), height) + "px";
        popup.style.top = docked ? "8px" : placeAbove ? "auto" : bottom + 4 + "px";
        popup.style.bottom = placeAbove && !docked ? window.innerHeight - top + 4 + "px" : "auto";
        popup.toggleAttribute("data-lookup-above", placeAbove && !docked);
        expand.setAttribute("aria-pressed", String(expanded));
        expand.textContent = expanded ? "اندازهٔ عادی" : "بزرگ‌نمایی";
    }

    expand.addEventListener("pointerdown", event => { if (event.button === 0) event.preventDefault(); });
    expand.addEventListener("keydown", event => { if (event.key === "Enter") event.stopPropagation(); });
    expand.addEventListener("click", () => {
        expanded = !expanded;
        position();
        input()?.focus({ preventScroll: true });
    });
    function resize(width, height) {
        expanded = false;
        preferredSize = { width, height: Math.max(180, height) };
        if (drag) drag.resized = true;
        else saveSize();
        position();
    }
    grip.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const rect = popup.getBoundingClientRect();
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, width: rect.width, height: rect.height,
            above: popup.hasAttribute("data-lookup-above") };
        grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener("pointermove", event => {
        if (drag?.id !== event.pointerId) return;
        resize(drag.width + drag.x - event.clientX, drag.height + (event.clientY - drag.y) * (drag.above ? -1 : 1));
    });
    grip.addEventListener("lostpointercapture", () => {
        if (drag?.resized) saveSize();
        drag = undefined;
    });
    grip.addEventListener("keydown", event => {
        const dx = event.key === "ArrowLeft" ? 16 : event.key === "ArrowRight" ? -16 : 0;
        const dy = event.key === "ArrowDown" ? 16 : event.key === "ArrowUp" ? -16 : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = popup.getBoundingClientRect();
        resize(rect.width + dx, rect.height + dy * (popup.hasAttribute("data-lookup-above") ? -1 : 1));
    });

    window.addEventListener("resize", () => { if (isOpen()) position(); }, { signal: listeners.signal });
    window.addEventListener("scroll", event => {
        if (isOpen() && !popup.contains(event.target)) position();
    }, { capture: true, signal: listeners.signal });

    return {
        position, cancel,
        dispose() { cancel(); listeners.abort(); },
        get waiting() { return loading; },
        get ready() { return ready; },
        get highlighted() { return previewOnly ? undefined : options[active]; },
        move(step) {
            if (!options.length) return;
            if (step > 0 && active === options.length - 1 && next != null) {
                void append(request, next);
                return;
            }
            highlight(active < 0 ? (step > 0 ? 0 : options.length - 1) : (active + step + options.length) % options.length);
        },
        filter(text, immediate = false) {
            cancel();
            query = text;
            request = new AbortController();
            const controller = request;
            highlight(-1);
            options.forEach(option => option.remove());
            options = [];
            next = null;
            loading = false;
            status.hidden = false;
            status.textContent = "در حال بارگذاری " + noun + "…";
            ready = undefined;
            if (immediate) ready = append(controller, 0);
            else timer = setTimeout(() => void append(controller, 0), 200);
        }
    };
}

export function mountProductionChoice(source, { mountLookupSearch, choiceMatches, advance, preferred, addChoice, locked, insertUrl, refreshChoices, onChoose, matchValues, actions, sizePreference }) {
    const id = source.id + "-choices";
    const label = source.labels[0];
    const name = label?.textContent.trim() || source.getAttribute("aria-label") || source.name;
    const anchor = document.createElement("button");
    anchor.type = "button";
    anchor.className = "form-control form-select production-choice-trigger";
    anchor.setAttribute("role", "combobox");
    anchor.setAttribute("aria-label", "باز کردن فهرست " + name);
    anchor.setAttribute("aria-haspopup", "listbox");
    anchor.setAttribute("aria-controls", id);
    anchor.setAttribute("aria-expanded", "false");
    anchor.setAttribute("data-record-entry-control", "");
    anchor.setAttribute("data-enter-control", "");
    if (source.required) anchor.setAttribute("aria-required", "true");
    if (insertUrl) anchor.setAttribute("aria-keyshortcuts", "Insert");
    source.after(anchor);
    source.hidden = true;

    const popup = document.createElement("div");
    popup.className = "production-lookup-popup";
    popup.toggleAttribute("data-saved-lookup-size", Boolean(sizePreference));
    popup.setAttribute("popover", "auto");
    popup.setAttribute("data-no-f3", "");
    const searchHost = document.createElement("div");
    searchHost.className = "production-lookup-search";
    const searchSource = document.createElement("input");
    searchSource.type = "search";
    searchSource.placeholder = "جست‌وجوی " + name;
    searchSource.setAttribute("aria-label", searchSource.placeholder);
    searchSource.setAttribute("aria-controls", id);
    searchHost.append(searchSource);
    const results = document.createElement("div");
    results.id = id;
    results.className = "production-lookup-results";
    results.setAttribute("role", "listbox");
    results.setAttribute("aria-label", name);
    const status = document.createElement("p");
    status.setAttribute("data-catalog-empty", "");
    status.setAttribute("role", "status");
    results.append(status);
    popup.append(searchHost, results);
    let addButton, addFields, baseUnit, addMessage, confirmAdd;
    if (actions?.length) {
        const toolbar = document.createElement("div");
        toolbar.className = "production-lookup-actions";
        toolbar.append(...actions);
        popup.append(toolbar);
    }
    if (addChoice) {
        const addActions = document.createElement("div");
        addActions.className = "production-lookup-actions production-choice-add";
        addButton = document.createElement("button");
        addButton.type = "button";
        addButton.className = "btn btn-sm";
        addButton.textContent = addChoice.label;
        if (!addChoice.bases) addButton.dataset.explicitSave = "";
        addButton.hidden = true;
        addFields = document.createElement("div");
        addFields.hidden = true;
        baseUnit = document.createElement("select");
        baseUnit.className = "form-select";
        baseUnit.setAttribute("aria-label", "واحد معادل");
        baseUnit.append(new Option("واحد معادل را انتخاب کنید", ""));
        for (const [value, label] of addChoice.bases ?? []) baseUnit.append(new Option(label, value));
        confirmAdd = document.createElement("button");
        confirmAdd.type = "button";
        confirmAdd.className = "btn btn-sm";
        confirmAdd.textContent = addChoice.confirmLabel ?? "ثبت واحد";
        confirmAdd.dataset.explicitSave = "";
        addMessage = document.createElement("small");
        addMessage.className = "text-danger";
        addMessage.setAttribute("role", "status");
        if (addChoice.bases) addFields.append(baseUnit);
        addFields.append(confirmAdd, addMessage);
        addActions.append(addButton, addFields);
        popup.append(addActions);
    }
    source.form.append(popup);
    const unmountSearch = mountLookupSearch(searchHost);
    const input = () => searchHost.querySelector("input");

    const feedback = document.createElement("span");
    feedback.id = source.id + "-choice-error";
    feedback.className = "text-danger production-choice-error";
    feedback.setAttribute("role", "alert");
    feedback.hidden = true;
    anchor.after(feedback);
    anchor.setAttribute("aria-describedby", feedback.id);

    const lookup = attachProductionLookup(popup, {
        input, anchor: () => anchor, selected: () => source.value, noun: name, sizePreference,
        load(query) {
            const items = [...source.options].filter(option =>
                option.value && !option.disabled && choiceMatches(query, [option.text, option.value, ...(matchValues?.(option) ?? [])]));
            const term = query.trim().normalize("NFKC").toLowerCase();
            const top = term ? items.findIndex(option =>
                [option.text, option.value].some(label => label.trim().normalize("NFKC").toLowerCase() === term))
                : !source.value && preferred ? items.findIndex(option => option.value === preferred()) : -1;
            if (top > 0) items.unshift(...items.splice(top, 1));
            if (addButton) addButton.hidden = !query.trim() || items.length !== 0;
            return { items, next: null };
        },
        makeOption(item) {
            const option = document.createElement("button");
            option.type = "button";
            option.id = id + "-" + item.index;
            option.tabIndex = -1;
            option.setAttribute("role", "option");
            option.dataset.productId = item.value;
            option.textContent = item.text;
            return option;
        }
    });
    const open = () => {
        if (anchor.disabled || popup.matches(":popover-open")) return;
        feedback.hidden = true;
        anchor.removeAttribute("aria-invalid");
        if (addButton) {
            addButton.hidden = addFields.hidden = true;
            baseUnit.value = addMessage.textContent = "";
        }
        input().value = "";
        lookup.position();
        popup.showPopover();
        anchor.setAttribute("aria-expanded", "true");
        input().focus({ preventScroll: true });
        lookup.filter("", true);
        refreshChoices?.().then(changed => {
            if (changed && popup.matches(":popover-open")) lookup.filter(input().value, true);
        }).catch(() => {});
    };
    const close = (restoreFocus = false) => {
        lookup.cancel();
        if (popup.matches(":popover-open")) popup.hidePopover();
        anchor.setAttribute("aria-expanded", "false");
        if (restoreFocus) anchor.focus({ preventScroll: true });
    };
    const render = () => {
        const suggested = !source.value && !source.disabled && preferred && [...source.options]
            .find(option => option.value === preferred() && option.value && !option.disabled);
        anchor.textContent = suggested ? suggested.text : source.selectedOptions[0]?.text || "انتخاب کنید";
        anchor.disabled = source.disabled || locked?.() === true;
        if (anchor.disabled) close();
        if (source.value || source.disabled) {
            feedback.hidden = true;
            anchor.removeAttribute("aria-invalid");
        }
    };
    const choose = (option, confirmNext = false) => {
        if (!option) return;
        if (source.value !== option.dataset.productId) {
            source.value = option.dataset.productId;
            source.dispatchEvent(new Event("input", { bubbles: true }));
            source.dispatchEvent(new Event("change", { bubbles: true }));
        }
        close(true);
        onChoose?.(source.selectedOptions[0]);
        advance?.(anchor, confirmNext);
    };
    const openRelated = event => {
        if (!insertUrl || event.key !== "Insert" || anchor.disabled || event.altKey || event.repeat) return false;
        event.preventDefault();
        event.stopPropagation();
        close(true);
        window.open(insertUrl, "_blank", "noopener");
        return true;
    };
    if (addButton) {
        const save = async () => {
            if (confirmAdd.disabled) return;
            const query = input().value.trim();
            if (!query) return;
            if (addChoice.bases && !baseUnit.value) {
                addMessage.textContent = "واحد معادل را انتخاب کنید.";
                baseUnit.focus();
                return;
            }
            confirmAdd.disabled = true;
            addButton.disabled = true;
            try {
                const added = await addChoice.save(query, baseUnit.value);
                let option = [...source.options].find(item => item.value === added.value);
                if (!option) {
                    option = new Option(added.label, added.value);
                    if (added.system) option.dataset.countSystem = added.system;
                    source.add(option);
                }
                if (popup.matches(":popover-open") && input().value.trim() === query) choose({ dataset: { productId: option.value } });
            } catch (error) {
                addMessage.textContent = error.message || "ثبت انجام نشد.";
                addFields.hidden = false;
            } finally {
                confirmAdd.disabled = false;
                addButton.disabled = false;
            }
        };
        addButton.addEventListener("click", () => {
            addFields.hidden = false;
            if (addChoice.bases) baseUnit.focus();
            else void save();
        });
        confirmAdd.addEventListener("click", save);
    }
    const controller = new AbortController();
    const { signal } = controller;
    anchor.addEventListener("click", open);
    const enterAdvances = source.hasAttribute("data-choice-enter-advances");
    anchor.addEventListener("record:enter-field", () => { if (!enterAdvances && source.value) open(); });
    anchor.addEventListener("keydown", event => {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (openRelated(event)) return;
        if (event.key === "Enter" || event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (event.key === "Enter" && event.repeat) return;
            if (enterAdvances && event.key === "Enter") advance?.(anchor);
            else open();
        }
    });
    label?.addEventListener("click", event => { event.preventDefault(); open(); }, { signal });
    source.addEventListener("change", render, { signal });
    source.addEventListener("catalog:refresh", render, { signal });
    source.addEventListener("invalid", event => {
        event.preventDefault();
        if (anchor.disabled || popup.matches(":popover-open")) return;
        feedback.textContent = name + " را از فهرست انتخاب کنید.";
        feedback.hidden = false;
        anchor.setAttribute("aria-invalid", "true");
        anchor.focus({ preventScroll: true });
    }, { signal });
    popup.addEventListener("input", event => {
        if (event.target !== input()) return;
        if (addFields) addFields.hidden = true;
        lookup.filter(input().value, true);
    });
    popup.addEventListener("keydown", event => {
        if (event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (openRelated(event)) return;
        if ((addFields?.contains(event.target) || actions?.includes(event.target) ||
            event.target === addButton || event.target.closest("[data-lookup-expand], [data-lookup-resize]")) &&
            event.key !== "Escape") return;
        if (!["Escape", "Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") close(true);
        else if (event.key === "Enter") {
            if (event.repeat) return;
            if (lookup.highlighted) choose(lookup.highlighted, true);
            else if (lookup.waiting) {
                const query = input().value;
                lookup.ready?.then(() => {
                    if (popup.matches(":popover-open") && input().value === query) choose(lookup.highlighted, true);
                });
            } else if (addButton && !addButton.hidden) {
                if (addChoice.bases) addButton.click();
                else addButton.focus();
            }
        }
        else lookup.move(event.key === "ArrowDown" ? 1 : -1);
    });
    popup.addEventListener("click", event => choose(event.target.closest("[role=option]")));
    popup.addEventListener("toggle", () => {
        if (!popup.matches(":popover-open")) close();
    });
    popup.addEventListener("focusout", event => {
        if (event.relatedTarget && !popup.contains(event.relatedTarget)) close();
    });
    const observer = new MutationObserver(render);
    observer.observe(source, { attributes: true, attributeFilter: ["disabled"], childList: true, subtree: true });
    render();
    return { render, open, focus() { anchor.focus({ preventScroll: true }); },
        reload() { if (popup.matches(":popover-open")) lookup.filter(input().value, true); }, dispose() {
        controller.abort();
        observer.disconnect();
        lookup.dispose();
        unmountSearch?.();
        popup.remove();
        feedback.remove();
        anchor.remove();
        source.hidden = false;
    }};
}

export function mountProductGroupChoice(source, settings) {
    const { groupCreateUrl, groupOptionsUrl, groupFormUrl } = source.dataset;
    const makeGroupOption = (name, fabricColor, defaultValue) => {
        const option = new Option(name, name, name === defaultValue);
        if (fabricColor) option.dataset.fabricColor = fabricColor;
        return option;
    };
    const addOption = (field, name, fabricColor) => {
        if (![...field.options].some(option => option.value === name))
            field.add(makeGroupOption(name, fabricColor));
        field.dispatchEvent(new Event("catalog:group-options"));
    };
    return mountProductionChoice(source, {
        ...settings, insertUrl: groupFormUrl,
        refreshChoices: groupOptionsUrl ? async () => {
            const response = await fetch(groupOptionsUrl);
            if (!response.ok) return false;
            const groups = await response.json();
            const previous = source.value;
            const defaultValue = [...source.options].find(option => option.defaultSelected)?.value;
            const refreshed = new Map(groups.map(group => [group.name, group.fabricColor]));
            for (const name of [previous, defaultValue].filter(Boolean)) {
                if (!refreshed.has(name)) refreshed.set(name, "");
            }
            const current = [...source.options].filter(option => option.value);
            const options = [...refreshed].map(([name, color]) => makeGroupOption(name, color, defaultValue));
            if (current.length === options.length && current.every((option, index) =>
                option.value === options[index].value && option.dataset.fabricColor === options[index].dataset.fabricColor))
                return false;
            source.replaceChildren(source.options[0], ...options);
            source.value = previous;
            source.dispatchEvent(new Event("catalog:group-options"));
            return true;
        } : undefined,
        addChoice: groupCreateUrl ? {
            label: "افزودن گروه",
            confirmLabel: "ثبت گروه",
            async save(name) {
                const body = new FormData();
                body.set("name", name);
                const kind = source.form.elements.namedItem("catalogProductionKind")?.value;
                if (kind) body.set("catalogProductionKind", kind);
                body.set("__RequestVerificationToken", source.form.elements.namedItem("__RequestVerificationToken").value);
                const response = await fetch(groupCreateUrl, { method: "POST", body });
                if (response.status === 409) throw new Error("این گروه قبلاً ثبت شده است.");
                if (!response.ok) throw new Error("ثبت گروه انجام نشد.");
                const added = await response.json();
                for (const field of document.querySelectorAll("select[data-group-options-url]"))
                    addOption(field, added.name, added.fabricColor);
                return { value: added.name, label: added.name };
            }
        } : undefined
    });
}
