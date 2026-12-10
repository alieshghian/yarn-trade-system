const mounted = new WeakSet();
let nextListId = 0;

export function mountSidebarSearches(root) {
    for (const list of root.querySelectorAll(".side-panel > .product-list")) {
        const input = list.parentElement.querySelector("form[method=get] input[type=search]");
        if (input) mountRecordSearch(input, list);
    }
}

function normalized(text) {
    return text.normalize("NFKC").trim().toLowerCase()
        .replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15))
        .replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/\u200c/g, " ");
}

function mountRecordSearch(input, list) {
    if (mounted.has(input)) return;
    mounted.add(input);
    list.id ||= "record-search-results-" + ++nextListId;
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "نتایج جست‌وجو");
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", list.id);
    input.setAttribute("aria-keyshortcuts", "F1");
    if (!input.placeholder.includes("F1")) input.placeholder += " (F1)";
    let items = [];
    let selected = -1;
    let renderedQuery;

    function select(index, reveal = false) {
        if (selected >= 0) items[selected]?.setAttribute("aria-selected", "false");
        selected = index;
        const item = items[selected];
        if (item) {
            item.setAttribute("aria-selected", "true");
            input.setAttribute("aria-activedescendant", item.id);
            if (reveal) item.scrollIntoView({ block: "nearest", inline: "nearest" });
        } else input.removeAttribute("aria-activedescendant");
    }

    function refresh() {
        renderedQuery = input.value;
        const query = normalized(renderedQuery);
        items = [...list.querySelectorAll(":scope > a.product-list__item")];
        if (query) {
            const rank = item => {
                const primary = normalized((item.querySelector("[data-search-match]") ?? item.querySelector("strong")).textContent);
                const text = normalized(item.textContent);
                if (primary === query) return 0;
                if (primary.startsWith(query)) return 1;
                return text.includes(query) ? 2 : 3;
            };
            items.sort((first, second) => rank(first) - rank(second));
            list.append(...items);
        }
        items.forEach((item, index) => {
            item.id = list.id + "-" + index;
            item.setAttribute("role", "option");
            item.setAttribute("aria-selected", "false");
        });
        input.setAttribute("aria-expanded", String(items.length > 0));
        selected = -1;
        select(items.length ? 0 : -1);
    }

    input.addEventListener("input", () => select(-1));
    input.addEventListener("keydown", event => {
        if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            input.value !== renderedQuery || !items.length || list.getAttribute("aria-busy") === "true") return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            select(Math.max(0, Math.min(items.length - 1, selected + (event.key === "ArrowDown" ? 1 : -1))), true);
        } else if (event.key === "Enter" && selected >= 0) {
            event.preventDefault();
            event.stopImmediatePropagation();
            items[selected].click();
        }
    }, true);
    list.addEventListener("pricing:search-results", refresh);
    refresh();
}
