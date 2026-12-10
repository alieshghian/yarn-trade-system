const pricingChoiceSelector = "[data-product-combobox], [data-material-combobox], [data-copy-product-combobox]";
window.addEventListener("pricing-dollar-rate-changed", event => {
    if (typeof event.detail.current === "boolean") document.body.dataset.dollarRateCurrent = event.detail.current;
    for (const table of document.querySelectorAll("[data-analysis-dollar-status]")) {
        table.dataset.dollarUpdatedToday = event.detail.updatedToday;
    }
});
function bindPricingChoices(root) {
    if (root.querySelector(".side-panel form[data-live-search-form] ~ .product-list"))
        void import("./record-search.js?v=keyboard").then(({ mountSidebarSearches }) => mountSidebarSearches(root));
    if (root.querySelector("[data-analysis-workbench]"))
        void import("./pricing-workbench.js?v=module-source-1").then(({ mountPricingWorkbench }) => mountPricingWorkbench(root));
    if (!root.querySelector(pricingChoiceSelector)) return;
    void import("./pricing-choices.js?v=pricing-popup-size").then(({ mountPricingChoices }) => mountPricingChoices(root));
}

void import("./entry-focus.js?v=1").then(({ installEntryFocus }) => installEntryFocus());

// Please see documentation at https://learn.microsoft.com/aspnet/core/client-side/bundling-and-minification
// for details on configuring this project to bundle and minify static web assets.

const selectOnEntrySelector = 'input[type="search"], input[type="number"], input[inputmode="numeric"], input[inputmode="decimal"], input[data-number-format], input[data-select-number]';
const selectOnEntry = target => target instanceof HTMLInputElement &&
    target.matches(selectOnEntrySelector) && !target.matches(':disabled, [readonly], [type="hidden"]');
let pointerEntry;

document.addEventListener("pointerdown", event => {
    const input = event.target;
    pointerEntry = event.isPrimary && event.button === 0 && selectOnEntry(input) &&
        input !== document.activeElement ? input : undefined;
}, true);

document.addEventListener("focusin", event => {
    if (selectOnEntry(event.target) && event.target.value !== "") event.target.select();
}, true);

document.addEventListener("click", event => {
    const input = pointerEntry;
    pointerEntry = undefined;
    // The first mouse click can place a caret after focusin. Later clicks retain normal caret placement.
    if (input === event.target && input === document.activeElement && selectOnEntry(input) && input.value !== "")
        input.select();
}, true);

document.addEventListener("pointercancel", () => { pointerEntry = undefined; }, true);

const parseGroupedInteger = (value) => {
    const raw = String(value || "").replace(/,/g, "").replace(/[^\d.-]/g, "");
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
};

const parseGroupedNumber = (value) => {
    const raw = String(value || "").replace(/,/g, "").replace(/[^\d.-]/g, "");
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
};

const formatGroupedInteger = (value) => {
    return parseGroupedInteger(value).toLocaleString("en-US");
};

const inputDecimalPlaces = (input) => {
    const places = Number.parseInt(input?.dataset.decimalPlaces || "0", 10);
    return Number.isFinite(places) && places > 0 ? places : 0;
};

const roundToInputStep = (value, input) => {
    const decimals = inputDecimalPlaces(input);
    if (decimals > 0) {
        const factor = 10 ** decimals;
        return Math.round(parseGroupedNumber(value) * factor) / factor;
    }

    const step = Number.parseInt(input?.dataset.roundStep || "1", 10);
    const parsed = parseGroupedInteger(value);
    return Number.isFinite(step) && step > 1 ? Math.round(parsed / step) * step : parsed;
};

const moneyFormatters = new Map();
const formatMoneyValue = (value, input) => {
    const decimals = inputDecimalPlaces(input);
    if (!moneyFormatters.has(decimals)) {
        moneyFormatters.set(decimals, new Intl.NumberFormat("en-US", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        }));
    }
    return moneyFormatters.get(decimals).format(Number(value || 0));
};

const formatMoneyWhileTyping = (value, input) => {
    const decimals = inputDecimalPlaces(input);
    if (decimals === 0) {
        return parseGroupedInteger(value).toLocaleString("en-US");
    }

    const raw = String(value || "").replace(/,/g, "").replace(/[^\d.]/g, "");
    const [integerPart = "", fractionPart] = raw.split(".");
    const integerValue = integerPart === "" ? "" : Number(integerPart).toLocaleString("en-US");
    if (raw.includes(".")) {
        return `${integerValue}.${String(fractionPart || "").slice(0, decimals)}`;
    }

    return integerValue;
};

const formatFactoryPercent = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format;
function bindFactoryPriceInputs(root = document) {
    root.querySelectorAll("[data-factory-price-input]").forEach((input) => {
        if (input.dataset.factoryProfitBound) return;

        const row = input.closest(".factory-price-row");
        const badge = input.closest(".factory-price-input-wrap")?.querySelector(".factory-cash-profit-badge");
        const currentProfitLabel = row?.querySelector("[data-factory-current-profit-label]");
        const costBase = parseGroupedInteger(input.dataset.costBase);
        const baseProfit = Number.parseFloat(input.dataset.baseProfit || "0");
        const vatRate = Number.parseFloat(input.dataset.vatRate || "0") / 100;
        if (!badge || costBase <= 0) return;

        input.dataset.factoryProfitBound = "1";
        const formatPercent = (value) => {
            const absolute = Math.abs(value);
            const text = formatFactoryPercent(absolute);
            return `\u200E${value < 0 ? "-" : ""}${text}٪\u200E`;
        };

        const updateFactoryProfit = () => {
            const inputPriceWithVat = parseGroupedInteger(input.value);
            const factoryPrice = Math.round(Math.max(0, inputPriceWithVat) / (1 + vatRate) / 100) * 100;
            const difference = factoryPrice - costBase;
            const signedPercent = difference / costBase * 100;

            badge.classList.remove("is-up", "is-down", "is-even");
            if (!Number.isFinite(signedPercent)) {
                badge.textContent = "";
                if (currentProfitLabel) currentProfitLabel.textContent = "فعلی -";
                return;
            }

            badge.textContent = `(${formatPercent(signedPercent)})`;
            const profitDifference = signedPercent - baseProfit;
            if (Math.abs(profitDifference) < 0.0001) {
                badge.classList.add("is-even");
                currentProfitLabel?.classList.remove("is-up", "is-down");
                currentProfitLabel?.classList.add("is-even");
            } else if (profitDifference > 0) {
                badge.classList.add("is-up");
                currentProfitLabel?.classList.remove("is-down", "is-even");
                currentProfitLabel?.classList.add("is-up");
            } else {
                badge.classList.add("is-down");
                currentProfitLabel?.classList.remove("is-up", "is-even");
                currentProfitLabel?.classList.add("is-down");
            }

            if (currentProfitLabel) currentProfitLabel.textContent = `فعلی ${formatPercent(signedPercent)}`;
        };

        input.addEventListener("input", updateFactoryProfit);
        input.addEventListener("blur", updateFactoryProfit);
        updateFactoryProfit();
    });
}

