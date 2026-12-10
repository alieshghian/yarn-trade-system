import { attachRecordWorkbench } from "./record-workbench.js?v=keep-entry-focus";
import { setupCatalogTyping, setupProductCodeTyping } from "./record-typing.js?v=product-code-2";
import { prefetchRecordGrid, queryRecordGrid, recordGridPageSize } from "./record-grid-query.js?v=mobile-pagination-1";
import { mountProductionChoice, mountProductGroupChoice } from "./production-lookup.js?v=fabric-groups";

const baseFabricName = name => String(name || "").trim().replace(/ · (?:[0-9]+ گرم|تراکم (?:متغیر )?[0-9]+(?:\.[0-9]+)?)$/, "");

export function variableWeftAverageDensity(design) {
    if (design?.totalPicks > 0 && design.zones?.length) {
        const length = design.zones.reduce((sum, zone) => sum + zone.picks / zone.density, 0);
        if (Number.isFinite(length) && length > 0) return String(Number((design.totalPicks / length).toFixed(3)));
    }
    return "";
}

export async function queryFabricGrid(form, query, signal) {
    return queryRecordGrid(form, form.dataset.fabricGridUrl, query, signal);
}

export function makeFabricOption(row, idPrefix = "production-catalog-option-") {
    const option = document.createElement("button");
    option.type = "button";
    option.id = idPrefix + row.id;
    option.tabIndex = -1;
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    Object.assign(option.dataset, {
        productId: row.id, productCode: row.code,
        bomDigitIndex: row.bomDigitIndex ?? "", standardBomCode: String(row.standardBomCode === true),
        name: row.name, group: row.group, type: row.type, typeLabel: row.typeLabel, unit: row.unit, productionKind: row.productionKind ?? row.type, layerType: row.layerType ?? "",
            status: row.status, statusLabel: row.statusLabel,
            weftDesign: JSON.stringify(row.weftDesign ?? null), legacyDensity: row.legacyDensity ?? 0, knittedGsm: row.knittedGsm ?? "",
            knitMetersPerKg: row.knitMetersPerKg ?? "", knitGramsPerMeter: row.knitGramsPerMeter ?? "", knitFinishedWidthCm: row.knitFinishedWidthCm ?? "",
            latestDate: row.latestDate ?? "", createdOn: row.createdOn ?? "", editedOn: row.editedOn ?? "", nameOnly: String(row.nameOnly === true),
            isLegacy: String(row.isLegacy === true), catalogColorDefined: String(row.catalogColorDefined === true)
    });
    const label = document.createElement("span");
    const identity = document.createElement("span");
    identity.className = "production-option-identity";
    const code = document.createElement("bdi");
    code.dir = "ltr";
    code.textContent = row.code;
    const name = document.createElement("bdi");
    name.textContent = row.name;
    identity.append(code, " — ", name);
    label.append(identity);
    const group = document.createElement("small");
    group.textContent = row.group;
    label.append(group);
    const check = document.createElement("span");
    check.textContent = "✓";
    check.setAttribute("data-catalog-check", "");
    check.setAttribute("aria-hidden", "true");
    option.replaceChildren(label, check);
    return option;
}

