param([string]$EvidencePath, [datetime]$TestDate = [datetime]'2024-03-21')
$ErrorActionPreference = 'Stop'
$api = 'http://127.0.0.1:5224'
$phase = '/api/yarn-purchase-phase1'
$db = 'YarnTrade_LocalPurchaseRestore_ac221c709d'
$databaseGuid = '477634B1-6254-44CE-9656-0A9CE6D36C86'
$identity = Invoke-RestMethod "$api/health/yarn-purchase-restore"
if ($identity.database -ne $db -or $identity.databaseGuid -ne $databaseGuid) { throw 'Wrong test API identity' }
$session = Invoke-RestMethod "$api/api/auth/development-session" -TimeoutSec 40
$headers = @{ Authorization = "Bearer $($session.accessToken)" }
function Request($method, $path, $body = $null, $expected = 200) {
    $parameters = @{ Method = $method; Headers = $headers; SkipHttpErrorCheck = $true; TimeoutSec = 25 }
    if ($null -ne $body) {
        $parameters.ContentType = 'application/json'
        $parameters.Body = $body | ConvertTo-Json -Depth 12 -Compress
    }
    $result = Invoke-WebRequest "$api$path" @parameters
    if ($result.StatusCode -ne $expected) { throw "$method $path returned $($result.StatusCode): $($result.Content)" }
    if ($result.Content) { $result.Content | ConvertFrom-Json }
}
function Sql($body) {
    $lines = sqlcmd -E -S . -d $db -b -W -h -1 -Q @"
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> N'$db' OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
    WHERE database_id=DB_ID() AND database_guid='$databaseGuid') THROW 51000, 'Wrong test database', 1;
$body
"@
    if ($LASTEXITCODE -ne 0) { throw ($lines | Out-String) }
    $lines
}