(() => {
    const embeddedParam = "embedded";
    const moduleEditorPages = new Set(["/fabriccatalog", "/productionanalysis", "/servicecatalog", "/temporaryprice"]);

    const withEmbeddedParam = (href) => {
        const url = new URL(href, window.location.origin);
        if (url.origin !== window.location.origin) {
            return href;
        }

        url.searchParams.set(embeddedParam, "1");
        return `${url.pathname}${url.search}${url.hash}`;
    };

    const shouldUseNormalNavigation = (href) => {
        let url;
        try {
            url = new URL(href, window.location.origin);
        } catch {
            return true;
        }

        if (url.origin !== window.location.origin) {
            return true;
        }

        return ["/Logout", "/Login"].some((path) =>
            url.pathname.toLowerCase() === path.toLowerCase());
    };

    const bindWorkspaceLinks = open => {
        document.addEventListener("click", event => {
            const link = event.target.closest?.("a[data-open-workspace-tab][href]");
            if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.shiftKey ||
                event.altKey || event.metaKey || shouldUseNormalNavigation(link.href)) return;
            event.preventDefault();
            open(link.href, link.dataset.openWorkspaceTab);
        });
    };

    const scrollAreas = ["[data-app-main-panel]", "[data-pricing-frame]", ".record-workbench-editor",
        ".base-grid-table-wrap", ".table-responsive", ".customer-panel-table-wrap"];

    const captureScroll = (doc) => {
        const positions = [];
        const add = (element, selector, index) => {
            if (element && (element.scrollLeft || element.scrollTop)) {
                positions.push({ selector, index, x: element.scrollLeft, y: element.scrollTop });
            }
        };
        add(doc.scrollingElement, null, 0);
        for (const selector of scrollAreas) {
            doc.querySelectorAll(selector).forEach((element, index) => add(element, selector, index));
        }
        return positions;
    };

    const restoreScroll = (doc, positions, isVisible = () => true) => {
        if (!positions?.length) return;
        const pending = [...positions];
        const view = doc.defaultView;
        const stop = new AbortController();
        const deadline = view.performance.now() + 2000;
        for (const event of ["pointerdown", "wheel", "keydown", "touchstart"]) {
            doc.addEventListener(event, () => stop.abort(), { signal: stop.signal, passive: true, capture: true });
        }
        const apply = () => {
            if (stop.signal.aborted || !isVisible()) {
                stop.abort();
                return;
            }
            for (let index = pending.length - 1; index >= 0; index--) {
                const { selector, index: match, x, y } = pending[index];
                const element = selector ? doc.querySelectorAll(selector)[match] : doc.scrollingElement;
                if (!element?.getClientRects().length) continue;
                element.scrollTo({ left: x, top: y, behavior: "instant" });
                if (Math.abs(element.scrollLeft - x) < 1 && Math.abs(element.scrollTop - y) < 1) {
                    pending.splice(index, 1);
                }
            }
            if (pending.length && view.performance.now() < deadline) view.requestAnimationFrame(apply);
            else stop.abort();
        };
        view.requestAnimationFrame(() => view.requestAnimationFrame(apply));
    };

    const refreshKey = `pricing-refresh:${window.location.pathname}${window.location.search}${window.location.hash}`;
    const readRefreshState = () => {
        try {
            if (performance.getEntriesByType("navigation")[0]?.type === "reload") {
                return JSON.parse(window.sessionStorage.getItem(refreshKey) || "null");
            }
        } catch {
            // Start with the normal page when browser storage is unavailable.
        }
        return null;
    };

    const saveRefreshState = (state) => {
        try {
            window.sessionStorage.setItem(refreshKey, JSON.stringify(state));
        } catch {
            // Keep the current workspace usable if the browser cannot save it.
        }
    };

    let nextSidePanelId = 0;
    const bindCollapsibleSidePanels = (root = document) => {
        const panels = root.querySelectorAll(".crud-layout > .side-panel, .workspace > .side-panel");
        panels.forEach((panel) => {
            if (panel.dataset.panelControlsBound) return;
            panel.dataset.panelControlsBound = "1";
            const container = panel.parentElement;
            panel.id ||= "right-side-panel-" + ++nextSidePanelId;
            const toolbar = document.createElement("div");
            toolbar.className = "side-panel-toolbar no-print";
            panel.prepend(toolbar);
            const shortcuts = document.createElement("div");
            shortcuts.className = "side-panel-shortcuts no-print";
            shortcuts.setAttribute("role", "group");
            shortcuts.setAttribute("aria-label", "دسترسی سریع به پنل سمت راست");
            panel.after(shortcuts);

            const button = (name, path) => {
                const control = document.createElement("button");
                control.type = "button";
                control.className = "side-panel-control";
                control.title = name;
                control.setAttribute("aria-label", name);
                control.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + path + '"/></svg>';
                return control;
            };
            const closeIcon = "M7 6l5 6-5 6m6-12 5 6-5 6";
            const openIcon = "M17 6l-5 6 5 6m-6-12-5 6 5 6";
            const toggle = button("جمع کردن پنل سمت راست", closeIcon);
            toggle.classList.add("side-panel-toggle");
            toggle.setAttribute("aria-controls", panel.id);

            const layoutUser = container.dataset.analysisLayoutUser;
            const collapsedKey = layoutUser === undefined ? null : "pricing.analysis.sidebar-collapsed." + layoutUser;
            function setCollapsed(collapsed, persist = true) {
                if (persist && collapsedKey) {
                    try { localStorage.setItem(collapsedKey, String(collapsed)); } catch { /* Keep the session state. */ }
                }
                const hadFocus = document.activeElement === toggle;
                container.classList.toggle("side-panel-collapsed", collapsed);
                shortcuts.hidden = !collapsed;
                (collapsed ? shortcuts : toolbar).prepend(toggle);
                const title = collapsed ? "نمایش پنل سمت راست" : "جمع کردن پنل سمت راست";
                toggle.title = title;
                toggle.setAttribute("aria-label", title);
                toggle.setAttribute("aria-expanded", String(!collapsed));
                toggle.querySelector("path").setAttribute("d", collapsed ? openIcon : closeIcon);
                if (hadFocus) toggle.focus({ preventScroll: true });
            }

            toggle.addEventListener("click", () => setCollapsed(!container.classList.contains("side-panel-collapsed")));

            if (panel.querySelector('input[type="search"]')) {
                const search = button("جست‌وجو در پنل", "M21 21l-4.4-4.4M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z");
                search.addEventListener("click", () => {
                    setCollapsed(false);
                    panel.querySelector('input[type="search"]')?.focus();
                });
                shortcuts.append(search);
            }
            const create = panel.querySelector('[data-start-new-record="true"]:not(:disabled, [aria-disabled="true"])');
            if (create) {
                const add = button(create.textContent.trim(), "M12 4v16m-8-8h16");
                add.addEventListener("click", () => {
                    setCollapsed(false);
                    create.click();
                });
                shortcuts.append(add);
            }
            let savedCollapsed = false;
            if (collapsedKey) {
                try { savedCollapsed = localStorage.getItem(collapsedKey) === "true"; } catch { /* Start open. */ }
            }
            setCollapsed(savedCollapsed, false);
        });
    };

    if (document.body.classList.contains("app-embedded")) {
        let embeddedNavigationVersion = 0;
        let activeLiveSearchController = null;
        let embeddedHasUnsavedChanges = false;

        const postToTabHost = (message) => {
            if (window.parent !== window) {
                window.parent.postMessage(message, window.location.origin);
            }
        };

        const setEmbeddedDirty = (isDirty) => {
            if (embeddedHasUnsavedChanges === isDirty) {
                return;
            }

            embeddedHasUnsavedChanges = isDirty;
            postToTabHost({ type: "app-tab-dirty", isDirty });
        };

        const notifyDataChanged = (committed = true) => {
            setEmbeddedDirty(false);
            postToTabHost({ type: "app-data-changed", committed });
        };

        const bindEmbeddedDirtyTracking = (root = document) => {
            root.querySelectorAll("form").forEach((form) => {
                const method = (form.getAttribute("method") || "get").toLowerCase();
                if (method !== "post" || form.dataset.dirtyTrackingBound) {
                    return;
                }

                form.dataset.dirtyTrackingBound = "1";
                form.addEventListener("input", () => setEmbeddedDirty(true));
                form.addEventListener("change", () => setEmbeddedDirty(true));
            });
        };

        const ensureEmbeddedForm = (form) => {
            if (!form.querySelector(`input[name='${embeddedParam}']`)) {
                const input = document.createElement("input");
                input.type = "hidden";
                input.name = embeddedParam;
                input.value = "1";
                form.appendChild(input);
            }

            const action = form.getAttribute("action") || window.location.href;
            try {
                form.setAttribute("action", withEmbeddedParam(new URL(action, window.location.href).href));
            } catch {
                return;
            }
        };

        const getFormFocusState = (form, url) => {
            const focused = document.activeElement;
            if (!(focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement || focused instanceof HTMLSelectElement) ||
                !form.contains(focused) ||
                !focused.name) {
                return null;
            }

            return {
                name: focused.name,
                value: focused.value,
                expectedValue: url.searchParams.get(focused.name) ?? focused.value,
                cursor: typeof focused.selectionStart === "number" ? focused.selectionStart : null,
                scrollX: window.scrollX,
                scrollY: window.scrollY,
                live: !!focused.closest("[data-live-search-form]")
            };
        };

        const bindEmbeddedForms = (root = document) => {
            root.querySelectorAll("form").forEach((form) => {
                ensureEmbeddedForm(form);
                if (form.dataset.embeddedFormBound) {
                    return;
                }

                form.dataset.embeddedFormBound = "1";
                form.addEventListener("submit", (event) => {
                    if (event.defaultPrevented) {
                        return;
                    }
                    ensureEmbeddedForm(form);
                    const method = (form.getAttribute("method") || "get").toLowerCase();
                    if (method !== "get" && method !== "post") {
                        return;
                    }

                    if (method === "get" && form.hasAttribute("data-no-ajax-get")) {
                        return;
                    }

                    if (method === "post" && !isAjaxSafePostForm(form)) {
                        notifyDataChanged(false);
                        return;
                    }

                    event.preventDefault();
                    if (method === "get") {
                        const action = form.getAttribute("action") || window.location.href;
                        const url = new URL(action, window.location.href);
                        new FormData(form).forEach((value, key) => {
                            url.searchParams.set(key, value);
                        });
                        navigateEmbedded(url.href, false, getFormFocusState(form, url));
                        return;
                    }

                    const submitter = event.submitter;
                    window.setTimeout(() => submitEmbeddedForm(form, submitter), 0);
                });
            });
        };

        const isAjaxSafePostForm = (form) => {
            if (form.target === "_blank" ||
                form.dataset.noAjaxPost ||
                form.dataset.ajaxDeleteComponent !== undefined ||
                form.dataset.ajaxAddComponent !== undefined ||
                form.classList.contains("danger-zone") ||
                form.id?.startsWith("delete-")) {
                return false;
            }

            const action = form.getAttribute("action") || window.location.href;
            if (/handler=(delete|deletediscount|download)/i.test(action)) {
                return false;
            }

            return !form.querySelector("button[type='submit'].btn-danger, button[type='submit'].btn-outline-danger");
        };

        const setFormBusy = (form, isBusy) => {
            form.classList.toggle("is-ajax-saving", isBusy);
            form.querySelectorAll("button[type='submit'], input[type='submit']").forEach((button) => {
                if (isBusy) {
                    button.dataset.ajaxWasDisabled = button.disabled ? "1" : "0";
                    button.disabled = true;
                } else if (button.dataset.ajaxWasDisabled === "0") {
                    button.disabled = false;
                    delete button.dataset.ajaxWasDisabled;
                }
            });
        };

        const buildFormData = (form, submitter) => {
            let data;
            try {
                data = submitter ? new FormData(form, submitter) : new FormData(form);
            } catch {
                data = new FormData(form);
                if (submitter?.name) {
                    data.append(submitter.name, submitter.value || "");
                }
            }

            data.set(embeddedParam, "1");
            return data;
        };

        const submitEmbeddedForm = async (form, submitter) => {
            ensureEmbeddedForm(form);
            const action = form.getAttribute("action") || window.location.href;
            const url = new URL(action, window.location.href);
            url.searchParams.set(embeddedParam, "1");
            const path = url.pathname.toLowerCase();
            if (moduleEditorPages.has(path) || path === "/materials" && url.searchParams.get("PriceList") !== "true") {
                // The document loads versioned CSS and module bootstraps together.
                // HTML inserted into the current shell cannot execute those modules.
                window.location.href = url.href;
                return;
            }
            const shell = document.querySelector(".app-shell");
            form.querySelector(":scope > [data-post-feedback]")?.remove();
            setFormBusy(form, true);
            shell?.classList.add("is-pjax-loading");

            try {
                const response = await fetch(url.href, {
                    method: "POST",
                    body: buildFormData(form, submitter),
                    headers: { "X-Requested-With": "XMLHttpRequest" },
                    cache: "no-store",
                    redirect: "follow"
                });

                const contentType = response.headers.get("content-type") || "";
                if (!response.ok || !contentType.includes("text/html")) {
                    throw new Error("save failed");
                }

                replaceEmbeddedContent(await response.text(), response.url || url.href, true);
                notifyDataChanged();
            } catch {
                notifyDataChanged(false);
                const feedback = document.createElement("p");
                feedback.dataset.postFeedback = "";
                feedback.className = "text-danger";
                feedback.setAttribute("role", "alert");
                feedback.textContent = "نتیجهٔ ثبت مشخص نیست. پیش از ثبت دوباره، وضعیت رکورد را بررسی کنید.";
                form.prepend(feedback);
            } finally {
                setFormBusy(form, false);
                shell?.classList.remove("is-pjax-loading");
            }
        };

        const executeInlineScripts = (doc) => {
            doc.querySelectorAll("script:not([src])").forEach((oldScript) => {
                const script = document.createElement("script");
                script.text = oldScript.textContent || "";
                document.body.appendChild(script);
                script.remove();
            });
        };

        const bindLiveSearchForms = (root = document) => {
            root.querySelectorAll("[data-live-search-form]").forEach((form) => {
                if (form.dataset.liveSearchBound) {
                    return;
                }

                form.dataset.liveSearchBound = "1";
                const input = form.querySelector("[data-live-search-input]");
                const initialValue = input?.value || "";
                let submitTimer = null;
                const submit = (force = false) => {
                    if (!force && input?.value === initialValue) {
                        return;
                    }

                    form.requestSubmit();
                };

                input?.addEventListener("input", () => {
                    window.clearTimeout(submitTimer);
                    submitTimer = window.setTimeout(submit, 550);
                });

                input?.addEventListener("keydown", (event) => {
                    if (event.key === "Enter") {
                        event.preventDefault();
                        window.clearTimeout(submitTimer);
                        submit(true);
                    }
                });

                form.querySelectorAll("[data-live-search-submit-on-change]").forEach((control) => {
                    control.addEventListener("change", () => {
                        window.clearTimeout(submitTimer);
                        submit(true);
                    });
                });
            });
        };

        const bindMoneyInputs = (root = document) => {
            root.querySelectorAll("[data-number-format='money']").forEach((input) => {
                if (input.dataset.moneyBound) {
                    return;
                }

                input.dataset.moneyBound = "1";
                const format = (roundToStep = false) => {
                    if (!roundToStep) {
                        input.value = formatMoneyWhileTyping(input.value, input);
                        return;
                    }

                    const value = roundToInputStep(input.value, input);
                    input.value = formatMoneyValue(value, input);
                };

                input.addEventListener("input", () => {
                    const caretWasAtEnd = input.selectionStart === input.value.length;
                    format();
                    if (caretWasAtEnd) {
                        input.setSelectionRange(input.value.length, input.value.length);
                    }
                });

                input.addEventListener("blur", () => format(true));
                format(true);
            });
        };

        const initializeEmbeddedContent = (root = document) => {
            bindEmbeddedLinks(root);
            bindEmbeddedForms(root);
            bindEmbeddedDirtyTracking(root);
            bindLiveSearchForms(root);
            bindMoneyInputs(root);
            bindFactoryPriceInputs(root);
            bindPricingChoices(root);
            bindCollapsibleSidePanels(root);
        };

        const restoreFocusState = (focusState) => {
            if (!focusState?.name) {
                return;
            }

            const control = document.querySelector(`[name="${CSS.escape(focusState.name)}"]`);
            if (!control) {
                return;
            }

            control.focus({ preventScroll: true });
            if (typeof control.setSelectionRange === "function" && focusState.cursor !== null) {
                const cursor = Math.min(focusState.cursor, control.value.length);
                control.setSelectionRange(cursor, cursor);
            }
            window.setTimeout(() => {
                window.scrollTo(Number(focusState.scrollX || 0), Number(focusState.scrollY || 0));
            }, 0);
        };

        const replaceEmbeddedContent = (html, url, replaceHistory = false, focusState = null) => {
            const doc = new DOMParser().parseFromString(html, "text/html");
            const nextShell = doc.querySelector(".app-shell");
            const currentShell = document.querySelector(".app-shell");
            if (!nextShell || !currentShell) {
                window.location.href = withEmbeddedParam(url);
                return;
            }

            currentShell.classList.remove("is-pjax-loading");
            currentShell.innerHTML = nextShell.innerHTML;
            document.title = doc.title || document.title;
            if (replaceHistory) {
                window.history.replaceState({ embedded: true }, "", url);
            } else {
                window.history.pushState({ embedded: true }, "", url);
            }

            initializeEmbeddedContent(currentShell);
            executeInlineScripts(doc);
            if (focusState) {
                restoreFocusState(focusState);
            } else {
                window.scrollTo(0, 0);
            }

            setEmbeddedDirty(false);
            postToTabHost({ type: "app-tab-content-current" });
        };

        const navigateEmbedded = async (href, replaceHistory = false, focusState = null) => {
            if (shouldUseNormalNavigation(href)) {
                window.parent.location.href = href;
                return;
            }

            const url = new URL(href, window.location.href);
            if (url.origin !== window.location.origin) {
                window.location.href = href;
                return;
            }

            url.searchParams.set(embeddedParam, "1");
            const shell = document.querySelector(".app-shell");
            const navigationVersion = ++embeddedNavigationVersion;
            const isLiveSearch = focusState?.live === true;
            if (isLiveSearch) {
                activeLiveSearchController?.abort();
                activeLiveSearchController = new AbortController();
            }

            const controller = isLiveSearch ? activeLiveSearchController : null;
            shell?.classList.add("is-pjax-loading");
            try {
                const response = await fetch(url.href, {
                    headers: { "X-Requested-With": "XMLHttpRequest" },
                    cache: "no-store",
                    signal: controller?.signal
                });
                if (!response.ok) {
                    throw new Error("navigation failed");
                }

                if (navigationVersion !== embeddedNavigationVersion ||
                    (isLiveSearch && activeLiveSearchController !== controller)) {
                    return;
                }

                const html = await response.text();
                if (navigationVersion !== embeddedNavigationVersion ||
                    (isLiveSearch && activeLiveSearchController !== controller)) {
                    return;
                }

                replaceEmbeddedContent(html, url.href, replaceHistory, focusState);
            } catch (error) {
                if (error?.name === "AbortError") {
                    return;
                }

                window.location.href = url.href;
            } finally {
                if (navigationVersion === embeddedNavigationVersion) {
                    shell?.classList.remove("is-pjax-loading");
                }
                if (activeLiveSearchController === controller) {
                    activeLiveSearchController = null;
                }
            }
        };

        const bindEmbeddedLinks = (root = document) => root.querySelectorAll("a[href]").forEach((link) => {
            const href = link.getAttribute("href") || "";
            if (!href || href.startsWith("#") || link.target === "_blank" || link.hasAttribute("download")) {
                return;
            }
            if (window.parent !== window && link.hasAttribute("data-open-workspace-tab")) return;

            if (shouldUseNormalNavigation(link.href)) {
                link.addEventListener("click", (event) => {
                    event.preventDefault();
                    window.parent.location.href = link.href;
                });
                return;
            }

            try {
                link.setAttribute("href", withEmbeddedParam(link.href));
            } catch {
                return;
            }

            if (link.dataset.embeddedLinkBound) {
                return;
            }

            link.dataset.embeddedLinkBound = "1";
            link.addEventListener("click", (event) => {
                if (link.dataset.bsToggle || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) {
                    return;
                }

                event.preventDefault();
                navigateEmbedded(link.href);
            });
        });

        if (window.parent !== window) bindWorkspaceLinks((href, title) =>
            postToTabHost({ type: "app-tab-open-link", href, title }));
        document.addEventListener("pricing:search-results", event => bindEmbeddedLinks(event.target));
        bindEmbeddedLinks(document);
        bindEmbeddedForms(document);
        bindEmbeddedDirtyTracking(document);
        bindCollapsibleSidePanels(document);
        postToTabHost({ type: "app-tab-content-current" });
        if (window.parent === window) {
            restoreScroll(document, readRefreshState()?.scroll);
            window.addEventListener("pagehide", () => saveRefreshState({ scroll: captureScroll(document) }));
        }
        window.addEventListener("popstate", () => {
            navigateEmbedded(window.location.href, true);
        });

        return;
    }

    const tabList = document.querySelector("[data-app-tab-list]");
    const mainPanel = document.querySelector("[data-app-main-panel]");
    const frameStack = document.querySelector("[data-app-tab-frame-stack]");
    if (!tabList || !mainPanel || !frameStack) {
        return;
    }

    const tabs = new Map();
    let activeKey = "";
    const savedWorkspace = readRefreshState();
    let restoringWorkspace = true;

    const cleanKey = (href) => {
        const url = new URL(href, window.location.origin);
        url.searchParams.delete(embeddedParam);
        return `${url.pathname}${url.search}${url.hash}`;
    };

    const createTabFrame = (href, title) => {
        const frame = document.createElement("iframe");
        frame.className = "app-tab-frame";
        frame.loading = "eager";
        frame.src = withEmbeddedParam(href);
        frame.title = title || "صفحه";
        frame.addEventListener("load", () => {
            const tab = tabs.get(activeKey);
            if (tab?.frame === frame) {
                restoreTabScroll(tab);
                requestTabEntryFocus(tab);
            }
        });
        frameStack.appendChild(frame);
        return frame;
    };

    window.addEventListener("pricing:stage-analysis-navigation", event => {
        const tab = findTabBySource(event.detail?.source);
        if (!tab?.frame || tab !== tabs.get(activeKey)) return;
        const url = new URL(event.detail.url, location.href);
        if (url.origin !== location.origin || url.pathname !== "/ProductionAnalysis") return;
        const entering = url.searchParams.get("entry")?.toLowerCase() === "true";
        event.preventDefault();
        if (tab.cancelStage) return;

        const previous = tab.frame;
        const staged = createTabFrame(url.href, tab.title);
        staged.classList.add("is-staged-analysis");
        staged.inert = true;
        previous.inert = true;
        let timer;
        const stop = () => {
            clearInterval(timer);
            tab.cancelStage = undefined;
            previous.inert = false;
        };
        tab.cancelStage = () => { stop(); staged.remove(); };

        const deadline = performance.now() + 12000;
        timer = setInterval(() => {
            const nextDocument = staged.contentDocument;
            const form = nextDocument?.querySelector(entering
                ? '#production-estimate[data-production-entry-ready="true"]'
                : '#production-estimate[data-record-mode="browse"][data-production-ready="true"][data-production-grid-ready="true"]');
            if (!form) {
                if (performance.now() < deadline) return;
                tab.cancelStage();
                const status = previous.contentDocument?.querySelector("#production-layout-status");
                if (status) status.textContent = "صفحهٔ آنالیز آماده نشد. دوباره تلاش کنید.";
                return;
            }

            stop();
            const active = tab === tabs.get(activeKey);
            const animate = active && !matchMedia("(prefers-reduced-motion: reduce)").matches;
            if (animate) {
                previous.classList.add("is-previous-analysis");
                previous.inert = true;
                staged.classList.add("is-revealing-analysis");
                const disposePrevious = () => {
                    previous.remove();
                    staged.classList.remove("is-revealing-analysis");
                };
                staged.addEventListener("animationend", disposePrevious, { once: true });
                setTimeout(disposePrevious, 400);
            } else previous.remove();

            previous.classList.remove("is-active");
            staged.classList.remove("is-staged-analysis");
            staged.classList.toggle("is-active", active);
            staged.inert = false;
            tab.frame = staged;
            tab.stale = tab.dirty = false;
            syncTabStatus(tab);
            if (active) {
                if (entering) form.dispatchEvent(new Event("pricing:analysis-entry-visible"));
                else form.focus({ preventScroll: true });
            }
            if (!restoringWorkspace) saveWorkspace();
        }, 30);
    });

    const syncTabStatus = (tabInfo) => {
        tabInfo.button.classList.toggle("is-stale", !!tabInfo.stale);
        tabInfo.button.classList.toggle("is-dirty", !!tabInfo.dirty);
        tabInfo.button.title = tabInfo.stale
            ? (tabInfo.dirty
                ? "اطلاعات جدید موجود است؛ ابتدا تغییرات این تب را ذخیره کنید."
                : "اطلاعات این تب هنگام ورود به‌روزرسانی می‌شود.")
            : "";
    };

    const refreshTabIfNeeded = (tabInfo) => {
        if (!tabInfo?.stale || tabInfo.dirty) {
            return;
        }

        if (tabInfo.frame) {
            tabInfo.frame.contentWindow?.location.reload();
        } else {
            tabInfo.frame = createTabFrame(tabInfo.href, tabInfo.title);
        }

        tabInfo.stale = false;
        syncTabStatus(tabInfo);
    };

    const findTabBySource = (source) => {
        for (const tabInfo of tabs.values()) {
            if (tabInfo.frame?.contentWindow === source) {
                return tabInfo;
            }
        }

        return null;
    };

    const markOtherTabsStale = (sourceTab, committed, dollarOnly = false) => {
        tabs.forEach((tabInfo) => {
            if (tabInfo === sourceTab) {
                return;
            }
            if (dollarOnly && getTabDocument(tabInfo)?.querySelector("#temporary-price-form")) return;

            tabInfo.stale = true;
            syncTabStatus(tabInfo);
            if (committed && tabInfo.frame && new URL(tabInfo.href, location.origin).pathname.toLowerCase() === "/analyses")
                refreshTabIfNeeded(tabInfo);
        });
    };

    const dollarBanner = document.querySelector("[data-dollar-banner]");
    const bannerRate = dollarBanner?.querySelector("[name=DollarRate]");
    const bannerSave = dollarBanner?.querySelector("[data-f3-save]");
    const bannerError = dollarBanner?.querySelector("[data-dollar-error]");
    const numberFormat = new Intl.NumberFormat("en-US");
    let statusRequest;

    bannerRate?.addEventListener("input", () => {
        const normalized = bannerRate.value.replace(/[۰-۹٠-٩]/g, digit => String(digit.charCodeAt(0) & 15));
        if (normalized === bannerRate.value) return;
        const caret = bannerRate.selectionStart;
        bannerRate.value = normalized;
        bannerRate.setSelectionRange(caret, caret);
    });

    function showDollarStatus(status, replaceInput) {
        const current = status.dollarRate > 0 && !status.isDollarOutdated;
        dollarBanner.classList.toggle("freshness-alert--current", current);
        dollarBanner.querySelector("[data-dollar-status]").textContent = current ? "نرخ دلار به‌روز است" :
            status.dollarRate > 0 ? "نرخ دلار به‌روز نیست" : "نرخ دلار ثبت نشده";
        dollarBanner.querySelector("[data-dollar-other-status]").textContent = [
            status.outdatedGoodsCount ? numberFormat.format(status.outdatedGoodsCount) + " کالا به‌روز نیست" : "",
            status.outdatedServicesCount ? numberFormat.format(status.outdatedServicesCount) + " خدمت به‌روز نیست" : ""
        ].filter(Boolean).join("، ");
        if (replaceInput || document.activeElement !== bannerRate) bannerRate.value = numberFormat.format(status.dollarRate);

        const updatedToday = String(status.isDollarUpdatedToday === true);
        if (Number(dollarBanner.dataset.effectiveDollarRate) === status.effectiveDollarRate &&
            dollarBanner.dataset.dollarUpdatedToday === updatedToday &&
            document.body.dataset.dollarRateCurrent === String(current)) return;
        dollarBanner.dataset.effectiveDollarRate = status.effectiveDollarRate;
        dollarBanner.dataset.dollarUpdatedToday = updatedToday;
        for (const target of [window, ...Array.from(frameStack.querySelectorAll("iframe"), frame => frame.contentWindow)]) {
            target?.dispatchEvent(new CustomEvent("pricing-dollar-rate-changed", {
                detail: { rate: status.effectiveDollarRate, updatedToday, current }
            }));
        }
    }

    async function refreshDollarStatus() {
        if (!dollarBanner || bannerSave?.disabled) return;
        statusRequest?.abort();
        const request = new AbortController();
        statusRequest = request;
        try {
            const response = await fetch(dollarBanner.dataset.dollarStatusUrl, { signal: request.signal, cache: "no-store" });
            if (response.ok && response.headers.get("content-type")?.includes("application/json")) {
                const status = await response.json();
                if (!request.signal.aborted) showDollarStatus(status, false);
            }
        } catch {
            // The currently displayed rate remains available if a background refresh fails.
        }
    }

    dollarBanner?.addEventListener("submit", async event => {
        event.preventDefault();
        if (!bannerSave || bannerSave.disabled) return;
        statusRequest?.abort();
        const data = new FormData(dollarBanner);
        bannerSave.disabled = true;
        bannerRate.readOnly = true;
        bannerError.hidden = true;
        try {
            const response = await fetch(dollarBanner.action, { method: "POST", body: data });
            if (!response.headers.get("content-type")?.includes("application/json")) throw new Error();
            const result = await response.json();
            if (!response.ok) {
                bannerError.textContent = result.message;
                bannerError.hidden = false;
                return;
            }
            showDollarStatus(result, true);
            markOtherTabsStale(null, true, true);
        } catch {
            bannerError.textContent = "نتیجهٔ ثبت مشخص نیست. وضعیت نرخ دلار را بررسی کنید.";
            bannerError.hidden = false;
        } finally {
            bannerSave.disabled = false;
            bannerRate.readOnly = false;
            // The shared money handler normalizes the form value after submit.
            if (!bannerError.hidden) bannerRate.focus();
        }
    });

    const makeTabButton = ({ key, title, closeable }) => {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.className = "app-tab";
        tab.dataset.appTabKey = key;
        tab.innerHTML = `<span class="app-tab__title"></span>`;
        tab.querySelector(".app-tab__title").textContent = title || "صفحه";

        if (closeable) {
            const close = document.createElement("span");
            close.className = "app-tab__close";
            close.setAttribute("role", "button");
            close.setAttribute("aria-label", "بستن تب");
            close.textContent = "×";
            tab.appendChild(close);
        }

        tab.addEventListener("click", (event) => {
            if (event.target.closest(".app-tab__close")) {
                closeTab(key);
                return;
            }

            activateTab(key);
        });

        return tab;
    };

    const getTabDocument = (tab) => tab.frame ? tab.frame.contentDocument : document;

    const requestTabEntryFocus = (tab) => {
        const doc = getTabDocument(tab);
        if (doc?.URL !== "about:blank") doc?.dispatchEvent(new Event("entry-focus:restore"));
    };

    const captureTabScroll = (tab) => {
        const doc = getTabDocument(tab);
        if (doc && !tab.pendingScroll && doc.URL !== "about:blank") tab.scroll = captureScroll(doc);
    };

    const restoreTabScroll = (tab) => {
        const doc = getTabDocument(tab);
        if (!tab.pendingScroll || !doc || doc.readyState !== "complete" || cleanKey(doc.URL) !== tab.restoreHref) return;
        tab.pendingScroll = false;
        restoreScroll(doc, tab.scroll, () => tabs.get(activeKey) === tab);
    };

    const activateTab = (key) => {
        if (!tabs.has(key)) {
            return;
        }

        if (activeKey !== key && tabs.has(activeKey)) captureTabScroll(tabs.get(activeKey));
        activeKey = key;
        const activeTab = tabs.get(key);
        if (activeTab.unloaded) {
            activeTab.frame = createTabFrame(activeTab.href, activeTab.title);
            activeTab.unloaded = false;
            activeTab.stale = false;
            syncTabStatus(activeTab);
        } else {
            refreshTabIfNeeded(activeTab);
        }
        tabs.forEach((tabInfo, tabKey) => {
            const isActive = tabKey === key;
            tabInfo.button.classList.toggle("is-active", isActive);
            if (tabInfo.frame) {
                tabInfo.frame.classList.toggle("is-active", isActive);
            }
        });

        mainPanel.classList.toggle("is-hidden", !!activeTab?.frame);
        restoreTabScroll(activeTab);
        requestTabEntryFocus(activeTab);
        if (!restoringWorkspace) saveWorkspace();
    };

    const closeTab = (key) => {
        const tabInfo = tabs.get(key);
        if (!tabInfo || key === "__dashboard__") {
            return;
        }

        const keys = [...tabs.keys()];
        const index = keys.indexOf(key);
        tabInfo.cancelStage?.();
        tabInfo.button.remove();
        tabInfo.frame?.remove();
        if (key === "__main__") {
            mainPanel.classList.add("is-hidden");
        }
        tabs.delete(key);

        if (activeKey === key) {
            const fallback = keys[index - 1] || keys[index + 1] || "__dashboard__";
            activateTab(tabs.has(fallback) ? fallback : "__dashboard__");
        } else if (!restoringWorkspace) {
            saveWorkspace();
        }
    };

    const addFrameTab = (key, href, title) => {
        const button = makeTabButton({ key, title, closeable: true });
        tabList.appendChild(button);
        tabs.set(key, { button, frame: null, unloaded: true, href, title: title || "صفحه", stale: false, dirty: false });
    };

    const openTab = (href, title) => {
        const url = new URL(href, window.location.origin);
        if (url.pathname.toLowerCase() === "/home" && tabs.has("__dashboard__")) {
            activateTab("__dashboard__");
            return;
        }

        const key = cleanKey(href);
        if (tabs.has(key)) {
            activateTab(key);
            return;
        }

        addFrameTab(key, key, title);
        activateTab(key);
    };

    const currentUrl = new URL(window.location.href);
    const isDashboard = currentUrl.pathname.toLowerCase() === "/home";
    const initialTitle = mainPanel.dataset.appTabTitle || document.title.replace(/\s+-\s+.*$/, "") || "داشبورد";

    const initialKey = isDashboard ? "__dashboard__" : "__main__";
    if (isDashboard) {
        const dashboardButton = makeTabButton({ key: "__dashboard__", title: "داشبورد", closeable: false });
        tabList.appendChild(dashboardButton);
        tabs.set("__dashboard__", { button: dashboardButton, frame: null, href: "/Home", title: "داشبورد", stale: false, dirty: false });
    } else {
        const dashboardButton = makeTabButton({ key: "__dashboard__", title: "داشبورد", closeable: false });
        tabList.appendChild(dashboardButton);
        tabs.set("__dashboard__", { button: dashboardButton, frame: null, unloaded: true, href: "/Home", title: "داشبورد", stale: false, dirty: false });

        const currentButton = makeTabButton({ key: "__main__", title: initialTitle, closeable: true });
        tabList.appendChild(currentButton);
        tabs.set("__main__", { button: currentButton, frame: null, href: cleanKey(currentUrl.href), title: initialTitle, stale: false, dirty: false });
    }

    if (savedWorkspace?.url === cleanKey(currentUrl.href) && Array.isArray(savedWorkspace.tabs)) {
        if (!savedWorkspace.tabs.some(tab => tab.key === "__main__")) closeTab("__main__");
        for (const saved of savedWorkspace.tabs) {
            if (typeof saved.key !== "string" || typeof saved.href !== "string" || shouldUseNormalNavigation(saved.href)) continue;
            if (!tabs.has(saved.key)) addFrameTab(saved.key, saved.href, saved.title);
            const tab = tabs.get(saved.key);
            // Dashboard can also navigate within its iframe.
            if ((tab.unloaded || tab.frame) && tab.href !== saved.href) {
                tab.href = saved.href;
                if (tab.frame) tab.frame.src = withEmbeddedParam(saved.href);
            }
            tab.scroll = saved.scroll;
            tab.pendingScroll = !!saved.scroll?.length;
            tab.restoreHref = saved.href;
        }
    }
    activateTab(tabs.has(savedWorkspace?.activeKey) ? savedWorkspace.activeKey : tabs.has(initialKey) ? initialKey : "__dashboard__");
    restoringWorkspace = false;
    function saveWorkspace() {
        saveRefreshState({
            url: cleanKey(currentUrl.href), activeKey,
            tabs: [...tabs].map(([key, tab]) => {
                const url = tab.unloaded ? null : getTabDocument(tab)?.URL;
                return { key, title: tab.title, href: url && !shouldUseNormalNavigation(url) ? cleanKey(url) : tab.href, scroll: tab.scroll };
            })
        });
    }
    window.addEventListener("load", () => restoreTabScroll(tabs.get(activeKey)), { once: true });
    window.addEventListener("pagehide", () => {
        const active = tabs.get(activeKey);
        if (active) captureTabScroll(active);
        saveWorkspace();
    });

    window.addEventListener("message", (event) => {
        if (event.origin !== window.location.origin || !event.data?.type) {
            return;
        }

        const sourceTab = findTabBySource(event.source);
        if (!sourceTab) {
            return;
        }

        if (event.data.type === "app-tab-open-link") {
            const { href, title } = event.data;
            const sourceDocument = getTabDocument(sourceTab);
            if (typeof href === "string" && !shouldUseNormalNavigation(href) &&
                [...(sourceDocument?.querySelectorAll("a[data-open-workspace-tab][href]") ?? [])]
                    .some(link => link.href === href && link.dataset.openWorkspaceTab === title)) openTab(href, title);
            return;
        }

        if (event.data.type === "app-tab-close") {
            const tabKey = [...tabs].find(([, tab]) => tab === sourceTab)?.[0];
            if (tabKey) closeTab(tabKey);
            return;
        }

        if (event.data.type === "app-tab-dirty") {
            sourceTab.dirty = !!event.data.isDirty;
            syncTabStatus(sourceTab);
            return;
        }

        if (event.data.type === "app-tab-content-current") {
            sourceTab.dirty = false;
            sourceTab.stale = false;
            syncTabStatus(sourceTab);
            return;
        }

        if (event.data.type === "app-data-changed") {
            sourceTab.dirty = false;
            sourceTab.stale = false;
            syncTabStatus(sourceTab);
            markOtherTabsStale(sourceTab, event.data.committed !== false);
            if (event.data.committed !== false) refreshDollarStatus();
        }
    });

    const bindTabLink = (link) => {
        if (link.dataset.appTabBound ||
            link.dataset.bsToggle ||
            link.target === "_blank" ||
            link.hasAttribute("download") ||
            shouldUseNormalNavigation(link.href) ||
            link.closest(".app-tabbar")) {
            return;
        }

        link.dataset.appTabBound = "1";
        link.addEventListener("click", (event) => {
            if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) {
                return;
            }

            const href = link.getAttribute("href") || "";
            if (!href || href.startsWith("#")) {
                return;
            }

            let url;
            try {
                url = new URL(link.href, window.location.origin);
            } catch {
                return;
            }

            if (url.origin !== window.location.origin) {
                return;
            }

            event.preventDefault();
            openTab(link.href, link.textContent.trim());
        });
    };

    document.querySelectorAll(".top-bars a[href]").forEach(bindTabLink);
    bindWorkspaceLinks(openTab);
    bindCollapsibleSidePanels(document);

})();

