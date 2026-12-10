import { attachRecordWorkbench } from "./record-workbench.js?v=keep-entry-focus";
import { prefetchRecordGrid, queryRecordGrid, recordGridPageSize } from "./record-grid-query.js?v=mobile-pagination-1";
import { attachProductionLookup, mountProductionChoice } from "./production-lookup.js?v=fabric-groups";

export async function attachYarnCatalog(surface) {
    if (surface.dataset.catalogBound) return;
    surface.dataset.catalogBound = "true";
    const form = surface.querySelector("#yarn-catalog-form");
    const host = surface.querySelector("#yarn-catalog-grid");
    const error = form.querySelector("[data-yarn-error]");
    const validation = form.querySelector("[data-yarn-validation]");
    const lameNote = form.querySelector("[data-lame-note]");
    const lameEvidence = lameNote.querySelector("[data-lame-evidence]");
    const canEdit = form.dataset.editable === "true";
    form.tabIndex = -1;
    const embedded = document.body.classList.contains("app-embedded") && window.parent !== window;
    const input = name => form.querySelector(`[name="Input.${name}"]`);
    const code = input("Yarn.Code");
    const name = input("Yarn.ShortName");
    const codeMessage = form.querySelector("#yarn-code-message");
    let codeRequest;
    function setCodeMessage(message) {
        code.setCustomValidity(message);
        code.toggleAttribute("aria-invalid", Boolean(message));
        codeMessage.textContent = message;
        codeMessage.hidden = !message;
    }
    async function checkCode(suggest = false) {
        codeRequest?.abort();
        setCodeMessage("");
        if (!entry || code.readOnly || !suggest && !code.value.trim()) return;
        const request = new AbortController();
        codeRequest = request;
        const url = new URL(form.dataset.codeUrl, location.href);
        if (!suggest) url.searchParams.set("code", code.value.trim());
        setCodeMessage("در حال بررسی کد نخ…");
        try {
            const response = await fetch(url, { signal: request.signal, cache: "no-store" });
            const result = await response.json();
            if (request.signal.aborted || codeRequest !== request) return;
            if (!response.ok) throw Error(result.error || "بررسی کد نخ انجام نشد. کد را دوباره وارد کنید.");
            setCodeMessage(!suggest && !result.available ? "این کد نخ قبلاً ثبت شده است." : "");
            if (suggest) {
                code.value = result.suggestion;
                if (document.activeElement === code) code.select();
            }
        } catch (failure) {
            if (!request.signal.aborted) setCodeMessage("بررسی کد نخ انجام نشد. کد را دوباره وارد کنید.");
        }
    }
    code.addEventListener("input", () => { void checkCode(); });
    const correction = form.elements.namedItem("YarnNameCorrection");
    const correctionDraft = form.querySelector("#YarnNameCorrectionDraft");
    const confirmName = form.querySelector("[data-yarn-confirm-name]");
    const discardName = form.querySelector("[data-yarn-discard-name]");
    let editingCorrection = false;
    const correctName = form.querySelector("[data-yarn-correct-name]");
    const nameCaption = form.querySelector("[data-yarn-name-caption]");
    const count = input("Yarn.Count");
    const unit = form.elements.namedItem("YarnCountSelection");
    const unitWarning = form.querySelector("[data-yarn-unit-warning]");
    const duplicateNote = form.querySelector("[data-yarn-duplicate]");
    const registeredYarns = JSON.parse(form.querySelector("[data-yarn-registered]").textContent)
        .filter(row => !isWireName(row.shortName) || row.selection === "Micron");
    let duplicateRequest, duplicateTimer, duplicateKey;
    let duplicate = !duplicateNote.hidden;
    let unitWasChosen = false;
    const suggestions = JSON.parse(form.querySelector("[data-yarn-count-suggestions]").textContent);
    const countSystem = () => unit.selectedOptions[0]?.dataset.countSystem ?? unit.value;
    let previousSystem = countSystem();
    const micronOption = unit.querySelector('[value="Micron"]');
    const wireName = () => isWireName(name.value);
    const countLimits = {
        Micron: Number(form.dataset.maxWireMicrons),
        Nm: Number(form.dataset.maxNm),
        Ne: Number(form.dataset.maxNe)
    };
    const maxOtherCount = Number(form.dataset.maxOtherCount);
    const plies = input("Yarn.Plies");
    const slit = input("Yarn.CutsPerInch");
    const countLabel = form.querySelector("[data-yarn-count-label]");
    const focusId = Number(form.dataset.focusId) || null;
    const countSystems = ["Denier", "Dtex", "Tex", "Nm", "Ne", "Micron"];
    const countLabels = { Denier: "دنیر", Dtex: "dtex", Tex: "Tex", Nm: "Nm", Ne: "Ne", Micron: "میکرون" };
    const columns = [
        ["code", "کد نخ", 108], ["name", "نام نخ", 335], ["count", "نمره", 100],
        ["countUnit", "واحد نمره", 118], ["plies", "تعداد لا", 107], ["denier", "دنیر معادل", 116],
        ["unit", "واحد مصرف", 110], ["status", "وضعیت مشخصات", 230]
    ].map(([id, label, width]) => ({ id, label, width,
        type: ["count", "plies", "denier"].includes(id) ? "number" : "text", value: row => row[id] }));

    let editor;
    let unitList;
    let grid;
    let selected = null;
    let focusSavedYarn = Boolean(focusId);
    let entry = canEdit && form.dataset.entry === "true";
    let busy = false;
    let registeredName = form.dataset.registeredName;
    let generatedName = form.dataset.generatedName === "true";
    let originalCount = Number(count.value);
    let originalUnit = unit.value;
    let originalPerPly = form.dataset.perPly === "true";
    let lame = form.dataset.lame === "true";

    const workbench = attachRecordWorkbench(form, {
        new: () => openEntry(null),
        "copy-last": copyLatest,
        "copy-selected": () => openEntry(selected),
        edit: () => openEntry(selected, true),
        delete: deleteSelection,
        cancel: exit,
        choose: returnSelection
    });
    const choose = workbench.buttons.get("choose");

    function returnSelection() {
        if (!choose || choose.disabled || !embedded || !selected) return;
        window.parent.postMessage({ type: "production-yarn-selected", materialId: selected.id }, location.origin);
    }

    function focusBrowse() {
        if (canEdit && !entry && form.getClientRects().length && !document.querySelector("dialog[open], :popover-open"))
            form.focus({ preventScroll: true });
    }

    document.addEventListener("entry-focus:restore", focusBrowse);
    function updateActions() {
        workbench.setMode(entry ? "entry" : "browse");
        workbench.buttons.get("cancel").querySelector("span").textContent = entry ? "انصراف" : choose ? "انصراف از انتخاب" : "خروج";
        for (const [command, button] of workbench.buttons) {
            button.disabled = busy || (["edit", "delete", "copy-selected", "choose"].includes(command) && !selected) ||
                (command === "choose" && (entry || !embedded));
        }
    }

    function syncFields() {
        for (const field of form.querySelectorAll('[name^="Input."]:not([type="hidden"]), [data-yarn-denier]'))
            field.disabled = !entry;
        const existing = Number(input("Id").value) > 0;
        code.readOnly = existing;
        name.readOnly = existing;
        syncNameCorrection();
        updateNameCaption();
        input("MeasurementUnit").disabled = !entry || existing;
        unit.disabled = !entry;
        updateTechnicalFields();
        unitList?.render();
        editor?.render(entry);
    }

    function showRow(row, edit = false) {
        codeRequest?.abort();
        setCodeMessage("");
        form.reset();
        clearDuplicate();
        unitWasChosen = false;
        lameNote.open = false;
        lameEvidence.replaceChildren();
        lameEvidence.hidden = true;
        input("Id").value = edit ? String(row.id) : "0";
        const yarn = row?.definition;
        registeredName = edit || !entry ? row?.name ?? "" : "";
        generatedName = yarn?.generatedName ?? false;
        name.value = entry && !edit ? yarnCatalogName(yarn?.shortName || row?.name || "") : yarn?.shortName || row?.name || "";
        correction.value = "";
        editingCorrection = false;
        input("Yarn.Description").value = yarn?.description ?? "";
        code.value = (edit || !entry) ? row?.code ?? "" : "";
        lame = yarn?.kind === 2;
        count.value = edit || !entry ? row?.count ?? "" : "";
        unit.value = lame && !(Number(row?.count) > 0) ? "LameUnrated"
            : yarn?.countUnitName ? "alias:" + yarn.countUnitName : countSystems[yarn?.countSystem] ?? "";
        if (entry && !edit && wireName()) unit.value = "Micron";
        plies.value = yarn?.plies ?? "";
        slit.value = yarn?.cutsPerInch ?? "";
        originalCount = Number(count.value);
        originalUnit = unit.value;
        previousSystem = countSystem();
        originalPerPly = (edit || !entry) && yarn?.singlePlyCount === true;
        input("MeasurementUnit").value = row?.unit ?? "کیلوگرم";
        updateTechnicalFields();
        syncFields();
    }

    function clearValidation() {
        validation.classList.replace("validation-summary-errors", "validation-summary-valid");
        validation.querySelector("ul")?.replaceChildren();
        error.textContent = "";
    }

    function openEntry(row, edit = false) {
        if (!canEdit || busy || (edit && !row)) return;
        entry = true;
        clearValidation();
        showRow(row, edit);
        updateActions();
        const firstField = edit || (row && !count.disabled) ? count : code;
        workbench.focusEntryField(firstField);
        if (!edit) void checkCode(true);
    }

    function exit() {
        if (busy) return;
        if (entry) {
            entry = false;
            clearValidation();
            showRow(selected);
            updateActions();
            if (embedded) window.parent.postMessage({ type: "app-tab-dirty", isDirty: false }, location.origin);
            workbench.buttons.get("new")?.focus();
        } else if (embedded) window.parent.postMessage({ type: "app-tab-close" }, location.origin);
        else location.assign(surface.dataset.exitUrl);
    }

    function query(query, signal) {
        return queryRecordGrid(form, form.dataset.gridUrl, query, signal);
    }

    async function copyLatest() {
        if (busy || !canEdit) return;
        busy = true;
        updateActions();
        try {
            const { items } = await query({ pageSize: 1 });
            busy = false;
            if (items[0]) openEntry(items[0]);
        } catch {
            error.textContent = "دریافت آخرین نخ انجام نشد.";
        } finally {
            busy = false;
            updateActions();
        }
    }

    function deleteSelection() {
        if (!selected || !canEdit || !window.confirm("این نخ حذف شود؟")) return;
        const deleteForm = surface.querySelector("#yarn-catalog-delete");
        deleteForm.elements.namedItem("id").value = selected.id;
        deleteForm.requestSubmit();
    }

    function selectRow(row) {
        selected = row;
        if (!entry) showRow(row);
        updateActions();
        const focus = choose && focusSavedYarn && row?.id === focusId && !entry;
        if (focus) focusSavedYarn = false;
        grid?.render(row ? String(row.id) : null, 0, focus ? 1 : undefined);
    }

    async function loadGrid(request, signal) {
        const pin = !request.search && !request.optionsColumn && !Object.keys(request.filters).length && !request.sort.length;
        return query({ ...request, focusId: pin ? focusId : null }, signal);
    }

    lameNote.addEventListener("toggle", async () => {
        if (!lameNote.open) return;
        const id = Number(input("Id").value) || (!entry ? selected?.id : null);
        if (!id) return;
        const url = new URL(form.dataset.evidenceUrl, location.href);
        url.searchParams.set("id", id);
        try {
            const response = await fetch(url);
            if (!response.ok) return;
            const evidence = await response.json();
            if (!lameNote.open || id !== (Number(input("Id").value) || (!entry ? selected?.id : null))) return;
            lameEvidence.replaceChildren(...evidence.map(text => {
                const item = document.createElement("li");
                item.textContent = text;
                return item;
            }));
            lameEvidence.hidden = evidence.length === 0;
        } catch {
            lameEvidence.hidden = true;
        }
    });

    function updateTechnicalFields() {
        if (entry && wireName() && unit.value !== "Micron") {
            unit.value = "Micron";
            previousSystem = "Micron";
            count.value = form.dataset.defaultWireMicrons;
            unit.dispatchEvent(new Event("catalog:refresh"));
        }
        const numeric = Number(count.value);
        const equivalent = { Denier: numeric, Dtex: numeric * .9, Tex: numeric * 9, Nm: 9000 / numeric, Ne: 5314.871223 / numeric };
        const perPly = originalPerPly && originalUnit === unit.value && originalCount === numeric;
        const system = countSystem();
        const micron = system === "Micron";
        const unrated = system === "LameUnrated";
        micronOption.disabled = !wireName() && !micron;
        const maximum = countLimits[system] ?? maxOtherCount;
        const minimum = micron ? 1 : 0.000001;
        const validCount = numeric >= minimum && numeric <= maximum;
        const denier = micron ? (validCount && Number(slit.value) > 0 ? 25.4 / Number(slit.value) * numeric * 1.39 * 9 : NaN)
            : equivalent[system] * (perPly ? Number(plies.value) : 1);
        form.querySelector("[data-yarn-denier]").value =
            validCount && Number.isFinite(denier) && denier > 0 ? String(Math.round(denier * 100) / 100) : "";
        countLabel.textContent = micron ? "ضخامت نوار (میکرون)" : "نمره";
        count.min = micron ? "1" : "0.000001";
        count.max = String(maximum);
        if (micron) count.setAttribute("list", "yarn-wire-thickness");
        else count.removeAttribute("list");
        let countError = "";
        if (micron && count.value && !validCount) countError = "ضخامت نوار باید بین ۱ و ۳۰ میکرون باشد.";
        else if ((system === "Nm" || system === "Ne") && numeric > maximum)
            countError = "نمرهٔ نخ با واحد " + system + " حداکثر " + maximum.toLocaleString("fa-IR") + " است.";
        count.setCustomValidity(countError);
        count.required = !unrated;
        count.disabled = !entry || unrated;
        count.parentElement.hidden = unrated;
        slit.closest("[data-wire-dimensions]").hidden = !micron;
        slit.disabled = !entry || !micron;
        slit.required = micron;
        lameNote.hidden = !lame && !unrated;
        plies.closest("[data-yarn-ply-field]").hidden = micron;
        plies.disabled = !entry || micron;
        plies.required = !micron && perPly;
    }

    function suggestedUnit() {
        if (wireName()) return "Micron";
        const words = " " + name.value.normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک")
            .toUpperCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
        const matches = new Set(Object.entries(suggestions).filter(([family]) => words.includes(" " + family + " "))
            .map(([, system]) => system));
        return matches.size === 1 ? [...matches][0] : "";
    }

    function positionDuplicate() {
        const { top } = nameCaption.getBoundingClientRect();
        duplicateNote.style.setProperty("--yarn-warning-top", Math.max(12, Math.min(top, innerHeight / 3)) + "px");
    }
    function clearDuplicate() {
        duplicateRequest?.abort();
        clearTimeout(duplicateTimer);
        duplicateKey = undefined;
        duplicate = null;
        duplicateNote.hidden = true;
        duplicateNote.value = "";
    }

    function checkDuplicate() {
        const values = {
            id: input("Id").value,
            shortName: name.value.trim(),
            description: input("Yarn.Description").value.trim(),
            fullName: correction.value,
            count: count.value,
            countSelection: unit.value || suggestedUnit(),
            plies: plies.value,
            cuts: slit.value
        };
        const key = JSON.stringify(values);
        if (key === duplicateKey) return;
        if (duplicateKey === undefined && duplicate === true) {
            positionDuplicate();
            duplicateKey = key;
            return;
        }
        clearDuplicate();
        if (!entry || !values.shortName || !count.validity.valid || !(Number(values.count) > 0) || !values.countSelection) return;
        duplicateKey = key;
        duplicateTimer = setTimeout(async () => {
            const controller = new AbortController();
            duplicateRequest = controller;
            const body = new FormData();
            body.set("__RequestVerificationToken", form.elements.namedItem("__RequestVerificationToken").value);
            for (const [field, value] of Object.entries(values)) body.set(field, value);
            try {
                const response = await fetch(form.dataset.duplicateUrl, { method: "POST", body, signal: controller.signal });
                if (!response.ok || controller.signal.aborted) return;
                const result = await response.json();
                if (controller.signal.aborted) return;
                duplicate = result.duplicate;
                duplicateNote.hidden = !duplicate;
                if (duplicate) positionDuplicate();
                duplicateNote.value = duplicate ? "این نخ قبلاً با کد " + duplicate.code + " تعریف شده است. " + yarnCatalogName(duplicate.name) : "";
            } catch {
                // The save handler still checks the current catalog in its write transaction.
            }
        }, 120);
    }

    function useRegisteredYarn(row) {
        name.value = yarnCatalogName(row.shortName);
        input("Yarn.Description").value = row.description ?? "";
        count.value = "";
        if (wireName()) unit.value = "Micron";
        else if (row.selection) unit.value = row.selection;
        previousSystem = countSystem();
        plies.value = row.plies ?? "";
        slit.value = row.cutsPerInch ?? "";
        name.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function updateNameCaption() {
        const system = countSystem();
        const suggested = entry && suggestedUnit();
        const mismatch = !wireName() && unitWasChosen && suggested && system && suggested !== system;
        unitWarning.hidden = !mismatch;
        unitWarning.value = mismatch
            ? "این نخ معمولاً با واحد " + countLabels[suggested] + " ثبت شده است. واحد انتخابی را بررسی کنید."
            : "";
        unitList?.render();
        const numeric = system === "LameUnrated" ? 0 : Number(count.value);
        const plyCount = Number(plies.value);
        const preview = [
            name.value.trim(),
            numeric > 0 ? numeric.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 6 }) : "",
            numeric > 0 && unit.value ? unit.selectedOptions[0]?.text : "",
            system === "Micron" && Number(slit.value) > 0 ? `۱/${slit.value} اینچ` : "",
            system !== "Micron" && plyCount > 0 ? `${plyCount} لا` : ""
        ].filter(Boolean).join(" ");
        const displayName = correction.value || registeredName || preview;
        nameCaption.textContent = displayName || "نام کامل نخ";
        correctName.disabled = !displayName;
        nameCaption.hidden = editingCorrection;
        nameCaption.title = displayName || "";
        checkDuplicate();
    }

    function syncNameCorrection() {
        const allowed = entry && (Number(input("Id").value) === 0 || generatedName);
        correctionDraft.hidden = correctionDraft.disabled = !allowed || !editingCorrection;
        confirmName.hidden = discardName.hidden = correctionDraft.hidden;
        correctName.hidden = !allowed || editingCorrection;
        correctName.textContent = correction.value ? "لغو اصلاح نام" : "اصلاح نام کامل";
        correctName.setAttribute("aria-expanded", String(editingCorrection));
    }

    function finishCorrection(apply) {
        const value = correctionDraft.value.trim();
        if (apply && !value) {
            correctionDraft.focus();
            return;
        }
        if (apply) correction.value = value;
        editingCorrection = false;
        syncNameCorrection();
        updateNameCaption();
        correctName.focus();
    }

    confirmName.addEventListener("click", () => finishCorrection(true));
    discardName.addEventListener("click", () => finishCorrection(false));
    correctionDraft.addEventListener("keydown", event => {
        if (event.isComposing || !["Enter", "Escape", "F3"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        finishCorrection(event.key !== "Escape");
    });
    correctName.addEventListener("click", () => {
        if (correction.value) {
            correction.value = "";
            syncNameCorrection();
            updateNameCaption();
            return;
        }
        correctionDraft.value = nameCaption.textContent;
        editingCorrection = true;
        syncNameCorrection();
        updateNameCaption();
        correctionDraft.focus();
        correctionDraft.select();
    });

    unit.addEventListener("change", () => {
        unitWasChosen = true;
        const system = countSystem();
        if (system === "Micron" && previousSystem !== system && wireName())
            count.value = form.dataset.defaultWireMicrons;
        previousSystem = system;
        updateTechnicalFields();
        updateNameCaption();
    });
    form.addEventListener("input", event => {
        if (event.target === name && !wireName() && countSystem() === "Micron" && !name.readOnly) {
            unit.value = "";
            previousSystem = "";
            count.value = "";
            unit.dispatchEvent(new Event("catalog:refresh"));
        }
        updateTechnicalFields();
        if (event.target === name) unitList?.render();
        updateNameCaption();
    });
    form.addEventListener("submit", event => {
        if (editingCorrection) {
            event.preventDefault();
            correctionDraft.focus();
        } else if (duplicate) {
            event.preventDefault();
            count.focus();
        }
    });
    surface.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.defaultPrevented || event.target.closest('[role="dialog"], .grid-column-visibility-list')) return;
        event.preventDefault();
        exit();
    });

    try {
        prefetchRecordGrid(form, form.dataset.gridUrl, focusId);
        const { mountLaboratoryGrid, mountRecordEditor, mountLookupSearch, choiceMatches } = await import(surface.querySelector("#yarn-grid-module").src);
        editor = mountRecordEditor(form.querySelector(".record-workbench-editor"),
            form.dataset.preferencesKey, [4, 4, 1], entry, "yarn-catalog");
        if (entry) {
            if (form.dataset.keepEntry !== "true" && !focusId) showRow(null);
            else {
                if (correction.value) correction.disabled = false;
                updateTechnicalFields();
                syncFields();
            }
            workbench.focusEntryField(name.readOnly ? count : code);
            if (!name.readOnly) {
                if (code.value) { code.select(); void checkCode(); }
                else if (form.dataset.keepEntry !== "true") void checkCode(true);
            }
        } else {
            showRow(null);
            if (document.activeElement === document.body) focusBrowse();
        }
        unitList = mountProductionChoice(unit, {
            mountLookupSearch, choiceMatches, preferred: suggestedUnit, locked: wireName,
            advance: field => {
                if (count.validity.rangeOverflow) count.focus();
                else workbench.focusNextField(field);
            },
            addChoice: canEdit ? {
                label: "افزودن واحد نمره",
                bases: Object.entries(countLabels).filter(([system]) => system !== "Micron"),
                async save(name, system) {
                    const body = new FormData();
                    body.set("__RequestVerificationToken", form.elements.namedItem("__RequestVerificationToken").value);
                    body.set("name", name);
                    body.set("system", system);
                    const response = await fetch(form.dataset.countUnitUrl, { method: "POST", body });
                    const data = await response.json();
                    if (!response.ok) throw Error(data.error);
                    return { label: data.name, value: "alias:" + data.name, system: data.system };
                }
            } : undefined
        });
        bindYarnNameSuggestions(name, form, registeredYarns, workbench.focusNextField, useRegisteredYarn);
        bindYarnCountReferences(count, name, form, registeredYarns);
        updateActions();
        grid = mountLaboratoryGrid(host, columns, choose ? returnSelection : () => openEntry(selected, true), selectRow, loadGrid,
            { title: "فهرست نخ‌ها", id: "yarn-catalog", pageSize: recordGridPageSize(form) });
        grid.render(null, 0);
    } catch {
        syncFields();
        updateActions();
        error.textContent = "بارگذاری فرم یا جدول نخ‌ها انجام نشد.";
    }
}

