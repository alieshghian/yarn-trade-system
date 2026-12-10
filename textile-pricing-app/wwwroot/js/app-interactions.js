const appTextEditor = 'input:enabled:not([readonly]), textarea:enabled:not([readonly]), [contenteditable]:not([contenteditable="false"])';
const appSearchInput = 'input[type="search"]:enabled:not([readonly])';
const isAppSurface = () => document.body?.hasAttribute("data-pricing-app");
const isVisibleSearchControl = element => element.getClientRects().length &&
    !element.closest('[inert], [hidden], [aria-hidden="true"]') &&
    element.ownerDocument.defaultView.getComputedStyle(element).visibility === "visible";
const visibleSearch = scope => [...(scope?.querySelectorAll(appSearchInput) ?? [])].find(isVisibleSearchControl);
const visibleChoice = scope => [...(scope?.querySelectorAll(".production-choice-trigger:enabled") ?? [])].find(isVisibleSearchControl);

function focusAppSearch(activeDocument) {
    const active = activeDocument.activeElement;
    const modal = [...activeDocument.querySelectorAll("dialog:modal")].at(-1);
    const scope = modal ?? activeDocument.querySelector("[data-app-main-panel]") ?? activeDocument;
    const popup = [...activeDocument.querySelectorAll(".production-lookup-popup:popover-open, .excel-filter-menu, [data-form-settings]:popover-open")]
        .filter(element => isVisibleSearchControl(element) && (!modal || modal.contains(element)))
        .at(-1);
    const currentSearch = active?.matches(appSearchInput) && isVisibleSearchControl(active) ? active : null;
    const focusSearch = input => {
        if (!input) return;
        input.focus();
        input.select();
    };
    if (popup) {
        focusSearch(visibleSearch(popup));
        return;
    }
    if (currentSearch && scope.contains(currentSearch)) {
        focusSearch(currentSearch);
        return;
    }

    const grid = active?.closest(".base-grid-boundary");
    const panel = active?.closest(".assignment-panel, .report-panel");
    const nearbySearch = [grid, panel].filter(element => element && scope.contains(element)).map(visibleSearch).find(Boolean);
    if (nearbySearch) {
        focusSearch(nearbySearch);
        return;
    }

    const sidebarSearch = scope.querySelector('.side-panel input[aria-keyshortcuts~="F1"]:enabled:not([readonly])')
        ?? scope.querySelector(".side-panel " + appSearchInput);
    if (sidebarSearch) {
        sidebarSearch.closest(".side-panel-collapsed")
            ?.querySelector(":scope > .side-panel-shortcuts > .side-panel-toggle")?.click();
        if (isVisibleSearchControl(sidebarSearch)) {
            focusSearch(sidebarSearch);
            return;
        }
    }

    const choice = active?.matches(".production-choice-trigger:enabled") && scope.contains(active) ? active : null;
    if (choice) {
        choice.click();
        return;
    }

    const preferredChoice = visibleChoice(scope.querySelector("[data-app-search-choice]"));
    if (preferredChoice) {
        preferredChoice.click();
        return;
    }

    focusSearch(visibleSearch(scope));
}

document.addEventListener("selectstart", event => {
    if (isAppSurface() && !(event.target instanceof Element && event.target.closest(appTextEditor))) event.preventDefault();
});

function activeAppDocument() {
    const frame = !document.querySelector("dialog:modal") && document.querySelector("iframe.app-tab-frame.is-active");
    return frame?.contentDocument ?? document;
}

window.addEventListener("keydown", event => {
    if (!isAppSurface()) return;
    if (event.key === "Enter" && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing) {
        const bulkToggle = activeAppDocument().querySelector("#temporary-price-form [data-temp-reset-all]");
        if (bulkToggle) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) bulkToggle.click();
        }
        return;
    }

    const help = event.key === "F1" || event.code === "F1" || event.key === "Help" ||
        event.key === "BrowserHelp" || event.code === "Help";
    if (!help) return;

    event.preventDefault();
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || event.isComposing) return;
    focusAppSearch(activeAppDocument());
}, true);

window.addEventListener("keydown", event => {
    if (!isAppSurface()) return;
    if (!event.altKey && !event.shiftKey && (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "a" && !document.activeElement?.closest(appTextEditor)) event.preventDefault();
    if (!event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey &&
        ["F2", "F3", "F4"].includes(event.key)) event.preventDefault();
});
