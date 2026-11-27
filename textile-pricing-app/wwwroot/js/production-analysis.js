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

    const existing = document.querySelector("#production-existing");
    existing.addEventListener("change", () => {
        const item = existing.selectedOptions[0];
        if (!item?.value) return;
        const fields = { Code: "code", Description: "name", Group: "group", ProductType: "type", Unit: "unit" };
        Object.entries(fields).forEach(([field, key]) => {
            const input = form.elements.namedItem("Input." + field);
            if (input && item.dataset[key] && (!(input instanceof HTMLSelectElement) ||
                [...input.options].some(option => option.value === item.dataset[key]))) input.value = item.dataset[key];
        });
    });
    form.addEventListener("input", schedule);
    form.addEventListener("change", schedule);
    form.addEventListener("submit", reindex);
    reindex();
    updateCycle();
})();
