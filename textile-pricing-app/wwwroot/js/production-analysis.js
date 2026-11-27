import { attachFabricCatalog, makeFabricOption, queryFabricGrid } from "./fabric-catalog.js";

import { attachProductionLookup } from "./production-lookup.js";
import { attachRecordWorkbench } from "./record-workbench.js";

(() => {
    const form = document.querySelector("#production-estimate");
    if (!form) return;

    const editorHost = form.querySelector(".record-workbench-editor");
    const initialProductId = form.elements.namedItem("Input.ExistingProductId").value;
    const fieldGroups = [...editorHost.querySelector("[data-record-fields]").children];
    if (form.dataset.blankZeroDefaults === "true") {
        for (const field of form.querySelectorAll("[data-default-zero]")) {
            if (field.value !== "" && Number(field.value) === 0) field.value = "";
        }
    }
    const canEdit = form.dataset.editable === "true";
    let entry = false;
    let editor;
    let dirty = false;
    const workbench = attachRecordWorkbench(form, {
        new: () => {
            if (form.elements.namedItem("Input.DraftProductId").value) navigate(form.dataset.newUrl);
            else startEntry();
        },
        edit: startEntry,
        cancel: cancelEntry,
        exit
    });

    function setMode(next) {
        entry = next;
        for (const group of fieldGroups) {
            for (const control of group.querySelectorAll("input:not([type=hidden]), select, textarea, button")) {
                control.disabled = !entry;
            }
        }
        workbench.setMode(entry ? "entry" : "browse");
        editor?.render(entry);
    }

    function startEntry() {
        if (!canEdit || entry) return;
        setMode(true);
        const focus = form.querySelector("[data-production-code-picker]") ??
            fieldGroups.flatMap(group => [...group.querySelectorAll("input:not([type=hidden]),select,[data-record-entry-control]")])
            .find(control => !control.readOnly && control.getClientRects().length);
        focus?.focus();
    }

    function navigate(target, replace = false) {
        const url = new URL(target, window.location.href);
        if (document.body.classList.contains("app-embedded")) url.searchParams.set("embedded", "1");
        if (replace) window.location.replace(url);
        else window.location.assign(url);
    }

    function cancelEntry() {
        if (!entry || (dirty && !window.confirm("از تغییرات ذخیره‌نشده صرف‌نظر شود؟"))) return;
        if (window.parent !== window) window.parent.postMessage({ type: "app-tab-dirty", isDirty: false }, window.location.origin);
        if (dirty || form.dataset.startEntry === "true") {
            navigate(form.dataset.browseUrl, true);
            return;
        }
        setMode(false);
        form.focus({ preventScroll: true });
    }

    function exit() {
        if (entry) return;
        if (window.parent !== window) window.parent.postMessage({ type: "app-tab-close" }, window.location.origin);
        else navigate(form.dataset.exitUrl);
    }

    form.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.defaultPrevented ||
            event.target.closest(":popover-open, [data-layout-editing], [role=dialog]")) return;
        event.preventDefault();
        if (entry) cancelEntry();
        else exit();
    });
    setMode(false);
    if (form.dataset.startEntry === "true") startEntry();
    else if (document.activeElement === document.body) form.focus({ preventScroll: true });

    const nestedLayout = [
        { parent: "production-beams", id: "beam-header", label: "سرنخ چله", selector: "[data-beam] > section", fields: [
            { id: "beam-ends", label: "تعداد سرنخ", selector: "label:has(> [data-beam-field=Ends])", width: 48 },
            { id: "beam-yarn-types", label: "تعداد نوع نخ", selector: "label:has(> [data-beam-field=YarnTypes])", width: 32 },
            { id: "beam-allocation", label: "روش تخصیص سرنخ", selector: "[data-beam-allocation]", width: 40 }
        ] },
        { parent: "production-beams", id: "warp-step", label: "ردیف نخ چله", selector: "[data-warp-row]", fields: [
            { id: "warp-yarn", label: "نخ چله", selector: ".production-yarn-field:has([data-warp-field=YarnId])", width: 50 },
            { id: "warp-repeat", label: "تکرار یا تعداد سرنخ نخ چله", selector: "label:has(> [data-warp-field=Repeat])", width: 20 },
            { id: "warp-extra", label: "اضافه‌طول نخ چله ٪", selector: "label:has(> [data-warp-field=ExtraPercent])", width: 30 },
            { id: "warp-remove", label: "حذف نخ چله", selector: "div:has(> [data-remove-row])", width: 20, enter: false }
        ] },
        { parent: "production-weft", id: "weft-step", label: "مرحلهٔ پود", selector: "[data-weft-row]", fields: [
            { id: "weft-yarn", label: "نخ پود", selector: ".production-yarn-field:has([data-weft-field=YarnId])", width: 60 },
            { id: "weft-repeat", label: "تکرار پود", selector: "label:has(> [data-weft-field=Repeat])", width: 30 },
            { id: "weft-remove", label: "حذف مرحلهٔ پود", selector: "div:has(> [data-remove-row])", width: 30, enter: false }
        ] }
    ];
    import(document.querySelector("#production-grid-module").src).then(({ mountRecordEditor }) => {
        const focused = document.activeElement;
        editor = mountRecordEditor(editorHost, form.dataset.preferencesKey, [3, 2, 3, 4, 4, 1, 1, 1], entry, "production-analysis", nestedLayout);
        const description = form.elements.namedItem("Input.Description");
        const descriptionField = description.closest(".layout-field");
        const syncDescriptionVisibility = () => {
            description.required = !descriptionField.hidden;
        };
        new MutationObserver(syncDescriptionVisibility).observe(descriptionField, { attributes: true, attributeFilter: ["hidden"] });
        syncDescriptionVisibility();
        if (editorHost.contains(focused)) focused.focus({ preventScroll: true });
    }).catch(() => {
        form.querySelector("#production-layout-status").textContent = "تنظیمات چیدمان در دسترس نیست.";
    });

    if (!canEdit) return;

    const beams = document.querySelector("#production-beams");
    const weft = document.querySelector("#production-weft");
    const errors = document.querySelector("#production-errors");
    const result = document.querySelector("#production-result");
    const cycle = document.querySelector("#production-cycle");
    const reed = form.elements.namedItem("Input.ReedCm");
    const raw = form.elements.namedItem("Input.RawWidthCm");
    const extra = form.elements.namedItem("Input.PickExtraCm");
    const waste = form.elements.namedItem("Input.WeftWastePercent");
    const automaticWaste = form.elements.namedItem("Input.UseSuggestedWeftWaste");

    function updateDimensions() {
        const reedWidth = reed.valueAsNumber;
        const rawWidth = raw.valueAsNumber;
        const extraLength = extra.valueAsNumber;
        raw.setCustomValidity(reedWidth > 0 && rawWidth > 0
            ? rawWidth > reedWidth
                ? "عرض خام نمی‌تواند از عرض شانه بیشتر باشد."
                : reedWidth - rawWidth > 15 + 1e-9
                    ? "اختلاف عرض شانه و عرض خام نباید از ۱۵ سانتی‌متر بیشتر باشد."
                    : ""
            : "");
        if (automaticWaste.value.toLowerCase() !== "true") return;
        const suggested = reedWidth > 0 && reedWidth <= 2000 && extraLength >= 0 && extraLength <= 3000
            ? Math.round(100000 * extraLength / (reedWidth + extraLength)) / 1000
            : null;
        waste.value = suggested ?? "";
    }

    waste.addEventListener("input", () => { automaticWaste.value = "false"; });
    waste.addEventListener("blur", () => {
        if (waste.value === "" && !waste.validity.badInput && automaticWaste.value === "false") {
            automaticWaste.value = "true";
            schedule();
        }
    });
    const titles = { Single: "چلهٔ تکی", Upper: "چلهٔ بالا", Lower: "چلهٔ پایین", Third: "چلهٔ سوم", Weft: "پود" };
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
            const slot = beamRows.length === 1 ? "Single" : ["Upper", "Lower", "Third"][index];
            beam.querySelector("[data-beam-title]").textContent = titles[slot];
            beam.querySelector("[data-beam-field=Slot]").value = slot;
            const prefix = "Input.Beams[" + index + "]";
            assignNames(beam, "[data-beam-field]", "beamField", prefix);
            beam.querySelectorAll("[data-warp-row]").forEach((row, position) => {
                assignNames(row, "[data-warp-field]", "warpField", prefix + ".Steps[" + position + "]");
            });
            const count = beam.querySelector("[data-beam-field=YarnTypes]");
            const allocation = beam.querySelector("[data-beam-field=Allocation]");
            count.dataset.accepted ??= count.value;
            allocation.dataset.accepted ??= allocation.value;
            const rowCount = beam.querySelectorAll("[data-warp-row]").length;
            const single = count.value === "1" && rowCount === 1;
            const exact = allocation.value === "Exact";
            allocation.closest("label").hidden = single;
            beam.querySelector("[data-add-warp]").hidden = single || exact;
            beam.querySelectorAll("[data-remove-row]").forEach(button => { button.hidden = rowCount <= Number(count.value); });
            for (const label of beam.querySelectorAll("[data-warp-quantity-label]")) {
                label.textContent = exact ? "تعداد سرنخ این نخ" : "تکرار الگو";
                label.closest("label").hidden = single;
            }
            const ends = Number(beam.querySelector("[data-beam-field=Ends]").value);
            const density = beam.querySelector("[data-beam-density]");
            const values = [];
            if (ends > 0 && Number(reed.value) > 0) values.push("روی شانه " + format.format(ends / Number(reed.value)));
            if (ends > 0 && Number(raw.value) > 0) values.push("در عرض خام " + format.format(ends / Number(raw.value)));
            density.textContent = values.length ? values.join(" · ") + " سرنخ/سانتی‌متر" : "";
        });
        weft.querySelectorAll("[data-weft-row]").forEach((row, index) => {
            assignNames(row, "[data-weft-field]", "weftField", "Input.Weft[" + index + "]");
        });
    }

    function updateCycle() {
        cycle.textContent = [...weft.querySelectorAll("[data-weft-row]")].map(row => {
            const yarn = row.querySelector("[data-production-yarn-picker]");
            const repeat = row.querySelector("[data-weft-field=Repeat]");
            return yarn.defaultValue && Number(repeat.value) > 0 ? yarn.defaultValue + " × " + repeat.value : "";
        }).filter(Boolean).join(" ← ");
    }

    function display(data) {
        errors.replaceChildren();
        form.querySelectorAll(".is-invalid").forEach(field => field.classList.remove("is-invalid"));
        Object.entries(data.errors || {}).forEach(([name, message]) => {
            const field = form.elements.namedItem(name);
            if (field instanceof HTMLElement) {
                const visibleField = field.parentElement.querySelector("[data-production-yarn-picker]");
                (visibleField && field.type === "hidden" ? visibleField : field).classList.add("is-invalid");
            }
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
            "تراکم روی شانه " + format.format(value.reedWarpDensity) + " سرنخ/سانتی‌متر",
            "تراکم در عرض خام " + format.format(value.warpDensity) + " سرنخ/سانتی‌متر",
            "طول هر پود " + format.format(value.pickLengthCm) + " سانتی‌متر",
            format.format(value.gramsPerMeter) + " گرم/متر",
            "GSM " + format.format(value.gsm),
            "ضایعات جداگانه " + format.format(value.plannedWasteGrams) + " گرم/متر"
        ].join(" · ");
        const list = document.createElement("ul");
        value.lines.forEach(line => {
            const item = document.createElement("li");
            const selected = [...form.querySelectorAll("[data-warp-field=YarnId], [data-weft-field=YarnId]")]
                .find(candidate => Number(candidate.value) === line.yarnId);
            const label = selected?.parentElement.querySelector("[data-production-yarn-picker]").defaultValue;
            item.textContent = (titles[line.field] || line.field) + " — " + (label || line.yarnId) +
                " — " + format.format(line.count) + " — " + format.format(line.meters) + " متر نخ — " + format.format(line.grams) + " گرم/متر" +
                (line.needsConfirmation ? " — تخمینی، نیازمند تأیید" : "");
            list.append(item);
        });
        result.append(summary);
        if (value.needsConfirmation) {
            const note = document.createElement("p");
            note.textContent = "تخمینی، نیازمند تأیید مشخصات نخ";
            result.append(note);
        }
        result.append(list);
    }

    function schedule() {
        if (!entry) return;
        dirty = true;
        updateDimensions();
        reindex();
        updateCycle();
        clearTimeout(timer);
        pending?.abort();
        timer = setTimeout(async () => {
            const controller = new AbortController();
            pending = controller;
            try {
                const response = await fetch(previewUrl, {
                    method: "POST",
                    body: new FormData(form),
                    headers: { "X-Requested-With": "XMLHttpRequest" },
                    signal: controller.signal
                });
                if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
                    throw new Error("preview response");
                }
                const data = await response.json();
                if (!controller.signal.aborted && entry) display(data);
            } catch (error) {
                if (error.name !== "AbortError" && entry) result.textContent = "محاسبهٔ پیش‌نمایش در دسترس نیست.";
            }
        }, 220);
    }

    document.querySelector("#production-toggle-beam").addEventListener("change", event => {
        const selector = event.target;
        const target = Number(selector.value);
        const current = beams.children.length;
        if (target === current || target < 1 || target > Number(selector.dataset.maxBeams)) {
            selector.value = String(current);
            return;
        }

        const removed = [...beams.children].slice(target);
        const hasData = removed.some(beam => [...beam.querySelectorAll("[data-beam-field=Ends], [data-warp-field]")]
            .some(field => field.value && Number(field.value) !== 0));
        if (hasData && !window.confirm("چله‌های اضافه از پیش‌نویس جاری حذف شوند؟")) {
            selector.value = String(current);
            return;
        }
        removed.forEach(beam => beam.remove());
        while (beams.children.length < target) {
            const next = clone("beam");
            next.querySelector("[data-warp-rows]").append(clone("warp"));
            beams.append(next);
        }
        schedule();
    });

    beams.addEventListener("input", event => {
        const count = event.target;
        if (!count.matches("[data-beam-field=YarnTypes]")) return;
        const size = count.valueAsNumber;
        const rows = count.closest("[data-beam]").querySelector("[data-warp-rows]");
        const valid = Number.isInteger(size) && size >= 1 && size <= Number(count.max);
        rows.querySelectorAll("[data-provisional-warp-row]").forEach(row => {
            if (!valid || [...rows.children].indexOf(row) >= size) row.remove();
        });
        if (!valid) return;
        while (rows.children.length < size) {
            const fragment = clone("warp");
            fragment.firstElementChild.setAttribute("data-provisional-warp-row", "");
            rows.append(fragment);
        }
    });

    beams.addEventListener("change", event => {
        const control = event.target;
        if (!control.matches("[data-beam-field=YarnTypes], [data-beam-field=Allocation]")) return;
        const beam = control.closest("[data-beam]");
        const count = beam.querySelector("[data-beam-field=YarnTypes]");
        const size = count.valueAsNumber;
        const rows = beam.querySelector("[data-warp-rows]");
        if (!Number.isInteger(size) || size < 1 || size > Number(count.max)) {
            count.value = count.dataset.accepted || "1";
            rows.querySelectorAll("[data-provisional-warp-row]").forEach(row => row.remove());
            schedule();
            return;
        }
        const switchMethod = control.matches("[data-beam-field=Allocation]") && control.value !== control.dataset.accepted;
        const discard = [...rows.children].slice(size);
        if ((discard.some(row => row.querySelector("[data-warp-field=YarnId]").value) ||
            switchMethod && rows.querySelector("[data-warp-field=Repeat]:not([disabled])") &&
                [...rows.querySelectorAll("[data-warp-field=Repeat]")].some(field => field.value)) &&
            !window.confirm("ردیف‌های اضافی یا مقادیر روش قبلی حذف شوند؟")) {
            control.value = control.dataset.accepted;
            schedule();
            return;
        }
        discard.forEach(row => row.remove());
        while (rows.children.length < size) rows.append(clone("warp"));
        if (switchMethod)
            rows.querySelectorAll("[data-warp-field=Repeat]").forEach(field => { field.value = ""; });
        rows.querySelectorAll("[data-provisional-warp-row]").forEach(row => row.removeAttribute("data-provisional-warp-row"));
        control.dataset.accepted = control.value;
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
            const minimum = row.hasAttribute("data-warp-row")
                ? Number(row.closest("[data-beam]").querySelector("[data-beam-field=YarnTypes]").value) || 1
                : 1;
            if (row.parentElement.children.length > minimum) row.remove();
            schedule();
        }
    });


    const yarnPopup = form.querySelector("#production-yarn-popup");
    const yarnResults = yarnPopup.querySelector("[role=listbox]");
    let yarnInput;
    let committedYarn;
    const isYarnOpen = () => yarnPopup.matches(":popover-open");
    const yarnPicker = attachProductionLookup(yarnPopup, {
        input: () => yarnInput,
        selected: () => committedYarn?.id,
        noun: "نخ‌ها",
        async load(search, offset, signal) {
            const url = new URL(yarnPopup.dataset.optionsUrl, window.location.href);
            url.searchParams.set("search", search);
            url.searchParams.set("offset", offset);
            const response = await fetch(url, { signal });
            if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
                throw new Error("yarn lookup");
            const page = await response.json();
            return { items: page.items, next: page.hasMore ? offset + page.items.length : null };
        },
        makeOption: row => makeFabricOption({
            id: row.id, code: row.code ?? String(row.materialId), name: row.name, group: row.detail
        }, "production-yarn-option-")
    });

    function closeYarn(restoreFocus) {
        if (!yarnInput) return;
        const input = yarnInput;
        yarnPicker.cancel();
        if (isYarnOpen()) yarnPopup.hidePopover();
        input.value = committedYarn.label;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
        input.removeAttribute("data-no-f3");
        yarnInput = undefined;
        if (restoreFocus) input.focus({ preventScroll: true });
    }

    function openYarn(input, query = "") {
        if (input.disabled || !entry) return;
        if (yarnInput !== input) {
            closeYarn(false);
            yarnInput = input;
            const value = input.parentElement.querySelector("input[type=hidden]");
            committedYarn = { value, id: value.value, label: input.defaultValue };
        }
        yarnPicker.position();
        if (!isYarnOpen()) yarnPopup.showPopover();
        input.focus({ preventScroll: true });
        input.setAttribute("aria-expanded", "true");
        input.setAttribute("data-no-f3", "");
        if (!query) input.select();
        yarnPicker.filter(query, !query);
    }

    function chooseYarn(option) {
        if (!yarnInput || !option) return;
        const input = yarnInput;
        committedYarn.id = option.dataset.productId;
        committedYarn.value.value = committedYarn.id;
        committedYarn.label = option.dataset.productCode + " — " + option.dataset.name;
        input.defaultValue = committedYarn.label;
        closeYarn(true);
        schedule();
        workbench.focusNextField(input);
    }

    function defineYarn() {
        if (!yarnPopup.dataset.createUrl) return;
        closeYarn(true);
        window.open(yarnPopup.dataset.createUrl, "_blank", "noopener");
    }

    form.addEventListener("keydown", event => {
        const input = event.target;
        if (!input.matches("[data-production-yarn-picker]") || event.isComposing || input.disabled ||
            event.ctrlKey || event.metaKey || event.shiftKey) return;
        const open = yarnInput === input && isYarnOpen();
        if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopImmediatePropagation();
            closeYarn(true);
        } else if (event.key === "Insert" && yarnPopup.dataset.createUrl) {
            event.preventDefault();
            defineYarn();
        } else if (["Enter", "ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            if (!open) openYarn(input);
            else if (event.key === "Enter") chooseYarn(yarnPicker.highlighted);
            else yarnPicker.move(event.key === "ArrowDown" ? 1 : -1);
        }
    }, true);

    form.addEventListener("input", event => {
        const input = event.target;
        if (!input.matches("[data-production-yarn-picker]")) return;
        event.stopImmediatePropagation();
        if (yarnInput !== input || !isYarnOpen()) openYarn(input, input.value.trim());
        else yarnPicker.filter(input.value.trim());
    });

    form.addEventListener("click", event => {
        const trigger = event.target.closest("[data-production-yarn-trigger]");
        if (!trigger) return;
        const input = trigger.parentElement.querySelector("[data-production-yarn-picker]");
        if (yarnInput === input && isYarnOpen()) closeYarn(true);
        else openYarn(input);
    });

    form.addEventListener("focusout", event => {
        if (!yarnInput || !event.relatedTarget) return;
        if (yarnPopup.contains(event.target) || yarnInput.parentElement.contains(event.target)) {
            if (!yarnPopup.contains(event.relatedTarget) && !yarnInput.parentElement.contains(event.relatedTarget))
                closeYarn(false);
        }
    });
    yarnPopup.addEventListener("toggle", () => { if (!isYarnOpen()) closeYarn(false); });
    yarnPopup.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeYarn(true);
        }
    });
    yarnResults.addEventListener("click", event => chooseYarn(event.target.closest("[role=option]")));
    yarnPopup.querySelector("[data-define-yarn]")?.addEventListener("click", defineYarn);
    yarnPopup.querySelector("[data-cancel-yarn]").addEventListener("click", () => closeYarn(true));

    const popup = document.querySelector("#production-catalog-popup");
    if (popup) initializeCatalog(popup);

    function initializeCatalog(popup) {
        const trigger = document.querySelector("#production-catalog-trigger");
        const search = document.querySelector("[data-production-code-picker]");
        const name = document.querySelector("#production-product-name");
        let committedCode = search.value;
        const results = document.querySelector("#production-catalog-options");
        const selected = form.elements.namedItem("Input.ExistingProductId");
        const options = () => [...results.querySelectorAll("[data-product-id]")];
        const isOpen = () => popup.matches(":popover-open");
        const lookup = attachProductionLookup(popup, {
            input: () => search, selected: () => selected.value, noun: "پارچه‌ها", makeOption: makeFabricOption,
            async load(search, cursor, signal) {
                const response = await queryFabricGrid(form, {
                    page: cursor || 1, pageSize: 30, search, searchMode: "contains",
                    focusId: search ? null : Number(selected.value) || null
                }, signal);
                return { items: response.items, next: response.page * 30 < response.total ? response.page + 1 : null };
            }
        });

        function open() {
            if (isOpen()) return;
            const query = search.value === committedCode ? "" : search.value.trim();
            lookup.position();
            popup.showPopover();
            search.focus({ preventScroll: true });
            lookup.filter(query, true);
        }

        function close(restoreFocus) {
            lookup.cancel();
            if (isOpen()) popup.hidePopover();
            search.value = committedCode;
            search.removeAttribute("data-no-f3");
            if (restoreFocus) search.focus({ preventScroll: true });
        }

        function choose(item) {
            selected.value = item.dataset.productId;
            committedCode = item.dataset.productCode;
            name.value = item.dataset.name;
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
            workbench.focusNextField(search);
        }

        trigger.addEventListener("click", () => isOpen() ? close(true) : open());
        search.addEventListener("keydown", event => {
            if (event.isComposing) return;
            if (event.key === "Insert") {
                event.preventDefault();
                openDialog();
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (!isOpen()) open();
                else lookup.move(event.key === "ArrowDown" ? 1 : -1);
            } else if (event.key === "Enter" && (isOpen() || !selected.value)) {
                event.preventDefault();
                if (!isOpen()) open();
                else if (lookup.highlighted) choose(lookup.highlighted);
            } else if (event.key === "Escape" && isOpen()) {
                event.preventDefault();
                event.stopPropagation();
                close(true);
            }
        });
        popup.addEventListener("toggle", () => {
            if (!isOpen()) {
                lookup.cancel();
                search.value = committedCode;
                search.removeAttribute("aria-activedescendant");
            }
            search.toggleAttribute("data-no-f3", isOpen());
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
            }
        });
        popup.addEventListener("focusout", event => {
            if (event.relatedTarget && !popup.contains(event.relatedTarget) && event.relatedTarget !== trigger && event.relatedTarget !== search) close(false);
        });
        search.addEventListener("input", event => {
            event.stopPropagation();
            if (!isOpen()) open();
            else lookup.filter(search.value.trim());
        });
        search.addEventListener("focusout", event => {
            if (event.relatedTarget && !popup.contains(event.relatedTarget) && event.relatedTarget !== trigger) close(false);
        });
        results.addEventListener("click", event => {
            const item = event.target.closest("[data-product-id]");
            if (item) choose(item);
        });
        document.querySelector("#production-lookup-cancel").addEventListener("click", () => close(true));

        const dialog = document.querySelector("#production-catalog-dialog");
        let chosenInDialog = false;
        const catalog = attachFabricCatalog(dialog, results, {
            selectedId: () => selected.value,
            choose: item => {
                chosenInDialog = true;
                choose(item);
            },
            removed: option => {
                if (selected.value !== option.dataset.productId) return;
                selected.value = "";
                search.value = committedCode = "";
                name.value = "";
            },
            beforeOpen: () => close(false),
            afterClose: () => {
                if (chosenInDialog) workbench.focusNextField(search);
                else search.focus({ preventScroll: true });
                chosenInDialog = false;
            }
        });
        function openDialog(create = true) { catalog.open(create); }
        document.querySelector("#production-new-product").addEventListener("click", () => openDialog());
        document.querySelector("#production-browse-products").addEventListener("click", () => openDialog(false));
    }
    const scheduleFromField = event => {
        if (fieldGroups.some(group => group.contains(event.target)) && !event.target.closest("#production-catalog-popup, [data-production-code-picker]")) schedule();
    };
    form.addEventListener("input", scheduleFromField);
    form.addEventListener("change", scheduleFromField);
    form.addEventListener("submit", event => {
        if (!entry || form.querySelector("[data-layout-editing]")) {
            event.preventDefault();
            return;
        }
        const description = form.elements.namedItem("Input.Description");
        if (description.closest(".layout-field")?.hidden && !description.value.trim()) {
            const product = form.elements.namedItem("Input.ExistingProductId");
            const savedDescription = product.value === initialProductId ? description.defaultValue.trim() : "";
            description.value = savedDescription || form.querySelector("#production-product-name").value;
        }
        clearTimeout(timer);
        pending?.abort();
        reindex();
    });
    updateDimensions();
    reindex();
    updateCycle();
})();
