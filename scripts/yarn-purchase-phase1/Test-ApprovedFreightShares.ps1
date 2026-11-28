param([string]$Api = 'http://127.0.0.1:5225', [switch]$Finalize)
$ErrorActionPreference = 'Stop'
$phase = '/api/yarn-purchase-phase1'
$database = 'YarnTrade_LocalPurchaseRestore_ac221c709d'
$databaseGuid = '477634B1-6254-44CE-9656-0A9CE6D36C86'
$identity = Invoke-RestMethod "$Api/health/yarn-purchase-restore"
if ($identity.database -ne $database -or $identity.databaseGuid -ne $databaseGuid) { throw 'Wrong database for synthetic freight test.' }
$session = Invoke-RestMethod "$Api/api/auth/development-session"
$headers = @{ Authorization = "Bearer $($session.accessToken)" }
function Request($method, $path, $body = $null, $expected = 200) {
    $parameters = @{ Method = $method; Headers = $headers; SkipHttpErrorCheck = $true; TimeoutSec = 25 }
    if ($null -ne $body) { $parameters.ContentType = 'application/json'; $parameters.Body = ConvertTo-Json -InputObject $body -Depth 14 -Compress }
    $response = Invoke-WebRequest "$Api$path" @parameters
    if ($response.StatusCode -ne $expected) { throw "$method $path returned $($response.StatusCode): $($response.Content)" }
    if ($response.Content) { ConvertFrom-Json -InputObject $response.Content }
}

$order = [Guid]::NewGuid()
$tag = $order.ToString('N').Substring(0, 10)
$date = '2024-03-20'
$choices = Request GET '/api/commerce/workbench'
$supplier = [Guid]$choices.people.items[0].id
$yarn = [Guid]$choices.yarns.items[0].id
$contract = [Guid]((Request GET "$phase/contracts" | Where-Object effectiveFrom -le $date | Select-Object -First 1).id)
$seedResult = & sqlcmd -S . -E -d $database -b -Q @"
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
IF DB_NAME() <> N'$database' OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
    WHERE database_id=DB_ID() AND database_guid='$databaseGuid') THROW 51000, 'Wrong test database', 1;
DECLARE @actor uniqueidentifier=(SELECT Id FROM dbo.AspNetUsers WHERE Email=N'admin@yarntrade.local');
INSERT dbo.PurchaseOrders(Id,OrderNumber,OrderDate,Priority,Currency,RequestedByUserId,PreferredSupplierId,Status,CreatedAtUtc)
VALUES('$order','CBM-$tag','$date',0,2,@actor,'$supplier',2,SYSUTCDATETIME());
INSERT dbo.PurchaseOrderItems(Id,PurchaseOrderId,LineNumber,YarnItemId,DescriptionSnapshot,Quantity,Unit)
VALUES(NEWID(),'$order',1,'$yarn',N'SYNTHETIC CBM SHARE',70,N'KG');
"@
if ($LASTEXITCODE) { throw ($seedResult | Out-String) }

$invoice = Request POST "$phase/drafts" @{ internalNumber="CBM-$tag"; invoiceDate=$date; supplierId=$supplier; purchaseOrderId=$order; contractId=$contract;
    items=@(@{ yarnItemId=$yarn; netWeight=20; grossWeight=22; packageCount=2 }, @{ yarnItemId=$yarn; netWeight=50; grossWeight=55; packageCount=5 }) }
