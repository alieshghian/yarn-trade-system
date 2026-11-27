const frames = new Map();
const selector = [
    ".standard-record-workbench",
    "[data-app-main-panel] > :is(.crud-layout,.workspace,.assignment-workspace,.report-panel)",
    ".base-grid-boundary[data-record-workbench-grid]",
    "[data-app-main-panel] :is(.table-responsive,.customer-panel-table-wrap):has(> table)"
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
    const prefs = "pricing.frame." + key;
    let current = {};
    try { current = JSON.parse(localStorage.getItem(prefs) || "{}") ?? {}; } catch { /* Use defaults. */ }

    const chrome = document.createElement("div");
    chrome.className = "pricing-frame-chrome";
    (surface.closest("dialog") || document.body).append(chrome);
    surface.dataset.pricingFrame = table ? "table" : "form";
    const save = () => {
        try { localStorage.setItem(prefs, JSON.stringify(current)); } catch { /* Keep the session size. */ }
    };

    if (["canvas", "inset", "columns"].some(key => Object.hasOwn(current, key))) {
        delete current.canvas;
        delete current.inset;
        delete current.columns;
        save();
    }

    const layoutGrid = () => surface.querySelector(".record-editor-surface > .layout-grid");

    function finishWidthChange(edge, grid, before) {
        if (!grid || !before || grid.clientWidth === before) return;
        grid.dispatchEvent(new CustomEvent("pricing-frame-width-changed", {
            bubbles: true, detail: { edge, before, after: grid.clientWidth }
        }));
    }

    function bounds() {
        const enclosingFrame = table && surface.parentElement?.closest(".standard-record-workbench");
        const container = enclosingFrame || (!modal && workspace);
        const area = container?.getBoundingClientRect();
        return {
            left: Math.max(4, area?.left ?? 4),
            right: Math.min(innerWidth - 4, area?.right ?? innerWidth - 4),
            top: Math.max(4, area?.top ?? 4),
            bottom: Math.min(innerHeight - 4, area?.bottom ?? innerHeight - 4)
        };
    }

    function apply() {
        if (!surface.getClientRects().length) return;
        const area = bounds();
        const maxWidth = area.right - area.left;
        const maxHeight = area.bottom - area.top;
        const width = current.width && Math.min(current.width, maxWidth);
        const height = current.height && Math.min(current.height, maxHeight);
        surface.toggleAttribute("data-frame-custom-width", Boolean(width));
        surface.toggleAttribute("data-frame-custom-height", Boolean(height));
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
            const left = limit(referenceX + (current.x ?? 0), area.left, area.right - base.width);
            const top = limit(referenceY + (current.y ?? 0), area.top, area.bottom - base.height);
            if (modal || current.x !== undefined) surface.style.setProperty("--frame-shift-x", px(modal ? left : left - base.left));
            if (modal || current.y !== undefined) surface.style.setProperty("--frame-shift-y", px(modal ? top : top - base.top));
        }
        queueRefresh();
    }

    function measure(edge, origin, movement) {
        const area = bounds();
        const horizontal = edge === "left" || edge === "right";
        const min = Math.min(horizontal ? 310 : 180, horizontal ? area.right - area.left : area.bottom - area.top);
        if (horizontal) {
            const left = edge === "left" ? limit(origin.left + movement, area.left, origin.right - min) : origin.left;
            const right = edge === "right" ? limit(origin.right + movement, origin.left + min, area.right) : origin.right;
            current.width = right - left;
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

    for (const [edge, label] of Object.entries(edges)) {
        const grip = document.createElement("button");
        grip.type = "button";
        grip.className = "pricing-frame-edge pricing-frame-edge-" + edge;
        grip.setAttribute("aria-label", "تغییر اندازهٔ " + (table ? "جدول" : "فرم") + " از لبهٔ " + label);
        grip.title = grip.getAttribute("aria-label") + " · دوبار کلیک برای بازنشانی";
        chrome.append(grip);
        grip.addEventListener("pointerdown", event => {
            if (event.button !== 0) return;
            event.preventDefault();
            const origin = surface.getBoundingClientRect();
            const horizontal = edge === "left" || edge === "right";
            const grid = horizontal && !table ? layoutGrid() : null;
            const before = grid?.clientWidth;
            const coordinate = horizontal ? "clientX" : "clientY";
            grip.setPointerCapture(event.pointerId);
            grip.onpointermove = move => measure(edge, origin, move[coordinate] - event[coordinate]);
            grip.onpointerup = () => {
                save();
                finishWidthChange(edge, grid, before);
            };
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
            const grid = (edge === "left" || edge === "right") && !table ? layoutGrid() : null;
            const before = grid?.clientWidth;
            measure(edge, surface.getBoundingClientRect(), offsets[event.key]);
            save();
            finishWidthChange(edge, grid, before);
        });
    }

    dimensions.observe(surface);
    return {
        apply,
        refresh() {
            const box = surface.getBoundingClientRect();
            if (!box.width || !box.height) { chrome.hidden = true; return; }
            const area = bounds();
            const clipped = {
                left: Math.max(box.left, area.left), right: Math.min(box.right, area.right),
                top: Math.max(box.top, area.top), bottom: Math.min(box.bottom, area.bottom)
            };
            chrome.hidden = clipped.right - clipped.left < 20 || clipped.bottom - clipped.top < 20 || surface.matches(".is-expanded");
            if (chrome.hidden) return;
            Object.assign(chrome.style, { left: px(clipped.left), top: px(clipped.top),
                width: px(clipped.right - clipped.left), height: px(clipped.bottom - clipped.top) });
            chrome.children[0].hidden = box.left < area.left - 1;
            chrome.children[1].hidden = box.right > area.right + 1;
            chrome.children[2].hidden = box.top < area.top - 1;
            chrome.children[3].hidden = box.bottom > area.bottom + 1;
        },
        dispose() { dimensions.unobserve(surface); chrome.remove(); }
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
