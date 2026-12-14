SET NOCOUNT ON;
SET XACT_ABORT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET ARITHABORT ON;
SET NUMERIC_ROUNDABORT OFF;

DECLARE @target int=TRY_CONVERT(int,'$(StockKeys)'), @identity uniqueidentifier=TRY_CONVERT(uniqueidentifier,'$(FixtureGuid)');
IF @target IS NULL OR @target<4 OR @target>1000000 OR @target%4<>0
    THROW 51100,'Stock scale must be a positive multiple of four within the enrolled range.',1;
IF DB_NAME() COLLATE Latin1_General_100_BIN2<>N'GlobalTrade_Performance'
    OR NOT EXISTS(SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID() AND database_guid=@identity)
    OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'GlobalTrade.ConcurrentTestFixture'
        AND CONVERT(nvarchar(128),value)=N'Performance-v1')
    THROW 51101,'Permanent Performance identity required.',1;
DECLARE @lease int;
EXEC @lease=sys.sp_getapplock @Resource=N'GlobalTrade:PerformanceSeed',@LockMode='Exclusive',@LockOwner='Session',@LockTimeout=0;
IF @lease<0 THROW 51102,'Another Performance seed is running.',1;

DECLARE @offset int=COALESCE((SELECT LastRow FROM dbo.__GlobalTradePerformanceScale WHERE Profile='SellableStock-v1'),0);
DECLARE @catalog int=(SELECT LastRow FROM dbo.__GlobalTradePerformanceScale WHERE Profile='Reference-v1');
DECLARE @supplier uniqueidentifier=(SELECT Id FROM dbo.Persons WHERE PersonCode='SUP-HUAYU');
DECLARE @customer uniqueidentifier=(SELECT Id FROM dbo.Persons WHERE PersonCode='CUS-001');
DECLARE @contract uniqueidentifier=(SELECT Id FROM dbo.BusinessContractVersions WHERE VersionNumber=91001);
IF @catalog IS NULL OR @catalog<@target/4 OR @supplier IS NULL OR @customer IS NULL OR @contract IS NULL
    THROW 51103,'Reference products and synthetic business data must already exist.',1;
IF @offset>@target THROW 51104,'Retained stock scale cannot be reduced.',1;

DECLARE @receipt datetime2='2025-02-01', @issue datetime2='2025-02-02';
DECLARE @warehousePrefix binary(8)=0x7141000000000001, @sellerPrefix binary(8)=0x7141000000000002;
DECLARE @purchasePrefix binary(8)=0x7141000000000003, @purchaseLinePrefix binary(8)=0x7141000000000004;
DECLARE @salePrefix binary(8)=0x7141000000000005, @saleLinePrefix binary(8)=0x7141000000000006;
DECLARE @layerPrefix binary(8)=0x7141000000000007, @movementPrefix binary(8)=0x7141000000000008;
DECLARE @allocationPrefix binary(8)=0x7141000000000009, @colorPrefix binary(8)=0x714100000000000A;
DECLARE @sellerRolePrefix binary(8)=0x714100000000000B;

CREATE TABLE #digit(n int NOT NULL PRIMARY KEY);
INSERT #digit VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9);
CREATE TABLE #seller(n int NOT NULL PRIMARY KEY, Id uniqueidentifier NOT NULL);
INSERT #seller SELECT 1+a.n+10*b.n,CONVERT(uniqueidentifier,@sellerPrefix+CONVERT(binary(8),1+a.n+10*b.n))
FROM #digit a CROSS JOIN #digit b;

BEGIN TRANSACTION;
IF NOT EXISTS(SELECT 1 FROM dbo.ExchangeRates WHERE RateDate=@issue AND FromCurrency=1 AND ToCurrency=0)
    INSERT dbo.ExchangeRates(Id,RateDate,FromCurrency,ToCurrency,Rate,IsFinal,CreatedAtUtc)
    VALUES(CONVERT(uniqueidentifier,0x714100000000000C0000000000000001),@issue,1,0,50,1,@receipt);
IF (SELECT COUNT(*) FROM dbo.ExchangeRates WHERE RateDate=@issue AND FromCurrency=1 AND ToCurrency=0 AND Rate=50 AND IsFinal=1)<>1
    THROW 51106,'Synthetic reference exchange rate is missing or has changed.',1;