document.querySelectorAll("[data-live-search-form]").forEach((form) => {
    if (form.dataset.liveSearchBound) {
        return;
    }

    form.dataset.liveSearchBound = "1";
    const input = form.querySelector("[data-live-search-input]");
    const initialValue = input?.value || "";
    const storageKey = `live-search:${window.location.pathname}:${input?.name || "query"}`;
    let submitTimer = null;

    if (input) {
        try {
        const restoreState = JSON.parse(window.sessionStorage.getItem(storageKey) || "null");
        window.sessionStorage.removeItem(storageKey);
        if (restoreState?.active) {
            window.setTimeout(() => {
                input.focus({ preventScroll: true });
                if (typeof input.setSelectionRange === "function") {
                    const cursor = Math.min(Number(restoreState.cursor ?? input.value.length), input.value.length);
                    input.setSelectionRange(cursor, cursor);
                }
                window.scrollTo(Number(restoreState.scrollX || 0), Number(restoreState.scrollY || 0));
            }, 0);
        }
        } catch {
            window.sessionStorage.removeItem(storageKey);
        }
    }

    const submit = (force = false) => {
        if (!force && input?.value === initialValue) {
            return;
        }

        if (input) {
            window.sessionStorage.setItem(storageKey, JSON.stringify({
                active: true,
                cursor: input.selectionStart,
                scrollX: window.scrollX,
                scrollY: window.scrollY
            }));
        }
        form.requestSubmit();
    };

    if (input) {
        input.addEventListener("input", () => {
            window.clearTimeout(submitTimer);
            submitTimer = window.setTimeout(submit, 550);
        });

        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                window.clearTimeout(submitTimer);
                submit(true);
            }
        });
    }

    form.querySelectorAll("[data-live-search-submit-on-change]").forEach((control) => {
        control.addEventListener("change", () => {
            window.clearTimeout(submitTimer);
            submit(true);
        });
    });
});

