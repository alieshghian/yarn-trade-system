const initialPages = new WeakMap();
const pageSize = new WeakMap();

export function recordGridPageSize(form) {
    const previous = pageSize.get(form);
    if (previous) return previous;
    const size = window.matchMedia("(max-width: 640px)").matches ? 40 : 100;
    pageSize.set(form, size);
    return size;
}

export function prefetchRecordGrid(form, url, focusId = null) {
    const query = { page: 1, pageSize: recordGridPageSize(form), search: "", searchMode: "startsWith",
        reverseSearch: false, filters: {}, sort: [], language: "fa", focusId };
    const address = new URL(url, location.href).href;
    const previous = initialPages.get(form);
    if (previous?.address === address && previous.focusId === focusId) return;
    previous?.controller.abort();
    const controller = new AbortController();
    const page = fetchRecordGrid(form, address, query, controller.signal).catch(() => null);
    initialPages.set(form, { address, focusId, controller, page, size: query.pageSize });
}

export async function queryRecordGrid(form, url, query, signal) {
    const initial = initialPages.get(form);
    if (initial && query.page === 1 && query.pageSize === initial.size && !query.search && !query.reverseSearch &&
        query.searchMode === "startsWith" && !query.optionsColumn && !query.lookupOrder &&
        !Object.keys(query.filters ?? {}).length && !query.sort?.length &&
        query.language === "fa" && (query.focusId ?? null) === initial.focusId &&
        new URL(url, location.href).href === initial.address) {
        initialPages.delete(form);
        const page = await initial.page;
        signal?.throwIfAborted();
        if (page) return page;
    } else if (initial && signal) {
        initialPages.delete(form);
        initial.controller.abort();
    }
    return fetchRecordGrid(form, url, query, signal);
}

async function fetchRecordGrid(form, url, query, signal) {
    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            RequestVerificationToken: form.elements.namedItem("__RequestVerificationToken").value
        },
        body: JSON.stringify(query),
        signal
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
        throw new Error("دریافت فهرست انجام نشد.");
    return response.json();
}