export function attachFabricCatalog(surface, results, caller) {
    const modal = surface instanceof HTMLDialogElement;
    const embeddedPage = !modal && document.body.classList.contains("app-embedded") && window.parent !== window;
    const options = () => results ? [...results.querySelectorAll("[data-product-id]")] : [];
    const productForm = surface.querySelector("#production-catalog-form");
    const canEdit = productForm.dataset.catalogCanEdit === "true";
    const error = surface.querySelector("#production-catalog-error");
    const grid = surface.querySelector("#production-catalog-grid");
    const submit = productForm.querySelector("button[type=submit]");
    const code = productForm.elements.namedItem("Catalog.Code");
    setupProductCodeTyping(code);
    const catalogId = productForm.elements.namedItem("Catalog.Id");
    const name = productForm.elements.namedItem("Catalog.Name");
    const construction = productForm.elements.namedItem("Catalog.IsCircularKnit");
    const codeError = productForm.querySelector("#catalog-code-error");
    const knitCode = new RegExp("^" + productForm.dataset.knitCodePattern + "$", "u");
    const wovenCode = new RegExp("^" + productForm.dataset.wovenCodePattern + "$", "u");
    const codeDisplay = productForm.querySelector("[data-catalog-code-display]");
    let suggestedName;
    let loadedCodeStyle;
    let codeCheck;
    const nameOnly = productForm.elements.namedItem("catalogNameOnly");
    const restriction = productForm.querySelector("[data-catalog-restriction]");
    const values = ["Code", "Name", "ProductGroupName", "StatusSelection", "MeasurementUnit", "LayerType"]
        .map(field => productForm.elements.namedItem("Catalog." + field));
    const columns = [
        { id: "code", label: "کد", width: 125, type: "text", value: row => row.option.dataset.productCode },
        { id: "name", label: "نام کالا", width: 260, type: "text", value: row => row.option.dataset.name },
        { id: "latestDate", label: "تاریخ ثبت / ویرایش", width: 145, type: "text", value: row => row.option.dataset.latestDate },
        { id: "group", label: "گروه", width: 160, type: "text", value: row => row.option.dataset.group },
        { id: "type", label: "نوع محصول", width: 125, type: "text", value: row => row.option.dataset.typeLabel },
        { id: "status", label: "وضعیت پارچه", width: 122, type: "text", value: row => row.option.dataset.statusLabel },
        { id: "knitMetersPerKg", label: "متر در کیلوگرم", width: 130, type: "number", value: row => row.option.dataset.knitMetersPerKg },
        { id: "knitGramsPerMeter", label: "وزن هر متر (گرم)", width: 140, type: "number", value: row => row.option.dataset.knitGramsPerMeter }
    ];
    let catalogGrid;
    let catalogEditor;
    let catalogChoices = [];
    let gridInitialization;
    let gridReset = 0;
    let gridSelection = null;
    let selectedRecord = null;
    let pinnedId = null;
    let focusRequest;
    let entry = false;
    let busy = false;

    const workbench = attachRecordWorkbench(productForm, {
        new: () => startEntry(),
        "copy-last": copyLatest,
        "copy-selected": () => startEntry(selectedOption()),
        edit: editSelected,
        delete: deleteSelected,
        cancel: exit,
        choose: returnSelection
    }, {
        canLeaveInvalid: (field, target) => field === code && target.closest("[data-fabric-construction]")
    });
    const actionButtons = workbench.buttons;
    const language = productForm.querySelector("[data-record-name-language]");
    if (language) setupCatalogTyping(name, language);
    const densityDesign = attachFabricWeftDesign(productForm);

    function optionFromRow(row) {
        return { dataset: {
            productId: String(row.id), productCode: row.code, name: row.name, group: row.group,
            bomDigitIndex: row.bomDigitIndex ?? "", standardBomCode: String(row.standardBomCode === true),
            type: row.type, typeLabel: row.typeLabel, unit: row.unit, productionKind: row.productionKind ?? row.type, layerType: row.layerType ?? "",
            status: row.status, statusLabel: row.statusLabel,
            weftDesign: JSON.stringify(row.weftDesign ?? null), legacyDensity: row.legacyDensity ?? 0, knittedGsm: row.knittedGsm ?? "",
            knitMetersPerKg: row.knitMetersPerKg ?? "", knitGramsPerMeter: row.knitGramsPerMeter ?? "", knitFinishedWidthCm: row.knitFinishedWidthCm ?? "",
            latestDate: row.latestDate ?? "", createdOn: row.createdOn ?? "", editedOn: row.editedOn ?? "", nameOnly: String(row.nameOnly === true),
            isLegacy: String(row.isLegacy === true), catalogColorDefined: String(row.catalogColorDefined === true)
        } };
    }

    async function remoteQuery(query, signal) {
        const includeFocus = !query.search && !query.optionsColumn && !Object.keys(query.filters).length && !query.sort.length;
        const page = await queryFabricGrid(productForm, { ...query, focusId: includeFocus ? pinnedId : null }, signal);
        return { ...page, items: page.items.map(row => ({ id: String(row.id), option: optionFromRow(row) })) };
    }

    async function copyLatest() {
        if (!canEdit || busy) return;
        busy = true;
        updateActions();
        try {
            const { items } = await queryFabricGrid(productForm, { pageSize: 1 });
            busy = false;
            if (items[0]) startEntry(optionFromRow(items[0]));
        } catch {
            error.textContent = "دریافت آخرین پارچه انجام نشد.";
        } finally {
            busy = false;
            updateActions();
        }
    }

    const selectedOption = () => selectedRecord?.dataset.productId === gridSelection ? selectedRecord : null;

    function updateActions() {
        workbench.setMode(entry ? "entry" : "browse");
        const choice = actionButtons.get("choose");
        if (choice) choice.disabled = busy || entry || !selectedOption();
        if (!canEdit) return;
        submit.disabled = busy || !entry;
        actionButtons.get("new").disabled = busy;
        actionButtons.get("cancel").disabled = busy;
        actionButtons.get("copy-last").disabled = busy;
        actionButtons.get("copy-selected").disabled = busy || !gridSelection;
        const option = selectedOption();
        const protectedRow = option?.dataset.nameOnly === "true";
        actionButtons.get("edit").disabled = busy || !option;
        const protectedDesign = protectedRow ? JSON.parse(option.dataset.weftDesign ?? "null") : null;
        const missingPlan = protectedRow && !option.dataset.knittedGsm &&
            Number(protectedDesign?.fixedDensity ?? option.dataset.legacyDensity) > 0 && !protectedDesign?.fixedTotalPicks;
        actionButtons.get("edit").querySelector("span").textContent = missingPlan ? "تکمیل تعداد پود" : protectedRow ? "ویرایش مشخصات" : "ویرایش";
        restriction.textContent = missingPlan
            ? "تعداد کل پود نقشهٔ این پارچه هنوز ثبت نشده و از همین فرم قابل تکمیل است."
            : restriction.dataset.defaultMessage;
        actionButtons.get("delete").disabled = busy || !option || protectedRow || option.dataset.status === "SemiFinished";
        restriction.hidden = entry ? nameOnly.value !== "true" : !protectedRow;
    }

    function returnSelection() {
        const option = selectedOption();
        if (!caller || entry || busy || !option) return;
        surface.close();
        caller.choose(options().find(item => item.dataset.productId === gridSelection) ?? option);
    }

    function showFields(option, edit = false) {
        productForm.reset();
        codeCheck = undefined;
        suggestedName = undefined;
        loadedCodeStyle = option?.dataset;
        setCodeError("");
        catalogId.value = edit ? option.dataset.productId : "0";
        const restrictedEdit = edit && option.dataset.nameOnly === "true";
        nameOnly.value = String(restrictedEdit);
        const laminated = productForm.elements.namedItem("Catalog.StatusSelection").querySelector('[value="Laminated"]');
        laminated.disabled = !(option?.dataset.type === "Laminated" && (edit || !entry));
        const type = productForm.elements.namedItem("catalogProductionKind");
        if (option) type.value = option.dataset.type === "LegacyProduction" ? "LegacyProduction" : option.dataset.productionKind;
        if (option) {
            for (const [field, value] of Object.entries({
                Name: !edit && entry && baseFabricName(option.dataset.name) === option.dataset.productCode
                    ? "" : baseFabricName(option.dataset.name), ProductGroupName: option.dataset.group,
                StatusSelection: option.dataset.status, MeasurementUnit: option.dataset.unit,
                LayerType: option.dataset.layerType === "دولایه" ? "دولایه" : "تک لایه"
            })) {
                const input = productForm.elements.namedItem("Catalog." + field);
                if (field === "ProductGroupName" && value && ![...input.options].some(item => item.value === value))
                    input.add(new Option(value, value));
                if (!(input instanceof HTMLSelectElement) || [...input.options].some(item => item.value === value)) {
                    input.value = value;
                }
            }
            if (edit || !entry) code.value = option.dataset.productCode;
        }
        if (laminated.disabled && laminated.selected) laminated.parentElement.value = "";
        for (const input of values) input.disabled = !entry || (restrictedEdit && input.name !== "Catalog.Name");
        densityDesign.load(option?.dataset, entry, edit, restrictedEdit);
        validateCode();
        renderCode();
        catalogEditor?.render(entry);
        catalogChoices.forEach(choice => choice.render());
    }

    async function editSelected() {
        const option = selectedOption();
        if (!canEdit || busy || entry || !option) return;
        busy = true;
        updateActions();
        let latest;
        try {
            const result = await queryFabricGrid(productForm, {
                page: 1, pageSize: 10, search: option.dataset.productCode, searchMode: "exact",
                focusId: Number(option.dataset.productId)
            });
            latest = result.items.find(row => String(row.id) === option.dataset.productId);
            if (!latest) error.textContent = "این پارچه در فهرست فعلی پیدا نشد.";
        } catch {
            error.textContent = "بررسی امکان ویرایش انجام نشد. دوباره تلاش کنید.";
        } finally {
            busy = false;
            updateActions();
        }
        if (!latest || gridSelection !== option.dataset.productId) return;
        selectedRecord = optionFromRow(latest);
        startEntry(selectedRecord, true);
    }

    function startEntry(option, edit = false) {
        if (!canEdit || busy || edit && !option) return;
        entry = true;
        error.textContent = "";
        showFields(option, edit);
        updateActions();
        if (nameOnly.value === "true") workbench.focusEntryField(name);
        else if (catalogChoices.length) catalogChoices[0].focus();
        else workbench.focusEntryField(construction);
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
            if (embeddedPage) window.parent.postMessage({ type: "app-tab-dirty", isDirty: false }, window.location.origin);
            actionButtons.get("new").focus();
        } else if (modal) surface.close();
        else if (embeddedPage) window.parent.postMessage({ type: "app-tab-close" }, window.location.origin);
        else window.location.assign(surface.dataset.exitUrl);
    }

    function renderGrid(focusSelection = false) {
        if (focusSelection) focusRequest = gridReset;
        catalogGrid?.render(gridSelection, gridReset, focusRequest);
    }

    async function open(create = false) {
        if (modal && surface.open) return;
        caller?.beforeOpen();
        error.textContent = "";
        gridSelection = caller?.selectedId() || null;
        selectedRecord = options().find(option => option.dataset.productId === gridSelection) ?? null;
        pinnedId = gridSelection ? Number(gridSelection) : null;
        if (catalogGrid) gridReset++;
        focusRequest = undefined;
        if (modal) surface.showModal();
        if (create) startEntry();
        else browse();
        if (!catalogGrid) grid.textContent = "در حال بارگذاری فهرست کالاها…";
        try {
            if (!catalogGrid) prefetchRecordGrid(productForm, productForm.dataset.fabricGridUrl, pinnedId);
            gridInitialization ??= import(document.querySelector("#production-grid-module").src);
            const { mountLaboratoryGrid, mountRecordEditor, mountLookupSearch, choiceMatches } = await gridInitialization;
            if (modal && !surface.open) return;
            if (!catalogEditor) {
                const focused = document.activeElement;
                const panel = surface.querySelector(".record-workbench-editor");
                catalogEditor = mountRecordEditor(panel,
                    productForm.dataset.preferencesKey, [4, 2, 1, 4, 2, 2, 2, 2, 2], entry, "fabric-catalog");
                const choices = ["IsCircularKnit", "ProductGroupName", "StatusSelection", "LayerType"]
                    .map(field => productForm.elements.namedItem("Catalog." + field));
                choices.push(productForm.elements.namedItem("catalogProductionKind"), productForm.querySelector("[data-design-mode]"));
                catalogChoices = choices.map(source =>
                    (source.name === "Catalog.ProductGroupName" ? mountProductGroupChoice : mountProductionChoice)(source, {
                        mountLookupSearch, choiceMatches, advance: workbench.focusNextField
                    }));
                for (const fieldName of ["catalogProductionKind", "Catalog.ProductGroupName"]) {
                    const field = productForm.elements.namedItem(fieldName);
                    const choice = catalogChoices[choices.indexOf(field)];
                    field.nextElementSibling.addEventListener("record:enter-field", () => {
                        if (!field.disabled && !field.value) choice.open();
                    });
                }
                sizeCatalogCompactEditor(panel);
                if (focused === construction || (entry && document.activeElement === document.body && !code.disabled))
                    catalogChoices[0].focus();
                else if (focused instanceof HTMLElement && surface.contains(focused)) focused.focus({ preventScroll: true });
            }
            if (!catalogGrid) {
                grid.textContent = "";
                catalogGrid = mountLaboratoryGrid(grid, columns, caller ? returnSelection : undefined, row => {
                    gridSelection = row?.id ?? null;
                    selectedRecord = row?.option ?? null;
                    if (!entry) showFields(selectedOption());
                    updateActions();
                }, remoteQuery, {
                    title: "فهرست پارچه‌ها", id: "production-product-catalog", pageSize: recordGridPageSize(productForm), searchTypingDefault: "en",
                    bomCode(row) {
                        const { bomDigitIndex, standardBomCode } = row.option.dataset;
                        return { digitIndex: bomDigitIndex === "" ? null : Number(bomDigitIndex), standard: standardBomCode === "true" };
                    },
                    legacyBadge: row => row.option.dataset.isLegacy === "true" ? "پارچه قدیمی" : undefined,
                    cellTitle(row, column) {
                        const { createdOn, editedOn } = row.option.dataset;
                        if (column === "latestDate" && createdOn && editedOn && createdOn !== editedOn)
                            return "ثبت " + createdOn + "\nآخرین ویرایش " + editedOn;
                    }
                });
            }
            renderGrid();
        } catch {
            gridInitialization = undefined;
            grid.textContent = "بارگذاری فهرست کالاها انجام نشد.";
        }
    }

    function renderCode() {
        const value = code.value.trim();
        const preview = entry && (catalogId.value === "0" || value !== loadedCodeStyle?.productCode);
        const standard = preview ? construction.value !== "true" && wovenCode.test(value)
            : loadedCodeStyle?.standardBomCode === "true";
        const index = preview ? (standard ? 4 : -1)
            : loadedCodeStyle?.bomDigitIndex === "" ? -1 : Number(loadedCodeStyle?.bomDigitIndex);
        codeDisplay.hidden = !Number.isInteger(index) || index < 0 || index >= value.length;
        codeDisplay.replaceChildren();
        if (codeDisplay.hidden) return;
        const formatted = document.createElement("bdi");
        formatted.dir = "ltr";
        formatted.className = "production-fabric-code";
        if (standard) formatted.dataset.standardBomCode = "true";
        const prefix = document.createElement("strong");
        prefix.textContent = value.slice(0, index);
        const digit = document.createElement("span");
        digit.className = "production-bom-digit";
        digit.textContent = value[index];
        const suffix = document.createElement(standard ? "span" : "strong");
        if (standard) suffix.className = "production-code-suffix";
        suffix.textContent = value.slice(index + 1);
        formatted.append(prefix, digit, suffix);
        codeDisplay.append(formatted);
    }

    function setCodeError(message, visible = true) {
        code.setCustomValidity(message);
        codeError.hidden = !message || !visible;
        codeError.textContent = visible ? message : "";
        if (message && visible) code.setAttribute("aria-invalid", "true");
        else code.removeAttribute("aria-invalid");
    }

    function validateCode(visible = false) {
        const knit = construction.value === "true";
        code.inputMode = knit ? "numeric" : "text";
        const value = code.value.trim();
        const unchanged = catalogId.value !== "0" && value === loadedCodeStyle?.productCode &&
            knit === Boolean(loadedCodeStyle.knittedGsm);
        const duplicate = codeCheck?.value === value ? codeCheck.error : "";
        const message = duplicate || (entry && !code.disabled && !unchanged && !(knit ? knitCode : wovenCode).test(value)
            ? (knit ? productForm.dataset.knitCodeError : productForm.dataset.wovenCodeError) : "");
        setCodeError(message, visible && value !== "");
    }

    async function checkCode() {
        const value = code.value.trim();
        if (!entry || code.disabled || !value || value.length > 80 ||
            (catalogId.value !== "0" && value === loadedCodeStyle?.productCode)) return;
        if (codeCheck?.value !== value) {
            const check = { value };
            const url = new URL(productForm.action);
            url.searchParams.set("handler", "CatalogCode");
            url.searchParams.set("code", value);
            url.searchParams.set("id", catalogId.value);
            check.pending = fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4000) }).then(async response => {
                if (!response.ok) throw new Error();
                check.error = (await response.json()).error;
            }).catch(() => { if (codeCheck === check) codeCheck = undefined; });
            codeCheck = check;
        }
        await codeCheck.pending;
    }

    function suggestCodeName(value) {
        if (catalogId.value !== "0" || !code.validity.valid || !value ||
            (name.value.trim() && name.value !== suggestedName)) return;
        name.value = suggestedName = value;
        name.dispatchEvent(new Event("input", { bubbles: true }));
        if (document.activeElement === name) name.select();
    }

    code.addEventListener("blur", async () => {
        const value = code.value.trim();
        validateCode(true);
        if (!codeError.hidden) code.setSelectionRange(0, code.value.length);
        renderCode();
        await checkCode();
        if (!entry || code.disabled || code.value.trim() !== value) return;
        validateCode(true);
        if (codeCheck?.error && surface.contains(document.activeElement) &&
            !document.activeElement.closest("[data-fabric-construction]")) {
            workbench.focusEntryField(code);
            code.select();
        }
        suggestCodeName(value);
    });
    name.addEventListener("focus", () => {
        if (suggestedName && name.value === suggestedName) name.select();
    });
    construction.addEventListener("change", () => {
        validateCode(Boolean(code.value.trim()));
        renderCode();
    });
    code.addEventListener("input", () => {
        codeCheck = undefined;
        validateCode(!codeError.hidden);
    });
    code.addEventListener("focus", () => { if (!codeError.hidden) code.select(); });
    code.addEventListener("keydown", async event => {
        if (event.key !== "Enter" || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        if (event.repeat) return;
        const value = code.value.trim();
        await checkCode();
        if (!entry || document.activeElement !== code || code.value.trim() !== value) return;
        validateCode(true);
        if (code.reportValidity()) {
            suggestCodeName(value);
            workbench.focusNextField(code);
        } else code.select();
    });
    code.addEventListener("invalid", event => {
        if (!code.validity.customError) return;
        event.preventDefault();
        setCodeError(code.validationMessage);
        code.focus();
        code.select();
    });
    surface.addEventListener("cancel", event => {
        event.preventDefault();
        exit();
    });
    if (!modal) surface.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.defaultPrevented || event.target.closest('[role="dialog"], .grid-column-visibility-list')) return;
        event.preventDefault();
        exit();
    });
    surface.addEventListener("close", () => {
        productForm.reset();
        codeCheck = undefined;
        setCodeError("");
        caller?.afterClose();
    });
    productForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (!canEdit || busy || !entry || !densityDesign.serialize()) return;
        busy = true;
        updateActions();
        error.textContent = "";
        try {
            const body = new FormData(productForm);
            const productType = productForm.elements.namedItem("catalogProductionKind");
            // Preserve a previously recorded type while allowing only current choices in the menu.
            if (catalogId.value !== "0" && !productType.disabled && productType.selectedOptions[0]?.disabled &&
                productType.value !== "LegacyProduction")
                body.set(productType.name, productType.value);
            const response = await fetch(productForm.action, {
                method: "POST", body, headers: { "X-Requested-With": "XMLHttpRequest" }
            });
            if (!response.headers.get("content-type")?.includes("application/json")) throw new Error();
            const data = await response.json();
            if (!response.ok) {
                error.textContent = data.error || "ثبت کالا انجام نشد.";
                if (data.field === "kind") productType.nextElementSibling?.focus();
                if (data.field === "group") productForm.elements.namedItem("Catalog.ProductGroupName").nextElementSibling?.focus();
                if (response.status === 409 || data.field === "code") {
                    if (response.status === 409)
                        codeCheck = { value: code.value.trim(), error: error.textContent };
                    setCodeError(error.textContent);
                    error.textContent = "";
                    workbench.focusEntryField(code);
                    code.select();
                }
                return;
            }
            const existing = options().find(option => option.dataset.productId === String(data.id));
            const option = makeFabricOption(data);
            if (existing) existing.replaceWith(option);
            else results?.prepend(option);
            gridSelection = option.dataset.productId;
            selectedRecord = option;
            pinnedId = Number(gridSelection);
            gridReset++;
            browse();
            renderGrid(true);
            if (embeddedPage) window.parent.postMessage({ type: "app-data-changed" }, window.location.origin);
        } catch {
            error.textContent = "ثبت کالا تأیید نشد. فهرست کالا را بررسی کنید.";
        } finally {
            busy = false;
            updateActions();
        }
    }, true);

    async function deleteSelected() {
        const option = selectedOption();
        if (!canEdit || entry || busy || !option || !window.confirm("کالای «" + option.dataset.productCode + "» حذف شود؟")) return;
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
            options().find(item => item.dataset.productId === gridSelection)?.remove();
            caller?.removed(option);
            gridSelection = null;
            selectedRecord = null;
            pinnedId = null;
            gridReset++;
            focusRequest = undefined;
            browse();
            renderGrid();
            if (embeddedPage) window.parent.postMessage({ type: "app-data-changed" }, window.location.origin);
        } catch {
            error.textContent = "حذف کالا تأیید نشد. فهرست کالاها را بررسی کنید.";
        } finally {
            busy = false;
            updateActions();
        }
    }
    return { open };
}