$id = $invoice.id
$path = "$phase/invoices/$id"
$bill = Request POST "$phase/bills" @{ id=[Guid]::NewGuid(); number="CBM-BILL-$tag" }
$containers = foreach ($number in 1..2) {
    Request POST "$phase/bills/$($bill.id)/containers" @{ id=[Guid]::NewGuid(); number="CBM-$tag-$number"; type='40HC'; verifiedPayloadKg=1000 }
}
foreach ($cargo in @(@{ line=0; container=0; net=10; cbm=30 },@{ line=1; container=0; net=50; cbm=20 },@{ line=0; container=1; net=10; cbm=1 })) {
    $record = Request GET "/api/purchases/$id"
    $items = @($record.items | Sort-Object lineNumber)
    $ci = $cargo.container
    $result = Request POST "$phase/containers/$($containers[$ci].id)/allocations" @{
        requestId=[Guid]::NewGuid(); invoiceLineId=$items[$cargo.line].id; invoiceRowVersion=$record.rowVersion;
        containerRowVersion=$containers[$ci].rowVersion; quantityKg=$cargo.net; netWeightKg=$cargo.net;
        grossWeightKg=($cargo.net + $cargo.net / 10); packageCount=$cargo.net/10; packaging='SACK'; commercialCbm=$cargo.cbm }
    $containers[$ci] = $result.container
}
$quoted = @(Request GET "$path/freight-shares")
if ($quoted.Count -ne 2 -or $quoted[0].amount -ne $null -or $quoted[0].totalCbm -ne '50') { throw 'Incorrect new-container quote.' }
if ((Request PUT "$path/freight/$($containers[0].id)" @{ amount=2000; currency='CNY' } 400).code -ne 'FREIGHT_CURRENCY_USD_REQUIRED') { throw 'Legacy entry accepted foreign freight currency.' }
$record = Request GET "/api/purchases/$id"
$edit = @{ rowVersion=$record.rowVersion; invoiceDate=$date; externalInvoiceNumber='CBM-SYNTHETIC'; supplierDispatchReference='DISPATCH-CBM'; payer='TEST';
    items=@($record.items | ForEach-Object { @{ id=$_.id; yarnItemId=$_.yarnItemId; netWeight=$_.netWeight; grossWeight=$_.grossWeight; packageCount=$_.packageCount; unitPriceCny='17.123456' } });
    freight=@(for ($i=0; $i -lt $quoted.Count; $i++) { $container=$quoted[$i]; @{ containerId=$container.containerId; amount=@(2000,900)[$i]; currency='USD';
        rowVersion=$container.rowVersion; rows=@($container.items | ForEach-Object { @{ id=$_.id; rowVersion=$_.rowVersion } }) } }) }
$saved = Request PUT "$path/approved-form" $edit
$reopened = @(Request GET "$path/freight-shares")
if (($reopened[0].items | Where-Object cbm -eq '30').amount -ne '1200' -or ($reopened[0].items | Where-Object cbm -eq '20').amount -ne '800' -or
    $reopened[1].items[0].amount -ne '900' -or $reopened[1].currency -ne 'USD') { throw 'CBM split or container separation failed.' }
$reloaded = Request GET "/api/purchases/$id"
if ((Compare-Object $record.items.id $reloaded.items.id) -or (Request GET "$path/header").supplierDispatchReference -ne 'DISPATCH-CBM') { throw 'In-place save lost line IDs or header.' }
if (@(Request GET "$path/approved-lines" | Where-Object unitPriceCny -eq '17.123456').Count -ne 2) { throw 'Exact draft prices were not recovered.' }
Request PUT "$path/approved-form" $edit 409 | Out-Null
$manual = @{ containerId=$reopened[0].containerId; amount=2000; currency='USD'; rowVersion=$reopened[0].rowVersion;
    rows=@($reopened[0].items | ForEach-Object { @{ id=$_.id; rowVersion=$_.rowVersion; percent=if($_.cbm -eq '30'){30}else{69} } }) }
