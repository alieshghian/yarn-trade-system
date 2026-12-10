import { attachFabricCatalog, makeFabricOption, queryFabricGrid, variableWeftAverageDensity } from "./fabric-catalog.js?v=module-source-1";

import { mountProductionWorkbench, mountProductionTrial, prefetchProductionWorkbench } from "./production-workbench.js?v=mobile-pagination-1";
import { attachProductionLookup, mountProductionChoice, mountProductGroupChoice } from "./production-lookup.js?v=fabric-groups";
import { attachProductionCopyPicker } from "./production-copy-picker.js?v=active-choice";
import { attachRecordWorkbench } from "./record-workbench.js?v=keep-entry-focus";
import { setupProductCodeTyping } from "./record-typing.js?v=product-code-2";
import { createProductionZoneYarns } from "./production-zone-yarns.js?v=5";

function alignProductionYarnRows(host) {
    const picker = "[data-production-yarn-picker]";
    const offsetProperty = "--weft-start-offset";
    const rowAlignmentProperty = "--production-row-alignment";
    const trackProperties = ["--matched-yarn-width", "--matched-repeat-width", "--warp-extra-width"];
    const beamWidths = ["--beam-ends-width", "--beam-count-width"];
    const observed = new Set();
    let frame = 0;
    const schedule = () => {
        if (!frame) frame = requestAnimationFrame(align);
    };
    const resize = new ResizeObserver(schedule);

    function observe(elements) {
        const next = new Set(elements);
        for (const element of observed) {
            if (!next.has(element)) {
                resize.unobserve(element);
                observed.delete(element);
            }
        }
        for (const element of next) {
            if (!observed.has(element)) {
                resize.observe(element);
                observed.add(element);
            }
        }
    }

    function matchTracks(layout, weftGrid, warpGrid) {
        const gap = parseFloat(getComputedStyle(layout).getPropertyValue("--production-yarn-gap"));
        const previousGap = 8;
        const warpSpace = warpGrid.getBoundingClientRect().width;
        const weftSpace = weftGrid.getBoundingClientRect().width;
        const widths = ["warp-yarn", "warp-repeat", "warp-extra-cm"].map((id, i) => {
            const field = warpGrid.querySelector('[data-layout-id="' + id + '"]');
            if (!field) return 0;
            if (warpGrid.hasAttribute("data-layout-adapted")) {
                const tracks = Number(field.dataset.width) || [84, 18, 18][i];
                return (warpSpace - 2 * previousGap) * tracks / 120;
            }
            return field.getBoundingClientRect().width;
        });
        if (widths.some(width => width <= 0)) return;
        const [yarn, repeat, extra] = widths;
        const previousYarn = Math.min(yarn, warpSpace - repeat - extra - 2 * previousGap, weftSpace - repeat - previousGap);
        // The extra room for both warp gaps comes exclusively from the shared yarn width.
        const matchedYarn = Math.min(previousYarn - 2 * (gap - previousGap),
            warpSpace - repeat - extra - 2 * gap, weftSpace - repeat - gap);
        if (matchedYarn <= 0) return;
        [matchedYarn, repeat, extra].forEach((width, i) => layout.style.setProperty(trackProperties[i], width + "px"));
    }

    function matchBeamGap(layout, grid) {
        const ends = grid.querySelector('[data-layout-id="beam-ends"]');
        const count = grid.querySelector('[data-layout-id="beam-yarn-count"]');
        if (!ends || !count) return;
        const widths = [ends, count].map(field => field.getBoundingClientRect().width);
        const gap = parseFloat(getComputedStyle(layout).getPropertyValue("--production-yarn-gap"));
        if (widths[0] + widths[1] + gap > grid.getBoundingClientRect().width + 0.1) return;
        widths.forEach((width, index) => layout.style.setProperty(beamWidths[index], width + "px"));
    }

    function matchFormGap(layout, mainGrid) {
        if (!mainGrid || mainGrid.hasAttribute("data-layout-adapted")) return;
        const rows = new Map();
        for (const field of mainGrid.querySelectorAll(":scope > [data-row]:not([hidden])")) {
            const row = Number(field.dataset.row);
            if (!rows.has(row)) rows.set(row, []);
            rows.get(row).push(field);
        }
        const regular = [...rows.entries()].sort(([a], [b]) => a - b).map(([, row]) => row)
            .filter(row => row.some(field => !["production-analysis-date", "production-analysis-number"].includes(field.dataset.layoutId)));
        const fields = regular.find(row => row.length > 2) ?? regular.find(row => row.length === 2);
        if (!fields) return;
        const reference = fields.map(field => field.getBoundingClientRect());
        reference.sort((a, b) => b.right - a.right);
        const gap = (reference[0].right - reference.at(-1).left
            - reference.reduce((width, field) => width + field.width, 0)) / (reference.length - 1);
        layout.style.setProperty("--production-yarn-gap", Math.max(0, gap) + "px");
    }

    function alignFollowingRows(layout, sideBySide) {
        const weftRows = [...layout.querySelectorAll("[data-weft-row]")].flatMap(row => {
            const control = row.querySelector(picker);
            return control ? [{ row, control }] : [];
        });
        const warpRows = [...layout.querySelectorAll('[data-beam-field="Ends"], [data-warp-row] ' + picker)].flatMap(control => {
            const row = control.closest('[data-warp-row], .record-nested-host:has(> [data-layout-group="beam-header"])');
            return row ? [{ row, control }] : [];
        });
        const offset = row => parseFloat(row.style.getPropertyValue(rowAlignmentProperty)) || 0;
        const apply = (row, value) => {
            if (Math.abs(value - offset(row)) > 0.1)
                row.style.setProperty(rowAlignmentProperty, value ? value + "px" : "");
        };
        const paired = sideBySide ? Math.min(warpRows.length, Math.max(0, weftRows.length - 1)) : 0;
        // Measure each pair after applying the previous one, including section and note spacing.
        for (let index = 0; index < paired; index++) {
            const weft = weftRows[index + 1];
            const warp = warpRows[index];
            const top = item => item.control.getBoundingClientRect().top - offset(item.row);
            const shift = top(warp) - top(weft);
            apply(weft.row, Math.max(0, shift));
            apply(warp.row, Math.max(0, -shift));
        }
        for (const { row } of [...weftRows.slice(paired + 1), ...warpRows.slice(paired)]) apply(row, 0);
    }

    function align() {
        frame = 0;
        const layout = host.querySelector(".production-yarn-layout");
        const mainGrid = host.querySelector(".record-editor-surface > [data-layout-group=main]");
        observe([host, ...(mainGrid ? [mainGrid] : []),
            ...(layout ? [layout, ...layout.querySelectorAll(".record-nested-fields, .production-column-heading, .production-beam-selector-row")] : [])]);
        if (!layout) return;
        const planSlot = mainGrid?.querySelector(':scope > [data-layout-id="weft-plan-picks"]');
        if (planSlot) {
            const alone = planSlot.dataset.row && ![...mainGrid.children].some(field =>
                field !== planSlot && field.dataset.layoutId && field.dataset.row === planSlot.dataset.row && !field.hidden);
            planSlot.toggleAttribute("data-plan-summary-alone", Boolean(alone));
        }
        const weft = layout.querySelector("#production-weft");
        if (!weft) return;
        const firstWeft = weft.querySelector(picker);
        const beamCount = layout.querySelector("#production-toggle-beam");
        const weftGrid = layout.querySelector('[data-layout-group="weft-step"]');
        const warpGrid = layout.querySelector('[data-layout-group="warp-step"]');
        for (const property of [...trackProperties, ...beamWidths, "--production-yarn-gap"]) layout.style.removeProperty(property);
        const designing = layout.closest("[data-layout-editing]") && !host.querySelector('.layout-toolbar[data-preview="true"]');
        if (!designing) {
            matchFormGap(layout, mainGrid);
            if (weftGrid && warpGrid) matchTracks(layout, weftGrid, warpGrid);
            const beamGrid = layout.querySelector('[data-layout-group="beam-header"]:not([data-layout-adapted])');
            if (beamGrid) matchBeamGap(layout, beamGrid);
        }

        const currentOffset = parseFloat(weft.style.getPropertyValue(offsetProperty)) || 0;
        const sideBySide = layout.querySelector(".production-yarn-divider").getClientRects().length;
        const nextOffset = firstWeft && beamCount && sideBySide
            ? currentOffset + beamCount.getBoundingClientRect().top - firstWeft.getBoundingClientRect().top
            : 0;
        if (Math.abs(nextOffset - currentOffset) > 0.1)
            weft.style.setProperty(offsetProperty, nextOffset + "px");
        alignFollowingRows(layout, sideBySide);
    }

    new MutationObserver(schedule).observe(host, { childList: true, subtree: true, attributes: true,
        attributeFilter: ["data-layout-editing", "data-layout-adapted", "data-preview", "data-start", "data-width", "data-row"] });
    schedule();
}

