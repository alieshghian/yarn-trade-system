param([string]$EvidencePath)
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:5224'
$prefix = '/api/yarn-purchase-phase1'
$database = 'YarnTrade_LocalPurchaseRestore_ac221c709d'
$restoreGuid = '477634B1-6254-44CE-9656-0A9CE6D36C86'
$tag = [Guid]::NewGuid().ToString('N').Substring(0, 10).ToUpperInvariant()
$order = [Guid]::NewGuid()
$browserOrder = [Guid]::NewGuid()
$contract = [Guid]::NewGuid()
$firstInvestor = [Guid]::NewGuid()
$secondInvestor = [Guid]::NewGuid()

function Sql($body) {
    $output = & sqlcmd -E -S . -d $database -b -W -h -1 -Q @"
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> N'$database' OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
    WHERE database_id = DB_ID() AND database_guid = '$restoreGuid') THROW 51000, 'Wrong test database', 1;
$body
"@
    if ($LASTEXITCODE -ne 0) { throw "Synthetic SQL fixture failed. $output" }
    $output
}

$session = Invoke-RestMethod "$base/api/auth/development-session"
$headers = @{ Authorization = "Bearer $($session.accessToken)" }
function Request($method, $path, $data, $expected = 200, $authorization = $headers) {
    $parameters = @{ Method = $method; Headers = $authorization; SkipHttpErrorCheck = $true }
    if ($null -ne $data) {
        $parameters.ContentType = 'application/json; charset=utf-8'
        $parameters.Body = [Text.Encoding]::UTF8.GetBytes(($data | ConvertTo-Json -Depth 10 -Compress))
    }
    $response = Invoke-WebRequest "$base$path" @parameters
    if ($response.StatusCode -ne $expected) { throw "$method $path returned $($response.StatusCode): $($response.Content)" }
    if ($response.Content) { $response.Content | ConvertFrom-Json }
}

Request GET '/health/yarn-purchase-restore' $null | ForEach-Object {
    if ($_.database -ne $database -or $_.databaseGuid -ne $restoreGuid) { throw 'Test API database identity mismatch.' }
}
$lookups = Request GET '/api/commerce/workbench'
$supplier = [Guid]$lookups.people.items[0].id
$yarn = [Guid]$lookups.yarns.items[0].id
$date = '2026-02-21'
$invoiceNumber = "TEST-LOCAL-$tag"
Sql @"
DECLARE @actor uniqueidentifier = (SELECT Id FROM dbo.AspNetUsers WHERE Email = N'admin@yarntrade.local');
DECLARE @version int = COALESCE((SELECT MAX(VersionNumber) FROM dbo.BusinessContractVersions), 0) + 1;
INSERT dbo.Investors(Id, InvestorCode, LegalName, PersonType, CreatedAtUtc)
VALUES('$firstInvestor','TEST-P1-$tag',N'SYNTHETIC PARTY ONE',1,SYSUTCDATETIME()),
 ('$secondInvestor','TEST-P2-$tag',N'SYNTHETIC PARTY TWO',1,SYSUTCDATETIME());
INSERT dbo.PurchaseOrders(Id,OrderNumber,OrderDate,Priority,Currency,RequestedByUserId,PreferredSupplierId,Status,CreatedAtUtc)
VALUES('$order','TEST-LOCAL-ORDER-$tag','$date',0,2,@actor,'$supplier',2,SYSUTCDATETIME());
INSERT dbo.PurchaseOrders(Id,OrderNumber,OrderDate,Priority,Currency,RequestedByUserId,PreferredSupplierId,Status,CreatedAtUtc)
VALUES('$browserOrder','TEST-BROWSER-ORDER-$tag','$date',0,2,@actor,'$supplier',2,SYSUTCDATETIME());
INSERT dbo.PurchaseOrderItems(Id,PurchaseOrderId,LineNumber,YarnItemId,DescriptionSnapshot,Quantity,Unit)
VALUES(NEWID(),'$order',1,'$yarn',N'SYNTHETIC LOCAL PURCHASE',50,N'KG'),
    (NEWID(),'$browserOrder',1,'$yarn',N'SYNTHETIC LOCAL BROWSER',50,N'KG');