function isWireName(value) {
    return /(?<![\p{L}\p{N}])س[یيى]م(?![\p{L}\p{N}])/u.test(value);
}

function yarnCatalogName(value) {
    return value.replace(/^چل[هۀ](?:[ٔ‌]?[یي])?[\s‌]+(?=\S)/u, "");
}

function normalizeYarnLookup(value) {
    return String(value ?? "").normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک")
        .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776))
        .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632))
        .replace(/٫/g, ".").replace(/[\u200c\u200d]/g, " ").trim().replace(/\s+/g, " ").toUpperCase();
}

function bindYarnNameSuggestions(name, form, registered, advance, useRegistered) {
    const shortNames = [...new Set(JSON.parse(form.querySelector("[data-yarn-name-suggestions]").textContent))];
    const names = [
        ...Array.from(new Set(shortNames.map(yarnCatalogName)), (label, index) => ({ id: "hint-" + index, label, key: normalizeYarnLookup(label) })),
        ...registered.map(row => ({ id: "record-" + row.id, row, label: yarnCatalogName(row.name),
            key: normalizeYarnLookup([row.shortName, row.name, row.count, row.unit, row.code].join(" ")) }))
    ];
    const byId = new Map(names.map(option => [option.id, option]));
    const popup = document.createElement("div");
    popup.className = "production-lookup-popup yarn-name-popup";
    popup.popover = "auto";
    const results = document.createElement("div");
    results.id = "yarn-name-options";
    results.className = "production-lookup-results";
    results.setAttribute("role", "listbox");
    results.setAttribute("aria-label", "پیشنهاد نام نخ");
    const status = document.createElement("p");
    status.setAttribute("data-catalog-empty", "");
    status.setAttribute("role", "status");
    results.append(status);
    popup.append(results);
    form.append(popup);
    name.setAttribute("role", "combobox");
    name.setAttribute("aria-autocomplete", "list");
    name.setAttribute("aria-controls", results.id);

    function matches(query) {
        const key = normalizeYarnLookup(query);
        if (!key) return [];
        const terms = key.split(" ");
        const related = names.filter(option => terms.every(term => option.key.includes(term)));
        const hint = related.filter(option => !option.row && option.key.startsWith(key))
            .sort((a, b) => a.key.length - b.key.length)[0];
        const rank = option => option.key === key ? 0 : option === hint ? 1 : option.row ? 2 : 3;
        return related.sort((a, b) => rank(a) - rank(b) || a.key.length - b.key.length || a.key.localeCompare(b.key, "fa"));
    }

    const lookup = attachProductionLookup(popup, {
        input: () => name, minimumWidth: 480, selected: () => "", noun: "نام نخ",
        load: query => ({ items: matches(query).slice(0, 10), next: null }),
        makeOption(option) {
            const item = document.createElement("button");
            item.type = "button";
            item.tabIndex = -1;
            item.id = results.id + "-" + option.id;
            item.dataset.yarnOption = option.id;
            item.setAttribute("role", "option");
            const label = document.createElement("span");
            label.textContent = option.label;
            if (option.row) {
                const detail = document.createElement("small");
                detail.textContent = " · " + yarnReferenceDetail(option.row);
                item.title = option.label + detail.textContent;
                label.append(detail);
            }
            item.append(label);
            return item;
        }
    });
    const isOpen = () => popup.matches(":popover-open");
    const close = () => {
        lookup.cancel();
        if (isOpen()) popup.hidePopover();
        name.setAttribute("aria-expanded", "false");
        name.removeAttribute("aria-activedescendant");
    };
    const open = () => {
        if (name.disabled || name.readOnly || !matches(name.value).length) return close();
        lookup.position();
        if (!isOpen()) popup.showPopover();
        name.setAttribute("aria-expanded", "true");
        lookup.filter(name.value, true);
    };
    function choose(option) {
        if (!option) return;
        close();
        const selected = byId.get(option.dataset.yarnOption);
        if (selected.row) useRegistered(selected.row);
        else {
            name.value = selected.label;
            name.dispatchEvent(new Event("input", { bubbles: true }));
        }
        advance(name);
    }
    name.setAttribute("aria-expanded", "false");
    name.addEventListener("input", event => { if (!event.isComposing && event.isTrusted) open(); });
    name.addEventListener("compositionend", open);
    name.addEventListener("blur", event => { if (!popup.contains(event.relatedTarget)) close(); });
    popup.addEventListener("focusout", event => {
        if (event.relatedTarget !== name && !popup.contains(event.relatedTarget)) close();
    });
    popup.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        close();
        name.focus({ preventScroll: true });
    });
    name.addEventListener("keydown", event => {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            if (isOpen()) lookup.move(event.key === "ArrowDown" ? 1 : -1);
            else open();
            if (!isOpen()) return;
        } else if (event.key === "Enter" && isOpen() && lookup.highlighted) {
            choose(lookup.highlighted);
        } else if (event.key === "Escape" && isOpen()) {
            close();
        } else return;
        event.preventDefault();
        event.stopPropagation();
    });
    popup.addEventListener("pointerdown", event => { if (event.target.closest("[role=option]")) event.preventDefault(); });
    popup.addEventListener("click", event => choose(event.target.closest("[role=option]")));
    popup.addEventListener("toggle", () => { if (!isOpen()) close(); });
}

