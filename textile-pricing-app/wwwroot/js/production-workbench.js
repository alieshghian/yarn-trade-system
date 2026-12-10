import { prefetchRecordGrid, queryRecordGrid, recordGridPageSize } from "./record-grid-query.js?v=mobile-pagination-1";

function workbenchGridUrl(form) {
    const endpoint = new URL(form.dataset.workbenchGridUrl, location.href);
    if (form.dataset.worklist === "true") endpoint.searchParams.set("worklist", "true");
    return endpoint;
}

export function prefetchProductionWorkbench(form) {
    if (!form.querySelector("#production-workbench-grid") || new URLSearchParams(location.search).has("rowView")) return;
    prefetchRecordGrid(form, workbenchGridUrl(form), Number(form.dataset.rowId) || null);
}

const columns = [
    ["code", "کد پارچه", 115], ["name", "نام پارچه", 260], ["analysisNumber", "شمارهٔ آنالیز", 116],
    ["version", "نسخه", 74],
    ["status", "وضعیت", 145], ["estimatedWeight", "وزن تخمینی (گرم/متر)", 168],
    ["actualWeight", "وزن واقعی (گرم/متر)", 166], ["difference", "اختلاف (گرم/متر)", 138]
].map(([id, label, width]) => ({ id, label, width,
    type: ["version", "estimatedWeight", "actualWeight", "difference"].includes(id) ? "number" : "text",
    value: row => row[id] ?? "" }));

