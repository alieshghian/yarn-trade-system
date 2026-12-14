using Microsoft.AspNetCore.Mvc;
using YarnTrade.Api.Security;

namespace YarnTrade.Api.Controllers;

public sealed partial class CustomerReceiptsController
{
    [HttpPost("query"), RequirePermission("finance.view")]
    public async Task<IActionResult> Query(WarehouseGridRequest request, Guid? saleId, CancellationToken ct)
    {
        var source = Headers();
        if (saleId.HasValue)
            source = source.Where(receipt => receipt.SaleId == saleId);
        var result = await ServerReportQuery.Run(source, request, ct,
            ["DocumentNumber", "DocumentDate", "CustomerName", "SaleNumber", "Status", "TotalIRR"],
            recencyColumn: "DocumentNumber", financialRowId: row => row.Id);
        return result.Result ?? Ok(result.Value);
    }
}
