
import { attachRecordWorkbench } from "./record-workbench.js?v=keep-entry-focus";
import { mountSidebarSearches } from "./record-search.js?v=keyboard";

const initialized = new WeakSet();

export async function mountPricingWorkbench(root) {
    const workbenches = [...root.querySelectorAll("[data-analysis-workbench]")].filter(form => !initialized.has(form));
    if (!workbenches.length) return;
    workbenches.forEach(form => {
        initialized.add(form);
        installSidebarGrip(form);
        bindSidebarSearch(form.parentElement);
    });
    void import(new URL("../laboratory-grid/lookup-controls.js", import.meta.url)).then(({ mountLookupSearch }) => {
        for (const workbench of workbenches) {
            if (!workbench.isConnected) continue;
            const layout = workbench.parentElement;
            const field = layout.querySelector("[data-pricing-search-field]");
            if (field) mountLookupSearch(field, "en");
            mountSidebarSearches(layout);
        }
    }).catch(() => {
        workbenches.filter(workbench => workbench.isConnected)
            .forEach(workbench => mountSidebarSearches(workbench.parentElement));
    });
    const grid = document.querySelector("#production-grid-module");
    const { mountRecordEditor } = await import(grid?.src ?? new URL("../laboratory-grid/pricing-grid.js", import.meta.url));
    for (const workbench of workbenches) {
        if (!workbench.isConnected) continue;
        const editor = workbench.querySelector("[data-pricing-record-editor]");
        const source = editor.querySelector("[data-record-fields]");
        const kind = editor.dataset.pricingRecordEditor;
        const entry = workbench.querySelector('.record-action-bar [type="submit"]:not([disabled])') !== null;
        if (source.disabled) {
            source.querySelectorAll("input, select, textarea, button").forEach(field => { field.disabled = true; });
        }
        const count = source.children.length;
        const compact = editor.hasAttribute("data-compact-pricing");
        const rowSizes = compact ? [2] : Array.from({ length: Math.ceil(count / 4) }, () => 4);
        mountRecordEditor(editor, "pricing." + kind, rowSizes, entry, kind, [], workbench,
            compact ? 15 : undefined);
        const controls = attachRecordWorkbench(workbench, {});
        controls.setMode(entry ? "entry" : "browse");
        workbench.addEventListener("keydown", event => {
            if (event.key !== "Escape" || event.defaultPrevented || event.repeat ||
                workbench.querySelector(":popover-open, [data-layout-editing]")) return;
            if (workbench.parentElement.hasAttribute("data-pricing-expanded")) {
                event.preventDefault();
                workbench.querySelector(".record-expand-toggle")?.click();
                return;
            }
            const cancel = controls.buttons.get("cancel");
            if (cancel) {
                event.preventDefault();
                cancel.click();
            }
        });
    }
}

function bindSidebarSearch(layout) {
    const form = layout.querySelector("[data-pricing-search-url]");
    if (!form) return;
    const field = form.querySelector("[data-pricing-search-field]");
    const list = layout.querySelector("[data-pricing-search-results]");
    const status = form.querySelector("[role=status]");
    let timer;
    let pending;

    async function search() {
        clearTimeout(timer);
        pending?.abort();
        const controller = pending = new AbortController();
        const url = new URL(form.dataset.pricingSearchUrl, location.href);
        url.searchParams.set("Query", field.querySelector("input[type=search]").value);
        status.textContent = "";
        list.setAttribute("aria-busy", "true");
        try {
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) throw new Error(String(response.status));
            const html = await response.text();
            if (controller.signal.aborted || !list.isConnected) return;
            const results = new DOMParser().parseFromString(html, "text/html").querySelector("[data-pricing-search-results]");
            if (!results) throw new Error("Missing pricing search results");
            list.replaceChildren(...results.children);
            list.scrollTop = 0;
            list.dispatchEvent(new CustomEvent("pricing:search-results", { bubbles: true }));
        } catch (error) {
            if (!controller.signal.aborted && list.isConnected) status.textContent = "جست‌وجو انجام نشد. برای تلاش دوباره اینتر بزنید.";
        } finally {
            if (pending === controller) list.removeAttribute("aria-busy");
        }
    }

    function scheduleSearch(event) {
        clearTimeout(timer);
        pending?.abort();
        if (!event.isComposing) timer = setTimeout(search, 175);
    }
    field.addEventListener("input", scheduleSearch);
    field.addEventListener("compositionend", scheduleSearch);
    form.addEventListener("submit", event => {
        event.preventDefault();
        void search();
    });
}

function installSidebarGrip(workbench) {
    const layout = workbench.parentElement;
    const sidebar = layout.querySelector(".product-list-panel");
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "pricing-sidebar-grip";
    grip.setAttribute("aria-label", "تنظیم عرض فرم و فهرست محصولات");
    grip.title = grip.getAttribute("aria-label") + " · برای تنظیم بکشید · دوبار کلیک برای بازنشانی";
    workbench.before(grip);
    const legacyKey = "pricing.analysis.sidebar-width";
    const key = legacyKey + "." + layout.dataset.analysisLayoutUser;
    const minWidth = 172;
    const limit = width => Math.min(Math.max(minWidth, width), Math.max(minWidth, layout.clientWidth * .52));
    function paint(width) {
        layout.style.setProperty("--app-side-panel-width", width + "px");
    }
    function change(width, save) {
        const preferred = Math.round(limit(width));
        paint(preferred);
        if (save) try { localStorage.setItem(key, String(preferred)); } catch { /* Session still works. */ }
    }
    try {
        const stored = Number(localStorage.getItem(key) ?? localStorage.getItem(legacyKey));
        if (stored >= minWidth) paint(stored);
    } catch { /* Session still works. */ }
    grip.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const width = sidebar.getBoundingClientRect().width;
        grip.setPointerCapture(event.pointerId);
        grip.onpointermove = move => change(width + event.clientX - move.clientX, false);
        grip.onpointerup = end => change(width + event.clientX - end.clientX, true);
        grip.onlostpointercapture = () => { grip.onpointermove = grip.onpointerup = null; };
    });
    grip.addEventListener("keydown", event => {
        const width = sidebar.getBoundingClientRect().width;
        const target = { ArrowLeft: width + 16, ArrowRight: width - 16, Home: minWidth, End: layout.clientWidth }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        change(target, true);
    });
    grip.addEventListener("dblclick", () => {
        layout.style.removeProperty("--app-side-panel-width");
        try { localStorage.setItem(key, "default"); } catch { /* Session still works. */ }
    });
}