(() => {
    const form = document.querySelector("#production-estimate");
    if (!form) return;
    prefetchProductionWorkbench(form);
    if (form.dataset.productionDataChanged === "true" && window.parent !== window)
        window.parent.postMessage({ type: "app-data-changed" }, location.origin);

    const lamePanel = form.querySelector("#production-lame-usage");
    lamePanel.setAttribute("data-record-extra-fields", "");
    const lameRows = lamePanel.querySelector("[data-lame-rows]");
    const lameTemplate = form.querySelector("#production-lame-row");
    const editorHost = form.querySelector(".record-workbench-editor");
    const initialProductId = form.elements.namedItem("Input.ExistingProductId").value;
    const collectFieldGroups = () => [...editorHost.querySelector("[data-record-fields]").children];
    let fieldGroups = collectFieldGroups();
    const isKnit = () => form.dataset.productionCircularKnit === "true";

    function syncKnitWeights() {
        const under = form.elements.namedItem("Input.KnitUnderGrams");
        const face = form.elements.namedItem("Input.KnitFaceGrams");
        const basis = Number(under.max);
        const hasUnder = Boolean(form.elements.namedItem(under.dataset.knitYarn).value);
        const hasFace = Boolean(form.elements.namedItem(face.dataset.knitYarn).value);
        const both = hasUnder && hasFace;
        if (both && under.readOnly && under.valueAsNumber === basis) under.value = "";
        under.readOnly = !both;
        under.required = both;
        if (!both) under.value = hasUnder ? String(basis) : "";

        const grams = under.valueAsNumber;
        const validSplit = grams > 0 && grams < basis;
        under.setCustomValidity(both && under.value !== "" && !validSplit
            ? "با انتخاب دو نخ، وزن نخ زیر باید بیشتر از صفر و کمتر از ۱۰۰۰ گرم باشد." : "");
        face.value = both ? (validSplit ? String(Number((basis - grams).toFixed(12))) : "")
            : hasFace ? String(basis) : "";
    }

    function syncKnitFields() {
        const knit = isKnit();
        const fields = form.querySelector("[data-production-knit-fields]");
        fields.hidden = !knit;
        form.querySelector("[data-production-woven-report]").hidden = knit;
        fields.querySelectorAll("input, button").forEach(control => {
            control.disabled = !knit || !entry;
            if (control.matches("[data-production-yarn-picker]")) control.required = false;
        });
        fields.querySelectorAll("[data-knit-yarn]").forEach(control => {
            const hasYarn = Boolean(form.elements.namedItem(control.dataset.knitYarn)?.value);
            control.disabled = !knit || !entry || !hasYarn;
        });
        if (knit && entry) syncKnitWeights();
        fields.querySelector("[data-knit-last-field]").required = knit;
        if (knit) {
            for (const group of fieldGroups.filter(group => group.hasAttribute("data-production-woven-field"))) {
                group.querySelectorAll("input, select, button").forEach(control => {
                    control.setCustomValidity?.("");
                    control.disabled = true;
                });
            }
        }
    }

    function setKnit(gsm, meters, linearWeight) {
        const wasKnit = isKnit();
        form.dataset.productionCircularKnit = String(Number(gsm) > 0);
        const fields = form.querySelector("[data-production-knit-fields]");
        fields.querySelector("#production-knitted-gsm").value = gsm || "";
        fields.querySelector("#production-knit-meters").value = meters || "";
        fields.querySelector("#production-knit-linear-weight").value = Number(linearWeight) > 0
            ? String(Number(Number(linearWeight).toFixed(3))) : "";
        fields.querySelectorAll(".production-code-control input").forEach(control => {
            control.value = control.defaultValue = "";
            control.setCustomValidity("");
        });
        fields.querySelectorAll("[data-knit-yarn], [data-knit-last-field]").forEach(control => {
            control.value = control.defaultValue = "";
        });
        if (wasKnit && !isKnit())
            fieldGroups.filter(group => group.hasAttribute("data-production-woven-field")).forEach(group => {
                group.querySelectorAll("input, select, button").forEach(control => { control.disabled = !entry; });
            });
        syncKnitFields();
    }
    if (form.dataset.blankZeroDefaults === "true") {
        for (const field of form.querySelectorAll("[data-default-zero]")) {
            if (field.value !== "" && Number(field.value) === 0) field.value = "";
        }
    }
    const canEdit = form.dataset.editable === "true";
    const bomMode = form.dataset.productionBom === "true";
    const bomName = bomMode ? form.elements.namedItem("bomName") : null;
    const bomPickers = () => [...form.querySelectorAll("[data-bom-yarn] [data-production-yarn-picker]:enabled")];
    let entry = false;
    let editor;
    let pendingDateFocus;
    let updateWeftEntry = () => {};
    let dirty = false;
    let keepingUnfinished = false;
    let refreshCopyPicker = () => {};
    const qualityPanel = form.querySelector("#production-quality");
    const qualityHeading = qualityPanel.querySelector("[data-quality-heading]");
    const qualityIssues = qualityPanel.querySelector("[data-quality-issues]");
    let qualityBlocked = qualityPanel.dataset.blocked === "true";
    let qualityText = qualityIssues.textContent.trim();
    const analysisFrame = window.frameElement?.matches(".app-tab-frame") ? window.frameElement : null;
    const shell = analysisFrame?.ownerDocument ?? document;
    const managementMenu = shell.querySelector("[data-production-quality-anchor]") ??
        [...shell.querySelectorAll(".top-bars .nav-link")].find(link => link.textContent.trim() === "مدیریت سیستم");
    const qualityHomes = new WeakMap();
    let requestedQualityPanel = null;

    function parkQualityPanel(panel) {
        if (panel.matches(":popover-open")) panel.hidePopover();
        panel.hidden = true;
        const home = qualityHomes.get(panel);
        if (home) {
            home.replaceWith(panel);
            qualityHomes.delete(panel);
        }
    }

    function showRequestedQualityPanel() {
        const panel = requestedQualityPanel;
        if (!panel) return;
        if (analysisFrame && (!analysisFrame.isConnected || analysisFrame.inert ||
            !analysisFrame.classList.contains("is-active"))) {
            parkQualityPanel(panel);
            return;
        }
        if (analysisFrame && managementMenu && panel.ownerDocument !== shell) {
            const home = document.createComment("production quality notice");
            panel.before(home);
            qualityHomes.set(panel, home);
            shell.body.append(panel);
        }
        const rect = managementMenu?.getBoundingClientRect();
        const besideMenu = rect?.height > 0 && rect.left >= 280;
        panel.toggleAttribute("data-quality-by-menu", besideMenu);
        if (besideMenu) {
            panel.style.setProperty("--production-quality-top", Math.max(8, rect.top) + "px");
            panel.style.setProperty("--production-quality-right", (shell.documentElement.clientWidth - rect.left + 8) + "px");
            panel.style.setProperty("--production-quality-width", (rect.left - 16) + "px");
        }
        panel.hidden = false;
        if (!panel.matches(":popover-open")) panel.showPopover();
    }

    function setQualityPanelVisible(visible, panel = qualityPanel) {
        panel.setAttribute("popover", "manual");
        if (visible && entry) {
            if (requestedQualityPanel && requestedQualityPanel !== panel) parkQualityPanel(requestedQualityPanel);
            requestedQualityPanel = panel;
            showRequestedQualityPanel();
        } else {
            if (panel === requestedQualityPanel) requestedQualityPanel = null;
            parkQualityPanel(panel);
        }
    }
    shell.defaultView.addEventListener("resize", showRequestedQualityPanel);
    if (analysisFrame) {
        const tabObserver = new MutationObserver(showRequestedQualityPanel);
        tabObserver.observe(analysisFrame, { attributes: true, attributeFilter: ["class", "inert"] });
        tabObserver.observe(analysisFrame.parentElement, { childList: true });
        window.addEventListener("pagehide", () => {
            tabObserver.disconnect();
            shell.defaultView.removeEventListener("resize", showRequestedQualityPanel);
            if (requestedQualityPanel) parkQualityPanel(requestedQualityPanel);
        });
    }
    const lowWeftInput = form.elements.namedItem("lowWeftConfirmation");
    let lowWeftConfirmation = lowWeftInput?.dataset.lowWeftConfirmation || "";
    let lowWeftMessages = [...qualityIssues.querySelectorAll("[data-confirm-low-weft]")].map(item => item.textContent);
    qualityPanel.querySelector("[data-quality-dismiss]").addEventListener("click", event => {
        const closeWasFocused = event.currentTarget.ownerDocument.activeElement === event.currentTarget;
        setQualityPanelVisible(false);
        if (entry && qualityBlocked && closeWasFocused)
            workbench.buttons.get("save")?.focus({ preventScroll: true });
    });
    const workbench = attachRecordWorkbench(form, {
        new: () => {
            if (form.dataset.hasUnfinished === "true" || form.elements.namedItem("Input.DraftProductId").value || form.dataset.panelPreview)
                navigateAnalysis(form.dataset.newUrl);
            else startEntry(true);
        },
        cancel: cancelEntry,
        "keep-unfinished": keepUnfinished,
        exit
    });
    const saveButton = workbench.buttons.get("save");
    const saveLabel = saveButton?.querySelector("span");
    const originalSaveLabel = saveLabel?.textContent;
    function syncSaveAction() {
        if (!saveButton) return;
        const blocked = entry && qualityBlocked;
        saveLabel.textContent = blocked ? "علت توقف ثبت" : originalSaveLabel;
        if (blocked) saveButton.setAttribute("aria-controls", qualityPanel.id);
        else saveButton.removeAttribute("aria-controls");
    }
    saveButton?.addEventListener("click", event => {
        if (!entry || !qualityBlocked) return;
        event.preventDefault();
        setQualityPanelVisible(true);
        showWeftRowWarning();
        qualityPanel.querySelector("[data-quality-dismiss]").focus({ preventScroll: true });
    });

    function setMode(next) {
        entry = next;
        form.dataset.productionPanel = entry ? "editor" : "split";
        if (!entry) {
            pendingDateFocus = undefined;
            setQualityPanelVisible(false, requestedQualityPanel ?? qualityPanel);
        }
        for (const group of fieldGroups) {
            for (const control of group.querySelectorAll("input:not([type=hidden]), select, textarea, button")) {
                control.disabled = !control.hasAttribute("popovertarget") &&
                    (!entry || Boolean(control.closest("label[hidden]")) ||
                        isKnit() && control.id === "Input_TemporaryGroup" || (bomMode &&
                        !control.matches("[data-bom-edit], [data-bom-yarn] :is([data-production-yarn-picker], [data-production-yarn-trigger])")));
            }
        }
        for (const field of lameRows.querySelectorAll("input")) field.disabled = !entry || bomMode;
        syncProductKind();
        workbench.setMode(entry ? "entry" : "browse");
        refreshCopyPicker();
        syncSaveAction();
        editor?.render(entry);
        updateWeftEntry();
        syncKnitFields();
    }

    function focusAnalysisDay() {
        const day = form.querySelector('[data-layout-control="production-analysis-date"] .system-date-segment.day, [data-layout-id="production-analysis-date"] .system-date-segment.day');
        if (!day || day.matches(":disabled") || !day.getClientRects().length) return false;
        workbench.focusEntryField(day);
        day.select();
        return true;
    }

    function startEntry(isNew = false) {
        if (!canEdit || entry || form.dataset.editVersion !== "true") return;
        if (form.dataset.startEntry !== "true")
            lameRows.querySelectorAll('input[name$=".MeasuredGrams"]').forEach(field => { field.value = ""; });
        setMode(true);
        if ((bomMode || isNew) && focusNewAnalysis()) return;
        const focus = form.querySelector("[data-production-code-picker]") ??
            fieldGroups.flatMap(group => [...group.querySelectorAll("input:not([type=hidden]),select,[data-record-entry-control]")])
            .find(control => !control.readOnly && control.getClientRects().length);
        workbench.focusEntryField(focus);
        if (isNew) pendingDateFocus = document.activeElement;
    }

    function navigateAnalysis(url, replace = false) {
        if (document.body.classList.contains("app-embedded") && window.parent !== window) {
            const handled = !window.parent.dispatchEvent(new CustomEvent("pricing:stage-analysis-navigation", {
                cancelable: true, detail: { source: window, url }
            }));
            if (handled) return;
        }
        navigate(url, replace);
    }

    async function keepUnfinished() {
        if (!entry || keepingUnfinished || form.querySelector("[data-layout-editing]")) return;
        keepingUnfinished = true;
        const button = workbench.buttons.get("keep-unfinished");
        const status = form.querySelector("#production-layout-status");
        button.disabled = true;
        status.textContent = "";
        try {
            reindex();
            const response = await fetch(form.dataset.keepUnfinishedUrl, { method: "POST", body: new FormData(form) });
            const result = await response.json();
            if (!response.ok || !result.token) throw new Error(result.error || "نگهداری آنالیز نیمه‌تمام انجام نشد.");
            form.elements.namedItem("unfinishedToken").value = result.token;
            const upload = form.querySelector("#production-photos-upload");
            if (upload) upload.value = "";
            form.dataset.hasUnfinished = "true";
            dirty = false;
            if (window.parent !== window) window.parent.postMessage({ type: "app-tab-dirty", isDirty: false }, location.origin);
            navigateAnalysis(form.dataset.browseUrl, true);
        } catch (error) {
            status.textContent = error.message || "نگهداری آنالیز نیمه‌تمام انجام نشد.";
        } finally {
            button.disabled = false;
            keepingUnfinished = false;
        }
    }

    function focusNewAnalysis() {
        const density = form.elements.namedItem("Input.WeftPerCm");
        if (bomName && !bomName.disabled && bomName.getClientRects().length) {
            workbench.focusEntryField(bomName);
            return true;
        }
        if (new URLSearchParams(location.search).has("copyDraft") && density?.getClientRects().length &&
            !density.readOnly && !density.disabled) {
            workbench.focusEntryField(density);
            return true;
        }
        return focusAnalysisDay();
    }

    form.addEventListener("pricing:analysis-entry-visible", focusNewAnalysis);

    function navigate(target, replace = false) {
        const url = new URL(target, window.location.href);
        if (document.body.classList.contains("app-embedded")) url.searchParams.set("embedded", "1");
        if (replace) window.location.replace(url);
        else window.location.assign(url);
    }

    function cancelEntry() {
        if (!entry || keepingUnfinished || (dirty && !window.confirm("از تغییرات ذخیره‌نشده صرف‌نظر شود؟"))) return;
        if (window.parent !== window) window.parent.postMessage({ type: "app-tab-dirty", isDirty: false }, window.location.origin);
        if (dirty || form.dataset.startEntry === "true" || document.body.classList.contains("app-embedded")) {
            navigateAnalysis(form.dataset.browseUrl, true);
            return;
        }
        setMode(false);
        form.focus({ preventScroll: true });
    }

    function exit() {
        if (entry) return;
        if (window.parent !== window) window.parent.postMessage({ type: "app-tab-close" }, window.location.origin);
        else navigate(form.dataset.exitUrl);
    }

    form.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.defaultPrevented ||
            event.target.closest(":popover-open, [data-layout-editing], [role=dialog]")) return;
        event.preventDefault();
        if (entry) cancelEntry();
        else exit();
    });
    setMode(false);
    if (form.dataset.startEntry === "true") startEntry(form.dataset.blankZeroDefaults === "true");
    else if (document.activeElement === document.body) form.focus({ preventScroll: true });

    alignProductionYarnRows(editorHost);

    const nestedLayout = [
        { parent: "production-beams", id: "beam-header", label: "سرنخ چله", selector: "[data-beam] > section", fields: [
            { id: "beam-ends", label: "تعداد سرنخ", selector: ".production-beam-ends", width: 34 },
            { id: "beam-yarn-count", label: "تعداد نخ چله", selector: "[data-warp-stage-count-label]", width: 34 }
        ] },
        { parent: "production-beams", id: "warp-step", label: "ردیف نخ چله", selector: "[data-warp-row]", fields: [
            { id: "warp-yarn", label: "نخ چله", selector: ".production-yarn-field:has([data-warp-field=YarnId])", width: 84 },
            { id: "warp-repeat", label: "تکرار یا تعداد سرنخ نخ چله", selector: "label:has(> [data-warp-field=Repeat])", width: 18 },
            { id: "warp-extra-cm", label: "اضافه‌طول CM", selector: "label:has(> [data-warp-field=ExtraPercent])", width: 18 },
        ] },
        { parent: "production-weft", id: "weft-step", label: "مرحلهٔ پود", selector: "[data-weft-row]", fields: [
            { id: "weft-yarn", label: "نخ پود", selector: ".production-yarn-field:has([data-weft-field=YarnId])", width: 78 },
            { id: "weft-repeat", label: "تکرار پود", selector: "label:has(> [data-weft-field=Repeat])", width: 10 },
        ] }
    ];
    import(document.querySelector("#production-grid-module").src).then(({ mountRecordEditor, mountLookupSearch, mountLaboratoryGrid, choiceMatches }) => {

        mountProductionTrial(navigate);
        const catalogSearch = document.querySelector("#production-catalog-search");
        if (catalogSearch) mountLookupSearch(catalogSearch, "en");
        refreshCopyPicker = attachProductionCopyPicker(form, mountLookupSearch, navigateAnalysis);
        const focused = document.activeElement;
        let valueLists;
        const mountEditor = editing => {
            const editor = mountRecordEditor(editorHost, form.dataset.preferencesKey,
                [3, 2, 5, 3, 1, 1, 1], editing, "production-analysis", nestedLayout);
            const group = form.elements.namedItem("Input.Group");
            valueLists = [mountProductGroupChoice(group, {
                mountLookupSearch, choiceMatches, advance: workbench.focusNextField
            }), mountProductionChoice(form.elements.namedItem("Input.ProductKind"), {
                mountLookupSearch, choiceMatches, advance: workbench.focusNextField
            })];
            return editor;
        };
        editor = mountEditor(entry);
        updateWeftEntry();
        if (!bomMode) mountProductionWorkbench(form, mountLaboratoryGrid, navigate, startEntry, async (url, signal) => {
            const panelUrl = new URL(url);
            panelUrl.searchParams.set("handler", "EditorPanel");
            const response = await fetch(panelUrl, { signal });
            if (!response.ok) throw new Error("دریافت آنالیز انتخاب‌شده انجام نشد.");
            const page = new DOMParser().parseFromString(await response.text(), "text/html");
            if (signal.aborted) return;
            const sourceForm = page.querySelector("#production-estimate");
            const source = sourceForm?.querySelector(".record-workbench-editor");
            if (!source) throw new Error("پنل آنالیز انتخاب‌شده در دسترس نیست.");

            for (const control of source.querySelectorAll("[data-record-fields] :is(input, select, textarea, button), #production-lame-usage input"))
                control.disabled = true;
            valueLists.forEach(list => list.dispose());
            editor.dispose();
            form.dataset.productionCircularKnit = sourceForm.dataset.productionCircularKnit;
            form.dataset.productionEstimatorDensity = sourceForm.dataset.productionEstimatorDensity;
            if (requestedQualityPanel) setQualityPanelVisible(false, requestedQualityPanel);
            editorHost.replaceChildren(...source.childNodes);
            fieldGroups = collectFieldGroups();
            syncKnitFields();
            editor = mountEditor(false);
            editorHost.querySelector(".record-editor-viewport").scrollTop = 0;
            form.dataset.newUrl = sourceForm.dataset.newUrl;
            const panel = editorHost.querySelector("#production-quality");
            if (panel) {
                setQualityPanelVisible(!panel.hidden, panel);
                panel.querySelector("[data-quality-dismiss]").addEventListener("click", () => setQualityPanelVisible(false, panel));
            }
        });
        const description = form.elements.namedItem("Input.Description");
        const descriptionField = description.closest(".layout-field");
        const syncDescriptionVisibility = () => {
            description.required = !descriptionField.hidden;
        };
        new MutationObserver(syncDescriptionVisibility).observe(descriptionField, { attributes: true, attributeFilter: ["hidden"] });
        syncDescriptionVisibility();
        const moveToDay = entry && pendingDateFocus === focused;
        pendingDateFocus = undefined;
        form.dataset.productionReady = "true";
        if (entry) form.dataset.productionEntryReady = "true";
        if (moveToDay && focusNewAnalysis()) return;
        if (editorHost.contains(focused)) focused.focus({ preventScroll: true });
    }).catch(() => {
        form.querySelector("#production-layout-status").textContent = "تنظیمات چیدمان در دسترس نیست.";
    });

    if (!canEdit) return;

    const rename = document.querySelector("#production-rename-product");
    if (rename) {
        const name = rename.querySelector("input");
        const message = rename.querySelector("[data-rename-error]");
        const save = rename.querySelector("[data-save-name]");
        let renameTrigger;
        form.addEventListener("click", event => {
            const trigger = event.target.closest("[data-rename-product]");
            if (!trigger || entry || save.disabled) return;
            event.preventDefault();
            renameTrigger = trigger;
            name.value = trigger.dataset.renameCurrentName;
            name.setCustomValidity("");
            message.hidden = true;
            if (!rename.matches(":popover-open")) rename.showPopover();
            name.focus();
            name.select();
        });
        name.addEventListener("input", () => name.setCustomValidity(""));
        name.addEventListener("keydown", event => {
            if (event.key === "Enter" && !event.isComposing) event.preventDefault();
        });
        save.addEventListener("click", async () => {
            if (!renameTrigger || save.disabled) return;
            const value = name.value.trim();
            if (!value) name.setCustomValidity("نام پارچه را وارد کنید.");
            if (!name.reportValidity()) return;
            const data = new FormData();
            data.set("__RequestVerificationToken", form.elements.namedItem("__RequestVerificationToken").value);
            data.set("Catalog.Id", renameTrigger.dataset.renameProduct);
            data.set("Catalog.Name", value);
            data.set("catalogNameOnly", "true");
            message.hidden = true;
            name.disabled = save.disabled = true;
            try {
                const response = await fetch(rename.dataset.saveUrl, { method: "POST", body: data });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error);
                rename.hidePopover();
                if (window.parent !== window) window.parent.postMessage({ type: "app-data-changed" }, location.origin);
                navigateAnalysis(location.href, true);
            } catch (error) {
                message.textContent = error.message || "ذخیرهٔ نام کالا انجام نشد.";
                message.hidden = false;
            } finally {
                name.disabled = save.disabled = false;
            }
        });
    }

    const beams = document.querySelector("#production-beams");
    const weft = document.querySelector("#production-weft");
    const weftCount = form.querySelector("#production-weft-count");
    const weftPicks = form.querySelector("#production-weft-picks");
    const planPicks = form.elements.namedItem("Input.WeftPlanPickCount");
    const planField = form.querySelector("[data-weft-plan-field]");
    const planStatus = form.querySelector("#production-weft-plan-status");
    const planText = form.querySelector("[data-production-plan-text]");
    const zoneCycleSummary = form.querySelector("#production-zone-cycle-summary");
    const weftCycleLabel = form.querySelector("[data-weft-cycle-label]");
    let cycleCapacity = Number(form.dataset.cycleCapacity);
    let manualCycle = form.dataset.weftCycleManual === "true";
    let requireFixedPlanPicks = form.dataset.requireFixedPlanPicks === "true";
    const maximumCycle = Number(form.dataset.weftCycleMax);
    const weftBudget = form.querySelector("#production-weft-budget");
    const weftRowWarning = form.querySelector("#production-weft-row-warning");
    const weftRepeatSelector = "[data-weft-field=Repeat], [data-zone-yarn-repeat]";

    function showWeftRowWarning() {
        const field = document.activeElement;
        const repeat = entry && field?.matches(weftRepeatSelector) && (weft.contains(field) || zoneFields.contains(field)) && !field.readOnly;
        const zoneStatus = repeat && field.dataset.weftZone !== undefined
            ? zoneFields.children[Number(field.dataset.weftZone)]?.querySelector("[data-zone-error]") : null;
        const message = !repeat || !qualityPanel.hidden ? "" : field.dataset.weftZone === undefined ? weftBudget.value :
            zoneStatus?.hasAttribute("data-inline-only") ? "" : zoneStatus?.value;
        const rect = message ? field.getBoundingClientRect() : null;
        const viewport = rect && field.closest(".record-editor-viewport")?.getBoundingClientRect();
        if (!rect || !rect.height || rect.bottom <= Math.max(viewport?.top ?? 0, 0) ||
            rect.top >= Math.min(viewport?.bottom ?? innerHeight, innerHeight)) {
            if (weftRowWarning.matches(":popover-open")) weftRowWarning.hidePopover();
            weftRowWarning.value = "";
            return;
        }

        if (weftRowWarning.value !== message) weftRowWarning.value = message;
        if (!weftRowWarning.matches(":popover-open")) weftRowWarning.showPopover();
    }

    weft.addEventListener("focusin", showWeftRowWarning);
    weft.addEventListener("focusout", () => queueMicrotask(showWeftRowWarning));
    window.addEventListener("scroll", showWeftRowWarning, { capture: true, passive: true });
    window.addEventListener("resize", showWeftRowWarning);
    let previousWeftRowCount = weft.children.length;
    const startPick = form.elements.namedItem("Input.StartPick");
    const weightOutputs = form.querySelectorAll("[data-production-weight]");
    const errors = document.querySelector("#production-errors");
    const result = document.querySelector("#production-result");
    const reed = form.elements.namedItem("Input.ReedCm");
    const extra = form.elements.namedItem("Input.PickExtraCm");

    const isWidthField = name => name === reed.name;
    const titles = { Single: "چلهٔ تکی", Upper: "چلهٔ بالا", Lower: "چلهٔ پایین", Third: "چلهٔ سوم", Weft: "پود" };
    const format = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 3 });
    const densityField = form.elements.namedItem("Input.WeftPerCm");
    const typingField = target => target instanceof HTMLInputElement &&
        target.matches('input:is([type="number"], [type="search"], [type="text"], [type="tel"], [type="email"], [type="url"], :not([type])):not(:disabled, [readonly], .system-date-segment)') ||
        target instanceof HTMLTextAreaElement && !target.matches(":disabled, [readonly]");
    let pointerEntry;
    form.addEventListener("pointerdown", event => {
        pointerEntry = event.isPrimary && event.button === 0 && typingField(event.target) &&
            event.target !== document.activeElement ? event.target : undefined;
    }, true);
    form.addEventListener("focusin", event => {
        if (entry && typingField(event.target) && event.target.value) event.target.select();
    }, true);
    form.addEventListener("click", event => {
        if (entry && pointerEntry === event.target && event.target === document.activeElement && event.target.value)
            event.target.select();
        pointerEntry = undefined;
    }, true);
    form.addEventListener("pointercancel", () => { pointerEntry = undefined; }, true);

    densityField.addEventListener("keydown", event => {
        if (!entry || !typingField(densityField) || event.isComposing ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            !["ArrowUp", "ArrowDown"].includes(event.key)) return;

        event.preventDefault();
        if (densityField.validity.badInput) return;
        const current = densityField.valueAsNumber || 0;
        const step = event.key === "ArrowUp" ? 1 : -1;
        const next = Math.min(Number(densityField.max), Math.max(Number(densityField.min), current + step));
        if (next === current) return;
        densityField.value = String(Number(next.toPrecision(15)));
        densityField.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const zonePanel = form.querySelector("[data-production-zone-fields]");
    zonePanel.dataset.layoutSection = "";
    zonePanel.dataset.focusOrder = "9999";
    const zoneFields = zonePanel.querySelector("[data-production-zones]");
    const patternSummary = zonePanel.querySelector("[data-zone-pattern-summary]");
    const zoneYarnCount = document.createElement("output");
    zoneYarnCount.className = "production-field-note";
    zoneYarnCount.setAttribute("aria-live", "polite");
    zoneFields.before(zoneYarnCount);
    const zoneYarns = createProductionZoneYarns({
        zones: zoneFields, weft, format, canEdit: () => entry && !bomMode,
        template: document.querySelector("#production-weft-template").content.firstElementChild,
        onChange(changed = true) {
            validateZones();
            if (changed) schedule();
        }
    });
    zoneFields.addEventListener("focusin", showWeftRowWarning);
    zoneFields.addEventListener("focusout", () => queueMicrotask(showWeftRowWarning));
    const weftCountCaption = form.querySelector("[data-weft-count-caption]");
    const initialDesign = JSON.parse(form.querySelector("#production-weft-design").textContent);
    let design = initialDesign.design;
    let densityTolerance = Number(form.dataset.densityTolerance);
    const isVariable = () => design?.totalPicks != null;

    function displayPattern(pattern) {
        patternSummary.textContent = pattern ? [
            "طول طرح " + format.format(pattern.lengthCm) + " سانتی‌متر",
            format.format(pattern.repetitionsPerMeter) + " تکرار طرح در هر متر",
            "تراکم مؤثر " + format.format(pattern.effectiveDensity) + " پود در سانتی‌متر"
        ].join(" · ") : "";
    }

    function densityBounds(field, nominal) {
        field.min = "0.005";
        field.max = "2000";
        field.title = nominal > 0 && entry ? "دامنهٔ مجاز برای ثبت " +
            format.format(nominal * (100 - densityTolerance) / 100) + " تا " +
            format.format(nominal * (100 + densityTolerance) / 100) : "";
    }

    function zoneInput(caption, value) {
        const label = document.createElement("label");
        label.className = "form-label";
        label.textContent = caption;
        const field = document.createElement("input");
        Object.assign(field, { type: "number", className: "form-control", value: value ?? "" });
        label.append(field);
        return [label, field];
    }

    function zoneMetric(caption, key, value = "") {
        const container = document.createElement("div");
        const title = document.createElement("span");
        const output = document.createElement("output");
        container.className = "production-zone-metric";
        title.textContent = caption;
        output.className = "production-zone-value";
        output.dataset[key] = "";
        output.textContent = value;
        container.append(title, output);
        return container;
    }

    function buildZones(repeats = []) {
        zoneFields.replaceChildren();
        for (const host of weft.querySelectorAll("[data-zone-repeats]")) host.replaceChildren();
        let start = 1;
        if (isVariable()) design.zones.forEach((zone, i) => {
            const row = document.createElement("section");
            row.className = "production-zone-fields";
            row.dataset.zoneIndex = String(i);
            const end = start + zone.picks - 1;
            const range = document.createElement("span");
            range.textContent = "پود " + format.format(start) + " تا " + format.format(end);
            start = end + 1;
            const heading = document.createElement("header");
            const title = document.createElement("h3");
            title.textContent = "زون " + format.format(i + 1);
            heading.append(title, range);
            const metrics = document.createElement("div");
            metrics.className = "production-zone-metrics";
            const field = document.createElement("input");
            field.type = "hidden";
            field.name = "Input.WeftZones[" + i + "].Density";
            field.value = zone.density;
            field.dataset.zoneDensityInput = "";
            const status = document.createElement("output");
            status.className = "text-danger";
            status.dataset.zoneError = "";
            status.setAttribute("aria-live", "polite");
            heading.append(status);
            const cycle = document.createElement("input");
            cycle.type = "hidden";
            cycle.name = "Input.WeftZones[" + i + "].CyclePicks";
            cycle.dataset.zoneCycle = "";
            metrics.append(zoneMetric(bomMode ? "تراکم پود" : "تراکم نقشه", "zoneDensity", format.format(bomMode ? initialDesign.densities[i] : zone.density)),
                zoneMetric("پود در سیکل", "zoneCycleText"), zoneMetric("تعداد پود زون", "zoneTotal", format.format(zone.picks)),
                zoneMetric("تکرار کامل سیکل", "zoneDifference"));
            row.append(heading, field, cycle, metrics);
            zoneYarns.attach(row);
            zoneFields.append(row);
        });
        syncZoneControls(repeats);
    }

    function syncZoneControls(repeats = []) {
        if (isKnit()) return;
        const variable = isVariable();
        form.dataset.productionEstimatorDensity = variable ? "variable" : "fixed";
        zonePanel.hidden = !variable;
        weft.hidden = variable && !bomMode;
        if (weft.nextElementSibling !== zonePanel) weft.after(zonePanel);
        weftPicks.disabled = !entry || variable || bomMode;
        weftPicks.hidden = variable;
        zoneCycleSummary.hidden = !variable;
        weftCycleLabel.htmlFor = variable ? zoneCycleSummary.id : weftPicks.id;
        weftCycleLabel.textContent = variable ? "تعداد پود در سیکل زون‌ها" : "طول سیکل پود (جمع تکرارها)";
        densityField.readOnly = variable && !bomMode;
        if (densityField.readOnly) densityField.tabIndex = -1;
        else densityField.removeAttribute("tabindex");
        densityBounds(densityField, bomMode ? Number(form.dataset.bomBaseDensity) : design?.fixedDensity);
        weftCountCaption.textContent = variable ? "تعداد نخ‌های پود در کل طرح" : "تعداد نخ‌های پود";
        for (const [index, row] of [...weft.children].entries()) {
            const repeat = row.querySelector("[data-weft-field=Repeat]");
            repeat.disabled = !entry || variable || bomMode;
            repeat.closest("label").hidden = variable;
            const yarn = row.querySelector("[data-production-yarn-picker]");
            yarn.disabled = !entry || (variable && !bomMode);
            yarn.required = !variable || bomMode;
            const host = row.querySelector("[data-zone-repeats]");
            host.hidden = true;
            if (!variable) continue;
            if (!host.children.length) design.zones.forEach((zone, i) => {
                const carryYarn = !repeats.length && row.querySelector("[data-weft-field=YarnId]").value;
                const [label, field] = zoneInput("تکرار زون " + format.format(i + 1), repeats[index]?.[i] ?? (carryYarn ? "0" : ""));
                field.min = "0";
                field.max = String(zone.picks);
                field.placeholder = "—";
                host.append(label);
            });
            [...host.querySelectorAll("input")].forEach((field, i) => {
                field.name = "Input.Weft[" + index + "].ZoneRepeats[" + i + "]";
                field.dataset.weftZone = String(i);
                field.setAttribute("aria-describedby", weftRowWarning.id);
                field.disabled = !entry;
            });
        }
        for (const row of zoneFields.children) {
            row.querySelector("[data-zone-density-input]").disabled = !entry || !variable;
            row.querySelector("[data-zone-cycle]").disabled = !entry || !variable;
        }
        if (variable) zoneYarns.sync();
    }

    function setDesign(next) {
        design = next;
        densityField.value = isVariable() ? variableWeftAverageDensity(design) : (design?.fixedDensity ?? "");
        displayPattern(null);
        buildZones();
        syncWeftBudget();
    }

    function validateZones() {
        const usedYarns = weft.querySelectorAll("[data-weft-field=YarnId][value]:not([value=''])").length;
        zoneYarnCount.textContent = format.format(usedYarns) + " از " + format.format(weft.children.length) + " نخ متفاوت در کل طرح";
        let firstError = null;
        const cycleLabels = [];
        for (const [index, row] of [...zoneFields.children].entries()) {
            const fields = [...weft.querySelectorAll("[data-zone-repeats]")].map(host => host.querySelectorAll("input")[index]);
            const sum = fields.reduce((total, field) => total + (field.valueAsNumber || 0), 0);
            const picks = design.zones[index].picks;
            const cycleLengthValid = Number.isInteger(sum) && sum > 0;
            const fullCycles = cycleLengthValid ? Math.floor(picks / sum) : 0;
            const remainder = cycleLengthValid ? picks % sum : 0;
            const invalidRepeat = row.querySelector("[data-zone-yarn-repeat]:enabled:invalid");
            const reviewed = invalidRepeat || fields.some(field => field.hasAttribute("data-repeat-touched") || field.valueAsNumber > 0) ||
                form.hasAttribute("data-zone-save-attempt");

            const output = row.querySelector("[data-zone-error]");
            row.querySelector("[data-zone-cycle]").value = cycleLengthValid ? String(sum) : "";
            const cycleText = cycleLengthValid ? format.format(sum) : "—";
            const cycleValue = row.querySelector("[data-zone-cycle-text]");
            cycleValue.textContent = cycleText;
            cycleLabels.push("زون " + format.format(index + 1) + ": " + cycleText);
            const indivisible = !invalidRepeat && remainder > 0;
            cycleValue.classList.toggle("text-danger", indivisible);
            row.querySelector("[data-zone-total]").classList.toggle("text-danger", indivisible);
            row.querySelector("[data-zone-difference]").textContent = cycleLengthValid && !invalidRepeat ? format.format(fullCycles) : "—";
            const issue = invalidRepeat ? "تکرار نخ باید عدد صحیح بین صفر و " + format.format(picks) + " باشد." :
                !cycleLengthValid ? "تکرار نخ‌های این زون را وارد کنید." : indivisible
                ? "تعداد پود زون بر طول سیکل بخش‌پذیر نیست. باقی‌مانده: " + format.format(remainder) + " پود." : "";
            output.toggleAttribute("data-inline-only", indivisible);
            output.value = entry && reviewed ? issue : "";
            output.title = output.value;
            if (issue && !firstError) firstError = {
                issue, field: invalidRepeat ?? row.querySelector("[data-zone-yarn-repeat]:enabled, [data-zone-add-yarn]:enabled")
            };
        }
        zoneCycleSummary.value = zoneCycleSummary.title = cycleLabels.join(" · ");
        showWeftRowWarning();
        return firstError;
    }
    const previewUrl = new URL(form.action);
    previewUrl.searchParams.set("handler", "Preview");
    let timer;
    let pending;

    const clone = name => document.querySelector("#production-" + name + "-template").content.cloneNode(true);
    const assignNames = (root, selector, key, prefix) => {
        root.querySelectorAll(selector).forEach(field => { field.name = prefix + "." + field.dataset[key]; });
    };

    const warpLengthSelector = "[data-warp-field=ExtraPercent]";

    function syncWarpLengthDefaults() {
        if (!entry) return;
        const [first, ...others] = beams.querySelectorAll(warpLengthSelector);
        if (!first) return;
        for (const field of others) {
            if (field.dataset.warpLengthEdited || (field.value !== "" && !field.dataset.warpLengthInherited)) continue;
            field.value = first.value;
            field.dataset.warpLengthInherited = "true";
        }
    }

    beams.addEventListener("input", event => {
        if (!event.target.matches(warpLengthSelector)) return;
        event.target.dataset.warpLengthEdited = "true";
        syncWarpLengthDefaults();
    });
    beams.addEventListener("focusin", event => {
        if (entry && event.target.matches(warpLengthSelector)) event.target.select();
    });

    function reindex() {
        if (isKnit()) return;
        syncWarpLengthDefaults();
        const beamRows = [...beams.querySelectorAll("[data-beam]")];
        form.querySelector('[data-production-consumption="warp"] [data-consumption-label]').textContent =
            beamRows.length <= 1 ? "مصرف نخ‌های چله" : "جمع چله‌ها";
        beamRows.forEach((beam, index) => {
            const slot = beamRows.length === 1 ? "Single" : ["Lower", "Upper", "Third"][index];
            beam.querySelector(".production-beam-card").setAttribute("aria-label", titles[slot]);
            const endsCaption = beam.querySelector("[data-beam-ends-caption]");
            endsCaption.textContent = endsCaption.title = slot === "Single" ? "تعداد سرنخ" : "تعداد سرنخ " + titles[slot];
            beam.querySelector("[data-beam-subtotal]").hidden = beamRows.length <= 1;
            const caption = beam.querySelector("[data-warp-stage-caption]");
            caption.textContent = caption.title = slot === "Single" ? "تعداد نخ" : "تعداد نوع نخ " + titles[slot];
            beam.querySelector("[data-beam-field=Slot]").value = slot;
            const prefix = "Input.Beams[" + index + "]";
            assignNames(beam, "[data-beam-field]", "beamField", prefix);
            beam.querySelectorAll("[data-warp-row]").forEach((row, position) => {
                assignNames(row, "[data-warp-field]", "warpField", prefix + ".Steps[" + position + "]");
            });
            const rowCount = beam.querySelectorAll("[data-warp-row]").length;
            const exact = beam.querySelector("[data-beam-field=Allocation]").value === "Exact";
            const single = !exact && rowCount === 1;
            const stages = beam.querySelector("[data-beam-field=PatternStageCount]");
            stages.dataset.accepted ??= stages.value;
            stages.disabled = !entry || bomMode;
            for (const label of beam.querySelectorAll("[data-warp-quantity-label]")) {
                label.textContent = exact ? "تعداد سرنخ این نخ" : "تکرار الگو";
                const wrapper = label.closest("label");
                wrapper.hidden = single;
                const repeat = wrapper.querySelector("input");
                repeat.disabled = !entry || single || bomMode;
                repeat.required = !single;
            }
            const ends = Number(beam.querySelector("[data-beam-field=Ends]").value);
            const density = beam.querySelector("[data-beam-density]");
            const values = [];
            if (ends > 0 && Number(reed.value) > 0) values.push("روی شانه " + format.format(ends / Number(reed.value)));
            density.textContent = values.length ? values.join(" · ") + " سرنخ/سانتی‌متر" : "";
            const period = single ? 1 : [...beam.querySelectorAll("[data-warp-field=Repeat]")]
                .reduce((sum, repeat) => sum + (Number(repeat.value) || 0), 0);
            beam.querySelector("[data-warp-pattern-total]").textContent =
                period > 0 ? (exact ? "جمع سرنخ: " : "جمع تکرار: ") + format.format(period) : "";
        });
        weft.querySelectorAll("[data-weft-row]").forEach((row, index) => {
            assignNames(row, "[data-weft-field]", "weftField", "Input.Weft[" + index + "]");
            const caption = "پود " + format.format(index + 1);
            row.querySelector("[data-weft-row-caption]").textContent = caption;
            row.querySelector("[data-production-yarn-picker]").setAttribute("aria-label", "نخ " + caption);
            row.querySelector("[data-weft-field=Repeat]").setAttribute("aria-describedby", weftRowWarning.id);
        });
    }

    function updateConsumption(selector, amount, scope = form) {
        const output = scope.querySelector('[data-production-consumption="' + selector + '"]');
        output.hidden = !amount;
        if (!amount) return;
        output.querySelector("[data-consumption-net]").textContent = amount.net;
        if (selector === "weft-row") {
            output.title = "مصرف " + amount.net + " گرم";
            return;
        }
        output.querySelector("[data-consumption-waste]").textContent = amount.waste;
        if (output.parentElement.classList.contains("production-row-note"))
            output.title = output.textContent.replace(/\s+/g, " ").trim();
    }

    const suggestions = form.querySelector("#production-length-suggestions");
    const suggestionFields = {
        pickExtra: { field: extra, label: "اضافه‌طول پود", unit: "سانتی‌متر" }
    };
    const suggestionButtons = [...suggestions.querySelectorAll("[data-length-suggestion]")];
    for (const button of suggestionButtons) {
        button.addEventListener("click", () => {
            const { field } = suggestionFields[button.dataset.lengthSuggestion];
            field.value = button.dataset.value;
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.focus();
        });
    }

    function showQuality(review, errors) {
        const invalidNumber = Object.entries(errors ?? {}).find(([name]) => {
            const control = form.elements.namedItem(name);
            return control instanceof HTMLInputElement && control.type === "number" &&
                (control.value !== "" || control.validity.badInput) && !control.disabled;
        });
        qualityBlocked = Boolean(review?.blocked || invalidNumber);
        lowWeftConfirmation = review?.lowWeftConfirmation ?? "";
        lowWeftMessages = (review?.issues ?? []).filter(issue => issue.confirmLowWeft).map(issue => issue.message);
        syncSaveAction();
        qualityPanel.dataset.blocked = String(qualityBlocked);
        qualityHeading.textContent = qualityBlocked ? "ثبت آنالیز متوقف شد" :
            lowWeftConfirmation ? "مصرف کم نخ پود" : "وزن غیرمعمول پارچه";
        const messages = review?.issues.map(issue => issue.message) ?? [];
        const showAutomatically = messages.length > 0 || (invalidNumber && !isWidthField(invalidNumber[0]));
        if (invalidNumber && !messages.includes(invalidNumber[1])) messages.push(invalidNumber[1]);
        const text = messages.join("\n");
        if (text !== qualityText) {
            qualityText = text;
            setQualityPanelVisible(showAutomatically);
            showWeftRowWarning();
            qualityIssues.replaceChildren(...messages.map(message => {
                const item = document.createElement("li");
                item.textContent = message;
                return item;
            }));
        }
        for (const button of suggestionButtons) {
            const type = button.dataset.lengthSuggestion;
            const value = review?.[type];
            const { field, label, unit } = suggestionFields[type];
            button.hidden = bomMode || !value || field.value !== "" && Number(field.value) === value.value;
            if (!value) continue;
            button.dataset.value = String(value.value);
            button.textContent = "اعمال پیشنهاد " + label + " " + format.format(value.value) + " " + unit +
                " (از " + format.format(value.samples) + " آنالیز)";
        }
        suggestions.hidden = suggestionButtons.every(button => button.hidden);
        const references = form.querySelector("#production-legacy-references");
        const history = review?.legacyReferences ?? [];
        references.hidden = history.length === 0;
        references.querySelector("ul").replaceChildren(...history.map(reference => {
            const item = document.createElement("li");
            item.textContent = reference;
            return item;
        }));
    }

    function reviewBadge() {
        const badge = document.createElement("span");
        badge.className = "production-review-badge";
        badge.textContent = "نیازمند بررسی";
        return badge;
    }

    const usageFormat = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
    const wholeGramsFormat = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 });
    const weftReviewLayout = new ResizeObserver(entries => {
        for (const { target: note } of entries) {
            const control = note.closest("[data-zone-yarn-slot], [data-weft-row]")?.querySelector(".production-code-control");
            const badge = note.querySelector(":scope > .production-review-badge") ??
                control?.querySelector(":scope > .production-review-badge");
            if (!badge || !control) continue;

            const usage = note.querySelector('[data-production-consumption="weft-row"]');
            const gap = parseFloat(getComputedStyle(note).columnGap) || 0;
            const fits = usage && !usage.hidden &&
                usage.scrollWidth + gap + badge.offsetWidth <= note.clientWidth;
            const target = fits ? note : control;
            if (badge.parentElement !== target) target.append(badge);
        }
    });

    function zoneUsageRows(estimate, weights) {
        if (weights?.zoneWeftRows) return weights.zoneWeftRows;
        const patternsPerMeter = estimate?.weftPattern?.repetitionsPerMeter;
        if (!patternsPerMeter || !isVariable()) return null;

        const lines = estimate.lines.filter(line => line.field === "Weft");
        const repeatsByYarn = [...weft.querySelectorAll("[data-weft-row]")].map(row =>
            [...row.querySelectorAll("[data-zone-repeats] input")].map(field => Number(field.value) || 0));
        const picksByZone = design.zones.map((zone, index) => {
            const repeats = repeatsByYarn.map(yarn => yarn[index] ?? 0);
            const cyclePicks = repeats.reduce((sum, repeat) => sum + repeat, 0);
            if (!cyclePicks || zone.picks % cyclePicks !== 0) return repeats.map(() => 0);
            return repeats.map(repeat => repeat * (zone.picks / cyclePicks));
        });
        const picksByYarn = repeatsByYarn.map((_, slot) => picksByZone.reduce((sum, zone) => sum + zone[slot], 0));
        return picksByZone.map(zone => zone.map((picks, slot) => {
            if (!picks || !lines[slot]) return null;
            return { net: usageFormat.format(lines[slot].grams * picks / (picksByYarn[slot] * patternsPerMeter)) };
        }));
    }

    function showZoneUsage(zoneRows) {
        zoneFields.querySelectorAll('[data-zone-yarn-slot]:not([data-zone-yarn-slot="new"])').forEach(row => {
            const zone = Number(row.closest("[data-zone-index]").dataset.zoneIndex);
            const amount = zoneRows?.[zone]?.[row.dataset.zoneYarnSlot];
            const grams = amount?.net.replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776))
                .replace(/٬/g, "").replace("٫", ".");
            const rounded = amount ? { net: wholeGramsFormat.format(Number(grams)) } : null;
            updateConsumption("weft-row", rounded, row);
            if (amount) row.querySelector('[data-production-consumption="weft-row"]').title =
                "مصرف این زون در یک تکرار طرح " + rounded.net + " گرم";
        });
    }

    function display(data) {
        displayPattern(data.estimate?.weftPattern);
        const previewErrors = { ...data.errors };
        delete previewErrors["Input.WeftPlanPickCount"];
        form.querySelector("[data-provisional-weft-plan]").hidden = !data.provisionalWeftPlan;
        form.querySelector("[data-provisional-weft-density]").hidden = !data.estimate || !previewErrors["Input.WeftPerCm"];
        showQuality(data.quality, previewErrors);
        if (data.lameYarns) syncLameRows(data.lameYarns);
        errors.replaceChildren();
        form.querySelectorAll(".is-invalid").forEach(field => field.classList.remove("is-invalid"));
        Object.entries(previewErrors).forEach(([name, message]) => {
            if (isVariable() && /^Input\.WeftZones\[\d+\]\.Picks$/.test(name)) return;
            const field = form.elements.namedItem(name);
            if (field instanceof HTMLElement) {
                const visibleField = field.parentElement.querySelector("[data-production-yarn-picker]");
                (visibleField && field.type === "hidden" ? visibleField : field).classList.add("is-invalid");
            }
            if (!isWidthField(name)) {
                const item = document.createElement("li");
                item.textContent = message;
                errors.append(item);
            }
        });
        const yarnIssues = data.quality?.issues ?? [];
        const estimateLines = data.estimate?.lines ?? [];
        const yarnStatus = (id, label, weftRole, estimating = false) => {
            const name = label?.replace(/^.*? — /, "");
            const matching = yarnIssues.filter(issue => {
                if (issue.weft != null && issue.weft !== weftRole) return false;
                return issue.yarnIds?.includes(id) || (!issue.yarnIds && name && issue.message.includes("«" + name + "»"));
            });
            if (matching.some(issue => issue.blocking)) return "blocked";
            return matching.length || estimating ? "review" : "";
        };
        weftReviewLayout.disconnect();
        for (const [index, picker] of [...form.querySelectorAll("[data-production-yarn-picker]")].entries()) {
            const control = picker.parentElement;
            const zoneNote = picker.closest("[data-zone-yarn-slot], [data-weft-row]")?.querySelector(".production-row-note");
            const oldBadge = zoneNote?.querySelector(":scope > .production-review-badge") ??
                control.querySelector(":scope > .production-review-badge");
            if (oldBadge) {
                const remaining = picker.getAttribute("aria-describedby")?.split(/\s+/).filter(id => id !== oldBadge.id);
                if (remaining?.length) picker.setAttribute("aria-describedby", remaining.join(" "));
                else picker.removeAttribute("aria-describedby");
                oldBadge.remove();
            }
            delete control.dataset.yarnReview;
            if (picker.disabled) continue;
            const selection = control.querySelector("input[type=hidden]");
            const id = Number(selection?.value);
            const weftRole = Boolean(picker.closest("[data-zone-yarn-slot]") || selection?.dataset.weftField === "YarnId");
            const estimating = estimateLines.some(line => line.yarnId === id && (line.field === "Weft") === weftRole && line.needsConfirmation);
            const status = id ? yarnStatus(id, picker.defaultValue, weftRole, estimating) : "";
            if (status === "blocked") {
                picker.classList.add("is-invalid");
                control.dataset.yarnReview = status;
            } else if (status === "review" && !picker.classList.contains("is-invalid")) {
                control.dataset.yarnReview = status;
                const badge = reviewBadge();
                badge.id = "production-yarn-review-" + index;
                const description = picker.getAttribute("aria-describedby");
                picker.setAttribute("aria-describedby", description ? description + " " + badge.id : badge.id);
                control.append(badge);
                if (zoneNote) weftReviewLayout.observe(zoneNote);
            }
        }
        for (const row of form.querySelectorAll("[data-weft-row], [data-zone-yarn-slot]")) {
            const note = row.querySelector(".production-row-note");
            const picker = row.querySelector("[data-production-yarn-picker]");
            if (!note || !picker) continue;
            const id = Number(picker.parentElement.querySelector("input[type=hidden]")?.value);
            const estimating = estimateLines.some(line => line.yarnId === id && line.field === "Weft" && line.needsConfirmation);
            note.dataset.consumptionReview = id ? yarnStatus(id, picker.defaultValue, true, estimating) : "";
            note.querySelector("[data-consumption-label]").textContent = "مصرف";
        }
        data.bomZoneDensities?.forEach((density, index) => {
            const output = zoneFields.children[index]?.querySelector("[data-zone-density]");
            if (output) output.textContent = format.format(density);
        });
        const weights = data.weights;
        const partial = data.estimate?.isPartial;
        const weightsByRow = new Map(data.estimate?.lines.flatMap((line, index) =>
            line.rowIndex == null ? [] : [[`${line.field}:${line.rowIndex}`, weights?.lines[index]]]) ?? []);
        const estimateStatus = form.querySelector("[data-production-estimate-status]");
        estimateStatus.hidden = Boolean(weights) && !partial;
        estimateStatus.textContent = partial
            ? "جمع مصرف ردیف‌های قابل محاسبه " + weights.total.net + " گرم · ضایعات " + weights.total.waste + " گرم در هر متر"
            : "با ورود عرض، تراکم و مشخصات نخ، مصرف ردیف‌های قابل محاسبه اینجا نمایش داده می‌شود.";
        updateConsumption("weft", weights && (!partial || weights.weftRows.length) ? weights.weft : null);
        updateConsumption("warp", weights && (!partial || Object.keys(weights.warpRows).length) ? weights.warp : null);
        weft.querySelectorAll("[data-weft-row]").forEach((row, index) =>
            updateConsumption("weft-row", partial ? weightsByRow.get(`Weft:${index}`) : weights?.weftRows[index], row));
        showZoneUsage(zoneUsageRows(data.estimate, weights));
        beams.querySelectorAll("[data-beam]").forEach(beam => {
            const slot = beam.querySelector("[data-beam-field=Slot]").value;
            updateConsumption("beam", weights?.beams[slot], beam);
            beam.querySelectorAll("[data-warp-row]").forEach((row, index) =>
                updateConsumption("warp-row", partial ? weightsByRow.get(`${slot}:${index}`) : weights?.warpRows?.[slot]?.[index], row));
        });

        for (const output of weightOutputs) {
            output.hidden = !weights || partial;
            output.querySelector("[data-weight-totals]").hidden = !weights || partial;
            if (!weights) continue;
            output.querySelector("[data-weight-fabric]").textContent = weights.total.net;
            output.querySelector("[data-weight-waste]").textContent = weights.total.waste;
            output.querySelector("[data-weight-yarn]").textContent = weights.total.total;
        }
        const wasteBreakdown = form.querySelector("[data-production-waste-breakdown]");
        if (wasteBreakdown) {
            wasteBreakdown.hidden = !weights || partial;
            if (weights) {
                wasteBreakdown.querySelector("[data-waste-warp]").textContent = weights.warp.waste;
                wasteBreakdown.querySelector("[data-waste-weft]").textContent = weights.weft.waste;
            }
        }
        result.replaceChildren();
        if (!data.estimate) return;
        const value = data.estimate;
        const summary = document.createElement("p");
        summary.textContent = [
            "تراکم روی شانه " + format.format(value.reedWarpDensity) + " سرنخ/سانتی‌متر",
            "طول نخ برای هر پود با اضافه‌طول " + format.format(value.pickLengthCm) + " سانتی‌متر"
        ].join(" · ");
        const list = document.createElement("ul");
        value.lines.forEach((line, index) => {
            const item = document.createElement("li");
            const selected = [...form.querySelectorAll("[data-warp-field=YarnId], [data-weft-field=YarnId]")]
                .find(candidate => Number(candidate.value) === line.yarnId);
            const label = selected?.parentElement.querySelector("[data-production-yarn-picker]").defaultValue;
            const status = yarnStatus(line.yarnId, label, line.field === "Weft", line.needsConfirmation);
            if (status === "blocked") item.classList.add("production-report-blocked", "text-danger");
            item.textContent = (titles[line.field] || line.field) + " — " + (label || line.yarnId) +
                " — " + format.format(line.count) + (line.field === "Weft" ? " پود" : " سرنخ") +
                " — " + format.format(line.meters) + " متر نخ در پارچه — ";
            const consumption = document.createElement("strong");
            const amount = document.createElement("bdi");
            const variableWeft = Boolean(value.weftPattern) && line.field === "Weft";
            amount.textContent = variableWeft ? usageFormat.format(line.grams) : weights.lines[index].net;
            consumption.append("مصرف ", amount, " گرم");
            const waste = variableWeft ? usageFormat.format(line.plannedWasteGrams) : weights.lines[index].waste;
            const total = document.createElement("strong");
            const totalAmount = document.createElement("bdi");
            totalAmount.dataset.consumptionTotal = "";
            totalAmount.textContent = weights.lines[index].total;
            total.append(" · مجموع مصرف ", totalAmount, " گرم");
            item.append(consumption, " · ضایعات " + waste + " گرم", total);
            if (status === "review") {
                item.classList.add("production-report-review");
                item.append(" ", reviewBadge());
            }
            list.append(item);
        });
        if (!partial) result.append(summary);
        if (value.needsConfirmation) {
            const note = document.createElement("p");
            note.className = "text-warning-emphasis";
            note.textContent = "راستی‌آزمایی مصرف یا تأیید مشخصات نخ لازم است.";
            result.append(note);
        }
        result.append(list);
    }

    function syncLameRows(yarns) {
        const activeIds = new Set(yarns.map(yarn => String(yarn.id)));
        for (const row of lameRows.children) {
            if (!activeIds.has(row.dataset.lameId)) row.hidden = true;
            for (const field of row.querySelectorAll("input")) field.disabled = row.hidden || bomMode;
        }
        for (const yarn of yarns) {
            let row = lameRows.querySelector(`[data-lame-id="${yarn.id}"]`);
            if (!row) {
                row = lameTemplate.content.firstElementChild.cloneNode(true);
                row.dataset.lameId = yarn.id;
                for (const field of row.querySelectorAll("[data-lame-field]"))
                    field.name = `Input.LameUsages[${yarn.id}].${field.dataset.lameField}`;
                lameRows.append(row);
            }
            row.hidden = false;
            for (const field of row.querySelectorAll("input")) field.disabled = !entry || bomMode;
            row.querySelector("[data-lame-name]").textContent = yarn.name;
            row.querySelector("[data-lame-verified]").hidden = !yarn.verified;
        }
        lamePanel.hidden = yarns.length === 0;
    }

    function schedule(markDirty = true, deferReindex = false) {
        if (!entry) return;
        if (markDirty) dirty = true;
        if (!deferReindex) reindex();

        clearTimeout(timer);
        pending?.abort();
        timer = setTimeout(async () => {
            const controller = new AbortController();
            pending = controller;
            try {
                if (deferReindex) reindex();
                const estimateForm = new URLSearchParams();
                for (const [name, value] of new FormData(form)) {
                    if (name !== "photos" && typeof value === "string") estimateForm.append(name, value);
                }
                if (!isKnit() && !isVariable()) estimateForm.set(weftCount.name, String(weft.children.length));
                const response = await fetch(previewUrl, {
                    method: "POST",
                    body: estimateForm,
                    headers: { "X-Requested-With": "XMLHttpRequest" },
                    signal: controller.signal
                });
                if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
                    throw new Error("preview response");
                }
                const data = await response.json();
                if (!controller.signal.aborted && entry) display(data);
            } catch (error) {
                if (error.name !== "AbortError" && entry) result.textContent = "محاسبهٔ پیش‌نمایش در دسترس نیست.";
            } finally {
                if (pending === controller) pending = null;
            }
        }, 220);
    }

    document.querySelector("#production-toggle-beam").addEventListener("change", event => {
        const selector = event.target;
        const target = Number(selector.value);
        const current = beams.children.length;
        if (target === current || target < 1 || target > Number(selector.dataset.maxBeams)) {
            selector.value = String(current);
            return;
        }

        const removed = [...beams.children].slice(target);
        const hasData = removed.some(beam => [...beam.querySelectorAll("[data-beam-field=Ends], [data-warp-field]")]
            .some(field => field.value && Number(field.value) !== 0));
        if (hasData && !window.confirm("چله‌های اضافه از پیش‌نویس جاری حذف شوند؟")) {
            selector.value = String(current);
            return;
        }
        removed.forEach(beam => beam.remove());
        while (beams.children.length < target) {
            const next = clone("beam");
            next.querySelector("[data-warp-rows]").append(clone("warp"));
            beams.append(next);
        }
        schedule();
    });

    function validCount(field) {
        return field.validity.valid && Number.isInteger(field.valueAsNumber);
    }

    function resizeRows(container, size, template) {
        const removed = [...container.children].slice(size);
        removed.forEach(row => row.remove());
        while (container.children.length < size) container.append(clone(template));
    }

    function resizeCount(field, rows, size, template, onCommit) {
        field.dataset.accepted ??= String(rows.children.length);
        if (!validCount(field)) return;
        const discarded = [...rows.children].slice(size);
        if (discarded.some(row => row.querySelector("input[type=hidden]")?.value) &&
            !window.confirm("ردیف‌های تکمیل‌شدهٔ اضافی از پیش‌نویس حذف شوند؟")) {
            field.value = field.dataset.accepted;
            return;
        }
        resizeRows(rows, size, template);
        for (const row of rows.children) row.removeAttribute("data-count-preview");
        field.dataset.accepted = field.value;
        onCommit?.();
    }

    function growPreview(field, rows, template) {
        field.dataset.accepted ??= String(rows.children.length);
        const previewSize = validCount(field) ? field.valueAsNumber : rows.querySelectorAll(":scope > :not([data-count-preview])").length;
        [...rows.children].slice(previewSize).forEach(row => {
            if (row.hasAttribute("data-count-preview")) row.remove();
        });
        while (rows.children.length < previewSize) {
            const fragment = clone(template);
            fragment.firstElementChild.setAttribute("data-count-preview", "");
            rows.append(fragment);
        }
    }

    let weftTotalMismatch = "";
    let planMismatch = "";
    function syncWeftBudget() {
        if (bomMode) {
            syncZoneControls();
            if (isVariable()) validateZones();
            return;
        }
        const knit = isKnit();
        const fromCatalog = Boolean(form.elements.namedItem("Input.ExistingProductId").value);
        const missingCatalogPlan = entry && requireFixedPlanPicks && !knit && !isVariable() && fromCatalog && !planPicks.value;
        planField.hidden = knit;
        planPicks.disabled = knit || !entry;
        planPicks.readOnly = fromCatalog || isVariable();
        planPicks.setAttribute("aria-required", String(requireFixedPlanPicks && !knit && !isVariable() && !planPicks.readOnly));
        planPicks.tabIndex = planPicks.readOnly ? -1 : 0;
        planPicks.hidden = planPicks.readOnly;
        planText.hidden = !planPicks.readOnly;
        planText.textContent = planPicks.value ? format.format(planPicks.valueAsNumber) : "—";
        planText.classList.remove("text-danger");
        planMismatch = "";
        planPicks.classList.remove("production-plan-mismatch");
        weftPicks.classList.remove("production-plan-mismatch");
        planStatus.textContent = missingCatalogPlan ? planField.dataset.catalogPlanMessage : "";
        planStatus.classList.toggle("text-danger", missingCatalogPlan);
        planStatus.title = planStatus.textContent;
        if (isKnit()) {
            weftTotalMismatch = "";
            showWeftRowWarning();
            return;
        }
        syncZoneControls();
        if (isVariable()) {
            weftCount.max = String(cycleCapacity);
            weftPicks.setCustomValidity("");
            weftBudget.value = "";
            weftTotalMismatch = "";
            validateZones();
            return;
        }
        const target = weftPicks.valueAsNumber;
        const repeats = [...weft.querySelectorAll("[data-weft-field=Repeat]")];
        weftPicks.min = String(manualCycle ? Math.max(1, repeats.length) : 1);
        const validTarget = manualCycle && weftPicks.validity.valid && Number.isInteger(target) &&
            target >= repeats.length;
        const locked = validTarget && (repeats.length === target || repeats.length === 1);
        weftPicks.readOnly = !manualCycle;
        weftPicks.tabIndex = manualCycle ? 0 : -1;
        weftCount.max = "12";

        const resize = previousWeftRowCount !== repeats.length;
        for (const field of repeats) {
            if (entry && locked) field.value = String(repeats.length === 1 ? target : 1);
            else if (entry && ((manualCycle && field.dataset.fixedCycle === "true") || (resize && !field.value))) field.value = "1";
            field.readOnly = locked;
            if (locked) field.tabIndex = -1;
            else field.removeAttribute("tabindex");
            field.dataset.fixedCycle = String(locked);
        }
        previousWeftRowCount = repeats.length;
        const sum = repeats.reduce((total, field) => total + (field.valueAsNumber || 0), 0);
        for (const field of repeats) {
            if (locked) field.max = repeats.length === 1 ? target : 1;
            else {
                const otherPicks = repeats.filter(other => other !== field)
                    .reduce((total, other) => total + Math.max(1, other.valueAsNumber || 0), 0);
                field.max = validTarget ? Math.max(1, target - otherPicks) : maximumCycle;
            }
        }

        if (entry && !manualCycle) weftPicks.value = sum || "";
        const plan = planPicks.valueAsNumber;
        const validPlan = Number.isInteger(plan) && plan >= 1 && plan <= maximumCycle;
        const completeCycle = sum > 0 && repeats.every(field => field.validity.valid && field.valueAsNumber > 0);
        const remainder = validPlan && completeCycle ? plan % sum : 0;
        if (remainder)
            planMismatch = "تعداد کل پود نقشه بر طول سیکل " + format.format(sum) + " بخش‌پذیر نیست. باقی‌مانده: " +
                format.format(remainder) + " پود.";
        planPicks.classList.toggle("production-plan-mismatch", Boolean(planMismatch));
        planText.classList.toggle("text-danger", Boolean(planMismatch) || missingCatalogPlan);
        weftPicks.classList.toggle("production-plan-mismatch", Boolean(planMismatch));
        planStatus.classList.toggle("text-danger", missingCatalogPlan || Boolean(planMismatch));
        planStatus.title = missingCatalogPlan ? planField.dataset.catalogPlanMessage : planMismatch;
        planStatus.textContent = missingCatalogPlan ? planField.dataset.catalogPlanMessage : remainder ?
            format.format(Math.floor(plan / sum)) + " سیکل کامل · باقی‌مانده: " + format.format(remainder) + " پود" :
            validPlan && completeCycle ? format.format(plan / sum) + " سیکل کامل" : "";
        weftTotalMismatch = "";
        if (manualCycle && target < repeats.length) weftTotalMismatch = "طول سیکل باید دست‌کم برابر تعداد نخ‌های پود باشد.";
        else if (manualCycle && !validTarget) weftTotalMismatch = "تعداد پود در سیکل را وارد کنید.";
        else if (manualCycle && sum !== target)
            weftTotalMismatch = sum > target ? "جمع تکرارها از تعداد پود سیکل بیشتر است." : "جمع تکرارها هنوز به تعداد پود سیکل نرسیده است.";
        else if (sum > maximumCycle) weftTotalMismatch = "جمع تکرارهای پود از محدودهٔ مجاز بیشتر است.";
        weftBudget.value = entry && (weftPicks.value || !manualCycle) ? weftTotalMismatch : "";
        showWeftRowWarning();
        if (entry && sum > 0 && Number(startPick.value) > sum) startPick.value = "1";
    }
    updateWeftEntry = syncWeftBudget;

    weftCount.addEventListener("input", () => {
        growPreview(weftCount, weft, "weft");
        syncWeftBudget();
    });
    function commitWeftCount() {
        const resized = weftCount.value !== (weftCount.dataset.accepted ?? String(weft.children.length));
        resizeCount(weftCount, weft, weftCount.valueAsNumber, "weft", () => {
            if (resized) startPick.value = "1";
        });
        syncWeftBudget();
    }
    weftCount.addEventListener("change", commitWeftCount);
    weftPicks.addEventListener("input", syncWeftBudget);
    planPicks.addEventListener("input", syncWeftBudget);
    const cycleDialog = form.querySelector("#production-cycle-settings");
    if (cycleDialog) {
        const setting = cycleDialog.querySelector("#production-cycle-setting");
        const mode = cycleDialog.querySelector("#production-cycle-mode");
        const planRequirement = cycleDialog.querySelector("#production-plan-picks-setting");
        const message = cycleDialog.querySelector("[data-cycle-settings-error]");
        const save = cycleDialog.querySelector("[data-cycle-settings-save]");
        form.addEventListener("click", event => {
            if (!event.target.closest("[data-cycle-settings-open]")) return;
            setting.value = String(cycleCapacity);
            mode.value = String(manualCycle);
            planRequirement.value = String(requireFixedPlanPicks);
            message.hidden = true;
            cycleDialog.returnValue = "";
            cycleDialog.showModal();
            setting.focus();
            setting.select();
        });
        cycleDialog.addEventListener("close", () => {
            setting.value = String(cycleCapacity);
            if (cycleDialog.returnValue === "manual-cycle" && !isVariable()) weftCount.focus();
            else form.querySelector(".record-editor-heading .form-gear")?.focus({ preventScroll: true });
        });
        cycleDialog.querySelector("[data-cycle-settings-cancel]").addEventListener("click", () => cycleDialog.close());

        save.addEventListener("click", async () => {
            if (!setting.value || !setting.reportValidity()) {
                message.textContent = "ظرفیت نخ پود دستگاه را بین ۱ و ۸ وارد کنید.";
                message.hidden = false;
                return;
            }
            const url = new URL(form.action);
            url.searchParams.set("handler", "CycleSettings");
            const body = new URLSearchParams({
                capacity: setting.value,
                requireEnteredCycle: mode.value,
                requireFixedPlanPicks: planRequirement.value,
                __RequestVerificationToken: form.elements.namedItem("__RequestVerificationToken").value
            });
            save.disabled = true;
            try {
                const response = await fetch(url, { method: "POST", body });
                if (!response.ok) throw new Error();
                const settings = await response.json();
                const startManual = entry && !manualCycle && settings.requireEnteredCycle;
                cycleCapacity = settings.capacity;
                form.dataset.cycleCapacity = String(cycleCapacity);
                manualCycle = settings.requireEnteredCycle;
                form.dataset.weftCycleManual = String(manualCycle);
                requireFixedPlanPicks = settings.requireFixedPlanPicks === true;
                form.dataset.requireFixedPlanPicks = String(requireFixedPlanPicks);
                const catalogForm = document.querySelector("#production-catalog-dialog #production-catalog-form");
                if (catalogForm) catalogForm.dataset.requireFixedPlanPicks = String(requireFixedPlanPicks);
                syncWeftBudget();
                schedule();
                cycleDialog.close(startManual ? "manual-cycle" : "");
            } catch {
                message.textContent = "ذخیرهٔ تنظیمات انجام نشد.";
                message.hidden = false;
            } finally {
                save.disabled = false;
            }
        });
    }
    const densityDialog = form.querySelector("#production-density-settings");
    if (densityDialog) {
        const opener = form.querySelector("[data-density-settings-open]");
        const field = densityDialog.querySelector("#production-density-setting");
        const message = densityDialog.querySelector("[data-density-settings-error]");
        const save = densityDialog.querySelector("[data-density-settings-save]");
        opener.addEventListener("click", () => {
            field.value = String(densityTolerance);
            message.hidden = true;
            densityDialog.showModal();
            field.focus();
            field.select();
        });
        densityDialog.addEventListener("close", () => opener.focus({ preventScroll: true }));
        densityDialog.querySelector("[data-density-settings-cancel]").addEventListener("click", () => densityDialog.close());

        save.addEventListener("click", async () => {
            if (!field.value || !field.reportValidity()) {
                message.textContent = "دامنهٔ تراکم را بین صفر تا صد درصد وارد کنید.";
                message.hidden = false;
                return;
            }
            const url = new URL(form.action);
            url.searchParams.set("handler", "DensitySettings");
            const body = new URLSearchParams({
                tolerance: field.value,
                __RequestVerificationToken: form.elements.namedItem("__RequestVerificationToken").value
            });
            save.disabled = true;
            try {
                const response = await fetch(url, { method: "POST", body });
                if (!response.ok) throw new Error();
                densityTolerance = (await response.json()).tolerance;
                syncZoneControls();
                schedule();
                densityDialog.close();
            } catch {
                message.textContent = "ذخیرهٔ دامنهٔ تراکم انجام نشد.";
                message.hidden = false;
            } finally {
                save.disabled = false;
            }
        });
    }
    weft.addEventListener("input", event => {
        if (event.target.matches(weftRepeatSelector)) syncWeftBudget();
    });

    beams.addEventListener("input", event => {
        const control = event.target;
        if (!control.matches("[data-beam-field=PatternStageCount]")) return;
        const beam = control.closest("[data-beam]");
        const rows = beam.querySelector("[data-warp-rows]");
        growPreview(control, rows, "warp");
    });

    beams.addEventListener("change", event => {
        const control = event.target;
        if (!control.matches("[data-beam-field=PatternStageCount]")) return;
        const beam = control.closest("[data-beam]");
        const rows = beam.querySelector("[data-warp-rows]");
        resizeCount(control, rows, control.valueAsNumber, "warp");
    });

    const yarnPopup = form.querySelector("#production-yarn-popup");
    const yarnResults = yarnPopup.querySelector("[role=listbox]");
    let yarnInput;
    let committedYarn;
    const isYarnOpen = () => yarnPopup.matches(":popover-open");
    function liningYarnRole(input) {
        const name = input?.parentElement.querySelector("input[type=hidden]")?.name;
        if (name === "Input.KnitUnderYarnId") return "Under";
        if (name === "Input.KnitFaceYarnId") return "Face";
        return "";
    }

    function setLiningYarnFilter(url, input) {
        const role = liningYarnRole(input);
        if (role) {
            url.searchParams.set("liningRole", role);
            url.searchParams.set("liningKind", form.elements.namedItem("Input.ProductKind").value);
        }
    }

    const yarnPicker = attachProductionLookup(yarnPopup, {
        input: () => yarnInput,
        selected: () => committedYarn?.id,
        keepSelection: true,
        noun: "نخ‌ها",
        async load(search, offset, signal) {
            const url = new URL(yarnPopup.dataset.optionsUrl, window.location.href);
            url.searchParams.set("search", search);
            url.searchParams.set("offset", offset);
            if (!search && committedYarn?.id) url.searchParams.set("selectedId", committedYarn.id);
            setLiningYarnFilter(url, yarnInput);
            const response = await fetch(url, { signal });
            if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
                throw new Error("yarn lookup");
            const page = await response.json();
            return { items: page.items, next: page.hasMore ? offset + page.items.length : null };
        },
        makeOption: row => makeFabricOption({
            id: row.id, code: row.code ?? String(row.materialId), name: row.name, group: row.detail
        }, "production-yarn-option-")
    });

    function closeYarn(restoreFocus) {
        if (!yarnInput) return;
        const input = yarnInput;
        yarnPicker.cancel();
        if (isYarnOpen()) yarnPopup.hidePopover();
        input.value = committedYarn.label;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
        input.removeAttribute("data-no-f3");
        yarnInput = undefined;
        if (restoreFocus) input.focus({ preventScroll: true });
    }

    function openYarn(input, query = "") {
        if (input.disabled || !entry) return;
        if (yarnInput !== input) {
            closeYarn(false);
            yarnInput = input;
            const value = input.parentElement.querySelector("input[type=hidden]");
            committedYarn = { value, id: value.value, label: input.defaultValue };
        }
        yarnPicker.position();
        if (!isYarnOpen()) yarnPopup.showPopover();
        input.focus({ preventScroll: true });
        input.setAttribute("aria-expanded", "true");
        input.setAttribute("data-no-f3", "");
        if (!query) input.select();
        yarnPicker.filter(query, !query);
    }

    function chooseYarn(option, confirmNext = false) {
        if (!yarnInput || !option) return;
        const input = yarnInput;
        if (input.closest("[data-zone-yarn-slot]")) {
            closeYarn(false);
            const result = zoneYarns.choose(input, option);
            if (!result.accepted) input.focus({ preventScroll: true });
            else if (result.field) {
                validateZones();
                schedule();
                result.field.focus({ preventScroll: true });
                workbench.focusNextField(result.field, confirmNext);
            }
            return;
        }
        committedYarn.id = option.dataset.productId;
        committedYarn.value.value = committedYarn.id;
        committedYarn.label = option.dataset.productCode + " — " + option.dataset.name;
        input.defaultValue = committedYarn.label;
        input.setCustomValidity("");
        closeYarn(true);
        if (input.closest("[data-production-knit-fields]")) syncKnitFields();
        if (bomMode && isVariable()) zoneYarns.sync();
        schedule();
        if (bomMode) {
            const pickers = bomPickers();
            const next = pickers[pickers.indexOf(input) + 1];
            if (next && confirmNext) openYarn(next);
            else if (next) workbench.focusEntryField(next);
        } else workbench.focusNextField(input, confirmNext);
    }

    const yarnCatalog = document.querySelector("#production-yarn-catalog");
    const yarnCatalogFrame = yarnCatalog?.querySelector("iframe");
    const yarnCatalogError = yarnCatalog?.querySelector("[role=alert]");
    let yarnCatalogTarget;
    let yarnCatalogRequest;

    function defineYarn(target) {
        if (!yarnCatalog || !yarnPopup.dataset.createUrl || !target || target.disabled || !entry || yarnCatalog.open) return;
        closeYarn(false);
        yarnCatalogTarget = target;
        yarnCatalogError.hidden = true;
        yarnCatalogFrame.src = yarnPopup.dataset.createUrl;
        yarnCatalog.showModal();
    }

    yarnCatalog?.addEventListener("close", () => {
        if (yarnCatalog.open) return;
        yarnCatalogRequest?.abort();
        yarnCatalogRequest = undefined;
        yarnCatalogFrame.removeAttribute("src");
        yarnCatalogTarget?.focus({ preventScroll: true });
        yarnCatalogTarget = undefined;
    });

    window.addEventListener("message", async event => {
        if (!yarnCatalog?.open || event.origin !== location.origin || event.source !== yarnCatalogFrame.contentWindow) return;
        if (event.data?.type === "app-tab-close") {
            yarnCatalog.close();
            return;
        }
        const materialId = Number(event.data?.materialId);
        if (event.data?.type !== "production-yarn-selected" || !Number.isSafeInteger(materialId) || materialId <= 0 || !yarnCatalogTarget) return;
        yarnCatalogRequest?.abort();
        const request = new AbortController();
        yarnCatalogRequest = request;
        const url = new URL(yarnPopup.dataset.optionsUrl, location.href);
        url.searchParams.set("materialId", materialId);
        setLiningYarnFilter(url, yarnCatalogTarget);
        try {
            const response = await fetch(url, { signal: request.signal, cache: "no-store" });
            if (!response.ok) throw new Error("yarn lookup");
            const { items } = await response.json();
            const row = items.find(item => item.materialId === materialId);
            if (!row && liningYarnRole(yarnCatalogTarget)) {
                yarnCatalogError.textContent = "این نخ برای این ردیف و حالت رنگ آستری مجاز نیست.";
                yarnCatalogError.hidden = false;
                return;
            }
            if (!row) throw new Error("missing yarn");
            if (request.signal.aborted || !yarnCatalog.open) return;
            const target = yarnCatalogTarget;
            yarnCatalogTarget = undefined;
            yarnCatalog.close();
            openYarn(target);
            chooseYarn(makeFabricOption({ id: row.id, code: row.code, name: row.name }), true);
        } catch {
            if (request.signal.aborted || !yarnCatalog.open) return;
            yarnCatalogError.textContent = "انتقال نخ به آنالیز انجام نشد. دوباره انتخاب کنید.";
            yarnCatalogError.hidden = false;
        }
    });

    zoneFields.addEventListener("production:open-yarn", event => openYarn(event.target), true);

    form.addEventListener("record:enter-field", event => {
        const input = event.target;
        if (input.matches("[data-production-yarn-picker]") && input.defaultValue) openYarn(input);
    }, true);

    form.addEventListener("keydown", event => {
        const input = event.target;
        if (entry && isVariable() && event.key === "Escape" &&
            (input.matches("[data-zone-add-yarn]") || input.closest('[data-zone-yarn-slot="new"]'))) {
            event.preventDefault();
            event.stopImmediatePropagation();
            closeYarn(false);
            const next = zoneYarns.skipAddition(input);
            if (next) openYarn(next);
            else workbench.focusEntryField(beams.querySelector('[data-beam-field="Ends"]:enabled'));
            return;
        }
        if (entry && !isKnit() && event.key === "Enter" && !event.isComposing &&
            !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
            (input === weftCount || (manualCycle && !isVariable() && input === weftPicks) ||
                (isVariable() && input.matches("[data-zone-yarn-repeat]:enabled")))) {
            event.preventDefault();
            if (event.repeat || !input.reportValidity()) return;
            if (input === weftCount || input === weftPicks) {
                commitWeftCount();
                if (!isVariable()) schedule();
                if (input === weftCount && !isVariable() && manualCycle) {
                    workbench.focusEntryField(weftPicks);
                    return;
                }
                const picker = isVariable() ? zoneYarns.firstPicker() : weft.querySelector("[data-production-yarn-picker]");
                if (picker) openYarn(picker);
            } else {
                const next = zoneYarns.nextTarget(input);
                if (next?.matches("[data-zone-add-yarn]")) next.focus();
                else if (next && (next.closest("[data-zone-index]") === input.closest("[data-zone-index]") || validateZones())) openYarn(next);
                else workbench.focusEntryField(beams.querySelector('[data-beam-field="Ends"]:enabled'));
            }
            return;
        }
        if (!input.matches("[data-production-yarn-picker]") || event.isComposing || input.disabled ||
            event.ctrlKey || event.metaKey || event.shiftKey) return;
        const open = yarnInput === input && isYarnOpen();
        if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopImmediatePropagation();
            closeYarn(true);
        } else if (event.key === "Insert" && yarnPopup.dataset.createUrl) {
            event.preventDefault();
            defineYarn(input);
        } else if (["Enter", "ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            if (event.key === "Enter" && event.repeat) return;
            if (!open) openYarn(input);
            else if (event.key === "Enter") {
                if (yarnPicker.highlighted) chooseYarn(yarnPicker.highlighted, true);
                else if (yarnPicker.waiting && committedYarn?.id && input.value === committedYarn.label) {
                    const selection = committedYarn;
                    yarnPicker.ready?.then(() => {
                        if (isYarnOpen() && yarnInput === input && committedYarn === selection &&
                            yarnPicker.highlighted?.dataset.productId === selection.id)
                            chooseYarn(yarnPicker.highlighted, true);
                    });
                }
            }
            else yarnPicker.move(event.key === "ArrowDown" ? 1 : -1);
        }
    }, true);

    form.addEventListener("input", event => {
        const input = event.target;
        if (!input.matches("[data-production-yarn-picker]")) return;
        event.stopImmediatePropagation();
        input.setCustomValidity("");
        if (yarnInput !== input || !isYarnOpen()) openYarn(input, input.value.trim());
        else yarnPicker.filter(input.value.trim());
    });

    form.addEventListener("click", event => {
        const trigger = event.target.closest("[data-production-yarn-trigger]");
        if (!trigger) return;
        const input = trigger.parentElement.querySelector("[data-production-yarn-picker]");
        if (yarnInput === input && isYarnOpen()) closeYarn(true);
        else openYarn(input);
    });

    form.addEventListener("focusout", event => {
        if (!yarnInput || !event.relatedTarget) return;
        if (yarnPopup.contains(event.target) || yarnInput.parentElement.contains(event.target)) {
            if (!yarnPopup.contains(event.relatedTarget) && !yarnInput.parentElement.contains(event.relatedTarget))
                closeYarn(false);
        }
    });
    yarnPopup.addEventListener("toggle", () => { if (!isYarnOpen()) closeYarn(false); });
    yarnPopup.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeYarn(true);
        }
    });
    yarnResults.addEventListener("click", event => chooseYarn(event.target.closest("[role=option]")));
    yarnPopup.querySelector("[data-define-yarn]")?.addEventListener("click", () => defineYarn(yarnInput));
    yarnPopup.querySelector("[data-cancel-yarn]").addEventListener("click", () => closeYarn(true));

    const photoDialog = form.querySelector("#production-photos-dialog");
    const temporaryFlag = form.elements.namedItem("Input.TemporaryCode");
    const temporaryDesigner = form.elements.namedItem("Input.TemporaryDesigner");
    const temporaryDescription = form.elements.namedItem("Input.TemporaryDescription");
    const productCode = form.elements.namedItem("Input.Code");
    const temporaryKnit = form.elements.namedItem("TemporaryCircularKnit");
    const temporaryGsm = form.elements.namedItem("TemporaryKnitGsm");
    const temporaryMeters = form.elements.namedItem("TemporaryKnitMeters");
    const isTemporary = () => temporaryFlag.value.toLowerCase() === "true";
    function syncProductKind(catalogKind, catalogColorDefined) {
        const source = form.elements.namedItem("Input.ProductKind");
        const wrapper = source.closest("[data-production-kind-choice]");
        const field = wrapper.parentElement;
        const display = field.querySelector("[data-catalog-kind]");
        const temporary = form.elements.namedItem("Input.TemporaryCode").value.toLowerCase() === "true";
        if (catalogKind !== undefined) {
            display.dataset.catalogFamily = catalogKind.replace(/(?:Dyed|White)$/, "");
            display.dataset.catalogColorDefined = catalogColorDefined ?? "false";
            source.value = catalogKind;
        }
        const family = temporary ? (isKnit() ? "Lining" : "WeavingAndFinishing") : display.dataset.catalogFamily;
        const available = Boolean(family) && (entry || temporary) && !bomMode &&
            (temporary || display.dataset.catalogColorDefined !== "true");
        wrapper.hidden = !available;
        display.hidden = available;
        source.disabled = !available || !entry;
        field.querySelector(":scope > label").htmlFor = available ? source.id : display.id;
        if (family) {
            for (const option of source.options) option.disabled = !option.value.startsWith(family);
            if (!source.value.startsWith(family))
                source.value = family + (source.value.endsWith("Dyed") ? "Dyed" : "");
        }
        source.dispatchEvent(new Event("catalog:refresh"));
    }

    const setTemporary = (enabled, designer = "", description = "") => {
        temporaryFlag.value = String(enabled);
        for (const wrapper of form.querySelectorAll("[data-temporary-identity]")) {
            wrapper.hidden = !enabled;
            const source = wrapper.querySelector("select");
            const label = wrapper.parentElement.querySelector(":scope > label");
            const display = wrapper.parentElement.querySelector("input[readonly]");
            display.hidden = enabled;
            label.htmlFor = enabled ? source.id : display.id;
            if (enabled && isKnit()) {
                if (![...source.options].some(option => option.value === "آستری"))
                    source.add(new Option("آستری", "آستری"));
                source.value = "آستری";
            }
            source.disabled = !enabled || !entry || isKnit();
            source.dispatchEvent(new Event("catalog:refresh"));
        }
        syncProductKind();
        refreshCopyPicker();
        temporaryDesigner.value = designer;
        temporaryDescription.value = description;
        form.querySelector("[data-temporary-caption]").hidden = !enabled;
        form.querySelector("[data-temporary-designer]").textContent = designer;
        const editDetails = form.querySelector("[data-production-temp-edit]");
        if (editDetails) editDetails.hidden = !enabled;
    };

    let openPhotos;
    if (photoDialog) {
        const upload = form.querySelector("#production-photos-upload");
        const picker = photoDialog.querySelector("#production-photos-picker");
        const code = photoDialog.querySelector("#production-temporary-code");
        const designer = photoDialog.querySelector("#production-temporary-designer");
        const description = photoDialog.querySelector("#production-temporary-description");
        const construction = photoDialog.querySelector("#production-temporary-construction");
        const gsm = photoDialog.querySelector("#production-temporary-gsm");
        const meters = photoDialog.querySelector("#production-temporary-meters");
        const knitDetails = photoDialog.querySelector("[data-temporary-knit-details]");
        const syncConstruction = () => { knitDetails.hidden = construction.value !== "knit"; };
        construction.addEventListener("change", syncConstruction);
        const output = form.querySelector("[data-production-photo-count]");
        const saved = Number(photoDialog.dataset.savedPhotos);
        const maximum = Number(photoDialog.dataset.maximumPhotos);
        const maximumBytes = Number(photoDialog.dataset.maximumBytes);
        let temporary = false;
        let returnFocus;
        openPhotos = (mode, opener) => {
            if (!entry || photoDialog.open) return;
            temporary = mode;
            returnFocus = opener;
            photoDialog.querySelector("[data-temporary-fields]").hidden = !temporary;
            photoDialog.querySelector("h2").textContent = temporary ? "کد موقت پارچه" : "ضمیمهٔ عکس";
            photoDialog.returnValue = "";
            code.value = isTemporary() ? productCode.value : "";
            designer.value = temporaryDesigner.value;
            description.value = temporaryDescription.value;
            construction.value = isTemporary() && isKnit() ? "knit" : "woven";
            gsm.value = temporaryGsm.value;
            meters.value = temporaryMeters.value;
            syncConstruction();
            const pendingFiles = new DataTransfer();
            for (const file of upload.files) pendingFiles.items.add(file);
            picker.files = pendingFiles.files;
            photoDialog.showModal();
            (temporary ? (code.readOnly ? designer : code) : picker).focus();
        };
        form.querySelector("[data-production-photos]").addEventListener("click", () => openPhotos(false, productCode));
        form.querySelector("[data-production-temp-edit]").addEventListener("click", () => openPhotos(true, productCode));
        photoDialog.querySelector("[data-cancel-photos]").addEventListener("click", () => photoDialog.close());
        photoDialog.addEventListener("close", () => {
            for (const control of [code, designer, description, gsm, meters, picker]) control.setCustomValidity("");
            picker.value = "";
            if (photoDialog.returnValue === "temporary-applied" && !productCode.readOnly) {
                workbench.focusNextField(productCode);
                return;
            }
            const target = returnFocus?.readOnly ? form.querySelector("#Input_ReedCm") : returnFocus;
            target?.focus({ preventScroll: true });
        });
        photoDialog.addEventListener("input", event => event.target.setCustomValidity?.(""));
        photoDialog.addEventListener("keydown", event => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target !== picker) {
                event.preventDefault();
                photoDialog.querySelector("[data-apply-photos]").click();
            }
            event.stopPropagation();
        });
        photoDialog.querySelector("[data-apply-photos]").addEventListener("click", () => {
            const reject = (control, message) => {
                control.setCustomValidity(message);
                control.focus();
                control.reportValidity();
            };
            for (const control of [code, designer, description, gsm, meters, picker]) control.setCustomValidity("");
            const knit = temporary && construction.value === "knit";
            if (temporary) {
                if (!code.value.trim()) return reject(code, "کد موقت را وارد کنید.");
                if (!designer.value.trim()) return reject(designer, "نام طراح را وارد کنید.");
                if (!description.value.trim()) return reject(description, "شرح پارچه را وارد کنید.");
                if (knit && (!(gsm.valueAsNumber > 0) || !gsm.validity.valid))
                    return reject(gsm, "وزن اسمی گردباف را وارد کنید.");
                if (knit && (!(meters.valueAsNumber > 0) || !meters.validity.valid))
                    return reject(meters, "متر در هر کیلوگرم گردباف را وارد کنید.");
            }
            const total = saved + picker.files.length;
            if ((temporary || isTemporary()) && !total)
                return reject(picker, "برای کد موقت، دست‌کم یک عکس پارچه الزامی است.");
            if (total > maximum)
                return reject(picker, "حداکثر ۵ عکس برای هر آنالیز مجاز است.");
            if ([...picker.files].some(file => file.size === 0 || file.size > maximumBytes))
                return reject(picker, "حجم هر عکس باید حداکثر ۵ مگابایت باشد.");
            const confirmedFiles = new DataTransfer();
            for (const file of picker.files) confirmedFiles.items.add(file);
            upload.files = confirmedFiles.files;
            output.hidden = upload.files.length === 0;
            output.textContent = `${upload.files.length.toLocaleString("fa-IR")} عکس برای ذخیره`;
            if (temporary) {
                form.elements.namedItem("Input.ExistingProductId").value = "";
                productCode.value = code.value.trim();
                productCode.dispatchEvent(new Event("production:temporary-code"));
                if (!isTemporary() || isKnit() !== knit)
                    setKnit(knit ? gsm.value : null, meters.value, 1000 / meters.valueAsNumber);
                else if (knit) {
                    form.querySelector("#production-knitted-gsm").value = gsm.value;
                    form.querySelector("#production-knit-meters").value = meters.value;
                    form.querySelector("#production-knit-linear-weight").value = String(Number((1000 / meters.valueAsNumber).toFixed(3)));
                }
                temporaryKnit.value = String(knit);
                temporaryGsm.value = knit ? gsm.value : "";
                temporaryMeters.value = knit ? meters.value : "";
                form.elements.namedItem("Input.Unit").value = knit ? "کیلوگرم" : "متر";
                form.querySelector("#production-product-name").value = description.value.trim();
                form.elements.namedItem("Input.Description").value = description.value.trim();
                setTemporary(true, designer.value.trim(), description.value.trim());
                schedule();
            }
            photoDialog.close(temporary ? "temporary-applied" : "");
        });
    }

    const popup = document.querySelector("#production-catalog-popup");
    if (popup) initializeCatalog(popup);

    function initializeCatalog(popup) {
        const trigger = document.querySelector("#production-catalog-trigger");
        const search = document.querySelector("[data-production-code-picker]");
        setupProductCodeTyping(search, { search: true });
        const name = document.querySelector("#production-product-name");
        const searchHost = popup.querySelector("#production-catalog-search");
        const popupSearch = () => searchHost.querySelector("input");
        let committedCode = search.value;
        search.addEventListener("production:temporary-code", () => {
            committedCode = search.value;
            planPicks.value = "";
            if (design) setDesign(null);
            else syncWeftBudget();
            form.elements.namedItem("Input.Unit").value = "متر";
            form.querySelector("[data-catalog-group]").value = "";
            form.querySelector("[data-catalog-kind]").value = "";
        });
        const results = document.querySelector("#production-catalog-options");
        const selected = form.elements.namedItem("Input.ExistingProductId");
        const options = () => [...results.querySelectorAll("[data-product-id]")];
        const isOpen = () => popup.matches(":popover-open");
        const lookup = attachProductionLookup(popup, {
            input: popupSearch, anchor: () => search, adjacent: () => name,
            selected: () => selected.value, noun: "پارچه‌ها", makeOption: makeFabricOption, highlightUnfiltered: false,
            async load(search, cursor, signal) {
                const response = await queryFabricGrid(form, {
                    page: cursor || 1, pageSize: 30, search, searchMode: "contains", lookupOrder: true,
                    focusId: search ? null : Number(selected.value) || null
                }, signal);
                return { items: response.items, next: response.page * 30 < response.total ? response.page + 1 : null };
            }
        });

        function open(query = "") {
            if (isOpen() || search.disabled) return;
            search.value = committedCode;
            popupSearch().value = query;
            lookup.position();
            popup.showPopover();
            popupSearch().focus({ preventScroll: true });
            lookup.filter(query, true);
        }

        function close(restoreFocus) {
            lookup.cancel();
            if (isOpen()) popup.hidePopover();
            search.value = committedCode;
            search.removeAttribute("data-no-f3");
            if (restoreFocus) search.focus({ preventScroll: true });
        }

        function choose(item, confirmNext = false) {
            const changed = selected.value !== item.dataset.productId;
            setTemporary(false);
            selected.value = item.dataset.productId;
            refreshCopyPicker();
            const loaded = JSON.parse(item.dataset.weftDesign ?? "null");
            planPicks.value = loaded?.planTotalPicks ?? loaded?.totalPicks ?? loaded?.fixedTotalPicks ?? "";
            if (changed) {
                setKnit(item.dataset.knittedGsm, item.dataset.knitMetersPerKg, item.dataset.knitGramsPerMeter);
                const nominal = Number(item.dataset.legacyDensity);
                setDesign(loaded ?? (nominal > 0 ? { fixedDensity: nominal, totalPicks: null, zones: [] } : null));
            } else syncWeftBudget();
            committedCode = item.dataset.productCode;
            name.value = item.dataset.name;
            options().forEach(option => option.setAttribute("aria-selected", String(option === item)));
            form.elements.namedItem("Input.Code").value = item.dataset.productCode;
            form.elements.namedItem("Input.Description").value = item.dataset.name;
            form.elements.namedItem("Input.Unit").value = item.dataset.unit;
            form.querySelector("[data-catalog-group]").value = item.dataset.group;
            form.querySelector("[data-catalog-kind]").value = item.dataset.typeLabel;
            if (changed) syncProductKind(item.dataset.type === "LegacyProduction" ? "" : item.dataset.productionKind, item.dataset.catalogColorDefined);
            schedule();
            close(true);
            workbench.focusNextField(search, confirmNext);
        }

        async function chooseCurrent() {
            const query = popupSearch().value.trim();
            if (!lookup.highlighted) {
                if (query) lookup.filter(query, true);
                await lookup.ready;
            }
            if (!isOpen() || popupSearch().value.trim() !== query || !lookup.highlighted) return;
            if (selected.value !== lookup.highlighted.dataset.productId) {
                choose(lookup.highlighted, true);
                return;
            }
            close(true);
            workbench.focusNextField(search);
        }

        trigger.addEventListener("click", () => isOpen() ? close(true) : open());
        search.addEventListener("click", () => open());
        search.addEventListener("record:enter-field", () => { if (selected.value) open(); });
        search.addEventListener("keydown", event => {
            if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            if (event.key === "Insert") {
                event.preventDefault();
                openDialog();
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (!isOpen()) open();
                else lookup.move(event.key === "ArrowDown" ? 1 : -1);
            } else if (event.key === "Enter") {
                event.preventDefault();
                if (event.repeat) return;
                if (isOpen()) void chooseCurrent();
                else if (isTemporary()) workbench.focusNextField(search);
                else open();
            } else if (event.key === "Escape" && isOpen()) {
                event.preventDefault();
                event.stopPropagation();
                close(true);
            }
        });
        popup.addEventListener("toggle", () => {
            if (!isOpen()) {
                lookup.cancel();
                search.value = committedCode;
                popupSearch().removeAttribute("aria-activedescendant");
            }
            search.toggleAttribute("data-no-f3", isOpen());
            trigger.setAttribute("aria-expanded", String(isOpen()));
            search.setAttribute("aria-expanded", String(isOpen()));
        });
        popup.addEventListener("keydown", event => {
            if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close(true);
            } else if (event.key === "Insert") {
                event.preventDefault();
                event.stopPropagation();
                openDialog();
            } else if (event.target === popupSearch() && ["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) {
                event.preventDefault();
                if (event.key === "Enter") {
                    if (!event.repeat) void chooseCurrent();
                } else lookup.move(event.key === "ArrowDown" ? 1 : -1);
            }
        });
        popup.addEventListener("focusout", event => {
            if (event.relatedTarget && !popup.contains(event.relatedTarget) && event.relatedTarget !== trigger && event.relatedTarget !== search) close(false);
        });
        search.addEventListener("input", event => {
            event.stopPropagation();
            open(search.value.trim());
        });
        searchHost.addEventListener("input", event => {
            event.stopPropagation();
            lookup.filter(event.target.value.trim());
        });
        search.addEventListener("focusout", event => {
            if (event.relatedTarget && !popup.contains(event.relatedTarget) && event.relatedTarget !== trigger) close(false);
        });
        results.addEventListener("pointerdown", event => {
            if (event.button === 0 && event.target.closest("[data-product-id]")) event.preventDefault();
        });
        results.addEventListener("click", event => {
            const item = event.target.closest("[data-product-id]");
            if (item) choose(item);
        });
        document.querySelector("#production-lookup-cancel").addEventListener("click", () => close(true));
        popup.querySelector("[data-production-temp]").addEventListener("click", () => {
            close(false);
            openPhotos?.(true, search);
        });

        const dialog = document.querySelector("#production-catalog-dialog");
        let chosenInDialog = false;
        const catalog = attachFabricCatalog(dialog, results, {
            selectedId: () => selected.value,
            choose: item => {
                chosenInDialog = true;
                choose(item);
            },
            removed: option => {
                if (selected.value !== option.dataset.productId) return;
                selected.value = "";
                refreshCopyPicker();
                search.value = committedCode = "";
                name.value = "";
                planPicks.value = "";
                setKnit(null);
                setDesign(null);
            },
            beforeOpen: () => close(false),
            afterClose: () => {
                if (chosenInDialog) workbench.focusNextField(search);
                else search.focus({ preventScroll: true });
                chosenInDialog = false;
            }
        });
        function openDialog(create = true) { catalog.open(create); }
        document.querySelector("#production-new-product").addEventListener("click", () => openDialog());
        document.querySelector("#production-browse-products").addEventListener("click", () => openDialog(false));
    }
    if (bomName) {
        const nameDisplay = form.querySelector("[data-bom-name-display]");
        const codeDisplay = form.querySelector("[data-bom-code-display] .production-fabric-code");
        const code = form.elements.namedItem("Input.Code").value;
        bomName.addEventListener("input", () => {
            bomName.setCustomValidity("");
            const value = bomName.value;
            const beginsWithCode = value === code || value.startsWith(code + " ");
            const text = document.createElement("strong");
            text.textContent = beginsWithCode ? value.slice(code.length) : value;
            nameDisplay.replaceChildren(...(beginsWithCode ? [codeDisplay.cloneNode(true), text] : [text]));
            nameDisplay.hidden = !value;
        });
        bomName.addEventListener("keydown", event => {
            if (!entry || event.key !== "Enter" || event.isComposing || event.altKey ||
                event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            if (!bomName.value.trim()) bomName.setCustomValidity("نام کالای BOM را وارد کنید.");
            if (!event.repeat && bomName.reportValidity()) workbench.focusEntryField(densityField);
        });
    }
    densityField.addEventListener("keydown", event => {
        if (!bomMode || !entry || event.key !== "Enter" || event.isComposing || event.altKey ||
            event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        const picker = bomPickers()[0];
        if (picker && !event.repeat && densityField.reportValidity()) openYarn(picker);
    });

    const scheduleFromField = event => {
        if (entry && isKnit() && event.target.name === "Input.KnitUnderGrams") syncKnitWeights();
        if ((lamePanel.contains(event.target) || event.target.closest("[data-production-knit-fields]") || fieldGroups.some(group => group.contains(event.target))) &&
            !event.target.closest("#production-catalog-popup, [data-production-code-picker]")) schedule(true, event.type === "input");
    };
    form.addEventListener("input", scheduleFromField);
    form.addEventListener("change", scheduleFromField);
    form.addEventListener("submit", event => {
        if (keepingUnfinished) { event.preventDefault(); return; }
        if (!bomMode && entry && !isKnit() && !isVariable()) commitWeftCount();
        syncWeftBudget();
        if (!bomMode && entry && !isKnit() && isVariable()) {
            form.setAttribute("data-zone-save-attempt", "");
            const missing = zoneYarns.firstMissing();
            if (missing) {
                event.preventDefault();
                const feedback = missing.querySelector("[data-zone-picker-error]");
                feedback.textContent = "تعداد نخ‌های متفاوت را مطابق تعداد تعیین‌شده در کل طرح تکمیل کنید.";
                missing.querySelector("[data-zone-add-yarn]:not(:disabled), [data-production-yarn-picker]")?.focus();
                return;
            }
            const error = validateZones();
            if (error) {
                event.preventDefault();
                weftBudget.classList.add("text-danger");
                weftBudget.value = error.issue;
                error.field?.focus();
                return;
            }
        }
        if (entry && planMismatch) {
            event.preventDefault();
            (weft.querySelector("[data-weft-field=Repeat]:not([readonly])") ?? planPicks).focus();
            return;
        }
        if (entry && weftTotalMismatch) {
            event.preventDefault();
            weftBudget.classList.add("text-danger");
            (manualCycle && !weftPicks.validity.valid ? weftPicks : weft.querySelector("[data-weft-field=Repeat]:not([readonly])"))?.focus();
            return;
        }
        if (entry && requireFixedPlanPicks && !planPicks.disabled && !isVariable() && !planPicks.value) {
            event.preventDefault();
            planStatus.classList.add("text-danger");
            planStatus.textContent = planPicks.readOnly ? planField.dataset.catalogPlanMessage : "تعداد پود نقشه را وارد کنید.";
            planStatus.title = planStatus.textContent;
            if (planPicks.readOnly) form.querySelector("[data-production-code-picker]")?.focus();
            else planPicks.focus();
            return;
        }
        if (!entry || qualityBlocked || form.querySelector("[data-layout-editing]")) {
            event.preventDefault();
            if (qualityBlocked && entry) setQualityPanelVisible(true);
            return;
        }
        if (photoDialog && temporaryFlag.value.toLowerCase() === "true" &&
            Number(photoDialog.dataset.savedPhotos) === 0 && !form.querySelector("#production-photos-upload").files.length) {
            event.preventDefault();
            openPhotos?.(true, productCode);
            return;
        }
        for (const picker of form.querySelectorAll("[data-production-yarn-picker]")) {
            if (picker.disabled || !picker.value.trim() &&
                picker.closest('[data-production-knit-fields], [data-zone-yarn-slot="new"]')) continue;
            const selection = picker.parentElement.querySelector("input[type=hidden]");
            if (!selection.value) {
                event.preventDefault();
                picker.setCustomValidity("نخ را از فهرست انتخاب کنید.");
                picker.focus();
                picker.reportValidity();
                return;
            }
        }
        const description = form.elements.namedItem("Input.Description");
        if (description.closest(".layout-field")?.hidden && !description.value.trim()) {
            const product = form.elements.namedItem("Input.ExistingProductId");
            const savedDescription = product.value === initialProductId ? description.defaultValue.trim() : "";
            description.value = savedDescription || form.querySelector("#production-product-name").value;
        }
        if (lowWeftInput) {
            lowWeftInput.value = "";
            if (lowWeftConfirmation && !window.confirm(lowWeftMessages.join("\n") +
                "\n\nاین مقدار مصرف را برای ثبت آنالیز تأیید می‌کنید؟")) {
                event.preventDefault();
                return;
            }
            lowWeftInput.value = lowWeftConfirmation;
        }
        clearTimeout(timer);
        pending?.abort();
        reindex();
    });
    reindex();
    buildZones(initialDesign.repeats);
    setQualityPanelVisible(Boolean(qualityText));
    displayPattern(initialDesign.pattern);
    showZoneUsage(initialDesign.zoneWeftRows);
    if (isVariable() && !bomMode) densityField.value = variableWeftAverageDensity(design);
    syncWeftBudget();
    if (isTemporary()) setTemporary(true, temporaryDesigner.value, temporaryDescription.value);
    if (entry) schedule(false);

})();
