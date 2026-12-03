param([switch]$CheckOptionalOrder)
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:5224'
$database = 'YarnTrade_LocalPurchaseRestore_ac221c709d'
$restoreGuid = '477634B1-6254-44CE-9656-0A9CE6D36C86'
$identity = Invoke-RestMethod "$base/health/yarn-purchase-restore"
if ($identity.database -cne $database -or $identity.databaseGuid -ine $restoreGuid) { throw 'Incorrect restore.' }

function Sql($statement) {
    $result = & sqlcmd -E -S . -d $database -b -W -h -1 -s '|' -Q @"
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
IF DB_NAME() <> N'$database' OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
    WHERE database_id = DB_ID() AND database_guid = '$restoreGuid') THROW 51000, 'Incorrect restore', 1;
$statement
"@
    if ($LASTEXITCODE -ne 0) { throw ($result -join " ") }
    return $result
}

$session = Invoke-RestMethod "$base/api/auth/development-session"
$headers = @{ Authorization = "Bearer $($session.accessToken)" }
function Request($method, $path, $body, $expected = 200) {
    $parameters = @{ Method = $method; Headers = $headers; SkipHttpErrorCheck = $true }
    if ($null -ne $body) {
        $parameters.ContentType = 'application/json; charset=utf-8'
        $parameters.Body = $body | ConvertTo-Json -Depth 8 -Compress
    }
    $response = Invoke-WebRequest "$base$path" @parameters
    if ($response.StatusCode -ne $expected) { throw "$method $path returned $($response.StatusCode): $($response.Content)" }
    if ($response.Content) { return $response.Content | ConvertFrom-Json }
}