$order = [Guid]::NewGuid()
$contract = [Guid]::NewGuid()
$tag = $order.ToString('N').Substring(0, 12)
$lookups = Request GET '/api/commerce/workbench'
$supplier = [Guid]$lookups.people.items[0].id
$warehouse = [Guid]$lookups.warehouses[0].id
$yarn = [Guid]$lookups.yarns.items[0].id
$date = $TestDate.ToString('yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
Sql @"
INSERT dbo.Investors(Id,InvestorCode,LegalName,PersonType,CreatedAtUtc)
 SELECT i.Id,i.InvestorCode,i.LegalName,i.PersonType,i.CreatedAtUtc
 FROM YarnTrade.dbo.Investors i JOIN YarnTrade.dbo.BusinessContractVersions c ON i.Id IN (c.PrimaryInvestorId,c.PartnerInvestorId)
 WHERE c.VersionNumber=1 AND NOT EXISTS(SELECT 1 FROM dbo.Investors active WHERE active.Id=i.Id);
INSERT dbo.BusinessContractVersions(Id,VersionNumber,ContractName,EffectiveFrom,BaseCurrency,BusinessStructure,
 PartnerPersonId,PrimaryInvestorId,PartnerInvestorId,OwnershipParty1Percent,OwnershipParty2Percent,NormalSaleProfitParty1Percent,NormalSaleProfitParty2Percent,
 CreditSaleProfitParty1Percent,CreditSaleProfitParty2Percent,LossParty1Percent,LossParty2Percent,CostResponsibilitiesJson,
 CashSalesAllowed,CreditSalesAllowed,ReceivablesFinancingAllowed,PartnerEntitlementCreatedWhen,CashSaleClaimPayableWhen,
 CreditSaleClaimPayableWhen,UseActualTransactionFxRate,SeparateFxPurchaseAndPartnerRemittance,CarryPartnerOverpaymentToCurrentAccount,CreatedAtUtc)
SELECT '$contract',(SELECT MAX(VersionNumber)+1 FROM dbo.BusinessContractVersions),N'SYNTHETIC FREIGHT $tag',EffectiveFrom,BaseCurrency,BusinessStructure,
 '$supplier',PrimaryInvestorId,PartnerInvestorId,OwnershipParty1Percent,OwnershipParty2Percent,NormalSaleProfitParty1Percent,NormalSaleProfitParty2Percent,
 CreditSaleProfitParty1Percent,CreditSaleProfitParty2Percent,LossParty1Percent,LossParty2Percent,CostResponsibilitiesJson,
 CashSalesAllowed,CreditSalesAllowed,ReceivablesFinancingAllowed,PartnerEntitlementCreatedWhen,CashSaleClaimPayableWhen,
 CreditSaleClaimPayableWhen,UseActualTransactionFxRate,SeparateFxPurchaseAndPartnerRemittance,CarryPartnerOverpaymentToCurrentAccount,SYSUTCDATETIME()
FROM YarnTrade.dbo.BusinessContractVersions WHERE VersionNumber=1 AND PrimaryInvestorId IS NOT NULL AND PartnerInvestorId IS NOT NULL;
IF @@ROWCOUNT <> 1 THROW 51000,'Live contract is missing.',1;
DECLARE @actor uniqueidentifier=(SELECT Id FROM dbo.AspNetUsers WHERE Email=N'admin@yarntrade.local');
INSERT dbo.PurchaseOrders(Id,OrderNumber,OrderDate,Priority,Currency,RequestedByUserId,PreferredSupplierId,Status,CreatedAtUtc)
 VALUES('$order','TEST-FR-$tag','$date',0,2,@actor,'$supplier',2,SYSUTCDATETIME());
INSERT dbo.PurchaseOrderItems(Id,PurchaseOrderId,LineNumber,YarnItemId,DescriptionSnapshot,Quantity,Unit)
 VALUES(NEWID(),'$order',1,'$yarn',N'SYNTHETIC FREIGHT',100,N'KG');
"@ | Out-Null

$draft = Request POST "$phase/drafts" @{ internalNumber="TEST-FREIGHT-$tag"; invoiceDate=$date; supplierId=$supplier;
    purchaseOrderId=$order; contractId=$contract; supplierDispatchReference='SYNTHETIC'; payer='SYNTHETIC';
    items=@(@{ yarnItemId=$yarn; netWeight=100; grossWeight=105; packageCount=10 }) }
$id = $draft.id
$path = "$phase/invoices/$id"
$bill = Request POST "$phase/bills" @{ id=[Guid]::NewGuid(); number="TEST-FREIGHT-BILL-$tag" }
$containers = foreach ($index in 1..2) {
    $container = Request POST "$phase/bills/$($bill.id)/containers" @{
        id=[Guid]::NewGuid(); number="TEST-FREIGHT-$tag-$index"; type='40HC'; verifiedPayloadKg=1000 }
    $invoice = Request GET "/api/purchases/$id"
    $allocated = Request POST "$phase/containers/$($container.id)/allocations" @{
        requestId=[Guid]::NewGuid(); invoiceLineId=$invoice.items[0].id; invoiceRowVersion=$invoice.rowVersion;
        containerRowVersion=$container.rowVersion; quantityKg=50; netWeightKg=50; grossWeightKg=52.5; packageCount=5;
        packaging='SACK'; commercialCbm=1 }
    $allocated.container
}
Request PUT "$path/freight/$($containers[0].id)" @{ amount='667'; currency='CNY' } 400 | Out-Null
Request PUT "$path/freight/$($containers[0].id)" @{ amount='100'; currency='USD' } 204
Request PUT "$path/freight/$($containers[1].id)" @{ amount='50'; currency='USD' } 204
Request PUT "$path/freight/$($containers[1].id)" @{ amount='100'; currency='USD' } 409 | Out-Null
$saved = Request GET "$path/freight"
if ($saved.rows.total -ne 2 -or ($saved.totals | Where-Object currency -eq 'USD').amount -ne '150') { throw 'Freight did not survive reload' }
$before = Request POST "$phase/containers/$($containers[0].id)/receipt" @{ warehouseId=$warehouse; rowVersion=$containers[0].rowVersion }
if ($before.code -ne 'RECEIVED' -or (Request GET "$path/receipt-progress").receivedKg -ne 50) { throw 'Physical receipt is coupled to finance' }
Sql "IF EXISTS(SELECT 1 FROM dbo.InventoryMovements m JOIN dbo.PurchaseInvoiceItems i ON i.Id=m.PurchaseInvoiceItemId WHERE i.PurchaseInvoiceId='$id') THROW 51000,'Unpriced goods became stock',1;" | Out-Null

$invoice = Request GET "/api/purchases/$id"
$financial = @{ partnerInvoiceNumber="TEST-FREIGHT-FX-$tag"; partnerInvoiceDate=$date; originalCny='7430';
    rowVersion=$invoice.rowVersion; lines=@(@{ invoiceLineId=$invoice.items[0].id; amountCny='7430' }) }
$rates = Sql "SELECT COUNT(*) FROM dbo.ExchangeRates WHERE RateDate='$date' AND FromCurrency=1 AND ToCurrency=2 AND IsFinal=1;"
if ([int]$rates -eq 0) {
    if ((Request POST "$path/partner-invoice" $financial 409).code -ne 'FINAL_USD_CNY_RATE_REQUIRED') { throw 'Missing FX was accepted' }
}
Sql @"
IF NOT EXISTS(SELECT 1 FROM dbo.ExchangeRates WHERE RateDate='$date' AND FromCurrency=1 AND ToCurrency=2)
 INSERT dbo.ExchangeRates(Id,RateDate,FromCurrency,ToCurrency,Rate,Source,IsFinal,CreatedAtUtc)
 VALUES(NEWID(),'$date',1,2,6.67,'SYNTHETIC FREIGHT FX',1,SYSUTCDATETIME());
"@ | Out-Null
$tax = Sql "SELECT COUNT(*) FROM dbo.YarnPurchaseTaxTerms WHERE EffectiveFrom<='$date';"
if ([int]$tax -eq 0) {
    if ((Request POST "$path/partner-invoice" $financial 409).code -ne 'TAX_TERMS_REQUIRED') { throw 'Missing tax terms were accepted' }
    Sql "INSERT dbo.YarnPurchaseTaxTerms(EffectiveFrom,VatPercent,RecordedBy)
        SELECT '$date',13,Id FROM dbo.AspNetUsers WHERE Email=N'admin@yarntrade.local';" | Out-Null
}
$posted = Request POST "$path/partner-invoice" $financial
Request POST "$path/partner-invoice" $financial | Out-Null
$invoice = Request GET "/api/purchases/$id"
if ($invoice.status -ne 'Posted' -or [decimal]$posted.recordedUsdText -ne 1000 -or
    [decimal]$invoice.internationalFreight -ne 150 -or [decimal]$invoice.grandTotal -ne 1150) { throw 'Freight was lost or counted twice' }
Request PUT "$path/freight/$($containers[1].id)" @{ amount='100'; currency='USD' } 409 | Out-Null
$receipt = @{ warehouseId=$warehouse; rowVersion=$containers[1].rowVersion }
$after = Request POST "$phase/containers/$($containers[1].id)/receipt" $receipt
$replay = Request POST "$phase/containers/$($containers[1].id)/receipt" $receipt
if ($after.code -ne 'RECEIVED' -or $replay.code -ne 'ALREADY_RECEIVED') { throw 'Receipt replay failed' }
Sql @"
IF NOT EXISTS(SELECT 1 FROM dbo.InventoryMovements WHERE PurchaseInvoiceItemId='$($invoice.items[0].id)'
 GROUP BY PurchaseInvoiceItemId HAVING COUNT(*)=2 AND SUM(Quantity)=100 AND MIN(UnitCostUSD)=11.5 AND MAX(UnitCostUSD)=11.5)
 THROW 51000,'Wrong stock valuation or duplicate stock movement',1;
IF NOT EXISTS(SELECT 1 FROM dbo.PartnerLedgerEntries WHERE SourceDocumentId='$id'
 GROUP BY SourceDocumentId HAVING COUNT(*)=1 AND SUM(CreditUSD)=1150)
 THROW 51000,'Purchase ledger was not idempotent',1;
IF NOT EXISTS(SELECT 1 FROM dbo.YarnPurchaseContainerFreight WHERE InvoiceId='$id' AND Currency=1
 AND Amount=100 AND BookedUsd=100 AND CurrencyPerUsd=1 AND RateDate='$date' AND RateSourceId IS NULL)
 THROW 51000,'The freight valuation or pinned rate was lost',1;
IF NOT EXISTS(SELECT 1 FROM dbo.PurchaseOrders WHERE Id='$order' AND Status=3) THROW 51000,'Order not completed',1;
"@ | Out-Null

# Synthetic, separate arrival records in the restored database.
Sql @"
DECLARE @rateId uniqueidentifier=NEWID(), @rate decimal(20,6)=1000000,
 @rateAt datetime2=SYSUTCDATETIME(), @source nvarchar(100)=N'SYNTHETIC ARRIVAL IRR RATE';
SELECT @rateId=Id,@rateAt=CreatedAtUtc FROM dbo.ExchangeRates WHERE RateDate='2024-03-22' AND FromCurrency=1 AND ToCurrency=0
 AND Rate=@rate AND Source=@source AND IsFinal=1;
IF NOT EXISTS(SELECT 1 FROM dbo.ExchangeRates WHERE Id=@rateId)
 INSERT dbo.ExchangeRates(Id,RateDate,FromCurrency,ToCurrency,Rate,Source,IsFinal,CreatedAtUtc)
 VALUES(@rateId,'2024-03-22',1,0,@rate,@source,1,@rateAt);
IF OBJECT_ID(N'dbo.SyntheticYarnArrivalCostProof','U') IS NULL
 CREATE TABLE dbo.SyntheticYarnArrivalCostProof(ContainerId uniqueidentifier, CostType nvarchar(50), OriginalIrr decimal(20,6),
  RateId uniqueidentifier, RateAt datetime2, AmountUsd decimal(20,6), DocumentId uniqueidentifier,
  PRIMARY KEY(ContainerId, CostType));
DECLARE @json nvarchar(max), @owner uniqueidentifier, @partner uniqueidentifier;
SELECT @json=CostResponsibilitiesJson,@owner=PrimaryInvestorId,@partner=PartnerInvestorId
 FROM dbo.BusinessContractVersions WHERE Id='$contract';
DECLARE @pass int=0;
WHILE @pass<2
BEGIN
 DECLARE @id uniqueidentifier=NEWID();
 WITH costs AS (SELECT * FROM (VALUES(N'Customs',60000000),(N'DomesticFreight',30000000)) v(CostType,Irr))
 INSERT dbo.SyntheticYarnArrivalCostProof SELECT '$($containers[0].id)',v.CostType,v.Irr,@rateId,@rateAt,v.Irr/@rate,@id FROM costs v
 WHERE NOT EXISTS(SELECT 1 FROM dbo.SyntheticYarnArrivalCostProof a WHERE a.ContainerId='$($containers[0].id)' AND a.CostType=v.CostType);
 INSERT dbo.PartnerLedgerEntries(Id,PartnerId,EntryDate,EntryType,DescriptionFa,DescriptionEn,DebitIRR,CreditIRR,
  DebitUSD,CreditUSD,ExchangeRate,SourceDocumentType,SourceDocumentId,IsPosted,CreatedAtUtc)
 SELECT NEWID(),p.Party,'2024-03-22',N'SyntheticArrival',@source,@source,0,0,0,a.AmountUsd*p.SharePercent/100,
  @rate,N'SyntheticYarnArrival',a.DocumentId,1,@rateAt
 FROM dbo.SyntheticYarnArrivalCostProof a JOIN OPENJSON(@json) WITH(CostType nvarchar(50),Party1Percent decimal(9,6),Party2Percent decimal(9,6)) rules ON rules.CostType=a.CostType
 CROSS APPLY(VALUES(@owner,rules.Party1Percent),(@partner,rules.Party2Percent))p(Party,SharePercent)
 WHERE a.DocumentId=@id AND p.SharePercent>0;
 SET @pass+=1;
END;
IF (SELECT COUNT(*) FROM dbo.SyntheticYarnArrivalCostProof WHERE ContainerId='$($containers[0].id)')<>2 OR NOT EXISTS(
 SELECT 1 FROM dbo.PartnerLedgerEntries l JOIN(SELECT DISTINCT DocumentId FROM dbo.SyntheticYarnArrivalCostProof WHERE ContainerId='$($containers[0].id)')a ON a.DocumentId=l.SourceDocumentId
 HAVING COUNT(*)=2 AND SUM(CASE WHEN l.PartnerId=@owner THEN CreditUSD ELSE 0 END)=60
 AND SUM(CASE WHEN l.PartnerId=@partner THEN CreditUSD ELSE 0 END)=30) THROW 51000,'Arrival split or replay failed',1;
IF NOT EXISTS (SELECT 1 FROM dbo.PurchaseInvoices WHERE Id='$id' AND GoodsTotal=1000 AND InternationalFreight=150 AND GrandTotal=1150)
 THROW 51000,'An arrival cost altered the purchase',1;
"@ | Out-Null
$evidence = [ordered]@{
    formId='form.new.yarn-purchase-demo-20261115-9f36c2'; releaseId='9631b776-5de9-4bb1-b050-5c048e95e550';
    digest='fae2e970954700552e40281a77abe1298ef2d71d7aff9d134468950d7f960b82'; invoiceId=$id; restoredDatabase=$db;
    draftWithoutRates=$true; missingRateChecked=([int]$rates -eq 0); missingTaxChecked=([int]$tax -eq 0);
    freightCurrency='USD'; freightUsd='150'; goodsUsd='1000'; invoiceUsd='1150'; staleWriteRejected=$true;
    physicalBeforeFinancialKg=50; posted=$true; receiptAfterFinancial=$true; stockReceivedKg=100; stockUsdPerKg='11.5';
    arrivalCustomsIrr='60000000'; arrivalDomesticIrr='30000000'; arrivalRateIrrPerUsd='1000000';
    arrivalPartyOneUsd='60'; arrivalPartyTwoUsd='30'; invoiceUnchangedByArrival=$true; retriesDidNotDuplicate=$true
}
$json = $evidence | ConvertTo-Json
if ($EvidencePath) { $json | Set-Content -LiteralPath $EvidencePath -Encoding utf8NoBOM }
$json
