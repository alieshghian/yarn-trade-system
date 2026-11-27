(() => {
    const form = document.querySelector("#production-estimate");
    if (!form || form.dataset.editable !== "true") return;

    const beams = document.querySelector("#production-beams");
    const weft = document.querySelector("#production-weft");
    const errors = document.querySelector("#production-errors");
    const result = document.querySelector("#production-result");
    const cycle = document.querySelector("#production-cycle");
    const titles = { Single: "چلهٔ تکی", Upper: "چلهٔ بالا", Lower: "چلهٔ پایین", Weft: "پود" };
    const format = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 3 });
    const previewUrl = new URL(form.action);
    previewUrl.searchParams.set("handler", "Preview");
    let timer;
    let pending;

    const clone = name => document.querySelector("#production-" + name + "-template").content.cloneNode(true);
    const assignNames = (root, selector, key, prefix) => {
        root.querySelectorAll(selector).forEach(field => { field.name = prefix + "." + field.dataset[key]; });
    };

    function reindex() {
        const beamRows = [...beams.querySelectorAll("[data-beam]")];
        beamRows.forEach((beam, index) => {
            const slot = beamRows.length === 1 ? "Single" : index === 0 ? "Upper" : "Lower";
            beam.querySelector("[data-beam-title]").textContent = titles[slot];
            beam.querySelector("[data-beam-field=Slot]").value = slot;
            const prefix = "Input.Beams[" + index + "]";
            assignNames(beam, "[data-beam-field]", "beamField", prefix);
            beam.querySelectorAll("[data-warp-row]").forEach((row, position) => {
                assignNames(row, "[data-warp-field]", "warpField", prefix + ".Steps[" + position + "]");
            });
        });
        weft.querySelectorAll("[data-weft-row]").forEach((row, index) => {
            assignNames(row, "[data-weft-field]", "weftField", "Input.Weft[" + index + "]");
        });
    }

    function updateCycle() {
        cycle.textContent = [...weft.querySelectorAll("[data-weft-row]")].map(row => {
            const yarn = row.querySelector("select");
            const repeat = row.querySelector("input");
            return yarn.value && Number(repeat.value) > 0 ? yarn.selectedOptions[0].textContent.trim() + " × " + repeat.value : "";
        }).filter(Boolean).join(" ← ");
    }

    function display(data) {
        errors.replaceChildren();
        form.querySelectorAll(".is-invalid").forEach(field => field.classList.remove("is-invalid"));
        Object.entries(data.errors || {}).forEach(([name, message]) => {
            const field = form.elements.namedItem(name);
            if (field instanceof HTMLElement) field.classList.add("is-invalid");
            const item = document.createElement("li");
            item.textContent = message;
            errors.append(item);
        });
        result.replaceChildren();
        if (!data.estimate) {
            result.textContent = "برآورد کامل در انتظار رفع موارد بالا است.";
            return;
        }
        const value = data.estimate;
        const summary = document.createElement("p");
        summary.textContent = [
            "تراکم تار " + format.format(Math.trunc(value.warpDensity)) + " سرنخ/سانتی‌متر",
            "طول هر پود " + format.format(value.pickLengthCm) + " سانتی‌متر",
            format.format(value.gramsPerMeter) + " گرم/متر",
            "GSM " + format.format(value.gsm),
            "ضایعات جداگانه " + format.format(value.plannedWasteGrams) + " گرم/متر"
        ].join(" · ");
        const list = document.createElement("ul");
        value.lines.forEach(line => {
            const item = document.createElement("li");
            const option = [...document.querySelector("#production-weft-template").content.querySelectorAll("option")]
                .find(candidate => Number(candidate.value) === line.yarnId);
            item.textContent = (titles[line.field] || line.field) + " — " + (option?.textContent.trim() || line.yarnId) +
                " — " + format.format(line.count) + " — " + format.format(line.grams) + " گرم/متر";
            list.append(item);
        });
        result.append(summary, list);
    }

    function schedule() {
        reindex();
        updateCycle();
        clearTimeout(timer);
        pending?.abort();
        timer = setTimeout(async () => {
            pending = new AbortController();
            try {
                const response = await fetch(previewUrl, {
                    method: "POST",
                    body: new FormData(form),
                    headers: { "X-Requested-With": "XMLHttpRequest" },
                    signal: pending.signal
                });
                if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
                    throw new Error("preview response");
                }
                display(await response.json());
            } catch (error) {
                if (error.name !== "AbortError") result.textContent = "محاسبهٔ پیش‌نمایش در دسترس نیست.";
            }
        }, 220);
    }

    document.querySelector("#production-toggle-beam").addEventListener("click", () => {
        if (beams.children.length === 2) {
            const lower = beams.lastElementChild;
            if ([...lower.querySelectorAll("input:not([type=hidden]),select")].some(field => field.value && Number(field.value) !== 0) &&
                !window.confirm("چلهٔ پایین از پیش‌نویس جاری حذف شود؟")) return;
            lower.remove();
        } else {
            const next = clone("beam");
            next.querySelector("[data-warp-rows]").append(clone("warp"));
            beams.append(next);
        }
        schedule();
    });

    document.querySelector("#production-add-weft").addEventListener("click", () => {
        if (weft.children.length >= 12) return;
        weft.append(clone("weft"));
        schedule();
    });

    form.addEventListener("click", event => {
        const button = event.target.closest("button");
        if (button?.hasAttribute("data-add-warp")) {
            const rows = button.closest("[data-beam]").querySelector("[data-warp-rows]");
            if (rows.children.length < 120) rows.append(clone("warp"));
            schedule();
        }
        if (button?.hasAttribute("data-remove-row")) {
            const row = button.closest("[data-warp-row], [data-weft-row]");
            if (row.parentElement.children.length > 1) row.remove();
            schedule();
        }
    });

    const catalog = document.querySelector("#production-catalog");
    catalog.addEventListener("catalog-product-selected", event => {
        const item = event.detail;
        const fields = { Code: "code", Description: "name", Group: "group", ProductType: "type", Unit: "unit" };
        Object.entries(fields).forEach(([field, key]) => {
            const input = form.elements.namedItem("Input." + field);
            const value = key === "code" ? item.dataset.productCode : item.dataset[key];
            if (input && (!(input instanceof HTMLSelectElement) ||
                [...input.options].some(option => option.value === value))) input.value = value || "";
        });
        schedule();
    });
    const dialog = document.querySelector("#production-catalog-dialog");
    if (dialog) {
        const productForm = document.querySelector("#production-catalog-form");
        const error = document.querySelector("#production-catalog-error");
        document.querySelector("#production-new-product").addEventListener("click", () => {
            error.textContent = "";
            dialog.showModal();
            productForm.elements.namedItem("Catalog.Code").focus();
        });
        document.querySelector("#production-catalog-cancel").addEventListener("click", () => dialog.close());
        productForm.addEventListener("submit", async event => {
            event.preventDefault();
            const submit = productForm.querySelector("button[type=submit]");
            if (submit.disabled) return;
            submit.disabled = true;
            error.textContent = "";
            try {
                const response = await fetch(productForm.action, {
                    method: "POST", body: new FormData(productForm), headers: { "X-Requested-With": "XMLHttpRequest" }
                });
                if (!response.headers.get("content-type")?.includes("application/json")) throw new Error();
                const data = await response.json();
                if (!response.ok) {
                    error.textContent = data.error || "ثبت کالا انجام نشد.";
                    return;
                }
                const option = document.createElement("button");
                option.type = "button";
                option.className = "product-combobox__option";
                const label = data.code + " — " + data.name;
                Object.assign(option.dataset, {
                    productId: data.id, productCode: data.code, productLabel: label,
                    name: data.name, group: data.group, type: data.type, unit: data.unit, productSearch: data.group
                });
                option.textContent = label;
                catalog.querySelector(".product-combobox__options").prepend(option);
                option.click();
                productForm.reset();
                dialog.close();
            } catch {
                error.textContent = "ثبت کالا تأیید نشد. فهرست کالا را بررسی کنید.";
            } finally {
                submit.disabled = false;
            }
        }, true);
    }
    form.addEventListener("input", schedule);
    form.addEventListener("change", schedule);
    form.addEventListener("submit", reindex);
    reindex();
    updateCycle();
})();
