export function attachProductionLookup(popup, { input, selected, load, makeOption, noun }) {
    const results = popup.querySelector("[role=listbox]");
    const status = results.querySelector("[data-catalog-empty]");
    const isOpen = () => popup.matches(":popover-open");
    let options = [];
    let active = -1;
    let request;
    let timer;
    let loading = false;
    let next;
    let query;

    function highlight(index) {
        options[active]?.removeAttribute("data-highlighted");
        active = index;
        const option = options[index];
        if (option) {
            option.dataset.highlighted = "true";
            input()?.setAttribute("aria-activedescendant", option.id);
            option.scrollIntoView({ block: "nearest" });
        } else input()?.removeAttribute("aria-activedescendant");
    }

    async function append(controller, cursor) {
        if (loading || !isOpen()) return;
        loading = true;
        status.hidden = options.length > 0;
        status.textContent = "در حال بارگذاری " + noun + "…";
        try {
            const page = await load(query, cursor, controller.signal);
            if (controller.signal.aborted) return;
            next = page.next;
            for (const row of page.items) {
                const option = makeOption(row);
                option.setAttribute("aria-selected", String(option.dataset.productId === selected()));
                status.before(option);
                options.push(option);
            }
            status.hidden = options.length > 0;
            status.textContent = "نتیجه‌ای پیدا نشد.";
            if (active < 0 && options.length) highlight(Math.max(0, options.findIndex(option => option.getAttribute("aria-selected") === "true")));
        } catch {
            if (!controller.signal.aborted) {
                status.hidden = false;
                status.textContent = "دریافت فهرست " + noun + " انجام نشد.";
            }
        } finally {
            if (!controller.signal.aborted) loading = false;
        }
    }

    function cancel() {
        request?.abort();
        clearTimeout(timer);
    }

    results.addEventListener("scroll", () => {
        if (next != null && results.scrollHeight - results.scrollTop - results.clientHeight < 80)
            void append(request, next);
    });

    function position() {
        const field = input();
        if (!field) return;
        const rect = field.getBoundingClientRect();
        const viewportWidth = document.documentElement.clientWidth;
        const width = Math.min(rect.width, viewportWidth - 16);
        const below = window.innerHeight - rect.bottom;
        const above = rect.top;
        const placeAbove = below < 240 && above > below;
        const available = placeAbove ? above : below;
        const docked = available < 115;
        popup.style.width = width + "px";
        popup.style.left = Math.max(8, Math.min(rect.right - width, viewportWidth - width - 8)) + "px";
        popup.style.maxHeight = Math.min(320, docked ? window.innerHeight - 16 : available - 12) + "px";
        popup.style.top = docked ? "8px" : placeAbove ? "auto" : rect.bottom + 4 + "px";
        popup.style.bottom = placeAbove && !docked ? window.innerHeight - rect.top + 4 + "px" : "auto";
    }

    window.addEventListener("resize", () => { if (isOpen()) position(); });
    window.addEventListener("scroll", event => {
        if (isOpen() && !popup.contains(event.target)) position();
    }, true);

    return {
        position, cancel,
        get highlighted() { return options[active]; },
        move(step) {
            if (!options.length) return;
            if (step > 0 && active === options.length - 1 && next != null) {
                void append(request, next);
                return;
            }
            highlight((active + step + options.length) % options.length);
        },
        filter(text, immediate = false) {
            cancel();
            query = text;
            request = new AbortController();
            const controller = request;
            highlight(-1);
            options.forEach(option => option.remove());
            options = [];
            next = null;
            loading = false;
            status.hidden = false;
            status.textContent = "در حال بارگذاری " + noun + "…";
            if (immediate) void append(controller, 0);
            else timer = setTimeout(() => void append(controller, 0), 200);
        }
    };
}