function sizeCatalogCompactEditor(editor) {
    const viewport = editor.querySelector(".record-editor-viewport");
    const header = editor.querySelector(".record-editor-titlebar");
    const measure = () => {
        const grid = viewport.querySelector('[data-layout-group="main"]');
        if (!grid) return;
        const rows = new Map();
        for (const field of grid.querySelectorAll(":scope > [data-layout-id]:not([hidden])")) {
            if (!field.getClientRects().length) continue;
            const rect = field.getBoundingClientRect();
            const row = Number(field.dataset.row) || Math.round(rect.top);
            rows.set(row, Math.max(rect.bottom, rows.get(row) ?? -Infinity));
        }
        const firstRows = [...rows.keys()].sort((a, b) => a - b).slice(0, 2);
        if (!firstRows.length) return;
        const bottom = Math.max(...firstRows.map(row => rows.get(row)));
        const contentHeight = bottom - viewport.getBoundingClientRect().top + viewport.scrollTop;
        const chrome = editor.offsetHeight - viewport.offsetHeight;
        editor.style.setProperty("--fabric-catalog-compact-height", Math.ceil(contentHeight + chrome) + "px");
    };
    let frame;
    const schedule = () => {
        if (frame) return;
        frame = requestAnimationFrame(() => { frame = undefined; measure(); });
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(viewport);
    resize.observe(header);
    new MutationObserver(schedule).observe(viewport, {
        subtree: true, childList: true, attributes: true, attributeFilter: ["data-row", "hidden", "style"]
    });
    schedule();
}

const catalogPage = document.querySelector("#fabric-catalog-page");
if (catalogPage) attachFabricCatalog(catalogPage).open();


function attachFabricWeftDesign(form) {
    const stored = form.elements.namedItem("Catalog.WeftDesign");
    const construction = form.elements.namedItem("Catalog.IsCircularKnit");
    const gsm = form.elements.namedItem("Catalog.KnittedGsm");
    const knitMeters = form.elements.namedItem("Catalog.KnitMetersPerKg");
    const knitWidth = form.elements.namedItem("Catalog.KnitFinishedWidthCm");
    const knitWeight = form.querySelector("#Catalog_KnitGramsPerMeter");
    const actualField = form.querySelector("#Catalog_KnitActualGsm");
    let originalKnitGsm = "";
    let editingKnit = false;
    const precise = value => String(Number(value.toFixed(3)));
    const knitValues = () => {
        const linear = 1000 / knitMeters.valueAsNumber;
        const actual = linear / (knitWidth.valueAsNumber / 100);
        return { linear, actual, nominal: Math.round(actual / 5) * 5 };
    };
    const updateKnitWeight = () => {
        const { linear, actual, nominal } = knitValues();
        knitWeight.value = Number.isFinite(linear) && linear > 0 ? precise(linear) : "";
        actualField.value = Number.isFinite(actual) && actual > 0 ? precise(actual) : "";
        gsm.value = editable && !nameOnly && actualField.value ? String(nominal) : originalKnitGsm;
        refreshName();
    };
    [knitMeters, knitWidth].forEach(field => field.addEventListener("input", updateKnitWeight));
    const group = form.elements.namedItem("Catalog.ProductGroupName");
    const unit = form.elements.namedItem("Catalog.MeasurementUnit");
    const type = form.elements.namedItem("catalogProductionKind");
    const status = form.elements.namedItem("Catalog.StatusSelection");
    const fixedKnitValues = [[group, form.dataset.circularKnitGroup], [status, status.querySelector(
        'option[value="' + form.dataset.circularKnitStatus + '"]').textContent]].map(([field, label]) => {
        const value = document.createElement("span");
        value.className = "form-control fabric-knit-fixed-value";
        value.hidden = true;
        value.textContent = label;
        field.after(value);
        return value;
    });
    const name = form.elements.namedItem("Catalog.Name");
    const namePanel = form.querySelector("[data-fabric-name-panel]");
    const fullName = namePanel.querySelector("[data-fabric-full-name]");
    const nameDraft = namePanel.querySelector("#Catalog_FullNameDraft");
    const correctName = namePanel.querySelector("[data-fabric-correct-name]");
    const confirmName = namePanel.querySelector("[data-fabric-confirm-name]");
    const discardName = namePanel.querySelector("[data-fabric-discard-name]");
    const defaultWovenFamily = "WeavingAndFinishing";
    let wovenGroup = "";
    let wovenType = "";
    let wovenFamily = defaultWovenFamily;
    let knitType = "";
    let wovenStatus = "";
    const mode = form.querySelector("[data-design-mode]");
    const density = form.querySelector("#Catalog_Density");
    const densityLabel = form.querySelector("[data-density-label]");
    const total = form.querySelector("[data-design-total]");
    const count = form.querySelector("[data-design-zone-count]");
    const variableFields = [...form.querySelectorAll("[data-design-variable]")];
    const picks = [...form.querySelectorAll("[data-zone-picks]")];
    const densities = [...form.querySelectorAll("[data-zone-density]")];
    const ranges = [...form.querySelectorAll("[data-zone-range]")];
    const error = form.querySelector("[data-design-error]");
    const number = new Intl.NumberFormat("fa-IR");
    let editable = false;
    let nameOnly = false;
    let fixedValue = "";
    let canCompletePlan = false;

    function refreshName() {
        const shortName = baseFabricName(name.value);
        const knit = construction.value === "true";
        const detail = knit ? (Number(gsm.value) > 0 ? gsm.value + " گرم" : "")
            : Number(density.value) > 0 ? "تراکم " + (mode.value === "variable" ? "متغیر " : "") +
                Number(Number(density.value).toFixed(3)) : "";
        fullName.textContent = shortName && detail ? shortName + " · " + detail : shortName;
        const editingName = !nameDraft.hidden;
        namePanel.hidden = !shortName && !editingName;
        fullName.hidden = editingName;
        correctName.hidden = !editable || !shortName || editingName;
        correctName.setAttribute("aria-expanded", String(editingName));
    }

    function closeNameEditor() {
        nameDraft.hidden = nameDraft.disabled = confirmName.hidden = discardName.hidden = true;
        refreshName();
    }

    function commitName() {
        const value = baseFabricName(nameDraft.value);
        nameDraft.setCustomValidity(value ? "" : "نام پارچه را وارد کنید.");
        if (!nameDraft.reportValidity()) return;
        name.value = value;
        closeNameEditor();
        correctName.focus();
    }

    correctName.addEventListener("click", () => {
        nameDraft.setCustomValidity("");
        nameDraft.value = fullName.textContent;
        nameDraft.hidden = nameDraft.disabled = confirmName.hidden = discardName.hidden = false;
        refreshName();
        nameDraft.focus();
        nameDraft.select();
    });
    confirmName.addEventListener("click", commitName);
    discardName.addEventListener("click", () => { closeNameEditor(); correctName.focus(); });
    nameDraft.addEventListener("input", () => nameDraft.setCustomValidity(""));
    nameDraft.addEventListener("keydown", event => {
        if (event.isComposing || !["Enter", "F3", "Escape"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") discardName.click();
        else commitName();
    });
    name.addEventListener("input", refreshName);

    function activeZoneCount() {
        return count.value && count.validity.valid ? count.valueAsNumber : 0;
    }

    function zoneValues(size) {
        return picks.slice(0, size).map((field, i) => ({
            picks: field.valueAsNumber,
            density: densities[i].valueAsNumber
        }));
    }

    function hasMatchingTotal(zones) {
        return zones.reduce((sum, zone) => sum + zone.picks, 0) === total.valueAsNumber;
    }

    function updateSummary() {
        const size = activeZoneCount();
        const zones = zoneValues(size);
        let start = 1;
        ranges.forEach((range, i) => {
            const picks = zones[i]?.picks;
            range.textContent = picks > 0 ? "پود " + number.format(start) + " تا " + number.format(start + picks - 1) : "";
            start += picks > 0 ? picks : 0;
        });
        if (mode.value !== "variable") { refreshName(); return; }
        // Match the analysis calculation: total picks divided by total woven length.
        const complete = size > 0 && total.validity.valid && hasMatchingTotal(zones) &&
            picks.slice(0, size).every((field, i) => field.value && field.validity.valid && densities[i].value && densities[i].validity.valid);
        density.value = complete ? variableWeftAverageDensity({ totalPicks: total.valueAsNumber, zones }) : "";
        refreshName();
    }

    function showMode() {
        const knit = construction.value === "true";
        const variable = !knit && mode.value === "variable";
        const size = variable ? activeZoneCount() : 0;
        const show = (field, visible) => {
            field.closest("[data-fabric-density-field]").hidden = !visible;
            field.disabled = !editable || nameOnly || !visible;
        };
        show(knitMeters, knit);
        knitMeters.required = knit;
        knitWidth.disabled = !editable || nameOnly || !knit;
        knitWidth.required = knit;
        gsm.disabled = knitWeight.disabled = actualField.disabled = !editable || nameOnly || !knit;
        updateKnitWeight();
        show(mode, !knit);
        show(density, !knit);
        show(form.elements.namedItem("Catalog.LayerType"), !knit && !type.value.startsWith("Laminated"));
        variableFields.forEach(field => show(field.querySelector("input"), variable));
        show(total, !knit);
        if (!knit && canCompletePlan) total.disabled = false;
        total.required = !knit && editable && !nameOnly && (variable || form.dataset.requireFixedPlanPicks === "true");
        picks.forEach((field, i) => {
            show(field, i < size);
            show(densities[i], i < size);
        });
        density.readOnly = !editable || mode.value !== "fixed";
        densityLabel.textContent = variable ? "میانگین تراکم متغیر" : "تراکم پود";
        if (!variable) density.value = mode.value === "fixed" ? fixedValue : "";
        if (form.hasAttribute("data-fabric-variable") !== variable)
            form.toggleAttribute("data-fabric-variable", variable);
        updateSummary();
    }

    function reject(message, field) {
        error.value = message;
        field.focus();
        return false;
    }

    function syncGroupChoices() {
        const knit = construction.value === "true";
        const color = type.value.endsWith("Dyed") ? "Dyed" : "Colored";
        const filter = editable && !knit && Boolean(type.value);
        for (const option of group.options) {
            if (option.value) option.disabled = filter && (option.value === form.dataset.circularKnitGroup ||
                ![color, "Both"].includes(option.dataset.fabricColor));
        }
        if (filter && group.selectedOptions[0]?.disabled) group.value = "";
        group.disabled = !editable || knit || !type.value;
        group.dispatchEvent(new Event("catalog:refresh"));
    }

    group.addEventListener("catalog:group-options", syncGroupChoices);

    function syncConstruction() {
        const knit = construction.value === "true";
        group.value = knit ? form.dataset.circularKnitGroup : wovenGroup;
        for (const option of type.options) {
            option.disabled = knit
                ? !option.value.startsWith(form.dataset.circularKnitType)
                : option.value !== wovenFamily && option.value !== wovenFamily + "Dyed";
        }
        type.value = knit ? knitType : wovenType;
        if (editable && !nameOnly) unit.value = knit ? "کیلوگرم" : "متر";
        status.value = knit ? form.dataset.circularKnitStatus : wovenStatus;
        status.disabled = !editable || nameOnly || knit;
        form.toggleAttribute("data-fabric-knit", knit);
        fixedKnitValues.forEach(value => { value.hidden = !knit; });
        type.disabled = !editable;
        unit.disabled = !editable || nameOnly;
        syncGroupChoices();
        type.dispatchEvent(new Event("catalog:refresh"));
        status.dispatchEvent(new Event("catalog:refresh"));
        showMode();
    }

    construction.addEventListener("change", () => {
        if (construction.value === "true") {
            wovenGroup = group.value;
            wovenType = type.value;
            wovenStatus = status.value;
        }
        syncConstruction();
    });
    type.addEventListener("change", () => {
        if (construction.value === "true") knitType = type.value;
        else wovenType = type.value;
        syncGroupChoices();
        showMode();
    });
    mode.addEventListener("change", showMode);
    count.addEventListener("input", showMode);
    [total, ...picks, ...densities].forEach(field => field.addEventListener("input", updateSummary));
    density.addEventListener("input", () => { if (mode.value === "fixed") fixedValue = density.value; refreshName(); });
    form.addEventListener("input", event => {
        if (event.target.closest("[data-fabric-density-field]")) error.value = "";
    });

    return {
        load(data, canEdit, edit, restricted) {
            editable = canEdit;
            nameOnly = restricted;
            construction.value = data?.knittedGsm ? "true" : "false";
            construction.disabled = !editable || nameOnly;
            wovenGroup = data?.knittedGsm ? "" : group.value;
            const existingType = type.value;
            const needsColor = canEdit && (!edit || data?.catalogColorDefined !== "true" || existingType === "LegacyProduction");
            wovenType = data?.knittedGsm || needsColor ? "" : existingType;
            wovenFamily = (!canEdit || edit) && existingType && existingType !== "LegacyProduction"
                ? existingType.replace(/(?:Dyed|White)$/, "") : defaultWovenFamily;
            knitType = data?.knittedGsm && !needsColor && existingType.startsWith("Lining")
                ? existingType : form.dataset.circularKnitType;
            wovenStatus = data?.knittedGsm ? "" : status.value;
            originalKnitGsm = data?.knittedGsm ?? "";
            editingKnit = edit && Boolean(originalKnitGsm);
            knitMeters.value = data?.knitMetersPerKg ?? "";
            knitWidth.value = data?.knitFinishedWidthCm || form.dataset.knitDefaultWidth;
            const design = JSON.parse(data?.weftDesign ?? "null") ?? (Number(data?.legacyDensity) > 0
                ? { fixedDensity: Number(data.legacyDensity), totalPicks: null, zones: [] } : null);
            mode.value = design?.totalPicks != null ? "variable" : "fixed";
            if (!design && (!editable || nameOnly)) mode.selectedIndex = -1;
            fixedValue = String(design?.fixedDensity ?? "");
            total.value = design?.planTotalPicks ?? design?.totalPicks ?? design?.fixedTotalPicks ?? "";
            canCompletePlan = nameOnly && mode.value === "fixed" && Number(fixedValue) > 0 && !total.value;
            total.name = canCompletePlan ? "catalogFixedPlanPicks" : "";
            count.value = design?.zones?.length || "";
            picks.forEach((field, i) => {
                field.value = design?.zones?.[i]?.picks ?? "";
                densities[i].value = design?.zones?.[i]?.density ?? "";
                field.readOnly = densities[i].readOnly = !editable;
            });
            mode.disabled = !editable;
            total.readOnly = count.readOnly = !editable;
            error.value = "";
            stored.value = "";
            closeNameEditor();
            syncConstruction();
        },
        serialize() {
            if (!nameDraft.hidden) {
                nameDraft.focus();
                return false;
            }
            stored.value = "";
            if (nameOnly) return !canCompletePlan || !total.value || total.reportValidity();
            if (construction.value === "true") {
                if (!(knitMeters.valueAsNumber > 0 && knitMeters.validity.valid))
                    return reject("طول یک کیلو پارچهٔ گردباف را بر حسب متر وارد کنید.", knitMeters);
                if (!(knitWidth.valueAsNumber > 0 && knitWidth.validity.valid))
                    return reject("عرض تکمیل پارچه را به سانتی‌متر وارد کنید.", knitWidth);
                const { actual, nominal } = knitValues();
                if (nominal <= 0 || Math.abs(actual - nominal) > nominal * Number(form.dataset.knitTolerance) + 1e-10)
                    return reject("اختلاف وزن واقعی و وزن اسمی گردباف بیش از ۵٪ است. متراژ و عرض پارچه را بررسی کنید.", knitMeters);
                if (editingKnit && nominal !== Number(originalKnitGsm))
                    return reject("وزن اسمی تغییر کرده است. این پارچه را با کد جدید ثبت کنید.", knitMeters);
                return true;
            }
            if (mode.value === "fixed") {
                if (!density.value || !density.validity.valid)
                    return reject("تراکم ثابت پود را وارد کنید.", density);
                if (!total.validity.valid)
                    return reject("تعداد کل پود نقشه را وارد کنید.", total);
                stored.value = JSON.stringify({ fixedDensity: density.valueAsNumber, totalPicks: null, zones: [],
                    fixedTotalPicks: total.value ? total.valueAsNumber : null });
                return true;
            }

            const size = activeZoneCount();
            const fields = [total, count, ...picks.slice(0, size), ...densities.slice(0, size)];
            const invalid = fields.find(field => !field.value || !field.validity.valid);
            if (invalid || !size)
                return reject("تعداد کل پود، تعداد زون‌ها و تعداد پود و تراکم هر زون را وارد کنید.", invalid ?? count);
            const zones = zoneValues(size);
            if (!hasMatchingTotal(zones))
                return reject("جمع تعداد پود زون‌ها باید دقیقاً با تعداد کل پود طرح برابر باشد.", total);
            stored.value = JSON.stringify({ fixedDensity: null, totalPicks: total.valueAsNumber, zones });
            return true;
        }
    };
}
