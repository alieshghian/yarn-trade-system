const frames = new Map();
const selector = [
    ".standard-record-workbench,[data-resizable-pricing-form]",
    "[data-app-main-panel] > :is(.crud-layout,.workspace,.assignment-workspace,.report-panel)",
    ".base-grid-boundary[data-record-workbench-grid]:not([data-record-split-grid] *)",
    "[data-app-main-panel] :is(.table-responsive,.customer-panel-table-wrap):not([data-record-natural-table]):has(> table)"
].join(",");

const edges = { left: "چپ", right: "راست", top: "بالا", bottom: "پایین" };
const px = value => value + "px";
const limit = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
let refreshFrame;

function queueRefresh() {
    if (refreshFrame) return;
    refreshFrame = requestAnimationFrame(() => {
        refreshFrame = undefined;
        for (const [surface, frame] of frames) {
            if (surface.isConnected) frame.refresh();
            else {
                frame.dispose();
                frames.delete(surface);
            }
        }
    });
}

const dimensions = new ResizeObserver(queueRefresh);

function register(surface, key) {
    const modal = surface instanceof HTMLDialogElement;
    const table = surface.matches(".base-grid-boundary,.table-responsive,.customer-panel-table-wrap");
    const workspace = surface.closest("[data-app-main-panel]");
    const standard = surface.matches(".standard-record-workbench");
    const splitForm = surface.querySelector(":scope > [data-record-split]");
    const centered = !table && !surface.closest("dialog") && (standard || surface.parentElement === workspace);
    const prefs = "pricing.frame." + key;
    const pricingForm = surface.matches(".analyses-layout:has(> [data-analysis-workbench])");
    const sidebarHidden = () => pricingForm && surface.matches(".side-panel-collapsed, [data-pricing-expanded]");
    let wideMode = sidebarHidden();
    const modeKey = () => prefs + (wideMode ? ".without-sidebar" : "");
    const layoutUser = surface.dataset.analysisLayoutUser;
    const settingsKey = () => modeKey() + (layoutUser === undefined ? "" : ".user-" + layoutUser);
    function readSize() {
        try { return JSON.parse(localStorage.getItem(settingsKey()) ?? localStorage.getItem(modeKey()) ?? "{}") ?? {}; }
        catch { return {}; }
    }
    let current = readSize();

    const chrome = document.createElement("div");
    chrome.className = "pricing-frame-chrome";
    chrome.toggleAttribute("data-centered-frame", centered);
    chrome.toggleAttribute("data-pricing-frame-rails", surface.matches(".analyses-layout"));
    (surface.closest("dialog") || document.body).append(chrome);
    surface.dataset.pricingFrame = table ? "table" : "form";
    surface.toggleAttribute("data-frame-centered", centered);
    const save = () => {
        try { localStorage.setItem(settingsKey(), JSON.stringify(current)); } catch { /* Keep the session size. */ }
    };

    if (["canvas", "inset", "columns"].some(key => Object.hasOwn(current, key))) {
        delete current.canvas;
        delete current.inset;
        delete current.columns;
        save();
    }

    function bounds() {
        const enclosingFrame = table ? surface.parentElement?.closest(".standard-record-workbench") : null;
        const container = enclosingFrame ?? (modal ? null : workspace);
        const area = container?.getBoundingClientRect();
        return {
            left: Math.max(4, area?.left ?? 4),
            right: Math.min(innerWidth - 4, area?.right ?? innerWidth - 4),
            top: Math.max(4, area?.top ?? 4),
            bottom: Math.min(innerHeight - 4, area?.bottom ?? innerHeight - 4)
        };
    }

    let appliedBounds;
    function apply() {
        const area = bounds();
        const maxWidth = area.right - area.left;
        const maxHeight = area.bottom - area.top;
        if (!surface.getClientRects().length || maxWidth <= 0 || maxHeight <= 0) {
            appliedBounds = undefined;
            return;
        }
        appliedBounds = [maxWidth, maxHeight];
        const width = current.width && Math.min(current.width, maxWidth);
        const height = current.height && Math.min(current.height, maxHeight);
        surface.toggleAttribute("data-frame-custom-width", Boolean(width));
        surface.toggleAttribute("data-frame-custom-height", Boolean(height));
        for (const [name, value] of Object.entries({
            width, "peak-width": width && Math.min(current.peakWidth ?? width, maxWidth),
            "start-width": width && current.startWidth
        })) {
            if (!table && value) surface.style.setProperty("--layout-frame-" + name, px(value));
            else surface.style.removeProperty("--layout-frame-" + name);
        }
        surface.style.removeProperty("--frame-shift-x");
        surface.style.removeProperty("--frame-shift-y");
        for (const [name, value] of Object.entries({ width, height })) {
            if (value) surface.style.setProperty("--frame-" + name, px(value));
            else surface.style.removeProperty("--frame-" + name);
        }
        if (standard) {
            const top = modal ? area.top : Math.max(area.top, surface.getBoundingClientRect().top);
            surface.style.setProperty("--frame-default-height", px(Math.max(180, area.bottom - top)));
        }
        if (width || height) {
            const base = surface.getBoundingClientRect();
            const referenceX = modal ? area.left : base.left;
            const referenceY = modal ? area.top : base.top;
            const left = centered ? (area.left + area.right - base.width) / 2
                : limit(referenceX + (current.x ?? 0), area.left, area.right - base.width);
            const top = centered && height ? (area.top + area.bottom - base.height) / 2
                : limit(referenceY + (current.y ?? 0), area.top, area.bottom - base.height);
            if (modal || centered || current.x !== undefined) surface.style.setProperty("--frame-shift-x", px(modal ? left : left - base.left));
            if (modal || (centered ? height : !splitForm && current.y !== undefined))
                surface.style.setProperty("--frame-shift-y", px(modal ? top : top - base.top));
        }
        queueRefresh();
    }

    function measure(edge, origin, movement) {
        const area = bounds();
        const horizontal = edge === "left" || edge === "right";
        const layoutMin = !horizontal || table ? 0 : Math.max(0, ...Array.from(
            surface.querySelectorAll("[data-layout-frame-min]"), grid =>
                grid.clientWidth > 0 ? surface.getBoundingClientRect().width - grid.clientWidth + Number(grid.dataset.layoutFrameMin) : 0));
        const min = horizontal ? Math.min(origin.width, Math.max(310, layoutMin), area.right - area.left)
            : Math.min(180, area.bottom - area.top);
        if (centered) {
            const delta = 2 * movement * (edge === "left" || edge === "top" ? -1 : 1);
            if (horizontal) {
                current.width = limit(origin.width + delta, min, area.right - area.left);
                current.startWidth ??= origin.width;
                current.peakWidth = Math.max(current.peakWidth ?? origin.width, current.width);
            } else {
                current.height = limit(origin.height + delta, min, area.bottom - area.top);
            }
            apply();
            return;
        }
        if (horizontal) {
            const left = edge === "left" ? limit(origin.left + movement, area.left, origin.right - min) : origin.left;
            const right = edge === "right" ? limit(origin.right + movement, origin.left + min, area.right) : origin.right;
            current.width = right - left;
            current.startWidth ??= origin.width;
            current.peakWidth = Math.max(current.peakWidth ?? origin.width, current.width);
            surface.style.setProperty("--frame-width", px(current.width));
            surface.setAttribute("data-frame-custom-width", "");
            surface.style.removeProperty("--frame-shift-x");
            current.x = left - (modal ? area.left : surface.getBoundingClientRect().left);
            if (modal && current.y === undefined) current.y = origin.top - area.top;
        } else {
            const top = edge === "top" ? limit(origin.top + movement, area.top, origin.bottom - min) : origin.top;
            const bottom = edge === "bottom" ? limit(origin.bottom + movement, origin.top + min, area.bottom) : origin.bottom;
            current.height = bottom - top;
            surface.style.setProperty("--frame-height", px(current.height));
            surface.setAttribute("data-frame-custom-height", "");
            surface.style.removeProperty("--frame-shift-y");
            current.y = top - (modal ? area.top : surface.getBoundingClientRect().top);
            if (modal && current.x === undefined) current.x = origin.left - area.left;
        }
        apply();
    }

    const grips = new Map();
    for (const [edge, label] of Object.entries(edges)) {
        if (edge === "top" && splitForm && !centered) continue;
        const grip = document.createElement("button");
        grip.type = "button";
        grip.className = "pricing-frame-edge pricing-frame-edge-" + edge;
        grip.setAttribute("aria-label", "تغییر اندازهٔ " + (table ? "جدول" : "فرم") + " از لبهٔ " + label);
        const horizontal = edge === "left" || edge === "right";
        grip.title = grip.getAttribute("aria-label") + (horizontal ? " · کشیدن به داخل برای کم کردن عرض" : "") + " · دوبار کلیک برای بازنشانی";
        chrome.append(grip);
        grips.set(edge, grip);
        grip.addEventListener("pointerdown", event => {
            if (event.button !== 0) return;
            event.preventDefault();
            const origin = surface.getBoundingClientRect();
            const coordinate = horizontal ? "clientX" : "clientY";
            grip.setPointerCapture(event.pointerId);
            grip.onpointermove = move => measure(edge, origin, move[coordinate] - event[coordinate]);
            grip.onpointerup = save;
            grip.onlostpointercapture = () => { grip.onpointermove = null; grip.onpointerup = null; };
        });
        grip.addEventListener("dblclick", () => {
            current = {};
            apply();
            save();
        });
        grip.addEventListener("keydown", event => {
            const offsets = edge === "left" || edge === "right" ? { ArrowLeft: -12, ArrowRight: 12 } : { ArrowUp: -12, ArrowDown: 12 };
            if (!(event.key in offsets)) return;
            event.preventDefault();
            event.stopPropagation();
            measure(edge, surface.getBoundingClientRect(), offsets[event.key]);
            save();
        });
    }

    const panelObserver = pricingForm ? new MutationObserver(() => {
        const hidden = sidebarHidden();
        if (hidden === wideMode) return;
        wideMode = hidden;
        current = readSize();
        apply();
    }) : null;
    panelObserver?.observe(surface, { attributes: true, attributeFilter: ["class", "data-pricing-expanded"] });
    dimensions.observe(surface);
    return {
        apply,
        refresh() {
            const box = surface.getBoundingClientRect();
            if (!box.width || !box.height) {
                appliedBounds = undefined;
                chrome.hidden = true;
                return;
            }
            const area = bounds();
            if (!appliedBounds || appliedBounds[0] !== area.right - area.left || appliedBounds[1] !== area.bottom - area.top)
                apply();
            const measured = surface.getBoundingClientRect();
            const clipped = {
                left: Math.max(measured.left, area.left), right: Math.min(measured.right, area.right),
                top: Math.max(measured.top, area.top), bottom: Math.min(measured.bottom, area.bottom)
            };
            chrome.hidden = clipped.right - clipped.left < 20 || clipped.bottom - clipped.top < 20 || surface.matches(".is-expanded");
            if (chrome.hidden) return;
            Object.assign(chrome.style, { left: px(clipped.left), top: px(clipped.top),
                width: px(clipped.right - clipped.left), height: px(clipped.bottom - clipped.top) });
            for (const [edge, grip] of grips)
            grip.hidden = !centered && Math.abs(measured[edge] - clipped[edge]) > 1;
        },
        dispose() { panelObserver?.disconnect(); dimensions.unobserve(surface); chrome.remove(); }
    };
}

function scan() {
    const occurrences = new Map();
    for (const surface of document.querySelectorAll(selector)) {
        const related = surface.closest("dialog,.standard-record-workbench") ?? surface;
        const identity = surface.id || (related.id || related.classList[0] || surface.tagName) +
            (surface === related ? "" : "." + surface.classList[0]);
        const root = surface.closest("dialog,.standard-record-workbench")?.querySelector("[data-preferences-key]");
        const key = location.pathname + "." + (root?.dataset.preferencesKey ?? "") + "." + identity;
        const index = occurrences.get(key) ?? 0;
        occurrences.set(key, index + 1);
        if (!frames.has(surface)) {
            const frame = register(surface, key + "." + index);
            frames.set(surface, frame);
            frame.apply();
        }
    }
    queueRefresh();
}

scan();
new MutationObserver(records => {
    if (records.some(record => record.type === "attributes" || [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof Element && (node.matches(selector) || node.querySelector(selector))))) {
        scan();
        for (const record of records) if (record.type === "attributes") frames.get(record.target)?.apply();
    }
}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
window.addEventListener("scroll", queueRefresh, true);
window.addEventListener("resize", () => frames.forEach(frame => frame.apply()));
