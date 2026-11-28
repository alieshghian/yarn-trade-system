param([switch]$PrepareOnly)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Assert-IsolatedApi.ps1"
Assert-YarnPurchasePhase1B
$base = 'http://127.0.0.1:5224'
$session = Invoke-RestMethod "$base/api/auth/development-session"
$headers = @{ Authorization = "Bearer $($session.accessToken)" }
$prefix = '/api/yarn-purchase-phase1'
$tag = [guid]::NewGuid().ToString('N').Substring(0, 12)
function Request($method, $path, $body = $null, $status = 200) {
    $args = @{ Uri = "$base$path"; Method = $method; Headers = $headers; SkipHttpErrorCheck = $true }
    if ($null -ne $body) {
        $args.ContentType = 'application/json'
        $args.Body = $body | ConvertTo-Json -Depth 9 -Compress
    }
    $reply = Invoke-WebRequest @args
    if ($reply.StatusCode -ne $status) { throw "$method $path returned $($reply.StatusCode): $($reply.Content)" }
    if ($reply.Content) { $reply.Content | ConvertFrom-Json }
}
$lookup = Request GET '/api/commerce/workbench'
$warehouse = [guid]$lookup.warehouses[0].id
$yarn = [guid]$lookup.yarns.items[0].id
if ($warehouse -eq [guid]::Empty -or $yarn -eq [guid]::Empty) { throw 'Isolated fixtures require an active warehouse and yarn.' }
function New-Invoice($suffix, $supplier, $kg, $purchaseOrderId = $null) {
    Request POST '/api/purchases' @{
        internalNumber = "TEST-PHASE1B-$tag-$suffix"; invoiceDate = '2026-11-27'; supplierId = $supplier
        purchaseOrderId = $purchaseOrderId; currency = 'USD'; goodsTotal = $kg; grandTotal = $kg; totalNetWeight = $kg; totalGrossWeight = $kg * 1.1
        totalPackages = $kg; items = @(@{ lineNumber = 1; yarnItemId = $yarn; originalDescription = "Synthetic yarn $suffix"
            unit = 'KG'; netWeight = $kg; grossWeight = $kg * 1.1; packageCount = $kg; unitPriceUSD = 1; goodsAmountUSD = $kg })
    } 201
}
$bill = Request POST "$prefix/bills" @{ id = [guid]::NewGuid(); number = "TEST-1B-$tag" }
$supplier = $lookup.people.items[0].id
$order = Request POST '/api/purchase-orders' @{
    orderNumber = "TEST-PHASE1B-$tag"; orderDate = '2026-11-27'; currency = 'USD'
    preferredSupplierId = $supplier
    items = @(@{ yarnItemId = $yarn; descriptionSnapshot = 'Synthetic Phase 1B'; quantity = 100; unit = 'KG'; estimatedUnitPrice = 1 })
} 201
$orderPath = "/api/purchase-orders/$($order.id)"
$submitted = Request POST "$orderPath/submit?rowVersion=$([uri]::EscapeDataString($order.rowVersion))"
$order = Request POST "$orderPath/accept?rowVersion=$([uri]::EscapeDataString($submitted.rowVersion))"
$first = New-Invoice A $supplier 100 $order.id
$second = New-Invoice B $lookup.people.items[1].id 10
$containers = @()
for ($index = 0; $index -lt 3; ++$index) {
    $container = Request POST "$prefix/bills/$($bill.id)/containers" @{
        id = [guid]::NewGuid(); number = "TEST-1B-$tag-$index"; type = '40HC'; verifiedPayloadKg = 1000 }
    $weight = @(30,35,35)[$index]
    $contributions = @(@{ invoice = $first; kg = $weight })
    if ($index -eq 0) { $contributions += @{ invoice = $second; kg = 10 } }
    foreach ($part in $contributions) {
        $kg = $part.kg
        $currentInvoice = Request GET "/api/purchases/$($part.invoice.id)"
        $allocation = Request POST "$prefix/containers/$($container.id)/allocations" @{
            requestId = [guid]::NewGuid(); invoiceLineId = $part.invoice.items[0].id
            invoiceRowVersion = $currentInvoice.rowVersion; containerRowVersion = $container.rowVersion
            quantityKg = $kg; netWeightKg = $kg; grossWeightKg = $kg * 1.1; packageCount = $kg
            packaging = 'SACK'; commercialCbm = $kg * 0.3
        }
        $container = $allocation.container
    }
    $containers += $container
}
if ($PrepareOnly) {
    [ordered]@{ invoiceId = $first.id; secondInvoiceId = $second.id; containerIds = @($containers.id); warehouseId = $warehouse } | ConvertTo-Json
    return
}
$draft = Request GET "/api/purchases/$($first.id)"
$lineId = $draft.items[0].id
$draft.items[0].originalDescription = 'Updated allocated yarn'
$editPath = "/api/purchases/$($first.id)?rowVersion=$([uri]::EscapeDataString($draft.rowVersion))"
$edited = Request PUT $editPath $draft
if ($edited.items[0].id -ne $lineId -or $edited.items[0].originalDescription -ne 'Updated allocated yarn') {
    throw 'Allocated draft edit changed identity or failed to persist.'
}
$edited.items[0].netWeight = 99
$editPath = "/api/purchases/$($first.id)?rowVersion=$([uri]::EscapeDataString($edited.rowVersion))"
Request PUT $editPath $edited 409 | Out-Null
$ledgerBefore = (& sqlcmd -E -S . -d YarnTrade_Phase1_20261127_173e8f -b -h -1 -W -Q 'SET NOCOUNT ON; SELECT COUNT(*) FROM dbo.PartnerLedgerEntries;').Trim()
$progress = @()
$raceCodes = @()
for ($index = 0; $index -lt 3; ++$index) {
    $container = $containers[$index]
    $path = "$prefix/containers/$($container.id)/receipt"
    $review = Request GET $path
    if ($review.receipt -or $review.cargo.Count -ne @(2,1,1)[$index]) { throw 'Unexpected review payload.' }
    $body = @{ warehouseId = $warehouse; rowVersion = $review.container.rowVersion }
    if ($index -eq 0) {
        $raceUrl = "$base$path"
        $payload = $body | ConvertTo-Json -Compress
        $raceCodes = 1,2 | ForEach-Object -Parallel {
            (Invoke-RestMethod $using:raceUrl -Method Post -Headers $using:headers -ContentType 'application/json' -Body $using:payload).code
        }
        if (($raceCodes | Sort-Object) -join ',' -ne 'ALREADY_RECEIVED,RECEIVED') { throw "Race failed: $raceCodes" }
    } elseif ((Request POST $path $body).code -ne 'RECEIVED') { throw 'Receipt failed.' }
    if ((Request POST $path $body).code -ne 'ALREADY_RECEIVED') { throw 'Repeat posted twice.' }
    $state = Request GET "$prefix/invoices/$($first.id)/receipt-progress"
    if ($state.receivedKg -ne @(30,65,100)[$index] -or $state.complete -ne ($index -eq 2)) { throw 'Incorrect completion.' }
    $orderState = Request GET $orderPath
    if ($orderState.status -ne @('InCommerce','InCommerce','Completed')[$index]) { throw 'Incorrect order completion.' }
    $progress += $state.receivedKg
}
$mixed = Request GET "$prefix/invoices/$($second.id)/receipt-progress"
if (!$mixed.complete -or $mixed.receivedKg -ne 10) { throw 'Other supplier was not received.' }
$ledgerAfter = (& sqlcmd -E -S . -d YarnTrade_Phase1_20261127_173e8f -b -h -1 -W -Q 'SET NOCOUNT ON; SELECT COUNT(*) FROM dbo.PartnerLedgerEntries;').Trim()
if ($ledgerBefore -ne $ledgerAfter) { throw 'Physical receipt modified financial entries.' }
$reopened = Request GET "/api/purchases/$($first.id)"
if ($reopened.goodsTotal -ne 100 -or $reopened.items[0].goodsAmountUSD -ne 100) { throw 'Physical receipt modified cost.' }
[ordered]@{ progressKg = $progress; otherSupplierKg = $mixed.receivedKg; simultaneous = $raceCodes;
    orderStatus = 'Completed'; allocatedDraftEdited = $true; partnerLedgerCount = $ledgerAfter; invoiceId = $first.id; containerIds = @($containers.id); warehouseId = $warehouse } | ConvertTo-Json
