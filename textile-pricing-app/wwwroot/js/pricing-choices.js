import { mountProductionChoice } from "./production-lookup.js?v=fabric-groups";

const kinds = [
    { attribute: "data-material-combobox", search: ".js-material-search", committed: ".js-material-name",
        value: "materialName", label: "materialLabel", fallback: "کالا یا خدمت" },
    { attribute: "data-copy-product-combobox", search: ".js-copy-product-search", committed: ".js-copy-product-id",
        value: "productId", label: "productLabel", fallback: "محصول" },
    { attribute: "data-product-combobox", search: ".js-product-search", committed: ".js-product-code",
        value: "productCode", label: "productLabel", fallback: "محصول" }
];
const mounted = new WeakSet();
let nextId = 0;
let module;

export async function mountPricingChoices(root) {
    module ??= import(new URL("../laboratory-grid/lookup-controls.js", import.meta.url).href);
    const controls = await module;
    for (const kind of kinds) {
        for (const combo of root.querySelectorAll("[" + kind.attribute + "]")) {
            if (!combo.isConnected || mounted.has(combo)) continue;
            const search = combo.querySelector(kind.search);
            const committed = combo.querySelector(kind.committed);
            const items = combo.querySelector(".product-combobox__options");
            if (!search || !committed || !items || !committed.form) continue;
            mounted.add(combo);
            mount(combo, search, committed, items, kind, controls);
        }
    }
}

function mount(combo, search, committed, items, kind, controls) {
    const select = document.createElement("select");
    select.id = "pricing-choice-" + ++nextId;
    if (committed.getAttribute("form")) select.setAttribute("form", committed.getAttribute("form"));
    const label = committed.labels?.[0] ?? (committed.id ? document.querySelector('label[for="' + CSS.escape(committed.id) + '"]') : null);
    // Keep the original label and submitted field associated for existing validation and calculations.
    select.setAttribute("aria-label", label?.textContent.trim() || search.getAttribute("aria-label") || kind.fallback);
    combo.append(select);
    let options = new Map();
    function syncOptions() {
        options = new Map();
        for (const item of items.querySelectorAll(".product-combobox__option")) {
            const value = item.dataset[kind.value];
            if (value && !options.has(value)) options.set(value, item);
        }
        if (committed.value && !options.has(committed.value))
            select.replaceChildren(new Option(search.value, committed.value));
        else select.replaceChildren(new Option(search.placeholder.replace(/\.{3}$/, "") || "انتخاب کنید", ""));
        for (const [value, item] of options)
            select.add(new Option(item.dataset[kind.label] || item.textContent.trim(), value));
        select.value = committed.value;
    }
    const syncDisabled = () => { select.disabled = search.disabled || search.readOnly || committed.disabled; };
    syncOptions();
    syncDisabled();

    const refresh = combo.querySelector(".product-combobox__refresh");
    const refreshButton = refresh ? document.createElement("button") : null;
    if (refreshButton) {
        refreshButton.type = "button";
        refreshButton.textContent = "به‌روزرسانی فهرست";
    }
    let pending;
    let refreshed = false;
    function refreshItems() {
        if (!combo.dataset.materialRefreshUrl || pending) return pending ?? Promise.resolve(false);
        if (refreshButton) refreshButton.disabled = true;
        pending = fetch(combo.dataset.materialRefreshUrl, { headers: { Accept: "application/json" }, cache: "no-store" })
            .then(async response => {
                if (!response.ok) throw new Error();
                return response.json();
            }).then(materials => {
                const previous = options.get(committed.value);
                items.replaceChildren(...materials.map(material => {
                    const option = document.createElement("button");
                    option.type = "button";
                    option.className = "product-combobox__option";
                    Object.assign(option.dataset, { materialName: material.value, materialLabel: material.label,
                        materialPrice: material.price ?? 0, materialUnit: material.unit || "—",
                        materialDollarPrice: material.dollarPrice ?? "" });
                    option.textContent = material.label;
                    return option;
                }));
                if (previous && !materials.some(material => material.value === committed.value)) items.prepend(previous);
                syncOptions();
                combo.dispatchEvent(new CustomEvent("materials:refreshed"));
                if (refreshButton) refreshButton.textContent = "به‌روزرسانی فهرست";
                refreshed = true;
                return true;
            }).catch(() => {
                if (refreshButton) refreshButton.textContent = "تلاش دوباره برای به‌روزرسانی";
                return false;
            }).finally(() => {
                if (refreshButton) refreshButton.disabled = false;
                pending = null;
            });
        return pending;
    }

    const pricingTable = combo.closest("[data-production-pricing-table]");
    const dollarIndicator = combo.closest("tr")?.querySelector("[data-analysis-dollar-indicator-slot]");
    if (dollarIndicator) {
        const updateIndicator = () => {
            dollarIndicator.hidden = !options.get(committed.value)?.dataset.materialDollarPrice;
        };
        combo.addEventListener("material:selected", updateIndicator);
        combo.addEventListener("materials:refreshed", updateIndicator);
    }
    const temporaryPricing = pricingTable?.closest(".analysis-main")?.querySelector("[data-temporary-pricing]");
    const choice = mountProductionChoice(select, {
        sizePreference: temporaryPricing ? "pricing.temporary.service-lookup-size" : undefined,
        mountLookupSearch: controls.mountLookupSearch, choiceMatches: controls.choiceMatches,
        insertUrl: combo.dataset.choiceInsertUrl,
        actions: refreshButton ? [refreshButton] : undefined,
        refreshChoices: combo.dataset.materialLiveRefresh === "true" ? () => refreshed ? Promise.resolve(false) : refreshItems() : undefined,
        matchValues: selected => {
            const item = options.get(selected.value);
            return [item?.dataset.productCode ?? "", item?.dataset.productSearch ?? ""];
        },
        onChoose(selected) {
            if (!selected) return;
            committed.value = selected.value;
            search.value = selected.text;
            const option = options.get(selected.value);
            if (kind.value === "materialName" && option)
                combo.dispatchEvent(new CustomEvent("material:selected", { detail: { option } }));
            else if (kind.value === "productId")
                combo.dispatchEvent(new CustomEvent("catalog-product-selected", { detail: option }));
            else committed.form.requestSubmit();
        }
    });
    combo.classList.add("shared-pricing-choice");
    search.hidden = true;
    search.tabIndex = -1;
    if (pricingTable) bindProductionPriceRow(pricingTable, combo, () => options.get(committed.value));
    refreshButton?.addEventListener("click", async () => { if (await refreshItems()) choice.reload(); });
    new MutationObserver(syncDisabled).observe(search, { attributes: true, attributeFilter: ["disabled", "readonly"] });
    search.addEventListener("change", syncOptions);
    combo.addEventListener("pricing-choice:clear", () => { syncOptions(); choice.render(); choice.focus(); });
    committed.form.addEventListener("reset", () => requestAnimationFrame(syncOptions));
}