INSERT dbo.Warehouses(Id,Code,NameFa,NameEn,IsActive,CreatedAtUtc)
SELECT Id,CONCAT('PFST-W-',n),CONCAT(N'انبار مصنوعی ',n),CONCAT('Performance stock warehouse ',n),1,@receipt
FROM (SELECT n,CONVERT(uniqueidentifier,@warehousePrefix+CONVERT(binary(8),n)) Id FROM #digit WHERE n BETWEEN 1 AND 4) w
WHERE NOT EXISTS(SELECT 1 FROM dbo.Warehouses existing WHERE existing.Id=w.Id);
INSERT dbo.Persons(Id,PersonCode,PersonType,DisplayName,IsActive,PartnerKind,CreatedAtUtc)
SELECT Id,CONCAT('PFST-S-',n),0,CONCAT('Performance seller ',n),1,0,@receipt
FROM #seller s WHERE NOT EXISTS(SELECT 1 FROM dbo.Persons existing WHERE existing.Id=s.Id);
INSERT dbo.PersonRoles(Id,PersonId,Role)
SELECT CONVERT(uniqueidentifier,@sellerRolePrefix+CONVERT(binary(8),n)),Id,'Seller'
FROM #seller s WHERE NOT EXISTS(SELECT 1 FROM dbo.PersonRoles existing WHERE existing.PersonId=s.Id AND existing.Role='Seller');
IF @offset=0 AND NOT EXISTS(SELECT 1 FROM dbo.__GlobalTradePerformanceScale WHERE Profile='SellableStock-v1')
    INSERT dbo.__GlobalTradePerformanceScale VALUES('SellableStock-v1',0);
COMMIT;

CREATE TABLE #stock(n int NOT NULL PRIMARY KEY, ProductOrdinal int NOT NULL, YarnId uniqueidentifier NOT NULL,
    WarehouseId uniqueidentifier NOT NULL, ColorId uniqueidentifier NOT NULL, ColorValue nvarchar(10) NOT NULL,
    SellerId uniqueidentifier NOT NULL, PurchaseId uniqueidentifier NOT NULL, SaleId uniqueidentifier NOT NULL);
