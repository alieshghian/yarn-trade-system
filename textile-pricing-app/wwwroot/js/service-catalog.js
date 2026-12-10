import { attachRecordWorkbench } from "./record-workbench.js?v=keep-entry-focus";
import { prefetchRecordGrid, queryRecordGrid, recordGridPageSize } from "./record-grid-query.js?v=mobile-pagination-1";
import { mountProductionChoice } from "./production-lookup.js?v=fabric-groups";

const form = document.querySelector("#service-catalog-form");
if (form) {
    prefetchRecordGrid(form, form.dataset.gridUrl, Number(form.dataset.focusId) || null);
    const { mountLaboratoryGrid, mountRecordEditor, mountLookupSearch, choiceMatches } =
        await import(document.querySelector("#service-grid-module").src);
    const host = form.querySelector(".record-workbench-editor");
    const gridHost = form.querySelector("#service-catalog-grid");
    const name = form.elements.namedItem("Name");
    const type = form.elements.namedItem("Type");
    const unit = form.elements.namedItem("Unit");
    const id = form.elements.namedItem("Id");
    const code = form.querySelector("#Service_Code");
    const legacy = form.querySelector("[data-service-legacy]");
    const error = form.querySelector("[data-service-error]");
    const nameError = form.querySelector("#service-name-error");
    const similar = form.querySelector("[data-service-similar]");
    const editor = mountRecordEditor(host, form.dataset.preferencesKey, [4], false, "service-catalog");
    let selected = null;
    let entry = false;
    let saving = false;
    let pinnedId = Number(form.dataset.focusId) || null;
    let revision = 0;
    let queryRevision = 0;
    let liveName = "";
    let nameTimer;
    let pendingName = false;
    let advanceAfterName = false;

    const workbench = attachRecordWorkbench(form, {
        new: () => show(null, true),
        edit: () => { if (selected) show(selected, true); },
        cancel: close
    });
    const choices = [type, unit].map(field => mountProductionChoice(field, {
        mountLookupSearch, choiceMatches, advance: workbench.focusNextField
    }));
    const columns = [
        { id: "code", label: "کد", width: 100, type: "number" },
        { id: "name", label: "نام خدمت", width: 270, type: "text" },
        { id: "type", label: "نوع خدمت", width: 135, type: "text" },
        { id: "unit", label: "واحد اندازه‌گیری", width: 135, type: "text" },
        { id: "status", label: "وضعیت", width: 125, type: "text" }
    ].map(column => ({ ...column, value: row => row[column.id] }));

    const grid = mountLaboratoryGrid(gridHost, columns, workbench.buttons.has("edit") ? () => {
        if (selected && !entry) show(selected, true);
    } : undefined, row => {
        if (entry) return;
        selected = row;
        show(row, false);
    }, async (query, signal) => {
        const url = new URL(form.dataset.gridUrl, location.href);
        const requestedName = liveName;
        const requestedRevision = queryRevision;
        const checkName = requestedName && query.page === 1 && !query.optionsColumn;
        if (requestedName) {
            url.searchParams.set("nameQuery", requestedName);
            url.searchParams.set("editingId", id.value);
        }
        const current = () => checkName && !signal?.aborted && entry &&
            requestedRevision === queryRevision && requestedName === name.value.trim();
        try {
            const response = await queryRecordGrid(form, url, { ...query, focusId: pinnedId }, signal);
            if (current()) completeNameCheck(response.duplicate ?? "");
            return { ...response, items: response.items.map(row => ({ ...row, id: String(row.id) })) };
        } catch (failure) {
            if (current()) completeNameCheck("");
            throw failure;
        }
    }, { id: "service-catalog", pageSize: recordGridPageSize(form), title: "فهرست خدمات", colorStatus: true, searchTypingDefault: "fa" });

    function show(row, editing) {
        if (saving) return;
        const changedMode = entry !== editing;
        entry = editing;
        id.value = row?.id ?? "0";
        code.value = row?.code ?? "";
        name.value = row?.name ?? "";
        type.value = row?.type ?? "";
        unit.value = row?.unit ?? "";
        type.required = editing && (!row || Boolean(row.type));
        name.disabled = type.disabled = !editing;
        syncUnit();
        legacy.hidden = row?.status !== "خدمت قدیمی";
        displayError("");
        resetNameSearch(row);
        workbench.setMode(editing ? "entry" : "browse");
        if (changedMode) {
            editor.render(editing);
            if (editing) grid.render(null, ++revision, undefined, String(++queryRevision));
        }
        choices.forEach(choice => choice.render());
        const edit = workbench.buttons.get("edit");
        if (edit) edit.disabled = !row;
        if (editing) workbench.focusEntryField(name);
    }

    function refreshNameResults() {
        grid.render(null, revision, undefined, String(++queryRevision));
    }

    function setNameError(message) {
        name.setCustomValidity(message);
        if (message) name.setAttribute("aria-invalid", "true");
        else name.removeAttribute("aria-invalid");
        nameError.textContent = message;
        nameError.title = message;
        nameError.hidden = !message;
    }

    function completeNameCheck(message) {
        pendingName = false;
        setNameError(message);
        const advance = advanceAfterName;
        advanceAfterName = false;
        if (advance && !message && document.activeElement === name) workbench.focusNextField(name);
    }

    function resetNameSearch(row) {
        window.clearTimeout(nameTimer);
        advanceAfterName = false;
        completeNameCheck("");
        if (!liveName) return;
        liveName = "";
        pinnedId = row?.id ?? null;
        refreshNameResults();
    }

    name.addEventListener("input", () => {
        if (!entry) return;
        window.clearTimeout(nameTimer);
        advanceAfterName = false;
        const draft = name.value.trim();
        setNameError("");
        pendingName = Boolean(draft);
        if (!draft) {
            if (liveName) {
                liveName = "";
                refreshNameResults();
            }
            return;
        }
        name.setCustomValidity("در حال بررسی نام خدمت…");
        nameTimer = window.setTimeout(() => {
            liveName = draft;
            refreshNameResults();
        }, 180);
    });

    name.addEventListener("keydown", event => {
        if (pendingName && !event.isComposing && event.key === "Enter" &&
            !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            event.preventDefault();
            advanceAfterName = true;
        }
    });

    function syncUnit(typeChanged = false) {
        const units = type.selectedOptions[0]?.dataset.units?.split("|").filter(Boolean) ?? [];
        for (const option of unit.options) {
            option.disabled = entry && units.length > 0 && !units.includes(option.value);
        }
        if (entry && (typeChanged || (units.length > 0 && !units.includes(unit.value)))) {
            unit.value = units[0] ?? "";
        }
        unit.disabled = !entry || units.length === 1;
        unit.required = !unit.disabled;
    }

    type.addEventListener("change", () => {
        syncUnit(true);
        choices[1].render();
    });

    function displayError(message) {
        error.textContent = message;
        error.hidden = !message;
    }

    function close() {
        if (saving) return;
        if (entry) show(selected, false);
        else if (window.parent !== window) window.parent.postMessage({ type: "app-tab-close" }, window.location.origin);
        else window.location.assign(form.dataset.exitUrl);
    }

    async function save(confirmSimilar = false) {
        if (saving || !entry || !form.reportValidity()) return;
        saving = true;
        const submit = workbench.buttons.get("save");
        submit.disabled = true;
        displayError("");
        let result;
        try {
            const data = new FormData(form);
            data.set("Unit", unit.value);
            data.set("ConfirmSimilar", String(confirmSimilar));
            const response = await fetch(form.action, { method: "POST", body: data });
            result = await response.json();
            if (!response.ok && !result.error && !result.similar) throw new Error();
        } catch {
            displayError("ثبت خدمت انجام نشد. دوباره تلاش کنید.");
            return;
        } finally {
            saving = false;
            submit.disabled = false;
        }
        if (result.error) {
            if (result.nameDuplicate) setNameError(result.error);
            else displayError(result.error);
            name.focus();
            return;
        }
        if (result.similar?.length) {
            similar.querySelector("ul").replaceChildren(...result.similar.map(row => {
                const item = document.createElement("li");
                item.textContent = [row.code, row.name, row.type || row.status].join(" · ");
                return item;
            }));
            similar.showPopover();
            similar.querySelector("[data-service-back]").focus();
            return;
        }
        pinnedId = result.id;
        selected = { id: String(result.id), code: result.code,
            name: name.value.trim(), type: type.value, unit: unit.value,
            status: legacy.hidden ? "ثبت‌شده" : "خدمت قدیمی" };
        show(selected, false);
        grid.render(selected.id, ++revision, revision, String(queryRevision));
    }

    form.addEventListener("submit", event => {
        event.preventDefault();
        void save();
    });
    similar.querySelector("[data-service-confirm]").addEventListener("click", () => {
        similar.hidePopover();
        void save(true);
    });
    similar.querySelector("[data-service-back]").addEventListener("click", () => {
        similar.hidePopover();
        name.focus();
    });
    form.addEventListener("keydown", event => {
        if (event.key === "Escape" && !event.defaultPrevented && !form.querySelector(":popover-open, [data-layout-editing]")) {
            event.preventDefault();
            close();
        }
    });
    show(null, false);
    grid.render(pinnedId ? String(pinnedId) : null, revision);
}
