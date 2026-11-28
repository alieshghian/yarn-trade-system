import { attachRecordWorkbench } from "./record-workbench.js";

export async function queryFabricGrid(form, query, signal) {
    const response = await fetch(form.dataset.fabricGridUrl, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            RequestVerificationToken: form.elements.namedItem("__RequestVerificationToken").value
        },
        body: JSON.stringify(query),
        signal
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
        throw new Error("دریافت فهرست پارچه‌ها انجام نشد.");
    return response.json();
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
        name: row.name, group: row.group, type: row.type, typeLabel: row.typeLabel, unit: row.unit,
            status: row.status, statusLabel: row.statusLabel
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
    const catalogId = productForm.elements.namedItem("Catalog.Id");
    const values = ["Code", "Name", "ProductGroupName", "ProductType", "StatusSelection", "MeasurementUnit"]
        .map(field => productForm.elements.namedItem("Catalog." + field));
    const columns = [
        { id: "code", label: "کد", width: 125, type: "text", value: row => row.option.dataset.productCode },
        { id: "name", label: "نام کالا", width: 260, type: "text", value: row => row.option.dataset.name },
        { id: "group", label: "گروه", width: 160, type: "text", value: row => row.option.dataset.group },
        { id: "type", label: "نوع محصول", width: 125, type: "text", value: row => row.option.dataset.typeLabel },
        { id: "status", label: "وضعیت پارچه", width: 122, type: "text", value: row => row.option.dataset.statusLabel }
    ];
    let catalogGrid;
    let catalogEditor;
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
        edit: () => startEntry(selectedOption(), true),
        delete: deleteSelected,
        cancel: exit,
        choose: returnSelection
    });
    const actionButtons = workbench.buttons;
    const language = productForm.querySelector("[data-record-name-language]");
    if (language) setupCatalogTyping(productForm.elements.namedItem("Catalog.Name"), language);

    function optionFromRow(row) {
        return { dataset: {
            productId: String(row.id), productCode: row.code, name: row.name, group: row.group,
            type: row.type, typeLabel: row.typeLabel, unit: row.unit,
            status: row.status, statusLabel: row.statusLabel
        } };
    }

    async function remoteQuery(query, signal) {
        const includeFocus = !query.search && !query.optionsColumn && !Object.keys(query.filters).length && !query.sort.length;
        const page = await queryFabricGrid(productForm, { ...query, focusId: includeFocus ? pinnedId : null }, signal);
        return { ...page, items: page.items.map(row => ({ id: String(row.id), option: optionFromRow(row) })) };
    }

    async function copyLatest() {
        if (!canEdit || busy || entry) return;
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
        actionButtons.get("edit").disabled = busy || !gridSelection;
        actionButtons.get("delete").disabled = busy || !gridSelection;
    }

    function returnSelection() {
        const option = selectedOption();
        if (!caller || entry || busy || !option) return;
        surface.close();
        caller.choose(options().find(item => item.dataset.productId === gridSelection) ?? option);
    }

    function showFields(option, edit = false) {
        productForm.reset();
        code.setCustomValidity("");
        catalogId.value = edit ? option.dataset.productId : "0";
        const laminated = productForm.elements.namedItem("Catalog.StatusSelection").querySelector('[value="Laminated"]');
        laminated.disabled = !(option?.dataset.type === "Laminated" && (edit || !entry));
        const laminatedType = productForm.elements.namedItem("Catalog.ProductType").querySelector('[value="Laminated"]');
        if (laminatedType) laminatedType.disabled = laminated.disabled;
        if (option) {
            for (const [field, value] of Object.entries({
                Name: option.dataset.name, ProductGroupName: option.dataset.group,
                ProductType: option.dataset.type, StatusSelection: option.dataset.status, MeasurementUnit: option.dataset.unit
            })) {
                const input = productForm.elements.namedItem("Catalog." + field);
                if (!(input instanceof HTMLSelectElement) || [...input.options].some(item => item.value === value)) {
                    input.value = value;
                }
            }
            if (edit || !entry) code.value = option.dataset.productCode;
        }
        if (laminated.disabled && laminated.selected) laminated.parentElement.value = "";
        for (const input of values) input.disabled = !entry;
        catalogEditor?.render(entry);
    }

    function startEntry(option, edit = false) {
        if (!canEdit || busy || edit && !option) return;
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
            gridInitialization ??= import(document.querySelector("#production-grid-module").src);
            const { mountLaboratoryGrid, mountRecordEditor } = await gridInitialization;
            if (modal && !surface.open) return;
            if (!catalogEditor) {
                const focused = document.activeElement;
                catalogEditor = mountRecordEditor(surface.querySelector(".record-workbench-editor"),
                    productForm.dataset.preferencesKey, [3, 3], entry, "fabric-catalog");
                if (focused instanceof HTMLElement && surface.contains(focused)) focused.focus({ preventScroll: true });
            }
            if (!catalogGrid) {
                grid.textContent = "";
                catalogGrid = mountLaboratoryGrid(grid, columns, caller ? returnSelection : undefined, row => {
                    gridSelection = row?.id ?? null;
                    selectedRecord = row?.option ?? null;
                    if (!entry) showFields(selectedOption());
                    updateActions();
                }, remoteQuery);
            }
            renderGrid();
        } catch {
            gridInitialization = undefined;
            grid.textContent = "بارگذاری فهرست کالاها انجام نشد.";
        }
    }

    code.addEventListener("input", () => {
        if (!code.validity.customError) return;
        code.setCustomValidity("");
        error.textContent = "";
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
        code.setCustomValidity("");
        caller?.afterClose();
    });
    productForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (!canEdit || busy || !entry) return;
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

const catalogPage = document.querySelector("#fabric-catalog-page");
if (catalogPage) attachFabricCatalog(catalogPage).open();