DECLARE @take int;
WHILE @offset<@target
BEGIN
    SET @take=IIF(@target-@offset<1000,@target-@offset,1000);
    BEGIN TRANSACTION;
    DELETE #stock;
    WITH numbers(n) AS(
        SELECT TOP(@take) @offset+1+a.n+10*b.n+100*c.n
        FROM #digit a CROSS JOIN #digit b CROSS JOIN #digit c ORDER BY a.n+10*b.n+100*c.n
    )
    INSERT #stock
    SELECT numbers.n,productOrdinal,y.Id,
        CONVERT(uniqueidentifier,@warehousePrefix+CONVERT(binary(8),1+(productOrdinal+warehouseSlot-1)%4)),
        CONVERT(uniqueidentifier,@colorPrefix+CONVERT(binary(8),2*(productOrdinal-1)+colorSlot+1)),
        IIF(colorSlot=0,N'4100',N'4200'), seller.Id,
        CONVERT(uniqueidentifier,@purchasePrefix+CONVERT(binary(8),numbers.n)),
        CONVERT(uniqueidentifier,@salePrefix+CONVERT(binary(8),numbers.n))
    FROM numbers
    CROSS APPLY (VALUES(1+(numbers.n-1)/4,((numbers.n-1)/2)%2,(numbers.n-1)%2)) parts(productOrdinal,warehouseSlot,colorSlot)
    JOIN dbo.YarnItems y ON y.Id=CONVERT(uniqueidentifier,0x7140000000000001+CONVERT(binary(8),productOrdinal))
        AND y.Code=CONCAT('PERF-',productOrdinal)
    JOIN #seller seller ON seller.n=1+(numbers.n-1)%100;
    IF @@ROWCOUNT<>@take THROW 51105,'Synthetic stock cannot be linked to the retained product catalog.',1;

    INSERT dbo.YarnColors(Id,YarnId,Value,NormalizedValue,IsDefault)
    SELECT DISTINCT ColorId,YarnId,ColorValue,ColorValue,0 FROM #stock s
    WHERE NOT EXISTS(SELECT 1 FROM dbo.YarnColors c WHERE c.Id=s.ColorId);

    INSERT dbo.PurchaseInvoices(Id,InternalNumber,InvoiceDate,SupplierId,Currency,GoodsTotal,
        InternationalFreight,OtherForeignCosts,GrandTotal,TotalNetWeight,TotalGrossWeight,TotalPackages,Status,CreatedAtUtc)
    SELECT PurchaseId,CONCAT('PFST-P-',n),@receipt,@supplier,1,1000,0,0,1000,500,500,5,1,@receipt FROM #stock;
    INSERT dbo.PurchaseInvoiceItems(Id,PurchaseInvoiceId,YarnItemId,YarnColorId,LineNumber,OriginalDescription,Unit,NetWeight,GrossWeight,
        PackageCount,UnitPriceUSD,GoodsAmountUSD)
    SELECT CONVERT(uniqueidentifier,@purchaseLinePrefix+CONVERT(binary(8),5*(n-1)+line)), PurchaseId,YarnId,ColorId,line,
        N'Synthetic inventory',N'KG',100,100,1,2,200 FROM #stock CROSS JOIN (VALUES(1),(2),(3),(4),(5)) rounds(line);

    INSERT dbo.Sales(Id,SaleNumber,SaleDate,CustomerId,SellerId,WarehouseId,BusinessContractVersionId,SaleMode,CreditPricingMode,
        PaymentArrangementType,ContractCreditDays,WeightedCreditDays,TotalCashEquivalentIRR,TotalCreditSaleIRR,TotalCreditIncreaseIRR,
        Status,CreatedAtUtc,PostedAtUtc)
    SELECT SaleId,CONCAT('PFST-SALE-',n),@issue,@customer,SellerId,WarehouseId,@contract,0,0,N'SinglePayment',0,0,22500,22500,0,
        1,@issue,@issue FROM #stock;
    INSERT dbo.SaleItems(Id,SaleId,YarnItemId,YarnColorId,LineNumber,Quantity,PackageCount,GrossWeight,CashUnitPriceSnapshotIRR,
        CashTotalIRR,CreditUnitPriceIRR,CreditTotalIRR,CreditIncreaseIRR,CalculatedCreditPercent,CreditRuleVersion,
        CostingMethodSnapshot,CostUSD,ExchangeRateSnapshot,CostIRR,CashProfitOrLossIRR)
    SELECT CONVERT(uniqueidentifier,@saleLinePrefix+CONVERT(binary(8),5*(n-1)+line)),SaleId,YarnId,ColorId,line,30,1,30,
        150,4500,150,4500,0,0,0,0,60,50,3000,1500 FROM #stock CROSS JOIN (VALUES(1),(2),(3),(4),(5)) rounds(line);

    INSERT dbo.InventoryLayers(Id,WarehouseId,YarnItemId,YarnColorId,PurchaseInvoiceItemId,ReceivedAtUtc,OriginalQuantity,
        RemainingQuantity,UnitPurchaseUSD,UnitInternationalFreightUSD,UnitIranianImportCostUSD)
    SELECT CONVERT(uniqueidentifier,@layerPrefix+CONVERT(binary(8),5*(n-1)+line)),WarehouseId,YarnId,ColorId,
        CONVERT(uniqueidentifier,@purchaseLinePrefix+CONVERT(binary(8),5*(n-1)+line)),DATEADD(minute,line,@receipt),100,
        CASE line WHEN 1 THEN 0 WHEN 2 THEN 50 ELSE 100 END,2,0,0
    FROM #stock CROSS JOIN (VALUES(1),(2),(3),(4),(5)) rounds(line);

    INSERT dbo.InventoryMovements(Id,MovementDateUtc,MovementType,WarehouseId,YarnItemId,Quantity,
        SourceDocumentType,SourceDocumentId,PurchaseInvoiceItemId,SaleItemId,UnitCostUSD,UnitCostIRR,PostedAtUtc)
    SELECT CONVERT(uniqueidentifier,@movementPrefix+CONVERT(binary(8),10*(n-1)+line)),DATEADD(minute,line,@receipt),0,WarehouseId,YarnId,
        100,N'PurchaseInvoice',PurchaseId,CONVERT(uniqueidentifier,@purchaseLinePrefix+CONVERT(binary(8),5*(n-1)+line)),NULL,2,100,@receipt
    FROM #stock CROSS JOIN (VALUES(1),(2),(3),(4),(5)) rounds(line)
    UNION ALL
    SELECT CONVERT(uniqueidentifier,@movementPrefix+CONVERT(binary(8),10*(n-1)+5+line)),DATEADD(minute,line,@issue),3,WarehouseId,YarnId,
        -30,N'Sale',SaleId,NULL,CONVERT(uniqueidentifier,@saleLinePrefix+CONVERT(binary(8),5*(n-1)+line)),2,100,@issue
    FROM #stock CROSS JOIN (VALUES(1),(2),(3),(4),(5)) rounds(line);

    INSERT dbo.SaleCostAllocations(Id,SaleItemId,InventoryLayerId,Quantity,UnitPurchaseUSD,UnitInternationalFreightUSD,
        UnitIranianImportCostUSD,UnitTotalCostUSD,ExchangeRateAtSale,UnitTotalCostIRR,TotalCostUSD,TotalCostIRR)
    SELECT CONVERT(uniqueidentifier,@allocationPrefix+CONVERT(binary(8),6*(n-1)+allocation)),
        CONVERT(uniqueidentifier,@saleLinePrefix+CONVERT(binary(8),5*(n-1)+saleLine)),
        CONVERT(uniqueidentifier,@layerPrefix+CONVERT(binary(8),5*(n-1)+layerLine)),
        quantity,2,0,0,2,50,100,2*quantity,100*quantity
    FROM #stock CROSS JOIN (VALUES(1,1,1,30),(2,2,1,30),(3,3,1,30),(4,4,1,10),(5,4,2,20),(6,5,2,30))
        splits(allocation,saleLine,layerLine,quantity);

    SET @offset+=@take;
    UPDATE dbo.__GlobalTradePerformanceScale SET LastRow=@offset WHERE Profile='SellableStock-v1';
    COMMIT;
END;

SELECT @offset AS retained_stock_keys;