INSERT dbo.BusinessContractVersions
    (Id, PartnerPersonId, PrimaryInvestorId, PartnerInvestorId, VersionNumber, ContractName, EffectiveFrom, BaseCurrency, BusinessStructure,
     OwnershipParty1Percent, OwnershipParty2Percent, NormalSaleProfitParty1Percent, NormalSaleProfitParty2Percent,
     CreditSaleProfitParty1Percent, CreditSaleProfitParty2Percent, LossParty1Percent, LossParty2Percent,
     CostResponsibilitiesJson, CashSalesAllowed, CreditSalesAllowed, ReceivablesFinancingAllowed,
     PartnerEntitlementCreatedWhen, CashSaleClaimPayableWhen, CreditSaleClaimPayableWhen,
     UseActualTransactionFxRate, SeparateFxPurchaseAndPartnerRemittance, CarryPartnerOverpaymentToCurrentAccount, CreatedAtUtc)
VALUES ('$contract','$supplier','$firstInvestor','$secondInvestor',@version,'SYNTHETIC LOCAL PURCHASE','$date',1,1,
    50,50,50,50,50,50,50,50,N'[{"CostType":"GoodsPurchase","Party1Percent":50,"Party2Percent":50},{"CostType":"InternationalFreight","Party1Percent":50,"Party2Percent":50}]',1,1,0,'test','test','test',1,1,0,SYSUTCDATETIME());
IF NOT EXISTS (SELECT 1 FROM dbo.ExchangeRates WHERE RateDate='$date' AND FromCurrency=1 AND ToCurrency=2)
INSERT dbo.ExchangeRates(Id,RateDate,FromCurrency,ToCurrency,Rate,Source,IsFinal,CreatedAtUtc)
VALUES(NEWID(),'$date',1,2,6.67,'SYNTHETIC LOCAL PURCHASE',1,SYSUTCDATETIME());
IF NOT EXISTS (SELECT 1 FROM dbo.YarnPurchaseTaxTerms WHERE EffectiveFrom='$date')
INSERT dbo.YarnPurchaseTaxTerms(EffectiveFrom,VatPercent,RecordedBy) VALUES('$date',13,@actor);
"@ | Out-Null

$payload = @{ internalNumber = $invoiceNumber; invoiceDate = $date; supplierId = $supplier; purchaseOrderId = $order;
    contractId = $contract; supplierDispatchReference = 'TEST-DISPATCH'; payer = 'خریدار';
    items = @(@{ yarnItemId = $yarn; netWeight = 1; grossWeight = 2; packageCount = 1 }) }
$invoice = Request POST "$prefix/drafts" $payload
$path = "$prefix/invoices/$($invoice.id)"
$header = Request GET "$path/header"
if ($header.supplierDispatchReference -cne 'TEST-DISPATCH' -or $header.payer -cne 'خریدار' -or !$header.canEdit -or !$header.canDelete) {
    throw 'Draft header did not round trip.'
}
$edit = @{ rowVersion = $header.rowVersion; supplierDispatchReference = 'TEST-DISPATCH-EDIT'; payer = 'شریک چینی' }
Request PUT "$path/header" $edit 204
Request PUT "$path/header" $edit 409 | Out-Null
$header = Request GET "$path/header"
if ($header.supplierDispatchReference -cne $edit.supplierDispatchReference -or $header.payer -cne $edit.payer) { throw 'Edited header did not round trip.' }
Request GET "$path/header" $null 401 @{} | Out-Null
$profile = Invoke-RestMethod "$base/api/auth/development-profile-session" -Method Post -ContentType 'application/json' -Body '{"profile":"user"}'
Request GET "$path/header" $null 403 @{Authorization="Bearer $($profile.accessToken)"} | Out-Null