$variants = (Request GET '/api/system-lookups/yarnVariants?q=1010' $null).items
$first = $variants | Where-Object { $_.code -eq '1010' -and $_.colorCode -eq '۱۲۰۰' } | Select-Object -First 1
$second = $variants | Where-Object { $_.id -eq $first.id -and $_.colorCode -eq '۱۴۰۰' } | Select-Object -First 1
if (!$first.colorId -or !$second.colorId -or $first.colorId -eq $second.colorId) { throw 'Expected two distinct catalog colors.' }
$yarnId = [guid]$first.id
$contract = (Request GET '/api/yarn-purchase-phase1/contracts' $null) | Where-Object { $_.effectiveFrom -le '2026-11-27' } | Select-Object -First 1
if (!$contract.id) { throw 'No effective contract available in the test restore.' }
$supplier = [guid]((Request GET '/api/commerce/workbench' $null).people.items[0].id)
$order = [guid]::NewGuid()
$tag = $order.ToString('N').Substring(0, 12)
$number = "TEST-COLOR-$tag"
$fixtureCreated = $false
try {
    Sql @"
BEGIN TRANSACTION;
DECLARE @actor uniqueidentifier = (SELECT Id FROM dbo.AspNetUsers WHERE Email = N'admin@yarntrade.local');
INSERT dbo.PurchaseOrders(Id,OrderNumber,OrderDate,Priority,Currency,RequestedByUserId,PreferredSupplierId,Status,CreatedAtUtc)
VALUES('$order','$number','2026-11-27',0,2,@actor,'$supplier',2,SYSUTCDATETIME());
INSERT dbo.PurchaseOrderItems(Id,PurchaseOrderId,LineNumber,YarnItemId,DescriptionSnapshot,Quantity,Unit)
VALUES(NEWID(),'$order',1,'$yarnId',N'SYNTHETIC YARN COLOR TEST',50,N'KG');
COMMIT;
"@ | Out-Null
    $fixtureCreated = $true
    $line = @{ yarnItemId = $yarnId; netWeight = 1; grossWeight = 2; packageCount = 1; yarnColorId = [guid]::NewGuid() }
    $draft = @{ internalNumber = $number; invoiceDate = '2026-11-27'; supplierId = $supplier; purchaseOrderId = $order;
        contractId = $contract.id; paymentTerms = '30'; payer = 'شریک چینی'; items = @($line) }
    $rejected = Request POST '/api/yarn-purchase-phase1/drafts' $draft 400
    if ($rejected.code -cne 'PURCHASE_YARN_COLOR_MISMATCH') { throw 'Invalid color was not rejected by the catalog check.' }
    $line.yarnColorId = $first.colorId
    $invoice = Request POST '/api/yarn-purchase-phase1/drafts' $draft
    $detail = Request GET "/api/purchases/$($invoice.id)" $null
    if ($detail.items[0].originalSpecification -cne $first.colorCode) { throw 'Color did not round-trip after save.' }
    $line.id = $detail.items[0].id
    $line.yarnColorId = $second.colorId
    $updated = Request PUT "/api/yarn-purchase-phase1/invoices/$($invoice.id)/approved-form" @{
        rowVersion = $detail.rowVersion; invoiceDate = $draft.invoiceDate; items = @($line)
    }
    $detail = Request GET "/api/purchases/$($updated.id)" $null
    if ($detail.items[0].originalSpecification -cne $second.colorCode) { throw 'Color did not round-trip after edit.' }
    'PASS isolated API and SQL round-trip for colors 1200 and 1400, with invalid color rejected'
    if ($CheckOptionalOrder) {
        $settingsPath = '/api/yarn-purchase-phase1/form-settings'
        $original = Request GET $settingsPath $null
        $direct = $null
        try {
            $directNumber = "TEST-DIRECT-$tag"
            $directLine = $line.Clone()
            $directLine.Remove('id')
            $directInput = $draft.Clone()
            $directInput.internalNumber = $directNumber
            $directInput.purchaseOrderId = $null
            $directInput.items = @($directLine)
            Request PUT $settingsPath @{ requireOrder = $true } | Out-Null
            Request POST '/api/yarn-purchase-phase1/drafts' $directInput 400 | Out-Null
            Request PUT $settingsPath @{ requireOrder = $false } | Out-Null
            $direct = Request POST '/api/yarn-purchase-phase1/drafts' $directInput
            $directDetail = Request GET "/api/purchases/$($direct.id)" $null
            if ($directDetail.purchaseOrderId -or $directDetail.orderNumber -or $directDetail.items[0].originalSpecification -cne $second.colorCode) {
                throw 'Orderless draft did not persist correctly.'
            }
            $directLine.id = $directDetail.items[0].id
            $directLine.yarnColorId = $first.colorId
            Request PUT $settingsPath @{ requireOrder = $true } | Out-Null
            $null = Request PUT "/api/yarn-purchase-phase1/invoices/$($direct.id)/approved-form" @{
                rowVersion = $directDetail.rowVersion; invoiceDate = $directInput.invoiceDate; items = @($directLine)
            }
            $directDetail = Request GET "/api/purchases/$($direct.id)" $null
            if ($directDetail.items[0].originalSpecification -cne $first.colorCode) { throw 'An existing orderless draft could not be edited.' }
            'PASS required-order rejection, orderless save and later edit, with an ordered invoice still supported'
        } finally {
            Request PUT $settingsPath $original | Out-Null
            if ($direct) {
                $version = (Request GET "/api/purchases/$($direct.id)" $null).rowVersion
                Request DELETE "/api/yarn-purchase-phase1/drafts/$($direct.id)?rowVersion=$([Uri]::EscapeDataString($version))" $null 204
            }
        }
    }
} finally {
    if ($fixtureCreated) {
        $id = Sql "SELECT CONVERT(varchar(36),Id) FROM dbo.PurchaseInvoices WHERE PurchaseOrderId='$order' AND InternalNumber='$number';"
        if ($id) {
            $version = (Request GET "/api/purchases/$id" $null).rowVersion
            Request DELETE "/api/yarn-purchase-phase1/drafts/${id}?rowVersion=$([Uri]::EscapeDataString($version))" $null 204
        }
        Sql @"
BEGIN TRANSACTION;
DELETE FROM dbo.PurchaseOrderItems WHERE PurchaseOrderId='$order';
DELETE FROM dbo.PurchaseOrders WHERE Id='$order' AND OrderNumber='$number';
COMMIT;
"@ | Out-Null
    }
}