const focusNextControl = (current, backwards = false) => {
    const form = current.form ?? current.closest("form");
    const popup = current.closest("dialog[open], :popover-open");
    const entryPanel = popup?.querySelector(explicitSaveButton) ? popup :
        current.closest("[data-explicit-save-scope] .assignment-list");
    const entryForm = form?.method === "post";
    const entryScope = entryPanel || entryForm;
    const fieldSelector = "input:not([type=button], [type=submit], [type=reset], [type=image]), select, textarea, [data-record-entry-control]";
    const candidates = entryPanel ? [...entryPanel.querySelectorAll(fieldSelector)] : entryForm ? [...form.elements] :
        [...document.querySelectorAll("input, select, textarea, button, a[href], [tabindex]")];
    const controls = candidates.filter(control => {
        if (entryScope && !control.matches(fieldSelector)) return false;
        if (control.type === "hidden" || control.matches(':disabled, [aria-disabled="true"]') || control.tabIndex < 0) return false;
        if (entryScope && control.matches("[readonly]")) return false;
        if (control.closest('[hidden], [inert], [aria-hidden="true"], .d-none')) return false;
        return control.getClientRects().length > 0 && getComputedStyle(control).visibility === "visible";
    });

    const index = controls.indexOf(current);
    const adjacent = index < 0 ? null : controls[index + (backwards ? -1 : 1)];
    const next = entryScope ? adjacent : adjacent ?? controls[backwards ? controls.length - 1 : 0];
    if (!next || next === current) return;

    next.focus();
    if (typeof next.select === "function" && next.matches("input, textarea")) {
        next.select();
    }
};

