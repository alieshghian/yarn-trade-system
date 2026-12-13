SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET ARITHABORT ON;
SET NUMERIC_ROUNDABORT OFF;
DECLARE @target int=TRY_CONVERT(int,'$(Scale)'), @identity uniqueidentifier=TRY_CONVERT(uniqueidentifier,'$(FixtureGuid)');
IF @target IS NULL OR @target NOT IN (1000,100000,1000000,5000000,10000000)
    THROW 51000,'Unsupported Performance scale.',1;
IF DB_NAME() COLLATE Latin1_General_100_BIN2<>N'GlobalTrade_Performance'
    OR NOT EXISTS(SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID() AND database_guid=@identity)
    OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'GlobalTrade.ConcurrentTestFixture'
        AND CONVERT(nvarchar(128),value)=N'Performance-v1')
    THROW 51001,'Permanent Performance identity required.',1;
DECLARE @lease int;
EXEC @lease=sys.sp_getapplock @Resource=N'GlobalTrade:PerformanceSeed',@LockMode='Exclusive',@LockOwner='Session',@LockTimeout=0;
IF @lease<0 THROW 51002,'Another Performance seed is running.',1;

IF OBJECT_ID(N'dbo.__GlobalTradePerformanceScale',N'U') IS NULL
    CREATE TABLE dbo.__GlobalTradePerformanceScale (Profile varchar(30) PRIMARY KEY, LastRow int NOT NULL CHECK(LastRow>=0));
IF NOT EXISTS(SELECT 1 FROM dbo.__GlobalTradePerformanceScale WHERE Profile='Reference-v1')
    INSERT dbo.__GlobalTradePerformanceScale VALUES('Reference-v1',0);
DECLARE @offset int=(SELECT LastRow FROM dbo.__GlobalTradePerformanceScale WHERE Profile='Reference-v1'),
        @supplier uniqueidentifier=(SELECT Id FROM dbo.Persons WHERE PersonCode='SUP-HUAYU'),
        @warehouse uniqueidentifier=(SELECT Id FROM dbo.Warehouses WHERE Code='WH-01'),
        @yarnType uniqueidentifier=(SELECT Id FROM dbo.YarnTypes WHERE Code='CHENILLE');
IF @supplier IS NULL OR @warehouse IS NULL OR @yarnType IS NULL
    THROW 51003,'Prepare the reference schema and synthetic fixture before seeding.',1;
