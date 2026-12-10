import { attachProductionLookup } from "./production-lookup.js?v=fabric-groups";
import { queryRecordGrid } from "./record-grid-query.js";

export function attachProductionCopyPicker(form, mountLookupSearch, navigate) {
    const trigger = form.querySelector("[data-production-copy-trigger]");
    const popup = form.querySelector("#production-copy-popup");
    if (!trigger || !popup) return () => {};
    const searchHost = popup.querySelector("[data-copy-search]");
    mountLookupSearch(searchHost);
    const search = searchHost.querySelector('input[type="search"]');
    const target = () => form.elements.namedItem("Input.ExistingProductId").value;
    const isOpen = () => popup.matches(":popover-open");
    const lookup = attachProductionLookup(popup, {
        input: () => search, anchor: () => trigger, selected: () => null,
        noun: "آنالیزهای ثبت‌شده", minimumWidth: 350,
        async load(term, cursor, signal) {
            const url = new URL(popup.dataset.copySourcesUrl, location.href);
            url.searchParams.set("target", target());
            const result = await queryRecordGrid(form, url, {
                page: cursor || 1, pageSize: 24, search: term, searchMode: "contains", lookupOrder: true
            }, signal);
            return { items: result.items, next: result.page * 24 < result.total ? result.page + 1 : null };
        },
        makeOption(source) {
            const option = document.createElement("button");
            option.type = "button";
            option.tabIndex = -1;
            option.setAttribute("role", "option");
            option.id = "production-copy-option-" + source.draft;
            option.dataset.productId = source.draft;
            option.dataset.version = source.version;
            option.textContent = source.code + " — " + source.name;
            return option;
        }
    });
    function refresh() {
        trigger.hidden = form.dataset.recordMode !== "entry";
        trigger.disabled = !target() || form.elements.namedItem("Input.TemporaryCode").value === "true" || form.dataset.hasUnfinished === "true";
        trigger.title = trigger.disabled ? "کالای مقصد را در یک آنالیز جدید انتخاب کنید." : "";
    }
    function close(refocus) {
        lookup.cancel();
        if (isOpen()) popup.hidePopover();
        trigger.setAttribute("aria-expanded", "false");
        if (refocus) trigger.focus({ preventScroll: true });
    }
    function choose(option) {
        if (!option || trigger.disabled) return;
        const url = new URL(form.dataset.newUrl, location.href);
        url.searchParams.set("recipe", target());
        url.searchParams.set("copyDraft", option.dataset.productId);
        url.searchParams.set("copyVersion", option.dataset.version);
        close(false);
        navigate(url.href, true);
    }
    trigger.addEventListener("click", () => {
        if (isOpen()) return close(true);
        search.value = "";
        lookup.position();
        popup.showPopover();
        search.focus({ preventScroll: true });
        trigger.setAttribute("aria-expanded", "true");
        lookup.filter("", true);
    });
    search.addEventListener("input", () => lookup.filter(search.value));
    popup.addEventListener("click", event => choose(event.target.closest("[role=option]")));
    popup.addEventListener("keydown", event => {
        if (event.isComposing || !["Enter", "ArrowDown", "ArrowUp", "Escape"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") close(true);
        else if (event.key === "Enter") choose(lookup.highlighted);
        else lookup.move(event.key === "ArrowDown" ? 1 : -1);
    });
    popup.addEventListener("toggle", () => { if (!isOpen()) close(false); });
    refresh();
    return refresh;
}