$detail = Request GET "/api/purchases/$($invoice.id)"
$amount = '12345678901234.123456'
$posted = Request POST "$path/partner-invoice" @{ partnerInvoiceNumber = "TEST-LOCAL-PARTNER-$tag";
    partnerInvoiceDate = $date; originalCny = $amount; rowVersion = $detail.rowVersion;
    lines = @(@{ invoiceLineId = $detail.items[0].id; amountCny = $amount }) }
if ($posted.lines[0].amountCnyText -cne $amount -or [decimal]$posted.recordedUsdText -ne [Math]::Round(([decimal]$amount / [decimal]7.43), 2)) {
    throw 'Exact financial snapshot disagrees with the approved conversion.'
}
Request DELETE "$prefix/drafts/$($invoice.id)?rowVersion=$([Uri]::EscapeDataString($header.rowVersion))" $null 409 | Out-Null
Sql @"
INSERT dbo.PurchaseInvoiceItems (Id,PurchaseInvoiceId,LineNumber,OriginalDescription,Unit,NetWeight,GrossWeight,PackageCount,UnitPriceUSD,GoodsAmountUSD,YarnItemId)
SELECT NEWID(),'$($invoice.id)',n,CONCAT(N'SYNTHETIC GRID ',n % 2),N'KG',1,2,n,0,0,'$yarn'
FROM (SELECT TOP (10000) 1 + ROW_NUMBER() OVER(ORDER BY a.object_id,b.object_id) AS n FROM sys.all_objects a CROSS JOIN sys.all_objects b) numbers;
"@ | Out-Null

$query = @{ page = 52; pageSize = 100; sort = @(@{ id = 'packageCount'; direction = 'desc' }) }
$first = Request POST "$path/items/query" $query
$repeat = Request POST "$path/items/query" $query
if ($first.total -ne 10001 -or $first.items.Count -ne 100 -or $first.items[0].packageCount -ne 4901 -or
    ($first.items.id -join ',') -ne ($repeat.items.id -join ',')) { throw 'SQL page, sort or stable ordering failed.' }
$filtered = Request POST "$path/items/query" @{pageSize = 1000; search = 'SYNTHETIC GRID 1'; searchMode = 'exact';
    filters = @{ packageCount = @{ custom = @{ logic = 'and'; first = @{ operator = 'greaterOrEqual'; value = '9990' } } } } }
if ($filtered.total -ne 6 -or $filtered.pageSize -ne 100 -or $filtered.items.packageCount -contains 9990) { throw 'SQL search or numeric filter failed.' }
$options = Request POST "$path/items/query" @{ optionsColumn = 'yarn'; optionsSearch = 'GRID' }
if (($options.filterValues -join ',') -ne 'SYNTHETIC GRID 0,SYNTHETIC GRID 1') { throw 'SQL filter options failed.' }
$grid = Request POST "$path/items/query" @{ pageSize = 1 }
if ($grid.items[0].lineAmount -cne $amount) { throw 'The grid changed the stored decimal precision.' }
$browserDraft = Request POST "$prefix/drafts" ($payload + @{ paymentTerms = 'SYNTHETIC' } | ForEach-Object {
    $_.internalNumber = "TEST-BROWSER-$tag"
    $_.purchaseOrderId = $browserOrder
    $_
})
$proof = [ordered]@{ formId = 'form.new.yarn-purchase-demo-20261115-9f36c2'; releaseId = '9631b776-5de9-4bb1-b050-5c048e95e550';
    digest = 'fae2e970954700552e40281a77abe1298ef2d71d7aff9d134468950d7f960b82';
    invoiceId = $invoice.id; browserDraftId = $browserDraft.id; exactCny = $amount; recordedUsd = $posted.recordedUsdText; rows = $first.total;
    headerRoundTrip = $true; staleEditRejected = $true; permissionEnforced = $true; protectedDeletion = $true;
    stableSqlPage = $true; serverSearchAndNumericFilter = $true; serverOptions = $true }
$json = $proof | ConvertTo-Json
if ($EvidencePath) { $json | Set-Content -LiteralPath $EvidencePath -Encoding utf8NoBOM }
$json