IF @offset>@target THROW 51004,'Scale cannot be reduced by deleting retained data.',1;
DECLARE @take int;
CREATE TABLE #batch (n int NOT NULL PRIMARY KEY);
WHILE @offset<@target
BEGIN
    SET @take=IIF(@target-@offset<10000,@target-@offset,10000);
    BEGIN TRANSACTION;
    DELETE #batch;
    WITH d(n) AS (SELECT n FROM (VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9)) d(n))
    INSERT #batch(n)
    SELECT TOP(@take) @offset+1+a.n+10*b.n+100*c.n+1000*e.n
    FROM d a CROSS JOIN d b CROSS JOIN d c CROSS JOIN d e
    ORDER BY a.n+10*b.n+100*c.n+1000*e.n;

    INSERT dbo.YarnItems(Id,YarnTypeId,Code,NameFa,NameEn,SearchText,IsActive,CreatedAtUtc)
    SELECT CONVERT(uniqueidentifier,0x7140000000000001+CONVERT(binary(8),n)), @yarnType,
        CONCAT('PERF-',n), CONCAT(N'نخ آزمایشی ',n), CONCAT('Synthetic yarn ',n), CONCAT('performance yarn ',n),
        1,'2025-01-01' FROM #batch;

    INSERT dbo.YarnPurchaseBillsOfLading(Id,BillNumber)
    SELECT CONVERT(uniqueidentifier,0x7140000000000002+CONVERT(binary(8),n)),CONCAT('PERF-BL-',n)
    FROM #batch WHERE (n-1)%80=0;
    INSERT dbo.YarnPurchaseShipmentContainers(Id,BillOfLadingId,ContainerNumber,ContainerType,VerifiedPayloadKg,TransportMode)
    SELECT CONVERT(uniqueidentifier,0x7140000000000003+CONVERT(binary(8),n)),
        CONVERT(uniqueidentifier,0x7140000000000002+CONVERT(binary(8),n-((n-1)%80))),
        CONCAT('PERF-C-',n),'40HC',27000,'SEA' FROM #batch WHERE (n-1)%10=0;
    INSERT dbo.YarnLoadingDocuments(BillId,Number)
    SELECT CONVERT(uniqueidentifier,0x7140000000000002+CONVERT(binary(8),n)),2000000+n
    FROM #batch WHERE (n-1)%80=0;
    INSERT dbo.YarnShipmentJourney(ContainerId,LoadedOn,ShippedOn,Origin,Destination)
    SELECT CONVERT(uniqueidentifier,0x7140000000000003+CONVERT(binary(8),n)),'2025-01-01',
        IIF((n-1)%20=0,'2025-01-02',NULL),'SYNTHETIC-CN','SYNTHETIC-IR' FROM #batch WHERE (n-1)%10=0;
    INSERT dbo.YarnLoadingContributions(Id,ContainerId,SupplierId,PurchaseKind,Description,Packaging,Packages,NetKg,GrossKg,Cbm)
    SELECT CONVERT(uniqueidentifier,0x7140000000000004+CONVERT(binary(8),n)),
        CONVERT(uniqueidentifier,0x7140000000000003+CONVERT(binary(8),n)),@supplier,
        'DIRECT','Synthetic yarn','CARTON',1,30,31,1 FROM #batch WHERE (n-1)%10=0;

    INSERT dbo.PurchaseInvoices(Id,InternalNumber,InvoiceDate,SupplierId,Currency,GoodsTotal,
        InternationalFreight,OtherForeignCosts,GrandTotal,TotalNetWeight,TotalGrossWeight,TotalPackages,Status,CreatedAtUtc)
    SELECT CONVERT(uniqueidentifier,0x7140000000000005+CONVERT(binary(8),n)),CONCAT('PERF-INV-',n),
        '2025-01-01',@supplier,1,60,0,0,60,30,31,1,0,'2025-01-01' FROM #batch WHERE (n-1)%10=0;
    INSERT dbo.PurchaseInvoiceItems(Id,PurchaseInvoiceId,YarnItemId,LineNumber,OriginalDescription,Unit,NetWeight,GrossWeight,
        PackageCount,UnitPriceUSD,GoodsAmountUSD)
    SELECT CONVERT(uniqueidentifier,0x7140000000000006+CONVERT(binary(8),n)),
        CONVERT(uniqueidentifier,0x7140000000000005+CONVERT(binary(8),n)),
        CONVERT(uniqueidentifier,0x7140000000000001+CONVERT(binary(8),n)),1,'Synthetic yarn','KG',30,31,1,2,60
        FROM #batch WHERE (n-1)%10=0;
    INSERT dbo.YarnPurchaseCargoAllocations(Id,ShipmentContainerId,PurchaseInvoiceItemId,
        AllocatedQuantityKg,PackageCount,NetWeightKg,GrossWeightKg,CommercialCbm,Status)
    SELECT CONVERT(uniqueidentifier,0x7140000000000007+CONVERT(binary(8),n)),
        CONVERT(uniqueidentifier,0x7140000000000003+CONVERT(binary(8),n)),
        CONVERT(uniqueidentifier,0x7140000000000006+CONVERT(binary(8),n)),30,1,30,31,1,'Allocated'
        FROM #batch WHERE (n-1)%10=0;
    INSERT dbo.InventoryMovements(Id,MovementDateUtc,MovementType,WarehouseId,YarnItemId,Quantity,
        SourceDocumentType,SourceDocumentId,UnitCostUSD,UnitCostIRR,PostedAtUtc)
    SELECT CONVERT(uniqueidentifier,0x7140000000000008+CONVERT(binary(8),n)),
        '2025-01-01',6,@warehouse,CONVERT(uniqueidentifier,0x7140000000000001+CONVERT(binary(8),n)),
        30,'PerformanceFixture',CONVERT(uniqueidentifier,0x7140000000000008+CONVERT(binary(8),n)),2,100,'2025-01-01'
        FROM #batch WHERE (n-1)%10=0;

    SET @offset+=@take;
    UPDATE dbo.__GlobalTradePerformanceScale SET LastRow=@offset WHERE Profile='Reference-v1';
    COMMIT TRANSACTION;
END
SELECT @offset AS retained_catalog_rows;
