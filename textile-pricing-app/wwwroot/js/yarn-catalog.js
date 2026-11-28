import { attachRecordWorkbench } from "./record-workbench.js";
import { queryRecordGrid } from "./record-grid-query.js";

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
    const embedded = document.body.classList.contains("app-embedded") && window.parent !== window;
    const input = name => form.querySelector(`[name="Input.${name}"]`);
    const code = input("Yarn.Code");
    const name = input("Name");
    const nameEntry = form.querySelector("[data-yarn-name-entry]");
    const nameCaption = form.querySelector("[data-yarn-name-caption]");
    const count = input("Yarn.Count");
    const unit = input("Yarn.CountSystem");
    const plies = input("Yarn.Plies");
    const perPly = input("Yarn.SinglePlyCount");
    const focusId = Number(form.dataset.focusId) || null;
    const yarnKinds = ["Ordinary", "Metallic", "Lame"];
    const countSystems = ["Denier", "Dtex", "Tex", "Nm", "Ne"];
    const columns = [
        ["code", "کد نخ", 108], ["name", "نام نخ", 335], ["count", "نمره", 100],
        ["countUnit", "واحد نمره", 118], ["plies", "تعداد لا", 107], ["denier", "دنیر معادل", 116],
        ["unit", "واحد مصرف", 110]
    ].map(([id, label, width]) => ({ id, label, width, type: "text", value: row => row[id] }));

    let editor;
    let grid;
    let selected = null;
    let entry = canEdit && form.dataset.entry === "true";
    let busy = false;

    const workbench = attachRecordWorkbench(form, {
        new: () => openEntry(null),
        "copy-last": copyLatest,
        "copy-selected": () => openEntry(selected),
        edit: () => openEntry(selected, true),
        delete: deleteSelection,
        cancel: exit
    });

    function updateActions() {
        workbench.setMode(entry ? "entry" : "browse");
        workbench.buttons.get("cancel").querySelector("span").textContent = entry ? "انصراف" : "خروج";
        for (const [command, button] of workbench.buttons) {
            button.disabled = busy || (["edit", "delete", "copy-selected"].includes(command) && !selected);
        }
    }

    function syncFields() {
        for (const field of form.querySelectorAll('[name^="Input."]:not([type="hidden"]), [data-yarn-denier]'))
            field.disabled = !entry;
        const existing = Number(input("Id").value) > 0;
        code.readOnly = existing;
        const newYarn = entry && !existing;
        name.disabled = !newYarn;
        nameEntry.hidden = !newYarn;
        nameCaption.hidden = newYarn || !name.value;
        nameCaption.textContent = nameCaption.hidden ? "" : name.value;
        input("MeasurementUnit").disabled = !entry || existing;
        lameNote.hidden = input("Yarn.Kind").value !== "Lame";
        editor?.render(entry);
    }

    function showRow(row, edit = false) {
        form.reset();
        lameNote.open = false;
        lameEvidence.replaceChildren();
        lameEvidence.hidden = true;
        input("Id").value = edit ? String(row.id) : "0";
        name.value = edit || !entry ? row?.name ?? "" : "";
        const yarn = row?.definition;
        input("Yarn.Description").value = yarn?.description ?? "";
        code.value = (edit || !entry) ? row?.code ?? "" : "";
        input("Yarn.Kind").value = yarnKinds[yarn?.kind] ?? "Ordinary";
        input("Yarn.Count").value = row?.count ?? "";
        input("Yarn.CountSystem").value = countSystems[yarn?.countSystem] ?? "";
        input("Yarn.Plies").value = yarn?.plies ?? "";
        input("Yarn.SinglePlyCount").checked = yarn?.singlePlyCount ?? false;
        input("Yarn.Estimated").checked = yarn?.estimated ?? false;
        input("Yarn.ThicknessMicrons").value = yarn?.thicknessMicrons ?? "";
        input("Yarn.CutsPerInch").value = yarn?.cutsPerInch ?? "";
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
        (edit ? count : name).focus();
    }

    function exit() {
        if (busy) return;
        if (entry) {
            entry = false;
            clearValidation();
            showRow(selected);
            updateActions();
            if (embedded) window.parent.postMessage({ type: "app-tab-dirty", isDirty: false }, location.origin);
            workbench.buttons.get("new").focus();
        } else if (embedded) window.parent.postMessage({ type: "app-tab-close" }, location.origin);
        else location.assign(surface.dataset.exitUrl);
    }

    function query(query, signal) {
        return queryRecordGrid(form, form.dataset.gridUrl, query, signal);
    }

    async function copyLatest() {
        if (busy || entry || !canEdit) return;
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
        grid?.render(row ? String(row.id) : null, 0);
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
        const numeric = Number(count.value);
        const equivalent = { Denier: numeric, Dtex: numeric * .9, Tex: numeric * 9, Nm: 9000 / numeric, Ne: 5314.871223 / numeric };
        const denier = equivalent[unit.value] * (perPly.checked ? Number(plies.value) : 1);
        form.querySelector("[data-yarn-denier]").value =
            numeric > 0 && (!perPly.checked || Number(plies.value) > 0) && Number.isFinite(denier)
                ? String(Math.round(denier * 100) / 100) : "";
        const kind = input("Yarn.Kind").value;
        for (const field of form.querySelectorAll("[data-wire-dimensions]"))
            field.hidden = kind !== "Metallic";
        lameNote.hidden = kind !== "Lame";
        plies.required = perPly.checked;
    }

    form.addEventListener("input", updateTechnicalFields);
    surface.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.defaultPrevented || event.target.closest('[role="dialog"], .grid-column-visibility-list')) return;
        event.preventDefault();
        exit();
    });

    try {
        const { mountLaboratoryGrid, mountRecordEditor } = await import(surface.querySelector("#yarn-grid-module").src);
        editor = mountRecordEditor(form.querySelector(".record-workbench-editor"),
            form.dataset.preferencesKey, [4, 4, 4, 1], entry, "yarn-catalog");
        if (entry) {
            if (form.dataset.keepEntry !== "true" && !focusId) showRow(null);
            else {
                updateTechnicalFields();
                syncFields();
            }
            (name.disabled ? count : name).focus();
        } else showRow(null);
        updateActions();
        grid = mountLaboratoryGrid(host, columns, () => openEntry(selected, true), selectRow, loadGrid,
            { title: "فهرست نخ‌ها", id: "yarn-catalog" });
        grid.render(null, 0);
    } catch {
        syncFields();
        updateActions();
        error.textContent = "بارگذاری فرم یا جدول نخ‌ها انجام نشد.";
    }
}
