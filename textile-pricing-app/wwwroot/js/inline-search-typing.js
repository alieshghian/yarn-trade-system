import { setupCatalogTyping } from "./record-typing.js?v=product-code-2";

const selector = 'input.form-control[type="search"]:not([data-production-code-picker])';
const bound = new WeakSet();

function enhance(input) {
    if (!input.isConnected || bound.has(input) ||
        input.closest(".typing-field, #production-catalog-search")) return;

    bound.add(input);
    let host = input.parentElement;
    if (!host.matches(".production-code-control, .record-inline-search")) {
        host = document.createElement("span");
        input.before(host);
        host.append(input);
    }
    host.classList.add("record-typing-field", "record-inline-search");

    let button = host.querySelector(":scope > .record-language");
    if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "record-language";
        button.tabIndex = -1;
        input.after(button);
    }
    button.textContent = "EN";
    button.setAttribute("aria-label", "تغییر زبان تایپ به EN");
    button.title = "تغییر زبان تایپ به EN (Alt)";
    setupCatalogTyping(input, button);
}

function enhanceWithin(node) {
    if (node instanceof Element && node.matches(selector)) enhance(node);
    node.querySelectorAll(selector).forEach(enhance);
}

enhanceWithin(document);
new MutationObserver(records => {
    for (const record of records) {
        for (const node of record.addedNodes) {
            if (node instanceof Element && node.isConnected) enhanceWithin(node);
        }
    }
}).observe(document.body, { childList: true, subtree: true });