export function mountProductionWorkbench(form, mountGrid, navigate, startEntry, updatePanel) {
    const host = form.querySelector("#production-workbench-grid");
    const bar = form.querySelector(".record-action-bar");
    const action = command => bar.querySelector('[data-record-action="' + command + '"]');
    const initialId = Number(form.dataset.rowId) || null;
    const worklist = form.dataset.worklist === "true";
    const stateKey = form.dataset.preferencesKey + ".view." + worklist;
    const restoring = new URLSearchParams(location.search).has("rowView");
    let view;
    try { if (restoring) view = JSON.parse(sessionStorage.getItem(stateKey) ?? "null"); }
    catch { /* Use the default list view. */ }

    let selected;
    let reportQuery;
    let panelId = initialId;
    let pendingPanel;
    const syncActions = () => {
        const legacy = selected && !selected.draftId;
        const open = action("open");
        open.disabled = !selected;
        open.querySelector("span").textContent = legacy && action("edit") ? "تکمیل آنالیز قبلی" : "باز کردن آنالیز";
        const edit = action("edit");
        const remove = action("delete");
        const weigh = action("weigh");
        if (edit) edit.disabled = !selected || (!legacy && !selected.isLatest);
        if (remove) remove.disabled = !selected?.isLatest || selected.status === "قطعی";
        if (weigh) {
            weigh.disabled = !selected?.draftId;
            weigh.querySelector("span").textContent = selected?.status === "قطعی" ? "آزمون مجدد" : "ثبت مصرف واقعی";
        }
        for (const link of host.querySelectorAll(".report-output-action[href]")) {
            const url = new URL(link.href);
            if (reportQuery) url.searchParams.set("grid", JSON.stringify(reportQuery));
            if (worklist) url.searchParams.set("worklist", "true");
            link.href = url;
        }
    };

    const baseUrl = () => {
        const url = new URL(form.dataset.openUrl, location.href);
        if (worklist) url.searchParams.set("worklist", "true");
        return url;
    };

    function goToRow(mode) {
        if (!selected) return;
        if (mode === "edit" && !form.dataset.panelPreview && selected.id === initialId && selected.draftId) {
            startEntry();
            return;
        }
        const url = baseUrl();
        if (selected.draftId) {
            url.searchParams.set("draft", selected.draftId);
            url.searchParams.set("version", selected.version);
            if (mode === "weigh") url.searchParams.set("weigh", "true");
            if (mode === "edit") url.searchParams.set("edit", "true");
        } else {
            url.searchParams.set("recipe", selected.recipeId);
            if (mode === "edit" || mode === "open" && action("edit")) url.searchParams.set("entry", "true");
        }
        try {
            const scrollTop = host.querySelector(".base-grid-table-wrap")?.scrollTop ?? 0;
            const search = host.querySelector(".grid-search-control input[type=search]")?.value.trim();
            const query = { ...reportQuery, search: search ?? reportQuery?.search };
            sessionStorage.setItem(stateKey, JSON.stringify({ query, scrollTop }));
            url.searchParams.set("rowView", "1");
        } catch { /* The selected record can still be opened. */ }
        return url;
    }

    function open(mode) {
        const url = goToRow(mode);
        if (url) navigate(url);
    }

    async function showSelected(row) {
        if (!row || form.dataset.recordMode === "entry") return;
        pendingPanel?.abort();
        if (row.id === panelId) return;
        const url = goToRow("view");
        const controller = new AbortController();
        pendingPanel = controller;
        const status = form.querySelector("[data-production-selection-status]");
        status.textContent = "";
        try {
            await updatePanel(url, controller.signal);
            if (controller.signal.aborted) return;
            panelId = row.id;
            form.dataset.panelPreview = "true";
            if (document.body.classList.contains("app-embedded")) url.searchParams.set("embedded", "1");
            history.replaceState(history.state, "", url);
        } catch (error) {
            if (!controller.signal.aborted) status.textContent = error.message;
        }
    }

    action("open").addEventListener("click", () => open("open"));
    action("weigh")?.addEventListener("click", () => open("weigh"));
    action("edit")?.addEventListener("click", () => open("edit"));
    action("worklist").addEventListener("click", () => {
        const url = baseUrl();
        if (worklist) url.searchParams.delete("worklist");
        else url.searchParams.set("worklist", "true");
        navigate(url);
    });
    action("delete")?.addEventListener("click", async () => {
        const row = selected;
        if (!row?.draftId || !window.confirm("نسخهٔ " + row.version + " آنالیز پارچهٔ «" + row.code + "» حذف شود؟")) return;
        const button = action("delete");
        button.disabled = true;
        const data = new FormData();
        data.append("__RequestVerificationToken", form.elements.namedItem("__RequestVerificationToken").value);
        data.append("draft", row.draftId);
        data.append("version", row.version);
        try {
            const response = await fetch(form.dataset.deleteUrl, { method: "POST", body: data });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error);
            navigate(baseUrl(), true);
        } catch (error) {
            window.alert(error.message || "حذف آنالیز انجام نشد.");
            syncActions();
        }
    });

    const grid = mountGrid(host, columns, () => open("open"), (row, interacted) => {
        selected = row;
        syncActions();
        if (interacted) void showSelected(row);
    }, async (query, signal) => {
        if (!query.optionsColumn) {
            const { search, searchMode, reverseSearch, filters, sort } = query;
            reportQuery = { search, searchMode, reverseSearch, filters, sort };
            syncActions();
        }
        const endpoint = workbenchGridUrl(form);
        const hasFilter = query.search || Object.keys(query.filters ?? {}).length || query.sort?.length;
        const page = await queryRecordGrid(form, endpoint, { ...query,
            focusId: !view && !hasFilter ? initialId : null }, signal);
        if (!query.optionsColumn && !signal?.aborted && initialId && !selected) {
            const current = page.items.find(row => row.id === initialId);
            if (current) {
                selected = current;
                syncActions();
            }
        }
        if (!query.optionsColumn && !signal?.aborted) form.dataset.productionGridReady = "true";
        return page;
    }, { title: worklist ? "کارتابل بررسی آنالیزها" : "فهرست آنالیزهای تولید", id: "production-analysis-workbench", pageSize: recordGridPageSize(form),
        colorStatus: true, bomCode: row => ({ digitIndex: row.bomDigitIndex, standard: row.standardBomCode }), initialQuery: view?.query, initialScrollTop: view?.scrollTop });
    grid.render(form.dataset.rowId || null, 0, undefined);
    new MutationObserver(syncActions).observe(host, { childList: true });
}


