param([string]$BrowserEvidencePath)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/Assert-IsolatedApi.ps1"
Assert-YarnPurchasePhase1B
$fixture=& "$PSScriptRoot/Test-ContainerReceipt.ps1" -PrepareOnly | ConvertFrom-Json
$base='http://127.0.0.1:5224'
$invoice=[guid]$fixture.invoiceId
$container=[guid]$fixture.containerIds[0]
$privateContainer=[guid]$fixture.containerIds[1]
$profileParams=@{Uri="$base/api/auth/development-profile-session";Method='Post';ContentType='application/json';Body='{"profile":"user"}'}
$resetSyntheticProfile=@"
SET QUOTED_IDENTIFIER ON;
IF DB_NAME()<>'YarnTrade_Phase1_20261127_173e8f' THROW 51000,'Wrong database',1;
DELETE ur FROM dbo.AspNetUserRoles ur JOIN dbo.AspNetRoles r ON r.Id=ur.RoleId
JOIN dbo.AspNetUsers u ON u.Id=ur.UserId
WHERE u.Id='7c911e64-3099-4b17-90ad-993d1c387d09'
AND u.Email='development.user@yarntrade.invalid' AND r.Name='Partner';
"@
& sqlcmd -E -S . -d YarnTrade_Phase1_20261127_173e8f -b -Q $resetSyntheticProfile | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Synthetic user preparation failed.' }
$initialSession=Invoke-RestMethod @profileParams
$sql=@"
SET QUOTED_IDENTIFIER ON; IF DB_NAME()<>'YarnTrade_Phase1_20261127_173e8f' THROW 51000,'Wrong database',1;
DECLARE @contract uniqueidentifier, @partner uniqueidentifier;
SELECT TOP 1 @contract=v.Id,@partner=v.PartnerPersonId
FROM dbo.BusinessContractVersions v JOIN dbo.PurchaseInvoices p ON p.BusinessContractVersionId=v.Id
JOIN dbo.YarnPurchaseCurrencySnapshots s ON p.Id=s.PurchaseInvoiceId
WHERE p.InternalNumber LIKE 'TEST-PHASE1B-FX-%' AND v.ContractName='SYNTHETIC PHASE 1B'
ORDER BY v.VersionNumber DESC;
IF @partner IS NULL THROW 51001,'Run the finance fixture first.',1;
DECLARE @actor uniqueidentifier='7c911e64-3099-4b17-90ad-993d1c387d09';
IF NOT EXISTS(SELECT 1 FROM dbo.AspNetUsers WHERE Id=@actor AND Email='development.user@yarntrade.invalid')
    THROW 51001,'Wrong test profile.',1;