const focusAdjacentPriceTarget = (current, backwards = false) => {
    if (!current?.matches?.("[data-price-tab-target]")) {
        return false;
    }

    const inputs = [...document.querySelectorAll("[data-price-tab-target]")]
        .filter((input) => {
            if (input.disabled || input.tabIndex < 0) return false;
            if (input.closest("[hidden], .d-none")) return false;
            const style = window.getComputedStyle(input);
            return style.display !== "none" && style.visibility !== "hidden";
        });

    const index = inputs.indexOf(current);
    if (index < 0) return false;

    const nextInput = inputs[index + (backwards ? -1 : 1)];
    if (!nextInput) return true;

    nextInput.focus();
    if (typeof nextInput.select === "function") {
        nextInput.select();
    }

    return true;
};

document.addEventListener("keydown", event => {
    if ((event.code !== "Space" && event.key !== " ") || event.defaultPrevented || event.repeat ||
        event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    const target = event.target;
    if (!(target instanceof Element) || target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="menu"], :popover-open, .dropdown-menu.show, [data-layout-editing]'
    ) || isExplicitSaveControl(target.closest(nativeSaveButton))) return;

    const currentDialog = document.querySelector("dialog:modal");
    const frame = currentDialog ? null : document.querySelector("iframe.app-tab-frame.is-active");
    const activeDocument = frame ? frame.contentDocument : document;
    if (!activeDocument || activeDocument.body?.classList.contains("view-only") ||
        activeDocument.querySelector(":popover-open, [data-layout-editing]")) return;

    const scope = currentDialog ?? activeDocument.querySelector("dialog:modal") ??
        activeDocument.querySelector("[data-app-main-panel]") ?? activeDocument;
    const action = [...scope.querySelectorAll('[data-record-action="new"], [data-start-new-record]:not([data-start-new-record="false"])')].find(item =>
        !item.closest('[hidden], [inert], [aria-hidden="true"]') &&
        !item.matches(':disabled, [aria-disabled="true"], [data-record-mode="entry"] *') &&
        item.getClientRects().length && activeDocument.defaultView.getComputedStyle(item).visibility === "visible"
    );
    if (!action) return;
    event.preventDefault();
    action.click();
});

