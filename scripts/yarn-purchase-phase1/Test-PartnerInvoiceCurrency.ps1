$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Assert-IsolatedApi.ps1"
Assert-YarnPurchasePhase1B
$base='http://127.0.0.1:5224'
$session=Invoke-RestMethod "$base/api/auth/development-session"
$headers=@{Authorization="Bearer $($session.accessToken)"}
$prefix='/api/yarn-purchase-phase1'
$lookups=Invoke-RestMethod "$base/api/commerce/workbench" -Headers $headers
$contract=[guid]::NewGuid()
$partner=[guid]$lookups.people.items[0].id
$warehouse=[guid]$lookups.warehouses[0].id
$yarn=[guid]$lookups.yarns.items[0].id
if ($warehouse -eq [guid]::Empty -or $yarn -eq [guid]::Empty) { throw 'The isolated finance receipt requires a warehouse and yarn.' }
$tag=[guid]::NewGuid().ToString('N')
# Distinct test dates keep repeated runs independent; no existing rates are updated.
$day=[DateTime]::new(2025,1,1).AddDays((Get-Random -Minimum 0 -Maximum 365))
$partnerDate=$day.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
$supplierDate=$day.AddDays(-2).ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
function Run-Sql($body) {
    & sqlcmd -E -S . -d YarnTrade_Phase1_20261127_173e8f -b -W -h -1 -Q "IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f' THROW 51000, 'Wrong database', 1; $body"
    if ($LASTEXITCODE -ne 0) { throw 'Isolated finance test data SQL failed.' }
}
function Request($method,$path,$data,$status=200) {
    $r=Invoke-WebRequest "$base$path" -Method $method -Headers $headers -ContentType 'application/json' -Body ($data | ConvertTo-Json -Depth 8 -Compress) -SkipHttpErrorCheck
    if ($r.StatusCode -ne $status) { throw "$path returned $($r.StatusCode): $($r.Content)" }
    if ($r.Content) { $r.Content | ConvertFrom-Json }
}
Run-Sql @"
DECLARE @version int = COALESCE((SELECT MAX(VersionNumber) FROM dbo.BusinessContractVersions), 0) + 1;
INSERT dbo.BusinessContractVersions
    (Id, PartnerPersonId, VersionNumber, ContractName, EffectiveFrom, BaseCurrency, BusinessStructure,
     OwnershipParty1Percent, OwnershipParty2Percent, NormalSaleProfitParty1Percent, NormalSaleProfitParty2Percent,
     CreditSaleProfitParty1Percent, CreditSaleProfitParty2Percent, LossParty1Percent, LossParty2Percent,
     CostResponsibilitiesJson, CashSalesAllowed, CreditSalesAllowed, ReceivablesFinancingAllowed,
     PartnerEntitlementCreatedWhen, CashSaleClaimPayableWhen, CreditSaleClaimPayableWhen,
     UseActualTransactionFxRate, SeparateFxPurchaseAndPartnerRemittance, CarryPartnerOverpaymentToCurrentAccount, CreatedAtUtc)
VALUES ('$contract','$partner',@version,'SYNTHETIC PHASE 1B','$supplierDate',1,0,
    50,50,50,50,50,50,50,50,N'{}',1,1,0,'test','test','test',1,1,0,SYSUTCDATETIME());
IF EXISTS (SELECT 1 FROM dbo.ExchangeRates WHERE RateDate='$partnerDate' AND FromCurrency=1 AND ToCurrency=2)
    THROW 51001,'Choose a test date without a rate.',1;
INSERT dbo.ExchangeRates(Id, RateDate, FromCurrency, ToCurrency, Rate, Source, IsFinal, CreatedAtUtc)
VALUES(NEWID(),'$partnerDate',1,2,6.67,'SYNTHETIC PHASE 1B',1,SYSUTCDATETIME());
"@ | Out-Null
$existingTerms=& sqlcmd -E -S . -d YarnTrade_Phase1_20261127_173e8f -b -W -h -1 -Q 'SET NOCOUNT ON; SELECT COUNT(*) FROM dbo.YarnPurchaseTaxTerms WHERE EffectiveFrom=''2024-01-01'';'
if ([int](($existingTerms | Out-String).Trim()) -eq 0) { Request POST "$prefix/tax-terms" @{effectiveFrom='2024-01-01'; vatPercent=13} | Out-Null }
$invoice=Request POST '/api/purchases' @{
    internalNumber="TEST-PHASE1B-FX-$tag"; invoiceDate=$supplierDate; supplierId=$partner
    currency='CNY'; businessContractVersionId=$contract; goodsTotal=0; grandTotal=0
    totalNetWeight=15; totalGrossWeight=18; totalPackages=15
    items=@(1..3 | ForEach-Object { @{lineNumber=$_; yarnItemId=$yarn; originalDescription="Synthetic CNY line $_"; unit='KG';
        netWeight=5; grossWeight=6; packageCount=5} })
} 201
$bill=Request POST "$prefix/bills" @{id=[guid]::NewGuid(); number="TEST-CNY-$tag"}
$container=Request POST "$prefix/bills/$($bill.id)/containers" @{id=[guid]::NewGuid(); number="TEST-CNY-$($tag.Substring(0,12))-1"; type='40HC'; verifiedPayloadKg=1000}
$allocation=Request POST "$prefix/containers/$($container.id)/allocations" @{
    requestId=[guid]::NewGuid(); invoiceLineId=$invoice.items[0].id; invoiceRowVersion=$invoice.rowVersion
    containerRowVersion=$container.rowVersion; quantityKg=5; netWeightKg=5; grossWeightKg=6; packageCount=5
    packaging='SACK'; commercialCbm=1.5
}
$receiptPath="$prefix/containers/$($container.id)/receipt"
$receiptPayload=@{warehouseId=$warehouse; rowVersion=$allocation.container.rowVersion}
$beforeFinalization=Request POST $receiptPath $receiptPayload 409
if ($beforeFinalization.code -ne 'SOURCE_USD_UNVERIFIED') { throw 'The warehouse must reject unverified CNY cost.' }
$invoice=Invoke-RestMethod "$base/api/purchases/$($invoice.id)" -Headers $headers
$path="$prefix/invoices/$($invoice.id)/partner-invoice"
$items=@($invoice.items | Sort-Object lineNumber)
$data=@{partnerInvoiceNumber="TEST-PARTNER-$tag"; partnerInvoiceDate=$partnerDate; originalCny=110001; rowVersion=$invoice.rowVersion;
    lines=@(@{invoiceLineId=$items[2].id;amountCny=90000},@{invoiceLineId=$items[1].id;amountCny=10000},@{invoiceLineId=$items[0].id;amountCny=10000})}