UPDATE dbo.AspNetUsers SET PersonId=@partner WHERE Id=@actor;
INSERT dbo.AspNetUserRoles (UserId,RoleId)
SELECT @actor,r.Id FROM dbo.AspNetRoles r WHERE r.Name='Partner'
AND NOT EXISTS(SELECT 1 FROM dbo.AspNetUserRoles p WHERE p.UserId=@actor AND p.RoleId=r.Id);
UPDATE dbo.PurchaseInvoices SET BusinessContractVersionId=@contract WHERE Id='$invoice' AND InternalNumber LIKE 'TEST-PHASE1B-%';
"@
& sqlcmd -E -S . -d YarnTrade_Phase1_20261127_173e8f -b -Q $sql | Write-Host
if ($LASTEXITCODE -ne 0) { throw 'Test-only partnership setup failed.' }
$session=Invoke-RestMethod "$base/api/auth/refresh" -Method Post -ContentType 'application/json' -Body (@{refreshToken=$initialSession.refreshToken} | ConvertTo-Json -Compress)
$headers=@{Authorization="Bearer $($session.accessToken)"}
$prefix="$base/api/yarn-purchase-phase1/partner/containers"
$visible=Invoke-RestMethod "$prefix/$container" -Headers $headers
if ($visible.total -ne 1 -or $visible.items[0].invoiceId -ne "$invoice" -or $visible.items[0].netWeightKg -ne 30) {
    throw 'Partner returned unrelated cargo or omitted authorized cargo.'
}
$blocked=Invoke-WebRequest "$base/api/yarn-purchase-phase1/containers/$container/receipt" -Headers $headers -SkipHttpErrorCheck
if ($blocked.StatusCode -ne 403) { throw 'Partner could access the unrestricted receipt endpoint.' }
$admin=Invoke-RestMethod "$base/api/auth/development-session"
$adminHeaders=@{Authorization="Bearer $($admin.accessToken)"}
$pdf=[Text.StringBuilder]::new("%PDF-1.4`n")
$offsets=[Collections.Generic.List[int]]::new()
foreach($body in @('<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Resources << >> /Contents 4 0 R >>',
    "<< /Length 0 >>`nstream`n`nendstream")) {
    $offsets.Add($pdf.Length)
    [void]$pdf.Append("$($offsets.Count) 0 obj`n$body`nendobj`n")
}
$xref=$pdf.Length
[void]$pdf.Append("xref`n0 5`n0000000000 65535 f `n")
foreach($offset in $offsets) { [void]$pdf.Append($offset.ToString('D10',[Globalization.CultureInfo]::InvariantCulture)+" 00000 n `n") }
[void]$pdf.Append("trailer`n<< /Size 5 /Root 1 0 R >>`nstartxref`n$xref`n%%EOF`n")
$bytes=[Text.Encoding]::ASCII.GetBytes($pdf.ToString())
$file=Join-Path ([IO.Path]::GetTempPath()) ("yarn-phase1b-"+[guid]::NewGuid()+".pdf")
$privateFile=Join-Path ([IO.Path]::GetTempPath()) ("yarn-private-"+[guid]::NewGuid()+".pdf")
[IO.File]::WriteAllBytes($file,$bytes)
[IO.File]::WriteAllBytes($privateFile,$bytes)
try {
    $shared=Invoke-RestMethod "$base/api/attachments" -Method Post -Headers $adminHeaders -Form @{
        file=Get-Item -LiteralPath $file; entityType='PurchaseInvoice'; entityId="$invoice"; documentType='PackingList' }
    $private=Invoke-RestMethod "$base/api/attachments" -Method Post -Headers $adminHeaders -Form @{
        file=Get-Item -LiteralPath $privateFile; entityType='PurchaseInvoice'; entityId=$fixture.secondInvoiceId; documentType='PackingList' }
} finally { Remove-Item -LiteralPath $file,$privateFile }
function Link-Document($owner,$place,$doc) {
    Invoke-RestMethod "$base/api/yarn-purchase-phase1/invoices/$owner/shipment-documents" -Method Post -Headers $adminHeaders -ContentType 'application/json' -Body (
        @{ containerId=$place; attachmentId=$doc; category='PackingList' } | ConvertTo-Json -Compress)
}
$linked=Link-Document $invoice $container $shared.id
$retry=Link-Document $invoice $container $shared.id
if ($linked.id -ne $retry.id) { throw 'Duplicate packing list link.' }
Link-Document $invoice $privateContainer $shared.id | Out-Null
Link-Document $fixture.secondInvoiceId $container $private.id | Out-Null
$docs=Invoke-RestMethod "$prefix/$container/documents" -Headers $headers
if ($docs.total -ne 1 -or $docs.items[0].id -ne $shared.id) { throw 'Partner document list leaked a private packing list.' }
$download=Invoke-WebRequest "$prefix/$container/documents/$($shared.id)" -Headers $headers
$downloadHash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($download.Content))
if ($downloadHash -ne [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))) { throw 'Download content mismatch.' }
$denied=Invoke-WebRequest "$prefix/$container/documents/$($private.id)" -Headers $headers -SkipHttpErrorCheck
if ($denied.StatusCode -ne 404) { throw 'Private attachment could be downloaded.' }
$review=Invoke-RestMethod "$base/api/yarn-purchase-phase1/containers/$container/receipt" -Headers $adminHeaders
$receipt=Invoke-RestMethod "$base/api/yarn-purchase-phase1/containers/$container/receipt" -Method Post -Headers $adminHeaders -ContentType 'application/json' -Body (
    @{ warehouseId=$fixture.warehouseId; rowVersion=$review.container.rowVersion } | ConvertTo-Json -Compress)