const nativeSaveButton = "button, input[type=submit], input[type=image]";
const explicitSaveButton = "[data-explicit-save]";
const approvedSaveClicks = new WeakSet();
const approvedSubmitters = new WeakSet();

function activateFormSave(button) {
    approvedSaveClicks.add(button);
    try {
        button.click();
    } finally {
        approvedSaveClicks.delete(button);
    }
}

function requiresExplicitSubmit(form) {
    return form?.method === "post" && !form.matches("[data-allow-native-submit]");
}

function isProtectedSubmitter(button) {
    return button && (button.type === "submit" || button.type === "image") && requiresExplicitSubmit(button.form);
}

function isExplicitSaveControl(button) {
    return isProtectedSubmitter(button) || button?.matches(explicitSaveButton);
}

document.addEventListener("click", event => {
    const button = event.target.closest?.(nativeSaveButton);
    if (!isExplicitSaveControl(button)) return;

    if (!approvedSaveClicks.delete(button) && !(event.isTrusted && event.detail > 0)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
    }
    if (isProtectedSubmitter(button)) {
        approvedSubmitters.add(button);
        setTimeout(() => approvedSubmitters.delete(button), 0);
    }
}, true);

document.addEventListener("submit", event => {
    if (!requiresExplicitSubmit(event.target) || approvedSubmitters.delete(event.submitter)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
}, true);

let lastF3Form;
document.addEventListener("focusin", event => {
    const form = event.target.form ?? event.target.closest?.("form");
    if (form?.method.toLowerCase() === "post") lastF3Form = form;
});

function saveWithF3() {
    const banner = document.activeElement?.closest("[data-dollar-banner]");
    const bannerSave = banner?.querySelector("[data-f3-save]:not(:disabled)");
    if (bannerSave) {
        activateFormSave(bannerSave);
        return true;
    }
    const focusedModal = doc => doc.activeElement?.closest("dialog:modal") ?? [...doc.querySelectorAll("dialog:modal")].at(-1);
    const hostDialog = focusedModal(document);
    const frame = hostDialog ? null : document.querySelector("iframe.app-tab-frame.is-active");
    const activeDocument = frame ? frame.contentDocument : document;
    if (!activeDocument || activeDocument.body?.classList.contains("view-only")) return false;
    const modal = hostDialog ?? focusedModal(activeDocument);
    const scope = modal ?? activeDocument.querySelector("[data-app-main-panel]") ?? activeDocument;
    const control = activeDocument.activeElement;
    const visibleSave = button => !button.matches(":disabled, [aria-disabled=true], .btn-danger, .btn-outline-danger") &&
        !button.closest('[hidden], [inert], [aria-hidden=true], .danger-zone') &&
        button.getClientRects().length &&
        activeDocument.defaultView.getComputedStyle(button).visibility === "visible";
    const popup = control?.closest(":popover-open") ??
        [...scope.querySelectorAll(":popover-open")].at(-1);
    const localActions = [...(popup ?? modal ?? scope).querySelectorAll(explicitSaveButton)]
        .filter(button => visibleSave(button) && (popup || !button.closest("[popover]")) &&
            (modal || !button.closest("dialog")));
    const localAction = localActions.includes(control) ? control : localActions.length === 1 ? localActions[0] : null;
    if (localAction && (popup || modal || control?.closest("[data-explicit-save-scope]")?.contains(localAction))) {
        activeDocument.defaultView.activateFormSave(localAction);
        return true;
    }
    if (scope.matches?.("[data-no-f3]") ||
        scope.querySelector(":popover-open[data-no-f3], [data-layout-editing]") ||
        control?.closest(":popover-open [data-no-f3], [data-no-f3]:not(form):not([data-form-scope])")) return false;

    const available = button => visibleSave(button) &&
        !button.closest("[data-no-f3]") &&
        button.form?.method.toLowerCase() === "post" &&
        !button.form.id.startsWith("delete-") &&
        !/handler=(delete|deletediscount)/i.test(button.getAttribute("formaction") ?? button.form.action) &&
        !button.form.querySelector("button[type=submit].btn-danger, button[type=submit].btn-outline-danger");

    const buttons = [...scope.querySelectorAll("button[type=submit], input[type=submit]")]
        .filter(button => (modal || !button.closest("dialog")) && available(button));
    const focusedForm = control?.form ?? control?.closest?.("form") ?? (activeDocument === document ? lastF3Form : null);
    const primary = buttons.filter(button => button.matches('[data-record-action="save"], [data-f3-save]'));
    const action = buttons.includes(control) ? control :
        primary.find(button => button.form === focusedForm) ??
        buttons.find(button => button.form === focusedForm) ??
        (primary.length === 1 ? primary[0] : buttons.length === 1 ? buttons[0] : null);
    if (!action) return false;
    activeDocument.defaultView.activateFormSave(action);
    return true;
}

document.addEventListener("keydown", (event) => {
    if (event.key === "F3") {
        if (event.isTrusted && !event.defaultPrevented && !event.repeat && !event.isComposing && !event.altKey &&
            !event.ctrlKey && !event.metaKey && !event.shiftKey && saveWithF3()) {
            event.preventDefault();
            event.stopPropagation();
        }
        return;
    }

    if (event.key !== "Enter" || event.ctrlKey || event.altKey || event.metaKey) {
        return;
    }

    const target = event.target;
    if (!(target instanceof HTMLElement)) {
        return;
    }

    if (target.closest("[data-enter-submit], [data-local-enter-navigation]")) {
        return;
    }

    if (target.matches("textarea, button, [type='submit'], [type='button'], a[href]") ||
        target.closest(".product-combobox, .production-lookup-popup") ||
        target.matches("[data-live-search-input]")) {
        return;
    }

    if (focusAdjacentPriceTarget(target, event.shiftKey)) {
        event.preventDefault();
        return;
    }

    event.preventDefault();
    focusNextControl(target, event.shiftKey);
}, true);

const applyReadonlyScope = (scope) => {
    scope.querySelectorAll("input, textarea").forEach((control) => {
        if (control.type === "hidden") return;

        if (control.type === "checkbox" || control.type === "radio" || control.type === "file") {
            control.disabled = true;
        } else {
            control.readOnly = true;
        }

        control.classList.add("is-readonly");
    });

    scope.querySelectorAll("select, button").forEach((control) => {
        control.disabled = true;
        control.classList.add("is-readonly");
    });

    scope.querySelectorAll("a.btn, .row-actions a, .action-link").forEach((link) => {
        link.classList.add("disabled", "is-readonly");
        link.setAttribute("aria-disabled", "true");
        link.addEventListener("click", (event) => event.preventDefault());
    });
};

if (document.body.classList.contains("view-only")) {
    document.querySelectorAll("form[method='post']").forEach((form) => {
        applyReadonlyScope(form);
        if (!form.id) return;

        document.querySelectorAll(`[form='${CSS.escape(form.id)}']`).forEach((control) => {
            if (control.matches("input, textarea")) {
                if (control.type === "hidden") return;

                if (control.type === "checkbox" || control.type === "radio" || control.type === "file") {
                    control.disabled = true;
                } else {
                    control.readOnly = true;
                }
            } else {
                control.disabled = true;
            }

            control.classList.add("is-readonly");
        });
    });
    document.querySelectorAll("button[form]").forEach((button) => {
        const form = document.getElementById(button.getAttribute("form"));
        if (form?.method?.toLowerCase() === "post") {
            button.disabled = true;
            button.classList.add("is-readonly");
        }
    });
}

document.querySelectorAll(".readonly-scope").forEach(applyReadonlyScope);

document.querySelectorAll("[data-number-format='money']").forEach((input) => {
    const format = (roundToStep = false) => {
        if (!roundToStep) {
            input.value = formatMoneyWhileTyping(input.value, input);
            return;
        }

        const value = roundToInputStep(input.value, input);
        input.value = formatMoneyValue(value, input);
    };

    input.addEventListener("input", () => {
        const caretWasAtEnd = input.selectionStart === input.value.length;
        format();
        if (caretWasAtEnd) {
            input.setSelectionRange(input.value.length, input.value.length);
        }
    });

    input.addEventListener("blur", () => format(true));
    format(true);
});

document.querySelectorAll("form").forEach((form) => {
    form.addEventListener("submit", () => {
        const associatedInputs = form.id
            ? document.querySelectorAll(`[data-number-format='money'][form='${CSS.escape(form.id)}']`)
            : [];

        [...form.querySelectorAll("[data-number-format='money']"), ...associatedInputs].forEach((input) => {
            input.value = String(roundToInputStep(input.value, input));
        });
    });
});

document.querySelectorAll("[data-price-tab-target]").forEach((input, index, inputs) => {
    input.addEventListener("keydown", (event) => {
        if (event.key !== "Tab") return;

        const nextIndex = event.shiftKey ? index - 1 : index + 1;
        const nextInput = inputs[nextIndex];
        if (!nextInput) return;

        event.preventDefault();
        nextInput.focus();
        nextInput.select();
    });
});

document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-factory-edit-toggle]");
    if (!button) return;

    const panel = button.closest(".factory-price-panel");
    if (!panel) return;

    const isEditing = panel.classList.toggle("factory-price-panel--editing");
    button.textContent = isEditing ? "بستن ویرایش" : "ویرایش قیمت‌ها";
    if (isEditing) {
        panel.querySelector("[data-factory-price-input]")?.focus();
    }
});

document.querySelectorAll(".table-price-input[data-original-price]").forEach((input) => {
    const badge = input.closest(".price-edit-cell")?.querySelector(".price-diff-badge");
    const originalPrice = parseGroupedNumber(input.dataset.originalPrice);
    if (!badge || originalPrice <= 0) return;

    const updateDiff = () => {
        const currentPrice = parseGroupedNumber(input.value);
        const difference = currentPrice - originalPrice;
        const percent = Math.abs(difference) / originalPrice * 100;

        badge.classList.remove("is-up", "is-down");

        if (difference === 0 || !Number.isFinite(percent)) {
            badge.style.display = "none";
            badge.textContent = "";
            return;
        }

        badge.textContent = `${percent.toLocaleString("en-US", {
            maximumFractionDigits: 1,
            minimumFractionDigits: percent < 1 ? 1 : 0
        })}%`;
        badge.classList.add(difference > 0 ? "is-up" : "is-down");
        badge.style.display = "inline-block";
    };

    input.addEventListener("input", updateDiff);
    input.addEventListener("blur", updateDiff);
    updateDiff();
});

bindFactoryPriceInputs(document);

bindPricingChoices(document);