Request POST $path $data 400 | Out-Null
$data.originalCny=110000
$snapshot=Request POST $path $data
if ($snapshot.recordedUsdAmount -ne 14804.85 -or $snapshot.effectivePercent -ne 11.4 -or
    $snapshot.agreedCnyPerUsd -ne 7.43 -or $snapshot.baseCnyPerUsd -ne 6.67 -or
    $snapshot.supplierInvoiceDate -ne $supplierDate -or $snapshot.partnerInvoiceDate -ne $partnerDate) { throw 'Financial mismatch.' }
$expected=@(1345.90,1345.89,12113.06)
for ($index=0; $index -lt 3; $index++) {
    if ($snapshot.lines[$index].invoiceLineId -ne $items[$index].id -or $snapshot.lines[$index].amountUsd -ne $expected[$index]) {
        throw 'Line order, rounding or identity did not match the deterministic allocation.'
    }
}
$readBack=Invoke-RestMethod "$base/api/purchases/$($invoice.id)" -Headers $headers
$persistedTotal=[decimal]0
foreach ($line in $readBack.items) { $persistedTotal += [decimal]$line.goodsAmountUSD }
if ([decimal]$readBack.goodsTotal -ne [decimal]14804.85 -or $persistedTotal -ne [decimal]14804.85) { throw 'The invoice did not persist the reconciled line amounts.' }
$rateId=[guid]$snapshot.rateSourceId
Run-Sql "UPDATE dbo.ExchangeRates SET Rate=8.00 WHERE Id='$rateId' AND Source='SYNTHETIC PHASE 1B';" | Out-Null
$replay=Request POST $path $data
if ($replay.recordedUsdAmount -ne 14804.85 -or $replay.baseCnyPerUsd -ne 6.67) { throw 'Snapshot changed with market rate.' }
$receipt=Request POST $receiptPath $receiptPayload
if ($receipt.code -ne 'RECEIVED') { throw 'The warehouse rejected the matching certified CNY valuation.' }
$progress=Invoke-RestMethod "$base$prefix/invoices/$($invoice.id)/receipt-progress" -Headers $headers
if ($progress.complete -or $progress.receivedKg -ne 5 -or $progress.expectedKg -ne 15) { throw 'The CNY invoice receipt did not record the expected quantity.' }
Run-Sql "IF NOT EXISTS (SELECT 1 FROM dbo.InventoryMovements i WHERE i.PurchaseInvoiceItemId='$($items[0].id)' HAVING COUNT(*)=1 AND SUM(i.Quantity)=5 AND MIN(i.UnitCostUSD)=269.18) THROW 51001, 'Inventory cost did not match the frozen USD basis.', 1;" | Out-Null
$afterReceipt=Request POST $path $data
if ($afterReceipt.recordedUsdAmount -ne 14804.85 -or $afterReceipt.agreedCnyPerUsd -ne 7.43 -or
    ($afterReceipt.lines | ConvertTo-Json -Compress) -ne ($snapshot.lines | ConvertTo-Json -Compress)) { throw 'Receipt altered certified financial values.' }
$data.lines[1].amountCny=10001
$data.lines[2].amountCny=9999
Request POST $path $data 409 | Out-Null
$data.originalCny=100000
Request POST $path $data 409 | Out-Null
[ordered]@{ invoiceId=$invoice.id; supplierInvoiceDate=$supplierDate; partnerInvoiceDate=$partnerDate; cny=110000;
    baseRate=6.67; effectivePercent=11.4; effectiveRate=7.43; usd=14804.85;
    frozenAfterBaseRateChange=$true; changedFinalizationStatus=409; blockedUntilFinalization=$true;
    receivedKg=$progress.receivedKg; verifiedWarehouseUnitCostUsd=269.18; snapshotUnchangedAfterReceipt=$true;
    lines=$snapshot.lines; stableTieBreak=$true; rejectedWrongTotal=$true; rejectedChangedLines=$true } | ConvertTo-Json -Depth 6
