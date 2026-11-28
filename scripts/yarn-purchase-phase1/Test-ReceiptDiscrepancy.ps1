$ErrorActionPreference='Stop'
. "$PSScriptRoot/Assert-IsolatedApi.ps1"
Assert-YarnPurchasePhase1B
$fixture=& "$PSScriptRoot/Test-ContainerReceipt.ps1" -PrepareOnly | ConvertFrom-Json
$base='http://127.0.0.1:5224'
$session=Invoke-RestMethod "$base/api/auth/development-session"
$headers=@{Authorization="Bearer $($session.accessToken)"}
function Request($method, $path, $body=$null, $expected=200) {
    $params=@{Uri="$base$path";Method=$method;Headers=$headers;SkipHttpErrorCheck=$true}
    if ($null -ne $body) { $params.ContentType='application/json'; $params.Body=$body | ConvertTo-Json -Depth 9 -Compress }
    $r=Invoke-WebRequest @params
    if ($r.StatusCode -ne $expected) { throw "$method $path returned $($r.StatusCode): $($r.Content)" }
    if ($r.Content) { $r.Content | ConvertFrom-Json }
}
$prefix='/api/yarn-purchase-phase1'
$path="$prefix/containers/$($fixture.containerIds[0])/receipt"
$review=Request GET $path
$line=$review.cargo | Where-Object netWeightKg -eq 30
if (@($line).Count -ne 1) { throw 'Expected one 30 kg allocation.' }
$actual=@{allocationId=$line.id; netKg=20; grossKg=22; packages=20; reason='Synthetic partial receipt'}
$body=@{warehouseId=$fixture.warehouseId; rowVersion=$review.container.rowVersion; actual=@($actual)}
foreach($field in @('netKg','grossKg','packages')) {
    $invalid=$actual.Clone()
    $invalid[$field]=40
    $bad=$body.Clone(); $bad.actual=@($invalid)
    if ((Request POST $path $bad 409).code -ne 'INVALID_RECEIPT_ACTUAL') { throw "Oversize $field was not rejected." }
}
if ((Request POST $path $body).code -ne 'RECEIVED') { throw 'Partial receipt failed.' }
if ((Request POST $path $body).code -ne 'ALREADY_RECEIVED') { throw 'Duplicate partial receipt created a movement.' }
$conflicting=$body.Clone(); $conflicting.actual=@()
if ((Request POST $path $conflicting 409).code -ne 'RECEIPT_ALREADY_DIFFERS') { throw 'Conflicting receipt was accepted.' }
$invoicePath="$prefix/invoices/$($fixture.invoiceId)/receipt-progress"
$partial=Request GET $invoicePath
if ($partial.receivedKg -ne 20 -or $partial.complete) { throw 'Partial amount is incorrect.' }
$invoice=Request GET "/api/purchases/$($fixture.invoiceId)"
foreach ($id in @($fixture.containerIds | Select-Object -Skip 1)) {
    $otherPath="$prefix/containers/$id/receipt"
    $pending=Request GET $otherPath
    Request POST $otherPath @{warehouseId=$fixture.warehouseId;rowVersion=$pending.container.rowVersion} | Out-Null
}
$waiting=Request GET $invoicePath
$orderPath="/api/purchase-orders/$($invoice.purchaseOrderId)"
if ($waiting.receivedKg -ne 90 -or $waiting.complete -or (Request GET $orderPath).status -ne 'InCommerce') { throw 'A shortage was treated as completed.' }

$registered=Request GET $path
$fix=@{allocationId=$line.id;rowVersion=$registered.container.rowVersion;reason='Authorized synthetic arrival of remaining packages'}
$url="$base$path/reconcile"
$payload=$fix | ConvertTo-Json -Compress
$results=1,2 | ForEach-Object -Parallel {
    (Invoke-RestMethod $using:url -Method Post -Headers $using:headers -ContentType 'application/json' -Body $using:payload).code
}
if (($results | Sort-Object) -join ',' -ne 'ALREADY_RECONCILED,RECONCILED') { throw "Concurrent correction result: $results" }
$done=Request GET $invoicePath
if ($done.receivedKg -ne 100 -or !$done.complete -or (Request GET $orderPath).status -ne 'Completed') { throw 'Correction failed to complete the remaining quantity.' }
if ((Request GET "/api/purchases/$($fixture.invoiceId)").goodsTotal -ne $invoice.goodsTotal) { throw 'Receipt changed the invoice amount.' }
$final=Request GET $path
if (!$final.discrepancies[0].correctedAtUtc -or $final.discrepancies[0].actualGrossKg -ne 22 -or $final.discrepancies[0].actualPackages -ne 20) { throw 'The original measurements were not preserved.' }
[ordered]@{invoiceId=$fixture.invoiceId; receivedKg=@($partial.receivedKg,$waiting.receivedKg,$done.receivedKg);
    concurrentCorrection=$results; excessiveNetGrossAndPackagesRejected=$true; orderCompleted=$true} | ConvertTo-Json