$unknownAmount = $manual.Clone()
$unknownAmount.Remove('amount')
Request PUT "$path/freight-shares" @($unknownAmount) 400 | Out-Null
Request PUT "$path/freight-shares" @($manual) 400 | Out-Null
$badEdit = $edit.Clone()
$badEdit.rowVersion = $reloaded.rowVersion
$badEdit.supplierDispatchReference = 'MUST-NOT-COMMIT'
$badEdit.freight = @($manual)
Request PUT "$path/approved-form" $badEdit 400 | Out-Null
if ((Request GET "$path/header").supplierDispatchReference -ne 'DISPATCH-CBM') { throw 'Failed freight validation committed the header.' }
($manual.rows | Where-Object percent -eq 69).percent=70
$foreignCurrency = $manual.Clone()
$foreignCurrency.currency = 'CNY'
if ((Request PUT "$path/freight-shares" @($foreignCurrency) 400).code -ne 'FREIGHT_CURRENCY_USD_REQUIRED') { throw 'Foreign freight currency was accepted.' }
Request PUT "$path/freight-shares" @($manual) 204 | Out-Null
$reopened = @(Request GET "$path/freight-shares")
if (($reopened[0].items | Where-Object percent -eq '30').amount -ne '600' -or $reopened[1].items[0].amount -ne '900') { throw 'Manual allocation did not survive reload.' }
$userProfile = Invoke-RestMethod "$Api/api/auth/development-profile-session" -Method Post -ContentType 'application/json' -Body '{"profile":"user"}'
$userHeaders = @{ Authorization = "Bearer $($userProfile.accessToken)" }
$restricted = Invoke-WebRequest "$Api$path/freight-shares" -Headers $userHeaders -SkipHttpErrorCheck
if ($restricted.StatusCode -ne 403) { throw 'Restricted user can read the freight data.' }
if ($Finalize) {
    $record = Request GET "/api/purchases/$id"
    $warehouse = $choices.warehouses[0].id
    $receipt = @{ warehouseId=$warehouse; rowVersion=$containers[0].rowVersion }
    if ((Request POST "$phase/containers/$($containers[0].id)/receipt" $receipt).code -ne 'RECEIVED') { throw 'Could not receive before finalizing.' }
    $record = Request GET "/api/purchases/$id"
    $final = @{ partnerInvoiceNumber="CBM-FINAL-$tag"; partnerInvoiceDate=$date; originalCny='743'; rowVersion=$record.rowVersion;
        lines=@(@{ invoiceLineId=$record.items[0].id; amountCny='371.5' },@{ invoiceLineId=$record.items[1].id; amountCny='371.5' }) }
    Request POST "$path/partner-invoice" $final | Out-Null
    Request POST "$path/partner-invoice" $final | Out-Null
    $record = Request GET "/api/purchases/$id"
    if ($record.status -ne 'Posted' -or $record.internationalFreight -ne 2900 -or $record.grandTotal -ne 3000) { throw 'Freight was lost or counted twice.' }
    $reopened = @(Request GET "$path/freight-shares")
    if (($reopened[0].items | Where-Object cbm -eq '30').usdPerKg -ne '60' -or ($reopened[0].items | Where-Object cbm -eq '20').usdPerKg -ne '28' -or
        $reopened[1].items[0].usdPerKg -ne '90') { throw 'Booked freight was not apportioned by confirmed shares.' }
    $checks = & sqlcmd -S . -E -d $database -b -Q @"
IF DB_NAME() <> N'$database' OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
    WHERE database_id=DB_ID() AND database_guid='$databaseGuid') THROW 51000, 'Wrong test database', 1;
IF (SELECT SUM(CreditUSD) FROM dbo.PartnerLedgerEntries WHERE SourceDocumentId='$id') <> 3000
    THROW 51000, 'Duplicate or incomplete ledger posting.', 1;
IF (SELECT COUNT(*) FROM dbo.InventoryLayers WHERE PurchaseInvoiceItemId IN ('$($record.items[0].id)','$($record.items[1].id)')
    AND UnitInternationalFreightUSD IN (60,28)) <> 2 THROW 51000, 'Incorrect freight basis in stock.', 1;
IF NOT EXISTS (SELECT 1 FROM dbo.YarnPurchaseContainerFreight WHERE ContainerId='$($containers[1].id)' AND RateSourceId IS NULL
    AND Amount=900 AND Currency=1 AND BookedUsd=900 AND CurrencyPerUsd=1) THROW 51000, 'USD freight was converted.', 1;
"@
    if ($LASTEXITCODE) { throw ($checks | Out-String) }
}
[pscustomobject]@{ invoice=$id; isolatedDatabase=$identity.database; usdOnly=$true; cbmSplit=$true; stableLineIds=$true; headerReload=$true; manualValidation=$true; duplicateRejected=$true; restrictedUserRejected=$true; finalizedAndValued=$Finalize.IsPresent }
