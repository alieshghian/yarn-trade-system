export async function queryRecordGrid(form, url, query, signal) {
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
