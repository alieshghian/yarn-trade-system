$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Assert-IsolatedApi.ps1"
Assert-YarnPurchasePhase1B
$base='http://127.0.0.1:5224'
$auth=Invoke-RestMethod "$base/api/auth/development-session"
$headers=@{Authorization="Bearer $($auth.accessToken)"}
$tag=([guid]::NewGuid().ToString('N')).Substring(0,10)
$prefix='/api/yarn-purchase-phase1'
function Request($method,$path,$body=$null,[int]$expected=200,[bool]$authorized=$true) {
    $parameters=@{Uri="$base$path"; Method=$method; SkipHttpErrorCheck=$true}
    if ($authorized) { $parameters.Headers=$headers }
    if ($null -ne $body) {
        $parameters.ContentType='application/json'
        $parameters.Body=$body | ConvertTo-Json -Depth 8 -Compress
    }
    $response=Invoke-WebRequest @parameters
    if ($response.StatusCode -ne $expected) { throw "$method $path returned $($response.StatusCode) (expected $expected): $($response.Content)" }
    if ($response.Content) { $response.Content | ConvertFrom-Json }
}
function New-SyntheticInvoice($supplier,$suffix) {
    Request POST '/api/purchases' @{
        supplierId=$supplier; internalNumber="TEST-PHASE1-$tag-$suffix"; invoiceDate='2026-11-27'
        currency='USD'; goodsTotal=90; grandTotal=90; totalNetWeight=90; totalGrossWeight=99; totalPackages=9
        items=@(@{lineNumber=1; originalDescription='Phase 1 synthetic cargo'; unit='KG'; netWeight=90; grossWeight=99; packageCount=9; unitPriceUSD=1; goodsAmountUSD=90})
    } 201
}
function New-Allocation($invoice,$container,$kg,$packages,$packaging="SACK") {
    $invoice = Request GET "/api/purchases/$($invoice.id)"
    @{
        requestId=[guid]::NewGuid(); invoiceLineId=$invoice.items[0].id
        invoiceRowVersion=$invoice.rowVersion; containerRowVersion=$container.rowVersion
        quantityKg=$kg; packageCount=$packages; netWeightKg=$kg; grossWeightKg=$kg*1.1
        commercialCbm=$kg*0.02; packaging=$packaging; lengthMm=500; widthMm=500; heightMm=500
    }
}
Request POST "$prefix/bills" @{id=[guid]::NewGuid(); number="UNAUTHORIZED-$tag"} 401 $false | Out-Null
$bill=Request POST "$prefix/bills" @{id=[guid]::NewGuid(); number="TEST-$tag-A"}
$otherBill=Request POST "$prefix/bills" @{id=[guid]::NewGuid(); number="TEST-$tag-B"}
if ($bill.id -eq $otherBill.id) { throw 'Distinct bills resolved to the same record.' }
$container=Request POST "$prefix/bills/$($bill.id)/containers" @{
    id=[guid]::NewGuid(); number="TEST-$tag-001"; type='40HC'; verifiedPayloadKg=100
}
$otherContainer=Request POST "$prefix/bills/$($bill.id)/containers" @{
    id=[guid]::NewGuid(); number="TEST-$tag-002"; type='40HC'; verifiedPayloadKg=100
}
$people=(Request GET '/api/commerce/workbench').people.items
$invoiceA=New-SyntheticInvoice $people[0].id 'A'
$invoiceB=New-SyntheticInvoice $people[1].id 'B'
$path="$prefix/containers/$($container.id)/allocations"
$otherPath="$prefix/containers/$($otherContainer.id)/allocations"
$intent=New-Allocation $invoiceA $container 30 3
$first=Request POST $path $intent
$retry=Request POST $path $intent
if ($first.allocation.id -ne $retry.allocation.id -or $first.container.rowVersion -ne $retry.container.rowVersion) { throw 'Retry changed the allocation.' }
$changed=$intent.Clone()
$changed.commercialCbm=33
Request POST $path $changed 409 | Out-Null
$multi=Request POST $path (New-Allocation $invoiceB $first.container 20 2)
$split=Request POST $otherPath (New-Allocation $invoiceA $otherContainer 60 6)
$bad=New-Allocation $invoiceB $multi.container 10 1
$bad.grossWeightKg=$bad.netWeightKg
Request POST $path $bad 400 | Out-Null
Request POST $path (New-Allocation $invoiceA $multi.container 1 0) 409 | Out-Null
Request POST $otherPath (New-Allocation $invoiceB $split.container 40 4) 409 | Out-Null
Request POST $path (New-Allocation $invoiceB $container 1 0) 409 | Out-Null

$raceUrl="$base$path"
$attempts=@((New-Allocation $invoiceB $multi.container 30 3),(New-Allocation $invoiceB $multi.container 30 3))
$statuses=$attempts | ForEach-Object -Parallel {
    (Invoke-WebRequest $using:raceUrl -Method POST -Headers $using:headers -ContentType 'application/json' -Body ($_ | ConvertTo-Json -Depth 8 -Compress) -SkipHttpErrorCheck).StatusCode
}
if (($statuses | Sort-Object) -join ',' -ne '200,409') { throw "Unexpected simultaneous result: $statuses" }
$visualContainer=Request POST "$prefix/bills/$($otherBill.id)/containers" @{
    id=[guid]::NewGuid(); number="TEST-$tag-MIXED"; type='40HC'; verifiedPayloadKg=100
}
$visualInvoice=New-SyntheticInvoice $people[0].id 'MIXED'
$visualPath="$prefix/containers/$($visualContainer.id)/allocations"
foreach ($item in @(@('CARTON',14),@('SACK',15),@('PALLET',16))) {
    $cargo=New-Allocation $visualInvoice $visualContainer 20 2 $item[0]
    $cargo.commercialCbm=$item[1]
    $visualContainer=(Request POST $visualPath $cargo).container
}
$visualRows=Request GET "$prefix/invoices/$($visualInvoice.id)/allocations?page=1&pageSize=2"
if ($visualRows.total -ne 3 -or $visualRows.items.Count -ne 2) { throw 'Allocation read is not paged.' }
$reopened=Request GET "/api/purchases/$($invoiceA.id)"
if ($reopened.goodsTotal -ne 90 -or $reopened.items[0].netWeight -ne 90) { throw 'Allocation changed the original invoice.' }
[ordered]@{testTag=$tag; bills=2; containers=3; invoices=3; suppliers=2; invalidGross=400; capacityAndLineLimit=409;
    reusedRequest=200; changedRetry=409; concurrentResults=$statuses; anonymous=401; reopenedValid=$true; invoiceId=$invoiceA.id; mixedInvoiceId=$visualInvoice.id; mixedContainer=$visualContainer.containerNumber} | ConvertTo-Json
