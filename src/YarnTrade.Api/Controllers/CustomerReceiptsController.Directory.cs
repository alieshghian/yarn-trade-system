using Microsoft.AspNetCore.Mvc;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class CustomerReceiptsController
{
    [CenterScoped, HttpPost("query"), RequirePermission("finance.view")]
    public async Task<IActionResult> Query(WarehouseGridRequest request, Guid? saleId, CancellationToken ct, Guid? centerId=null)
    {
        var source = await Headers(ct,centerId);
        if (saleId.HasValue)
            source = source.Where(receipt => receipt.SaleId == saleId);
        var result = await ServerReportQuery.Run(source, request, ct,
            ["DocumentNumber", "DocumentDate", "CustomerName", "SaleNumber", "Status", "TotalIRR"],
            recencyColumn: "DocumentNumber", financialRowId: row => row.Id);
        return result.Result ?? Ok(result.Value);
    }
}