function bindProductionPriceRow(table, combo, selectedOption) {
    const row = combo.closest("[data-production-pricing-row]");
    const quantityInput = row.querySelector('input[type="number"]');
    const derivedQuantity = row.querySelector("[data-production-derived-quantity]");
    const unit = row.querySelector("[data-production-pricing-unit]");
    const price = row.querySelector("[data-production-price]");
    const amount = row.querySelector("[data-production-amount]");
    const missing = row.querySelector("[data-production-missing]");
    const total = table.querySelector("[data-production-pricing-total]");
    const dollarLabel = row.querySelector("[data-analysis-dollar-label]");
    const wasteCost = Number(table.querySelector("[data-production-waste-cost]")?.dataset.productionWasteCost ?? 0);
    const money = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 });
    const quantityFormat = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 3 });
    function updateDollarLabel() {
        if (!dollarLabel) return;
        const dollarPrice = selectedOption()?.dataset.materialDollarPrice ?? "";
        dollarLabel.hidden = !dollarPrice;
        dollarLabel.closest("td").classList.toggle("analysis-dollar-description", Boolean(dollarPrice));
        dollarLabel.querySelector("bdi").textContent = dollarPrice;
    }

    function update() {
        const option = selectedOption();
        const quantity = Number(derivedQuantity ? option?.dataset.derivedQuantity : quantityInput.valueAsNumber);
        const unitPrice = Number(option?.dataset.materialPrice) || 0;
        const calculated = unitPrice > 0 && quantity > 0 ? unitPrice * quantity : null;
        if (derivedQuantity) derivedQuantity.textContent = quantity > 0 ? quantityFormat.format(quantity) : "—";
        if (!["weaving-fee", "airo", "packaging"].includes(row.dataset.productionPricingRow))
            unit.textContent = option?.dataset.materialUnit ?? "";
        price.textContent = unitPrice > 0 ? money.format(unitPrice) : option ? "نرخ ثبت نشده" : "—";
        amount.textContent = calculated === null ? "—" : money.format(calculated);
        amount.dataset.productionAmount = calculated ?? "";
        if (missing) missing.hidden = calculated !== null;
        total.textContent = money.format([...table.querySelectorAll("[data-production-amount]")]
            .reduce((sum, cell) => sum + Number(cell.dataset.productionAmount || 0), wasteCost));
    }
    combo.addEventListener("material:selected", updateDollarLabel);
    combo.addEventListener("material:selected", update);
    combo.addEventListener("materials:refreshed", updateDollarLabel);
    quantityInput?.addEventListener("input", update);
}
