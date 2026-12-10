namespace TextilePricingApp.Models;

public sealed record ReportOutputActions(
    string? PrintUrl = null,
    bool PrintPage = false,
    string? PdfUrl = null,
    string? PdfFileName = null,
    string? SnapshotFormId = null);
