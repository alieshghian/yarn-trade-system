param([switch]$KeepFixtures, [switch]$CheckCapacityTolerance)
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:5224'
$prefix = '/api/yarn-purchase-phase1'
$database = 'YarnTrade_LocalPurchaseRestore_ac221c709d'
$restoreGuid = '477634B1-6254-44CE-9656-0A9CE6D36C86'
$identity = Invoke-RestMethod "$base/health/yarn-purchase-restore"
if ($identity.database -ne $database -or $identity.databaseGuid -ne $restoreGuid) { throw 'Incorrect restore.' }

function Sql($statement) {
    $result = & sqlcmd -E -S . -d $database -b -W -h -1 -s '|' -Q @"
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
IF DB_NAME() <> N'$database' OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
    WHERE database_id = DB_ID() AND database_guid = '$restoreGuid') THROW 51000, 'Incorrect restore', 1;
$statement
"@
    if ($LASTEXITCODE -ne 0) { throw ($result -join "`n") }
    $result | Where-Object { $_.Trim() }
}

$session = Invoke-RestMethod "$base/api/auth/development-session"
$headers = @{ Authorization = "Bearer $($session.accessToken)" }
function Request($method, $path, $data = $null, $expected = 200) {
    $parameters = @{ Method = $method; Headers = $headers; SkipHttpErrorCheck = $true }
    if ($null -ne $data) {
        $parameters.ContentType = 'application/json; charset=utf-8'
        $parameters.Body = [Text.Encoding]::UTF8.GetBytes(($data | ConvertTo-Json -Depth 10 -Compress))
    }
    $response = Invoke-WebRequest "$base$path" @parameters
    if ($response.StatusCode -ne $expected) { throw "$method $path returned $($response.StatusCode) $($response.Content)" }
    if ($response.Content) { $response.Content | ConvertFrom-Json }
}