export function mountProductionTrial(navigate) {
    const dialog = document.querySelector("#production-trial-dialog");
    if (!dialog) return;
    dialog.querySelector("[data-close-trial]").addEventListener("click", () => dialog.close());
    if (dialog.dataset.open === "true") dialog.showModal();
    const form = dialog.querySelector("form");
    if (!form) return;

    const rows = [...form.querySelectorAll("[data-trial-stage]")];
    const format = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
    const target = form.querySelector("[data-trial-target]");
    const actual = form.querySelector("[data-trial-actual]");
    const error = form.querySelector("[data-trial-error]");
    const get = (row, part) => row.querySelector("[data-trial-" + part + "]");
    const id = row => Number(row.dataset.trialStage);
    const value = (row, part) => Number(get(row, part).value);
    function activate(wrapper, active) {
        wrapper.hidden = !active;
        wrapper.querySelectorAll("input,select").forEach(field => { field.disabled = !active; });
    }

    function update() {
        const meters = Math.max(Number(target.value), Number(actual.value));
        for (const row of rows) {
            const feed = get(row, "feed");
            for (const option of feed.options) {
                const prior = rows.find(item => id(item) === Number(option.value));
                option.disabled = prior !== row && value(prior, "feed") !== id(prior);
            }
            if (feed.selectedOptions[0]?.disabled) feed.value = String(id(row));
            row.querySelectorAll("[data-feed-only]").forEach(control => activate(control, Number(feed.value) === id(row)));
        }

        for (const row of rows) {
            const index = id(row);
            const active = value(row, "feed") === index;
            const packChoice = get(row, "pack");
            for (const option of packChoice.options) {
                const prior = rows.find(item => id(item) === Number(option.value));
                option.disabled = prior !== row && (value(prior, "feed") !== id(prior) || value(prior, "pack") !== id(prior));
            }
            if (packChoice.selectedOptions[0]?.disabled) packChoice.value = String(index);
            const primaryPack = active && value(row, "pack") === index;
            activate(row.querySelector("[data-pack-fields]"), primaryPack);
            const supplied = value(row, "net") * value(row, "bobbins");
            const required = Math.ceil(rows.filter(item => value(item, "feed") === index)
                .reduce((sum, item) => sum + Number(item.dataset.planned), 0) * meters);
            const text = row.querySelector("[data-trial-required]");
            text.classList.toggle("text-danger", active && supplied < required);
            text.textContent = active
                ? "نیاز تغذیه " + format.format(required) + " گرم · آمادهٔ تحویل " + format.format(supplied) + " گرم"
                : "وزن در تغذیهٔ " + format.format(value(row, "feed")) + " ثبت می‌شود.";

            const summary = row.querySelector("[data-trial-pack-summary]");
            const returned = value(row, "out") - value(row, "back");
            const expectedBobbins = rows.filter(item => value(item, "feed") === id(item) && value(item, "pack") === index)
                .reduce((sum, item) => sum + value(item, "bobbins"), 0);
            summary.hidden = !primaryPack;
            summary.textContent = "تعداد بوبین مورد انتظار در برگشت " + format.format(expectedBobbins) +
                (primaryPack && get(row, "back").value && returned >= 0 ? " · مصرف خالص " + format.format(returned) + " گرم" : "");
        }
    }

    form.addEventListener("input", update);
    form.addEventListener("change", update);
    update();
    form.addEventListener("submit", async event => {
        event.preventDefault();
        const submit = form.querySelector('[type="submit"]');
        if (submit.disabled) return;
        error.textContent = "";
        submit.disabled = true;
        try {
            const response = await fetch(form.action, { method: "POST", body: new FormData(form) });
            const answer = await response.json();
            if (!response.ok) throw new Error(answer.error || "ثبت آزمون انجام نشد.");
            dialog.close();
            navigate(answer.url, true);
        } catch (failure) {
            error.textContent = failure.message;
            submit.disabled = false;
        }
    });
}