function yarnReferenceDetail(row) {
    return "کد " + row.code + (row.count > 0 ? " · نمرهٔ " + Number(row.count.toFixed(6)) + " " + row.unit : "");
}

function bindYarnCountReferences(count, name, form, records) {
    const popup = document.createElement("div");
    popup.className = "production-lookup-popup yarn-count-references";
    popup.popover = "manual";
    const results = document.createElement("div");
    results.className = "production-lookup-results";
    results.setAttribute("role", "listbox");
    results.setAttribute("aria-label", "نخ‌های ثبت‌شده با نمرهٔ مشابه");
    results.setAttribute("aria-readonly", "true");
    const status = document.createElement("p");
    status.setAttribute("data-catalog-empty", "");
    status.hidden = true;
    results.append(status);
    popup.append(results);
    form.append(popup);
    const lookup = attachProductionLookup(popup, { input: () => count, minimumWidth: 520, load: () => ({ items: [] }) });
    function update() {
        const key = normalizeYarnLookup(name.value);
        const value = normalizeYarnLookup(count.value);
        const matches = !key || !value || count.valueAsNumber <= 0 ? [] : records.filter(row =>
            row.count > 0 && String(Number(row.count.toFixed(6))).startsWith(value) &&
            (normalizeYarnLookup(row.shortName).includes(key) || normalizeYarnLookup(row.name).includes(key)));
        if (!matches.length) {
            if (popup.matches(":popover-open")) popup.hidePopover();
            return;
        }
        results.replaceChildren(status, ...matches.slice(0, 7).map(row => {
            const item = document.createElement("p");
            item.setAttribute("role", "option");
            item.textContent = yarnCatalogName(row.name) + " · " + yarnReferenceDetail(row);
            item.title = item.textContent;
            return item;
        }));
        lookup.position();
        if (!popup.matches(":popover-open")) popup.showPopover();
    }
    count.addEventListener("input", update);
    count.addEventListener("focus", update);
    const close = () => { if (popup.matches(":popover-open")) popup.hidePopover(); };
    count.addEventListener("blur", event => { if (!popup.contains(event.relatedTarget)) close(); });
    popup.addEventListener("focusout", event => {
        if (event.relatedTarget !== count && !popup.contains(event.relatedTarget)) close();
    });
    popup.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        count.focus({ preventScroll: true });
        close();
    });
}