$tag = 'TEST-TRANSPORT-' + [Guid]::NewGuid().ToString('N').Substring(0, 10).ToUpperInvariant()
$order = [Guid]::NewGuid()
$roadOrder = [Guid]::NewGuid()
$mixedOrder = [Guid]::NewGuid()
$overageOrder = [Guid]::NewGuid()
$people = (Request GET '/api/commerce/workbench').people.items
$supplier = [Guid]$people[0].id
$secondSupplier = [Guid]($people | Where-Object { $_.id -ne $supplier } | Select-Object -First 1).id
if ($secondSupplier -eq [Guid]::Empty) { throw 'The shared freight check requires two distinct suppliers.' }
$contract = (Request GET "$prefix/contracts" | Where-Object { ([DateTime]$_.effectiveFrom).Date -le [DateTime]::Today } | Select-Object -First 1).id
$yarn, $packaging, $cbm = ((Sql @"
SELECT TOP 1 c.YarnId, c.PackagingId, c.CbmPerTon
FROM YarnPackagingCoefficients c JOIN YarnItems y ON y.Id = c.YarnId AND y.IsActive = 1
JOIN YarnDefinitionReferences r ON r.Id = c.PackagingId WHERE r.Name = N'گونی' ORDER BY c.YarnId, c.PackagingId;
"@) -split '\|')
if (!$yarn -or !$contract) { throw 'The restore needs a valid yarn packaging coefficient and contract.' }
Sql @"
BEGIN TRANSACTION;
DECLARE @actor uniqueidentifier = (SELECT Id FROM dbo.AspNetUsers WHERE Email = N'admin@yarntrade.local');
INSERT dbo.PurchaseOrders(Id,OrderNumber,OrderDate,Priority,Currency,RequestedByUserId,PreferredSupplierId,Status,CreatedAtUtc)
VALUES('$order','$tag',CONVERT(date,GETDATE()),0,2,@actor,'$supplier',2,SYSUTCDATETIME()),
      ('$roadOrder','$tag-ROAD',CONVERT(date,GETDATE()),0,2,@actor,'$supplier',2,SYSUTCDATETIME()),
      ('$mixedOrder','$tag-MIX',CONVERT(date,GETDATE()),0,2,@actor,'$secondSupplier',2,SYSUTCDATETIME());
INSERT dbo.PurchaseOrderItems(Id,PurchaseOrderId,LineNumber,YarnItemId,DescriptionSnapshot,Quantity,Unit)
VALUES(NEWID(),'$order',1,'$yarn',N'Synthetic transport test',2000,N'KG'),
      (NEWID(),'$roadOrder',1,'$yarn',N'Synthetic road transport test',1000,N'KG'),
      (NEWID(),'$mixedOrder',1,'$yarn',N'Synthetic mixed transport test',2000,N'KG');
COMMIT;
"@

try {
$definition = Request GET "/api/yarns/$yarn"
$reference = $definition.definition.packaging | Where-Object packagingId -eq $packaging
$coefficient = [decimal]$cbm
$weight = if ($reference.cbmPerTonBasis -eq 'gross') { 1100 } else { 1000 }
$volume = [Math]::Round($weight * $coefficient / 1000, 6, [MidpointRounding]::AwayFromZero)
$payload = @{
    invoice = @{ internalNumber=$tag; invoiceDate=[DateTime]::Today.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture); supplierId=$supplier; purchaseOrderId=$order; contractId=$contract
        items = @(1..3 | ForEach-Object { @{ yarnItemId=$yarn; netWeight=1000; grossWeight=1100; packageCount=1; unitPriceCny=21.125 } }) }
    billRosters = @(@{ number="$tag-B"; containers=@("$tag-SEA","$tag-RAIL","$tag-TRUCK","$tag-FUTURE") })
    containers = @(
        @{ id=[Guid]::NewGuid(); billNumber="$tag-S"; number="$tag-SEA"; type='40HQ'; transportMode='SEA'; verifiedPayloadKg=27000; freightUsd=100.25; lines=@(@{ index=0; packaging='SACK'; packagingId=$packaging; cbm=$volume }) },
        @{ id=[Guid]::NewGuid(); billNumber="$tag-R"; number="$tag-RAIL"; type='40GP'; transportMode='RAIL'; verifiedPayloadKg=27000; freightUsd=75; lines=@(@{ index=1; packaging='SACK'; packagingId=$packaging; cbm=$volume }) },
        @{ id=[Guid]::NewGuid(); billNumber="$tag-T"; truckNumber="$tag-TRUCK"; type='TRUCK'; transportMode='ROAD'; verifiedPayloadKg=22000; freightUsd=50; lines=@(@{ index=2; packaging='SACK'; packagingId=$packaging; cbm=$volume }) }
    )
}
$payload.containers[2].number = 'INVALID-CONTAINER-ON-ROAD'
Request POST "$prefix/shipment-drafts" $payload 400 | Out-Null
$payload.containers[2].Remove('number')
Request POST "$prefix/shipment-drafts" $payload 400 | Out-Null
foreach ($vehicle in $payload.containers) { $vehicle.billNumber = "$tag-B" }
$mixed = Request POST "$prefix/shipment-drafts" $payload 400
if ($mixed.error -notlike '*فقط یک شماره تراک*') { throw 'A road waybill must reject a mixed roster.' }
$road = $payload.containers[2]
$road.billNumber = "$tag-T"
$road.lines[0].index = 0
$roadInvoice = $payload.invoice.Clone()
$roadInvoice.internalNumber = "$tag-ROAD"
$roadInvoice.purchaseOrderId = $roadOrder
$roadInvoice.items = @($payload.invoice.items[2])
$roadPayload = @{ invoice=$roadInvoice; containers=@($road); billRosters=@(@{number="$tag-T";containers=@($road.truckNumber)}) }
$payload.invoice.items = @($payload.invoice.items[0..1])
$payload.containers = @($payload.containers[0..1])
$payload.containers[1].type = '20GP'
Request POST "$prefix/shipment-drafts" $payload 400 | Out-Null
$payload.containers[1].type = '40GP'
$payload.billRosters[0].containers = @("$tag-SEA","$tag-RAIL",'')
Request POST "$prefix/shipment-drafts" $payload 400 | Out-Null
$payload.billRosters[0].containers[2] = "$tag-FUTURE"
$payload.containers[0].rate = @{ baseUsd=100; extraUsd=0.25 }
$payload.containers[0].priorCbm = 0
$partialFailure = Request POST "$prefix/shipment-drafts" $payload 409
if ($partialFailure.error -notlike '*نیمه‌پر*') { throw 'Saving a partially loaded container requires acknowledgement.' }
$payload.containers[0].confirmPartial = $true
$payload.containers[0].Remove('rate')
$payload.containers[0].Remove('freightUsd')
$missingRate = Request POST "$prefix/shipment-drafts" $payload 409
if ($missingRate.error -notlike '*کرایه*الزامی*') { throw 'A shipment cannot be saved without its freight.' }
$payload.containers[0].rate = @{ baseUsd=100; extraUsd=0.25 }
$payload.invoice.items[0].unitPriceCny = $null
Request POST "$prefix/shipment-drafts" $payload 409 | Out-Null
$payload.invoice.items[0].unitPriceCny = 21.125
$payload.containers[1].rate = @{ baseUsd=75; extraUsd=0 }
$id = (Request POST "$prefix/shipment-drafts" $payload).id
$roadId = (Request POST "$prefix/shipment-drafts" $roadPayload).id
$mixedInvoice = $payload.invoice.Clone()
$mixedInvoice.internalNumber = "$tag-MIX"
$mixedInvoice.purchaseOrderId = $mixedOrder
$mixedInvoice.supplierId = $secondSupplier
$mixedLine = $payload.invoice.items[0].Clone()
$mixedLine.netWeight = 2000
$mixedLine.grossWeight = 2200
$mixedInvoice.items = @($mixedLine,$payload.invoice.items[1])
$mixedSea = $payload.containers[0].Clone()
$mixedSea.id = [Guid]::NewGuid()
$mixedSea.priorCbm = $volume
$mixedSea.Remove('rate')
$mixedSea.lines = @($mixedSea.lines[0].Clone())
$mixedSea.lines[0].cbm = $volume * 2
$mixedTruck = $road.Clone()
$mixedTruck.id = [Guid]::NewGuid()
$mixedTruck.truckNumber = "$tag-MTRUCK"
$mixedTruck.billNumber = "$tag-MT"
$mixedTruck.lines = @($road.lines[0].Clone())
$mixedTruck.lines[0].index = 1
$mixedId = (Request POST "$prefix/shipment-drafts" @{
    invoice = $mixedInvoice; containers = @($mixedSea,$mixedTruck)
    billRosters = @($payload.billRosters[0], @{number="$tag-MT";containers=@($mixedTruck.truckNumber)})
}).id
$mixedRows = (Request GET "$prefix/invoices/$mixedId/allocations").items
if (@($mixedRows).Count -ne 2 -or ($mixedRows.billNumber | Sort-Object -Unique).Count -ne 2) {
    throw 'Mixed transport requires independent sea and truck waybills.'
}
$rows = (Request GET "$prefix/invoices/$id/allocations").items
$freight = Request GET "$prefix/invoices/$id/freight-shares"
$nextPreview = Request POST "$prefix/shipment-freight-preview" @(
    @{id=[Guid]::NewGuid(); billNumber="$tag-B"; number="$tag-FUTURE"; type='40HQ'},
    @{id=[Guid]::NewGuid(); billNumber="$tag-B"; number="$tag-RAIL"; type='40GP'})
if (!($nextPreview | Where-Object { $_.baseUsd -eq '100' -and $_.extraUsd -eq '0.25' -and !$_.cargo.Count }) -or
    !($nextPreview | Where-Object { $_.baseUsd -eq '75' -and $_.cargo.Count -eq 1 })) {
    throw 'Unused waybill slots inherit their equipment type rate and other types remain separate.'
}
$shared = $freight | Where-Object containerNumber -eq $mixedSea.number
if (!$shared.shared -or $shared.tariff.base -ne '100' -or $shared.tariff.extra -ne '0.25' -or
    @($shared.items | Where-Object { $_.invoiceNumber -eq $tag -and $_.amount -eq '33.416667' }).Count -ne 1 -or
    @($shared.items | Where-Object { $_.invoiceNumber -eq "$tag-MIX" -and $_.amount -eq '66.833333' }).Count -ne 1) {
    throw 'The second invoice must share the original USD charge in proportion to CBM.'
}
$roadRows = (Request GET "$prefix/invoices/$roadId/allocations").items
if (($rows.transportMode -join ',') -ne 'SEA,RAIL' -or $rows[0].truckNumber -or $rows[1].truckNumber -or
    @($roadRows).Count -ne 1 -or $roadRows[0].transportMode -ne 'ROAD' -or $roadRows[0].truckNumber -ne "$tag-TRUCK" -or
    $roadRows[0].billRosterJson -ne (ConvertTo-Json -InputObject @($road.truckNumber) -Compress)) { throw 'API transport readback mismatch.' }
$expectedRoster = ConvertTo-Json -InputObject $payload.billRosters[0].containers -Compress
if (@($rows | Where-Object { $_.billRosterJson -ne $expectedRoster -or $_.billNumber -ne "$tag-B" }).Count -or
    @($rows | Where-Object { [decimal]$_.cbmPerTon -ne $coefficient }).Count) { throw 'API roster or CBM coefficient mismatch.' }
Request POST "$prefix/shipment-drafts" $payload 409 | Out-Null
Request POST "$prefix/shipment-drafts" $roadPayload 409 | Out-Null
Request POST "$prefix/shipment-roster/check" @{number="$tag-B";containers=@("$tag-SEA","$tag-RAIL","$tag-FUTURE")} 204 | Out-Null
$billConflict = Request POST "$prefix/shipment-roster/check" @{number="$tag-B";containers=@("$tag-TRUCK");truck=$true} 409
if ($billConflict.code -ne 'BILL_NUMBER_CONFLICT') { throw 'A sea bill reused for a truck must identify the bill number conflict.' }
$truckBillConflict = Request POST "$prefix/shipment-roster/check" @{number="$tag-T";containers=@("$tag-OTHERTRUCK");truck=$true} 409
if ($truckBillConflict.code -ne 'BILL_NUMBER_CONFLICT') { throw 'A different truck cannot claim an existing road bill number.' }
Request POST "$prefix/shipment-roster/check" @{number="$tag-T";containers=@("$tag-TRUCK");truck=$true} 204 | Out-Null
$equalBill = Request POST "$prefix/shipment-roster/check" @{number='۱۲۳۴';containers=@('1234');truck=$true} 400
if ($equalBill.code -ne 'BILL_NUMBER_CONFLICT') { throw 'A road waybill number must differ from its own truck number.' }
Request POST "$prefix/shipment-roster/check" @{number="$tag-OTHER";containers=@("$tag-FUTURE")} 409 | Out-Null
Request POST "$prefix/shipment-roster/check" @{number="$tag-B";containers=@("$tag-SEA"," $tag-sea")} 400 | Out-Null
$existing = Request GET "$prefix/shipment-equipment?number=$tag-RAIL"
$planned = Request GET "$prefix/shipment-equipment?number=$tag-FUTURE"
if ($existing.containerType -ne '40GP' -or $existing.transportMode -ne 'RAIL' -or $existing.verifiedPayloadKg -ne 27000 -or
    $planned.containerType -or $planned.roster.number -ne "$tag-B" -or ($planned.roster.containers -join '|') -ne ($payload.billRosters[0].containers -join '|')) {
    throw 'Registered and planned equipment must resolve the complete roster.'
}
$bill = Request GET "$prefix/shipment-bill?number=$tag-B"
if (!$bill.id -or $bill.billNumber -ne "$tag-B" -or @(Request GET "/api/attachments?entityType=YarnPurchaseBillOfLading&entityId=$($bill.id)").Count) {
    throw 'The new bill must have a distinct, initially empty attachment list.'
}
$sqlRows = Sql @"
SELECT c.TransportMode, c.ContainerType, COUNT_BIG(s.AllocationId)
FROM dbo.YarnPurchaseShipmentContainers c JOIN dbo.YarnPurchaseCargoAllocations a ON a.ShipmentContainerId = c.Id
JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
LEFT JOIN dbo.YarnPurchaseContainerFreightShares s ON s.AllocationId = a.Id
WHERE i.PurchaseInvoiceId IN ('$id','$roadId') GROUP BY c.TransportMode, c.ContainerType ORDER BY c.TransportMode;
"@
if (($sqlRows -join ',') -ne 'RAIL|40GP|1,ROAD|TRUCK|1,SEA|40HC|1') { throw "SQL transport or freight mismatch: $sqlRows" }
if ($CheckCapacityTolerance) {
    $item = Request GET '/api/system-lookups/yarns/by-code?code=1010'
    $profile = (Request GET "/api/yarns/$($item.id)").definition.packaging | Where-Object packagingName -eq 'گونی'
    $limit = ($profile.vehicleLoads | Where-Object vehicle -eq '40HQ').grossKg
    if ($limit -ne 21000 -or $profile.cbmPerTonBasis -ne 'gross') { throw 'Expected the restored 21-ton yarn reference.' }
    Sql @"
BEGIN TRANSACTION;
DECLARE @actor uniqueidentifier = (SELECT Id FROM dbo.AspNetUsers WHERE Email = N'admin@yarntrade.local');
INSERT dbo.PurchaseOrders(Id,OrderNumber,OrderDate,Priority,Currency,RequestedByUserId,PreferredSupplierId,Status,CreatedAtUtc)
VALUES('$overageOrder','$tag-O',CONVERT(date,GETDATE()),0,2,@actor,'$supplier',2,SYSUTCDATETIME());
INSERT dbo.PurchaseOrderItems(Id,PurchaseOrderId,LineNumber,YarnItemId,DescriptionSnapshot,Quantity,Unit)
VALUES(NEWID(),'$overageOrder',1,'$($item.id)',N'Synthetic capacity test',20000,N'KG');
COMMIT;
"@
    $testLine = @{ yarnItemId=$item.id; netWeight=20000; grossWeight=22890; packageCount=600; unitPriceCny=21.125 }
    $assignment = @{ index=0; packaging='SACK'; packagingId=$profile.packagingId; cbm=0 }
    $vehicle = @{ id=[Guid]::NewGuid(); billNumber="$tag-OVERAGE"; number="$tag-OVERAGE"; type='40HQ'; transportMode='SEA'; freightUsd=100; lines=@($assignment) }
    $invoice = $payload.invoice.Clone()
    $invoice.internalNumber = "$tag-OVERAGE"
    $invoice.purchaseOrderId = $overageOrder
    $invoice.items = @($testLine)
    $testPayload = @{invoice=$invoice; containers=@($vehicle); billRosters=@(@{number="$tag-OVERAGE"; containers=@("$tag-OVERAGE")})}
    function Set-TestWeight([decimal]$gross) {
        $testLine.grossWeight = $gross
        $assignment.cbm = [Math]::Round($gross * [decimal]$profile.cbmPerTon / 1000, 6, [MidpointRounding]::AwayFromZero)
    }
    Set-TestWeight 22890
    $unconfirmed = Request POST "$prefix/shipment-drafts" $testPayload 409
    if ($unconfirmed.error -notlike '*تأیید*') { throw "Expected overage confirmation: $($unconfirmed.error)" }
    $vehicle.confirmOverage = $true
    Set-TestWeight 23100
    $overTen = Request POST "$prefix/shipment-drafts" $testPayload 409
    if ($overTen.error -notlike '*۱۰ درصد*') { throw "Expected ten-percent limit: $($overTen.error)" }
    Set-TestWeight 27001
    $overGross = Request POST "$prefix/shipment-drafts" $testPayload 409
    if ($overGross.error -notlike '*وزن ناخالص*') { throw "Expected the hard gross limit: $($overGross.error)" }
    Set-TestWeight 22890
    $accepted = (Request POST "$prefix/shipment-drafts" $testPayload).id
    $allocation = (Request GET "$prefix/invoices/$accepted/allocations").items[0]
    if ($allocation.verifiedPayloadKg -ne 27000 -or $allocation.commercialCbm -ne $assignment.cbm) {
        throw 'Expected the confirmed overage and automatic 27000 kg equipment limit.'
    }
    'PASS: automatic equipment capacity, confirmed 9% overage, and rejection at 10% or over gross limit'
}
"PASS: separate road waybill, complete container roster, duplicate protection, attachments and freight SQL readback ($tag)"
} finally {
    if (!$KeepFixtures) {
        Sql @"
BEGIN TRANSACTION;
DECLARE @invoices TABLE (Id uniqueidentifier PRIMARY KEY);
INSERT @invoices SELECT Id FROM dbo.PurchaseInvoices
    WHERE (PurchaseOrderId = '$order' AND InternalNumber = '$tag')
       OR (PurchaseOrderId = '$roadOrder' AND InternalNumber = '$tag-ROAD')
       OR (PurchaseOrderId = '$mixedOrder' AND InternalNumber = '$tag-MIX')
       OR (PurchaseOrderId = '$overageOrder' AND InternalNumber = '$tag-OVERAGE');
DECLARE @allocations TABLE (Id uniqueidentifier PRIMARY KEY);
INSERT @allocations SELECT a.Id FROM dbo.YarnPurchaseCargoAllocations a
    JOIN dbo.PurchaseInvoiceItems i ON i.Id = a.PurchaseInvoiceItemId
    JOIN @invoices f ON f.Id = i.PurchaseInvoiceId;
DELETE FROM dbo.YarnPurchaseContainerFreightShares WHERE AllocationId IN (SELECT Id FROM @allocations);
DELETE FROM dbo.YarnPurchaseContainerFreight WHERE InvoiceId IN (SELECT Id FROM @invoices);
DELETE FROM dbo.YarnPurchaseCargoAllocations WHERE Id IN (SELECT Id FROM @allocations);
DELETE FROM dbo.PurchaseInvoices WHERE Id IN (SELECT Id FROM @invoices);
DELETE c FROM dbo.YarnPurchaseShipmentContainers c JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id = c.BillOfLadingId
    WHERE (b.BillNumber = '$tag-B' AND c.ContainerNumber IN ('$tag-SEA','$tag-RAIL'))
       OR (b.BillNumber = '$tag-T' AND c.ContainerNumber = '$tag-TRUCK')
       OR (b.BillNumber = '$tag-MB' AND c.ContainerNumber = '$tag-MSEA')
       OR (b.BillNumber = '$tag-MT' AND c.ContainerNumber = '$tag-MTRUCK')
       OR (b.BillNumber = '$tag-OVERAGE' AND c.ContainerNumber = '$tag-OVERAGE');
DELETE FROM dbo.YarnPurchaseBillsOfLading WHERE BillNumber IN ('$tag-B','$tag-T','$tag-MB','$tag-MT','$tag-OVERAGE');
DELETE FROM dbo.PurchaseOrders WHERE (Id = '$order' AND OrderNumber = '$tag')
    OR (Id = '$roadOrder' AND OrderNumber = '$tag-ROAD') OR (Id = '$mixedOrder' AND OrderNumber = '$tag-MIX')
    OR (Id = '$overageOrder' AND OrderNumber = '$tag-O');
COMMIT;
"@ | Out-Null
    }
}
