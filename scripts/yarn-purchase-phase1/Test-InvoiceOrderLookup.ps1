$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$database = 'YarnTrade_LocalPurchaseRestore_ac221c709d'
$restoreGuid = '477634B1-6254-44CE-9656-0A9CE6D36C86'
$identity = Invoke-RestMethod 'http://127.0.0.1:5224/health/yarn-purchase-restore'
if ($identity.database -cne $database -or $identity.databaseGuid -ine $restoreGuid) { throw 'Incorrect restore.' }

function Sql($statement) {
    & sqlcmd -E -S . -d $database -b -Q @"
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
    WHERE database_id = DB_ID() AND database_guid = '$restoreGuid') THROW 51000, 'Incorrect restore', 1;
$statement
"@
    if ($LASTEXITCODE -ne 0) { throw 'Order lookup fixture SQL failed.' }
}

$orderPrefix = 'TEST-ROW-' + [Guid]::NewGuid().ToString('N').Substring(0, 10).ToUpperInvariant()
$matchId = [Guid]::NewGuid()
$otherId = [Guid]::NewGuid()
Sql @"
DECLARE @actor uniqueidentifier = (SELECT Id FROM dbo.AspNetUsers WHERE Email = N'admin@yarntrade.local');
DECLARE @supplier uniqueidentifier = (SELECT Id FROM dbo.Persons WHERE DisplayName = N'bb' AND IsActive = 1);
DECLARE @other uniqueidentifier = (SELECT TOP(1) Id FROM dbo.Persons WHERE IsActive = 1 AND Id <> @supplier ORDER BY Id);
DECLARE @yarn uniqueidentifier = (SELECT Id FROM dbo.YarnItems WHERE Code = N'1010' AND IsActive = 1);
BEGIN TRANSACTION;
INSERT dbo.PurchaseOrders(Id,OrderNumber,OrderDate,Priority,Currency,RequestedByUserId,PreferredSupplierId,Status,CreatedAtUtc)
VALUES('$matchId','$orderPrefix-Z-MATCH',CONVERT(date,GETDATE()),0,2,@actor,@supplier,2,SYSUTCDATETIME()),
      ('$otherId','$orderPrefix-A-OTHER',CONVERT(date,GETDATE()),0,2,@actor,@other,2,SYSUTCDATETIME());
INSERT dbo.PurchaseOrderItems(Id,PurchaseOrderId,LineNumber,YarnItemId,DescriptionSnapshot,Quantity,Unit)
VALUES(NEWID(),'$matchId',1,@yarn,N'Synthetic row lookup QA',20,N'KG'),
      (NEWID(),'$otherId',1,@yarn,N'Synthetic row lookup QA',20,N'KG');
COMMIT;
"@

try {
    $env:FORM_TEST_URL = 'http://127.1.0.1:5175'
    $env:FORM_TEST_INVOICE_ORDER_LOOKUP = '1'
    $env:FORM_TEST_ORDER_PREFIX = $orderPrefix
    & node (Join-Path $root 'frontend/tests/yarn-purchase-registered-preview.browser.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Order lookup browser regression failed.' }
} finally {
    Remove-Item Env:FORM_TEST_INVOICE_ORDER_LOOKUP, Env:FORM_TEST_ORDER_PREFIX
    Sql @"
DELETE FROM dbo.PurchaseOrders WHERE (Id = '$matchId' AND OrderNumber = '$orderPrefix-Z-MATCH')
    OR (Id = '$otherId' AND OrderNumber = '$orderPrefix-A-OTHER');
"@
}