if ($receipt.code -ne 'RECEIVED') { throw 'Could not generate the mixed report fixture.' }
$publicNumber=(Invoke-RestMethod "$base/api/purchases/$invoice" -Headers $adminHeaders).internalNumber
$privateNumber=(Invoke-RestMethod "$base/api/purchases/$($fixture.secondInvoiceId)" -Headers $adminHeaders).internalNumber
$reportUrl="$base/api/reports/yarn-transactions"
$report=Invoke-RestMethod $reportUrl -Headers $headers
$own=@($report.rows | Where-Object documentNumber -eq $publicNumber)
if ($own.Count -ne 1 -or $own[0].quantityIn -ne 30 -or @($report.rows | Where-Object documentNumber -eq $privateNumber).Count) {
    throw 'The partner report did not filter the private shipment contribution.'
}
$csv=Invoke-WebRequest "${reportUrl}?format=csv" -Headers $headers
$csvText=if($csv.Content -is [byte[]]){[Text.Encoding]::UTF8.GetString($csv.Content)}else{$csv.Content}
if (!$csvText.Contains($publicNumber) -or $csvText.Contains($privateNumber)) { throw 'The exported report scope is incorrect.' }
$checks=Invoke-WebRequest "$base/api/reports/checks-due?through=2026-11-28" -Headers $headers -SkipHttpErrorCheck
if ($checks.StatusCode -ne 403) { throw 'Unscoped check report was accessible.' }
try {
if ($BrowserEvidencePath) {
    $env:YARN_PARTNER_ACCESS=$session.accessToken
    $env:YARN_PARTNER_REFRESH=$session.refreshToken
    $env:YARN_PARTNER_EVIDENCE=$BrowserEvidencePath
    $env:YARN_PARTNER_FIXTURE=@{containerId="$container";visibleInvoice=$publicNumber;privateInvoice=$privateNumber;
        sharedFile=[IO.Path]::GetFileName($file);privateFile=[IO.Path]::GetFileName($privateFile)} | ConvertTo-Json -Compress
    try {
        & node "$PSScriptRoot/../../frontend/tests/yarn-partner-report.browser.mjs" | Write-Host
        if ($LASTEXITCODE -ne 0) { throw 'Partner browser acceptance failed.' }
    } finally {
        Remove-Item Env:YARN_PARTNER_ACCESS,Env:YARN_PARTNER_REFRESH,Env:YARN_PARTNER_EVIDENCE,Env:YARN_PARTNER_FIXTURE
    }
}
# Remove the synthetic invoice's test ownership before checking the container with no visible allocation.
& sqlcmd -E -S . -d YarnTrade_Phase1_20261127_173e8f -b -Q "SET QUOTED_IDENTIFIER ON; IF DB_NAME()<>'YarnTrade_Phase1_20261127_173e8f' THROW 51000,'Wrong database',1; UPDATE dbo.PurchaseInvoices SET BusinessContractVersionId=NULL WHERE Id='$invoice' AND InternalNumber LIKE 'TEST-PHASE1B-%';" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Test scope change failed.' }
$hidden=Invoke-WebRequest "$prefix/$privateContainer" -Headers $headers -SkipHttpErrorCheck
if ($hidden.StatusCode -ne 404) { throw 'Private-only container was exposed.' }
[ordered]@{ mixedVisibleLines=$visible.total; visibleNetKg=$visible.items[0].netWeightKg;
    partnerReportQty=$own[0].quantityIn; csvScopeVerified=$true; unrelatedCheckStatus=$checks.StatusCode; partnerDocumentCount=$docs.total; privateAttachmentStatus=$denied.StatusCode; documentContentVerified=$true; adminReceiptStatus=$blocked.StatusCode; privateOnlyStatus=$hidden.StatusCode } | ConvertTo-Json
} finally {
    & sqlcmd -E -S . -d YarnTrade_Phase1_20261127_173e8f -b -Q $resetSyntheticProfile | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic partner role cleanup failed.' }
}
