import { attachRecordWorkbench } from "./record-workbench.js";

(() => {
    const form = document.querySelector("#production-estimate");
    if (!form || form.dataset.editable !== "true") return;

    const beams = document.querySelector("#production-beams");
    const weft = document.querySelector("#production-weft");
    const errors = document.querySelector("#production-errors");
    const result = document.querySelector("#production-result");
    const cycle = document.querySelector("#production-cycle");
    const titles = { Single: "چلهٔ تکی", Upper: "چلهٔ بالا", Lower: "چلهٔ پایین", Weft: "پود" };
    const format = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 3 });
    const previewUrl = new URL(form.action);
    previewUrl.searchParams.set("handler", "Preview");
    let timer;
    let pending;

    const clone = name => document.querySelector("#production-" + name + "-template").content.cloneNode(true);
    const assignNames = (root, selector, key, prefix) => {
        root.querySelectorAll(selector).forEach(field => { field.name = prefix + "." + field.dataset[key]; });
    };

    function reindex() {
        const beamRows = [...beams.querySelectorAll("[data-beam]")];
        beamRows.forEach((beam, index) => {
            const slot = beamRows.length === 1 ? "Single" : index === 0 ? "Upper" : "Lower";
            beam.querySelector("[data-beam-title]").textContent = titles[slot];
            beam.querySelector("[data-beam-field=Slot]").value = slot;
            const prefix = "Input.Beams[" + index + "]";
            assignNames(beam, "[data-beam-field]", "beamField", prefix);
            beam.querySelectorAll("[data-warp-row]").forEach((row, position) => {
                assignNames(row, "[data-warp-field]", "warpField", prefix + ".Steps[" + position + "]");
            });
        });
        weft.querySelectorAll("[data-weft-row]").forEach((row, index) => {
            assignNames(row, "[data-weft-field]", "weftField", "Input.Weft[" + index + "]");
        });
    }

    function updateCycle() {
        cycle.textContent = [...weft.querySelectorAll("[data-weft-row]")].map(row => {
            const yarn = row.querySelector("select");
            const repeat = row.querySelector("input");
            return yarn.value && Number(repeat.value) > 0 ? yarn.selectedOptions[0].textContent.trim() + " × " + repeat.value : "";
        }).filter(Boolean).join(" ← ");
    }

    function display(data) {
        errors.replaceChildren();
        form.querySelectorAll(".is-invalid").forEach(field => field.classList.remove("is-invalid"));
        Object.entries(data.errors || {}).forEach(([name, message]) => {
            const field = form.elements.namedItem(name);
            if (field instanceof HTMLElement) field.classList.add("is-invalid");
            const item = document.createElement("li");
            item.textContent = message;
            errors.append(item);
        });
        result.replaceChildren();
        if (!data.estimate) {
            result.textContent = "برآورد کامل در انتظار رفع موارد بالا است.";
            return;
        }
        const value = data.estimate;
        const summary = document.createElement("p");
        summary.textContent = [
            "تراکم تار " + format.format(Math.trunc(value.warpDensity)) + " سرنخ/سانتی‌متر",
            "طول هر پود " + format.format(value.pickLengthCm) + " سانتی‌متر",
            format.format(value.gramsPerMeter) + " گرم/متر",
            "GSM " + format.format(value.gsm),
            "ضایعات جداگانه " + format.format(value.plannedWasteGrams) + " گرم/متر"
        ].join(" · ");
        const list = document.createElement("ul");
        value.lines.forEach(line => {
            const item = document.createElement("li");
            const option = [...document.querySelector("#production-weft-template").content.querySelectorAll("option")]
                .find(candidate => Number(candidate.value) === line.yarnId);
            item.textContent = (titles[line.field] || line.field) + " — " + (option?.textContent.trim() || line.yarnId) +
                " — " + format.format(line.count) + " — " + format.format(line.grams) + " گرم/متر";
            list.append(item);
        });
        result.append(summary, list);
    }

    function schedule() {
        reindex();
        updateCycle();
        clearTimeout(timer);
        pending?.abort();
        timer = setTimeout(async () => {
            pending = new AbortController();
            try {
                const response = await fetch(previewUrl, {
                    method: "POST",
                    body: new FormData(form),
                    headers: { "X-Requested-With": "XMLHttpRequest" },
                    signal: pending.signal
                });
                if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
                    throw new Error("preview response");
                }
                display(await response.json());
            } catch (error) {
                if (error.name !== "AbortError") result.textContent = "محاسبهٔ پیش‌نمایش در دسترس نیست.";
            }
        }, 220);
    }

    document.querySelector("#production-toggle-beam").addEventListener("click", () => {
        if (beams.children.length === 2) {
            const lower = beams.lastElementChild;
            if ([...lower.querySelectorAll("input:not([type=hidden]),select")].some(field => field.value && Number(field.value) !== 0) &&
                !window.confirm("چلهٔ پایین از پیش‌نویس جاری حذف شود؟")) return;
            lower.remove();
        } else {
            const next = clone("beam");
            next.querySelector("[data-warp-rows]").append(clone("warp"));
            beams.append(next);
        }
        schedule();
    });

    document.querySelector("#production-add-weft").addEventListener("click", () => {
        if (weft.children.length >= 12) return;
        weft.append(clone("weft"));
        schedule();
    });

    form.addEventListener("click", event => {
        const button = event.target.closest("button");
        if (button?.hasAttribute("data-add-warp")) {
            const rows = button.closest("[data-beam]").querySelector("[data-warp-rows]");
            if (rows.children.length < 120) rows.append(clone("warp"));
            schedule();
        }
        if (button?.hasAttribute("data-remove-row")) {
            const row = button.closest("[data-warp-row], [data-weft-row]");
            if (row.parentElement.children.length > 1) row.remove();
            schedule();
        }
    });

    const popup = document.querySelector("#production-catalog-popup");
    if (popup) initializeCatalog(popup);

    function initializeCatalog(popup) {
        const trigger = document.querySelector("#production-catalog-trigger");
        const search = document.querySelector("#production-catalog-search");
        const languageButton = popup.querySelector(".production-lookup-language");
        const results = document.querySelector("#production-catalog-options");
        const empty = results.querySelector("[data-catalog-empty]");
        const selected = form.elements.namedItem("Input.ExistingProductId");
        const options = () => [...results.querySelectorAll("[data-product-id]")];
        const normalize = value => value.normalize("NFKC")
            .replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/[آأإٱ]/g, "ا")
            .replace(/[\u200c\u200d]/g, " ").replace(/ـ/g, "").replace(/[\u200e\u200f\u061c]/g, "")
            .replace(/[\u06f0-\u06f9]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
            .replace(/[\u0660-\u0669]/g, digit => String(digit.charCodeAt(0) - 0x0660))
            .toLocaleUpperCase().trim().replace(/\s+/g, " ");
        const isOpen = () => popup.matches(":popover-open");
        let visible = [];
        let active = -1;

        function highlight(index) {
            visible[active]?.removeAttribute("data-highlighted");
            active = index;
            const option = visible[active];
            if (option) {
                option.dataset.highlighted = "true";
                search.setAttribute("aria-activedescendant", option.id);
                if (isOpen()) option.scrollIntoView({ block: "nearest" });
            } else {
                search.removeAttribute("aria-activedescendant");
            }
        }

        function filter() {
            const terms = normalize(search.value).split(" ").filter(Boolean);
            highlight(-1);
            visible = options().filter(option => {
                const { name, productCode, group } = option.dataset;
                const haystack = normalize([name, productCode, group].join(" "));
                option.hidden = !terms.every(term => haystack.includes(term));
                return !option.hidden;
            });
            empty.hidden = visible.length > 0;
            const current = visible.findIndex(option => option.dataset.productId === selected.value);
            highlight(current < 0 && visible.length ? 0 : current);
        }

        function position() {
            const rect = trigger.getBoundingClientRect();
            const viewportWidth = document.documentElement.clientWidth;
            const width = Math.min(Math.max(rect.width, 320), viewportWidth - 16);
            const below = window.innerHeight - rect.bottom;
            const above = rect.top;
            const placeAbove = below < 240 && above > below;
            const available = placeAbove ? above : below;
            const docked = available < 115;
            popup.style.width = width + "px";
            popup.style.left = Math.max(8, Math.min(rect.right - width, viewportWidth - width - 8)) + "px";
            popup.style.maxHeight = Math.min(320, docked ? window.innerHeight - 16 : available - 12) + "px";
            popup.style.top = docked ? "8px" : placeAbove ? "auto" : rect.bottom + 4 + "px";
            popup.style.bottom = placeAbove && !docked ? window.innerHeight - rect.top + 4 + "px" : "auto";
        }

        function open() {
            if (isOpen()) return;
            search.value = "";
            position();
            popup.showPopover();
            search.focus({ preventScroll: true });
            filter();
        }

        function close(restoreFocus) {
            if (isOpen()) popup.hidePopover();
            if (restoreFocus) trigger.focus({ preventScroll: true });
        }

        function choose(item) {
            selected.value = item.dataset.productId;
            trigger.querySelector("[data-catalog-label]").textContent = item.dataset.name + " · " + item.dataset.productCode;
            options().forEach(option => option.setAttribute("aria-selected", String(option === item)));
            const fields = { Code: "code", Description: "name", Group: "group", ProductType: "type", Unit: "unit" };
            Object.entries(fields).forEach(([field, key]) => {
                const input = form.elements.namedItem("Input." + field);
                const value = key === "code" ? item.dataset.productCode : item.dataset[key];
                if (input && (!(input instanceof HTMLSelectElement) ||
                    [...input.options].some(option => option.value === value))) input.value = value || "";
            });
            schedule();
            close(true);
        }

        trigger.addEventListener("click", () => isOpen() ? close(true) : open());
        trigger.addEventListener("keydown", event => {
            if (!["ArrowDown", "ArrowUp", "Insert"].includes(event.key)) return;
            event.preventDefault();
            if (event.key === "Insert") openDialog();
            else open();
        });
        popup.addEventListener("toggle", () => {
            trigger.setAttribute("aria-expanded", String(isOpen()));
            search.setAttribute("aria-expanded", String(isOpen()));
        });
        popup.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close(true);
            } else if (event.key === "Insert") {
                event.preventDefault();
                openDialog();
            } else if (event.target === search && !event.isComposing) {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    if (visible.length) highlight((active + (event.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length);
                } else if (event.key === "Enter") {
                    event.preventDefault();
                    if (visible[active]) choose(visible[active]);
                }
            }
        });
        popup.addEventListener("focusout", event => {
            if (event.relatedTarget && !popup.contains(event.relatedTarget) && event.relatedTarget !== trigger) close(false);
        });
        window.addEventListener("resize", () => { if (isOpen()) position(); });
        window.addEventListener("scroll", event => {
            if (isOpen() && !popup.contains(event.target)) position();
        }, true);
        search.addEventListener("input", event => {
            event.stopPropagation();
            filter();
        });
        setupCatalogTyping(search, languageButton);
        results.addEventListener("click", event => {
            const item = event.target.closest("[data-product-id]");
            if (item) choose(item);
        });
        document.querySelector("#production-lookup-cancel").addEventListener("click", () => close(true));

        const dialog = document.querySelector("#production-catalog-dialog");
        const productForm = document.querySelector("#production-catalog-form");
        const error = document.querySelector("#production-catalog-error");
        const grid = document.querySelector("#production-catalog-grid");
        const submit = productForm.querySelector("button[type=submit]");
        const code = productForm.elements.namedItem("Catalog.Code");
        const catalogId = productForm.elements.namedItem("Catalog.Id");
        const values = ["Code", "Name", "ProductGroupName", "ProductType", "MeasurementUnit"]
            .map(field => productForm.elements.namedItem("Catalog." + field));
        const columns = [
            { id: "code", label: "کد", width: 125, type: "text", value: row => row.option.dataset.productCode },
            { id: "name", label: "نام کالا", width: 260, type: "text", value: row => row.option.dataset.name },
            { id: "group", label: "گروه", width: 160, type: "text", value: row => row.option.dataset.group },
            { id: "type", label: "نوع محصول", width: 125, type: "text", value: row => row.option.dataset.typeLabel }
        ];
        let catalogGrid;
        let catalogEditor;
        let gridInitialization;
        let gridReset = 0;
        let gridSelection = null;
        let entry = false;
        let busy = false;

        const workbench = attachRecordWorkbench(productForm, {
            new: () => startEntry(),
            "copy-last": () => startEntry(latestOption()),
            "copy-selected": () => startEntry(selectedOption()),
            edit: () => startEntry(selectedOption(), true),
            delete: deleteSelected,
            cancel: exit,
            choose: returnSelection
        });
        const actionButtons = workbench.buttons;
        const language = productForm.querySelector("[data-record-name-language]");
        if (language) setupCatalogTyping(productForm.elements.namedItem("Catalog.Name"), language);

        function latestOption() {
            return options().reduce((latest, option) =>
                !latest || Number(option.dataset.productId) > Number(latest.dataset.productId) ? option : latest, null);
        }

        const selectedOption = () => options().find(option => option.dataset.productId === gridSelection);

        function updateActions() {
            workbench.setMode(entry ? "entry" : "browse");
            submit.disabled = busy || !entry;
            actionButtons.get("new").disabled = busy;
            actionButtons.get("cancel").disabled = busy;
            actionButtons.get("copy-last").disabled = busy || !latestOption();
            actionButtons.get("copy-selected").disabled = busy || !gridSelection;
            actionButtons.get("edit").disabled = busy || !gridSelection;
            actionButtons.get("delete").disabled = busy || !gridSelection;
            actionButtons.get("choose").disabled = busy || entry || !gridSelection;
        }

        function returnSelection() {
            const option = selectedOption();
            if (entry || busy || !option) return;
            dialog.close();
            choose(option);
        }

        function showFields(option, edit = false) {
            productForm.reset();
            code.setCustomValidity("");
            catalogId.value = edit ? option.dataset.productId : "0";
            if (option) {
                for (const [field, value] of Object.entries({
                    Name: option.dataset.name, ProductGroupName: option.dataset.group,
                    ProductType: option.dataset.type, MeasurementUnit: option.dataset.unit
                })) {
                    const input = productForm.elements.namedItem("Catalog." + field);
                    if (!(input instanceof HTMLSelectElement) || [...input.options].some(item => item.value === value)) {
                        input.value = value;
                    }
                }
                if (edit || !entry) code.value = option.dataset.productCode;
            }
            for (const input of values) input.disabled = !entry;
            catalogEditor?.render(entry);
        }

        function startEntry(option, edit = false) {
            if (busy || edit && !option) return;
            entry = true;
            error.textContent = "";
            showFields(option, edit);
            updateActions();
            code.focus();
        }

        function browse() {
            entry = false;
            error.textContent = "";
            showFields(selectedOption());
            updateActions();
        }

        function exit() {
            if (busy) return;
            if (entry) {
                browse();
                actionButtons.get("new").focus();
            } else dialog.close();
        }

        function renderGrid(focusSelection = false) {
            const rows = options().map(option => ({ id: option.dataset.productId, option }));
            catalogGrid?.render(rows, gridSelection, gridReset, focusSelection ? gridReset : undefined);
        }

        async function openDialog(create = true) {
            if (dialog.open) return;
            close(false);
            error.textContent = "";
            gridSelection = selected.value || latestOption()?.dataset.productId || null;
            dialog.showModal();
            if (create) startEntry();
            else browse();
            if (!catalogGrid) grid.textContent = "در حال بارگذاری فهرست کالاها…";
            try {
                gridInitialization ??= import(document.querySelector("#production-grid-module").src);
                const { mountLaboratoryGrid, mountRecordEditor } = await gridInitialization;
                if (!dialog.open) return;
                if (!catalogEditor) {
                    const focused = document.activeElement;
                    catalogEditor = mountRecordEditor(dialog.querySelector(".record-workbench-editor"),
                        productForm.dataset.preferencesKey, [3, 2], entry);
                    if (focused instanceof HTMLElement && dialog.contains(focused)) focused.focus({ preventScroll: true });
                }
                if (!catalogGrid) {
                    grid.textContent = "";
                    catalogGrid = mountLaboratoryGrid(grid, columns, returnSelection, row => {
                        gridSelection = row?.id ?? null;
                        if (!entry) showFields(selectedOption());
                        updateActions();
                    });
                }
                renderGrid();
            } catch {
                gridInitialization = undefined;
                grid.textContent = "بارگذاری فهرست کالاها انجام نشد.";
            }
        }

        document.querySelector("#production-new-product").addEventListener("click", () => openDialog());
        document.querySelector("#production-browse-products").addEventListener("click", () => openDialog(false));
        code.addEventListener("input", () => {
            if (!code.validity.customError) return;
            code.setCustomValidity("");
            error.textContent = "";
        });
        dialog.addEventListener("cancel", event => {
            event.preventDefault();
            exit();
        });
        dialog.addEventListener("close", () => {
            productForm.reset();
            code.setCustomValidity("");
            trigger.focus({ preventScroll: true });
        });
        productForm.addEventListener("submit", async event => {
            event.preventDefault();
            if (busy || !entry) return;
            busy = true;
            updateActions();
            error.textContent = "";
            try {
                const response = await fetch(productForm.action, {
                    method: "POST", body: new FormData(productForm), headers: { "X-Requested-With": "XMLHttpRequest" }
                });
                if (!response.headers.get("content-type")?.includes("application/json")) throw new Error();
                const data = await response.json();
                if (!response.ok) {
                    error.textContent = data.error || "ثبت کالا انجام نشد.";
                    if (response.status === 409) {
                        code.setCustomValidity(error.textContent);
                        code.focus();
                        code.reportValidity();
                    }
                    return;
                }
                const existing = options().find(option => option.dataset.productId === String(data.id));
                const option = existing ?? document.createElement("button");
                option.type = "button";
                option.id = "production-catalog-option-" + data.id;
                option.tabIndex = -1;
                option.setAttribute("role", "option");
                option.setAttribute("aria-selected", "false");
                Object.assign(option.dataset, {
                    productId: data.id, productCode: data.code,
                    name: data.name, group: data.group, type: data.type, typeLabel: data.typeLabel, unit: data.unit
                });
                const label = document.createElement("span");
                label.textContent = data.name + " · " + data.code;
                const group = document.createElement("small");
                group.textContent = data.group;
                label.append(group);
                const check = document.createElement("span");
                check.textContent = "✓";
                check.setAttribute("data-catalog-check", "");
                check.setAttribute("aria-hidden", "true");
                option.replaceChildren(label, check);
                if (!existing) results.prepend(option);
                gridSelection = option.dataset.productId;
                gridReset++;
                browse();
                renderGrid(true);
            } catch {
                error.textContent = "ثبت کالا تأیید نشد. فهرست کالا را بررسی کنید.";
            } finally {
                busy = false;
                updateActions();
            }
        }, true);

        async function deleteSelected() {
            const option = selectedOption();
            if (entry || busy || !option || !window.confirm("کالای «" + option.dataset.productCode + "» حذف شود؟")) return;
            busy = true;
            updateActions();
            try {
                const url = new URL(productForm.action);
                url.searchParams.set("handler", "DeleteCatalogProduct");
                const data = new FormData();
                data.append("__RequestVerificationToken", productForm.elements.namedItem("__RequestVerificationToken").value);
                data.append("id", option.dataset.productId);
                const response = await fetch(url, { method: "POST", body: data });
                const outcome = await response.json();
                if (!response.ok) {
                    error.textContent = outcome.error || "حذف کالا انجام نشد.";
                    return;
                }
                option.remove();
                if (selected.value === option.dataset.productId) {
                    selected.value = "";
                    trigger.querySelector("[data-catalog-label]").textContent = "انتخاب کالا";
                }
                gridSelection = latestOption()?.dataset.productId || null;
                browse();
                renderGrid();
            } catch {
                error.textContent = "حذف کالا تأیید نشد. فهرست کالاها را بررسی کنید.";
            } finally {
                busy = false;
                updateActions();
            }
        }
    }
    function setupCatalogTyping(input, button) {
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
            if (event.isComposing || event.defaultPrevented) return;
            if (altOnly) event.preventDefault();
            if (event.altKey || event.ctrlKey || event.metaKey || event.key.length !== 1) return;
            const mapped = character(event);
            if (mapped && mapped !== event.key && document.execCommand("insertText", false, mapped)) event.preventDefault();
        });
        input.addEventListener("keyup", event => {
            if (event.key !== "Alt" || !altOnly) return;
            event.preventDefault();
            altOnly = false;
            toggleLanguage();
        });
    }
    form.addEventListener("input", schedule);
    form.addEventListener("change", schedule);
    form.addEventListener("submit", reindex);
    reindex();
    updateCycle();
})();
