export function createProductionZoneYarns({ zones, weft, template, canEdit, format, onChange }) {
    const pickerSelector = "[data-production-yarn-picker]:enabled";

    function slots() {
        return [...weft.querySelectorAll("[data-weft-row]")].map((row, index) => ({
            index,
            id: row.querySelector("[data-weft-field=YarnId]"),
            name: row.querySelector("[data-production-yarn-picker]"),
            repeats: [...row.querySelectorAll("[data-zone-repeats] input")]
        }));
    }

    function button(text, label) {
        const control = document.createElement("button");
        Object.assign(control, { type: "button", className: "btn btn-sm btn-outline-secondary", textContent: text });
        control.setAttribute("aria-label", label);
        return control;
    }

    function message(zone, text) {
        const output = zone.querySelector("[data-zone-picker-error]");
        output.textContent = text;
    }

    function release(slot) {
        if (slot.repeats.some(field => field.value !== "")) return;
        slot.id.value = "";
        slot.name.defaultValue = slot.name.value = "";
    }

    function rows(section, zoneIndex, active, editable) {
        const host = section.querySelector("[data-zone-yarns]");
        const adding = editable && section.hasAttribute("data-zone-adding");
        const items = active.filter(slot => slot.repeats[zoneIndex]?.value !== "");
        const key = JSON.stringify([editable, adding, items.map(slot => [slot.index, slot.id.value, slot.name.defaultValue])]);
        if (host.dataset.signature === key) return;
        host.dataset.signature = key;
        host.replaceChildren();

        const showEmptyRow = editable && (adding || items.length === 0);
        const pendingIndex = [...Array(weft.children.length).keys()].find(index => !items.some(item => item.index === index));
        for (const slot of showEmptyRow ? [...items, null] : items) {
            const row = template.cloneNode(true);
            row.removeAttribute("data-weft-row");
            row.className = "production-zone-yarn-row";
            const note = row.querySelector(".production-row-note");
            row.append(note);
            row.querySelector("[data-zone-repeats]").remove();
            row.dataset.zoneYarnSlot = slot?.index ?? "new";
            const caption = slot ? "نخ " + format.format(slot.index + 1) :
                pendingIndex === undefined ? "نخ جدید" : "نخ " + format.format(pendingIndex + 1) + " (جدید)";
            const code = row.querySelector(".production-code-control");
            const id = code.querySelector("input[type=hidden]");
            const input = code.querySelector("[data-production-yarn-picker]");
            id.removeAttribute("name");
            id.removeAttribute("data-weft-field");
            id.value = slot?.id.value ?? "";
            input.defaultValue = input.value = slot?.name.defaultValue ?? "";
            input.disabled = !editable;
            input.required = false;
            input.setAttribute("aria-label", caption + " زون " + format.format(zoneIndex + 1));

            const label = row.querySelector("[data-weft-row-caption]");
            label.removeAttribute("data-weft-row-caption");
            label.textContent = caption;
            const field = row.querySelector("[data-weft-field=Repeat]");
            field.removeAttribute("data-weft-field");
            field.removeAttribute("value");
            field.required = false;
            const source = slot?.repeats[zoneIndex];
            Object.assign(field, { min: "0", max: source?.max ?? "", step: "1",
                value: Number(source?.value) ? source.value : "", disabled: !editable || !slot });
            field.dataset.zoneYarnRepeat = "";
            field.dataset.weftZone = String(zoneIndex);
            field.setAttribute("aria-label", "تکرار " + caption + " زون " + format.format(zoneIndex + 1));
            if (source) {
                field.addEventListener("input", () => {
                    if (field.value || field.validity.badInput || Number(source.value)) source.dataset.repeatTouched = "";
                    source.value = field.value || "0";
                    onChange();
                });
                field.addEventListener("focusout", () => {
                    if (!field.isConnected || source.hasAttribute("data-repeat-touched")) return;
                    source.dataset.repeatTouched = "";
                    onChange(false);
                });
            }

            if (editable && (slot || adding)) {
                const remove = button("×", slot ? "حذف " + caption + " از زون " + format.format(zoneIndex + 1) : "لغو افزودن نخ");
                remove.addEventListener("click", () => {
                    message(section, "");
                    if (slot) {
                        slot.repeats[zoneIndex].value = "";
                        delete slot.repeats[zoneIndex].dataset.repeatTouched;
                        release(slot);
                    } else section.removeAttribute("data-zone-adding");
                    sync();
                    section.querySelector("[data-zone-add-yarn]").focus({ preventScroll: true });
                    onChange();
                });
                remove.classList.add("production-zone-remove");
                row.append(remove);
            }
            host.append(row);
        }
    }

    function sync() {
        const editable = canEdit();
        const all = slots();
        const active = all.filter(slot => slot.id.value);
        const full = active.length === all.length;
        [...zones.children].forEach((section, index) => {
            const add = section.querySelector("[data-zone-add-yarn]");
            add.hidden = !editable;
            if (full) section.removeAttribute("data-zone-adding");
            add.disabled = full || section.hasAttribute("data-zone-adding");
            rows(section, index, active, editable);
        });
    }

    function newPicker(section) {
        const selector = '[data-zone-yarn-slot="new"] ' + pickerSelector;
        if (!section.querySelector(selector)) {
            section.setAttribute("data-zone-adding", "");
            sync();
        }
        return section.querySelector(selector);
    }

    function firstPicker() {
        return zones.firstElementChild?.querySelector(pickerSelector);
    }

    function nextTarget(repeat) {
        const row = repeat.closest("[data-zone-yarn-slot]");
        const section = row.closest("[data-zone-index]");
        return row.nextElementSibling?.querySelector(pickerSelector) ??
            section.querySelector("[data-zone-add-yarn]:enabled") ??
            section.nextElementSibling?.querySelector(pickerSelector);
    }

    function skipAddition(control) {
        const section = control.closest("[data-zone-index]");
        section.removeAttribute("data-zone-adding");
        message(section, "");
        sync();
        return section.nextElementSibling?.querySelector(pickerSelector);
    }

    function attach(section) {
        const host = document.createElement("div");
        host.dataset.zoneYarns = "";
        const error = document.createElement("output");
        error.dataset.zonePickerError = "";
        error.className = "text-danger";
        error.setAttribute("aria-live", "polite");
        const add = button("+ افزودن نخ", "افزودن نخ به " + section.querySelector("h3").textContent);
        add.dataset.zoneAddYarn = "";
        add.addEventListener("click", event => {
            message(section, "");
            const picker = newPicker(section);
            picker?.focus();
            if (event.detail === 0) picker?.dispatchEvent(new Event("production:open-yarn"));
        });
        section.append(host, add, error);
    }

    function choose(input, option) {
        const row = input.closest("[data-zone-yarn-slot]");
        const section = row.closest("[data-zone-index]");
        const zoneIndex = Number(section.dataset.zoneIndex);
        const available = slots();
        const previous = available[Number(row.dataset.zoneYarnSlot)];
        let target = available.find(slot => slot.id.value === option.dataset.productId);
        if (target && target === previous) {
            message(section, "");
            return { field: input, accepted: true };
        }
        const newYarn = !target;
        const firstUse = target?.repeats.findIndex(field => field.value !== "") ?? -1;
        if (target && target.repeats[zoneIndex].value !== "") {
            message(section, "این نخ در همین زون انتخاب شده است.");
            return { field: input, accepted: false };
        }
        if (!target) {
            target = available.find(slot => !slot.id.value);
            if (!target && previous) target = previous;
            if (!target) {
                message(section, "سقف " + format.format(available.length) + " نخ متفاوت در کل طرح پر شده است.");
                return { field: input, accepted: false };
            }
        }
        const repeat = previous?.repeats[zoneIndex].value || "0";
        if (previous && previous !== target) {
            previous.repeats[zoneIndex].value = "";
            delete previous.repeats[zoneIndex].dataset.repeatTouched;
            release(previous);
        }
        target.id.value = option.dataset.productId;
        target.name.defaultValue = target.name.value = option.dataset.productCode + " — " + option.dataset.name;
        target.repeats[zoneIndex].value = repeat;
        const inheritedThrough = newYarn && target !== previous ? target.repeats.length : firstUse;
        if (inheritedThrough > zoneIndex) {
            for (const field of target.repeats.slice(zoneIndex + 1, inheritedThrough)) {
                if (field.value === "") field.value = "0";
            }
        }
        section.removeAttribute("data-zone-adding");
        message(section, "");
        sync();
        return { field: section.querySelector('[data-zone-yarn-slot="' + target.index + '"] [data-production-yarn-picker]'), accepted: true };
    }

    function firstMissing() {
        if (slots().every(slot => slot.id.value)) return null;
        return [...zones.children].find(section => !section.querySelector('[data-zone-yarn-slot]:not([data-zone-yarn-slot="new"])')) ?? zones.firstElementChild;
    }

    return { attach, sync, choose, firstMissing, firstPicker, nextTarget, skipAddition };
}
