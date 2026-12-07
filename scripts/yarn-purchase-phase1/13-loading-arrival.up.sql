SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id = DB_ID()
    AND DB_NAME() = N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid = '477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID('dbo.YarnJourneyNumbers') IS NULL
BEGIN
    CREATE TABLE dbo.YarnJourneyNumbers (Prefix char(1) PRIMARY KEY, LastNumber int NOT NULL);
    INSERT dbo.YarnJourneyNumbers VALUES ('L',1000),('T',1000);
    CREATE TABLE dbo.YarnLoadingDocuments (BillId uniqueidentifier PRIMARY KEY REFERENCES dbo.YarnPurchaseBillsOfLading(Id), Number int NOT NULL UNIQUE);
    CREATE TABLE dbo.YarnArrivalDocuments (Number int PRIMARY KEY, ArrivalDate date NOT NULL);
END;
IF OBJECT_ID('dbo.YarnShipmentJourney') IS NULL
CREATE TABLE dbo.YarnShipmentJourney (
    ContainerId uniqueidentifier PRIMARY KEY REFERENCES dbo.YarnPurchaseShipmentContainers(Id),
    LoadedOn date NULL, ShippedOn date NULL, ArrivedOn date NULL, ClearedOn date NULL,
    Origin nvarchar(160) NULL, Destination nvarchar(160) NULL,
    ArrivalNumber int NULL REFERENCES dbo.YarnArrivalDocuments(Number)
);
IF OBJECT_ID('dbo.CK_YarnJourney_Dates') IS NOT NULL
    ALTER TABLE dbo.YarnShipmentJourney DROP CONSTRAINT CK_YarnJourney_Dates;
ALTER TABLE dbo.YarnShipmentJourney WITH CHECK ADD CONSTRAINT CK_YarnJourney_Dates
    CHECK ((LoadedOn IS NULL OR ShippedOn IS NULL OR LoadedOn <= ShippedOn)
        AND (ArrivedOn IS NULL OR ((ShippedOn IS NULL OR ArrivedOn >= ShippedOn) AND (LoadedOn IS NULL OR ArrivedOn >= LoadedOn)))
        AND (ClearedOn IS NULL OR ArrivedOn IS NOT NULL AND ClearedOn >= ArrivedOn));
IF OBJECT_ID('dbo.YarnLoadingContributions') IS NULL
BEGIN
    CREATE TABLE dbo.YarnLoadingContributions (
        Id uniqueidentifier PRIMARY KEY,
        ContainerId uniqueidentifier NOT NULL REFERENCES dbo.YarnShipmentJourney(ContainerId),
        SupplierId uniqueidentifier NOT NULL REFERENCES dbo.Persons(Id),
        PurchaseKind varchar(16) NOT NULL CHECK (PurchaseKind IN ('PARTNERSHIP','PARTNER_SALE','DIRECT')),
        ContractVersionId uniqueidentifier NULL REFERENCES dbo.BusinessContractVersions(Id),
        Description nvarchar(240) NOT NULL,
        Packaging varchar(12) NOT NULL, Packages int NOT NULL CHECK (Packages > 0),
        NetKg decimal(20,6) NOT NULL CHECK (NetKg > 0), GrossKg decimal(20,6) NOT NULL,
        Cbm decimal(20,6) NOT NULL CHECK (Cbm > 0),
        CHECK (GrossKg > NetKg),
        CHECK ((PurchaseKind='PARTNERSHIP' AND ContractVersionId IS NOT NULL) OR
            (PurchaseKind<>'PARTNERSHIP' AND ContractVersionId IS NULL))
    );
    CREATE INDEX IX_YarnLoading_Container ON dbo.YarnLoadingContributions(ContainerId, SupplierId);
END;
IF COL_LENGTH('dbo.YarnLoadingContributions','YarnItemId') IS NULL
BEGIN
    ALTER TABLE dbo.YarnLoadingContributions ADD YarnItemId uniqueidentifier NULL REFERENCES dbo.YarnItems(Id),
        YarnColorId uniqueidentifier NULL, PackagingId uniqueidentifier NULL;
END;
IF OBJECT_ID('dbo.YarnLoadingInvoices') IS NULL
    CREATE TABLE dbo.YarnLoadingInvoices (
        BillId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseBillsOfLading(Id),
        SupplierId uniqueidentifier NOT NULL REFERENCES dbo.Persons(Id),
        InvoiceId uniqueidentifier NOT NULL UNIQUE REFERENCES dbo.PurchaseInvoices(Id),
        PRIMARY KEY(BillId,SupplierId)
    );
EXEC(N'CREATE OR ALTER VIEW dbo.YarnShipmentJourneyReport AS
    SELECT c.Id, b.Id BillId, b.BillNumber, c.ContainerNumber, c.ContainerType,
        c.TransportMode, j.Origin, j.Destination, j.LoadedOn, j.ShippedOn, j.ArrivedOn, j.ClearedOn,
        CONVERT(char(10),COALESCE(j.ClearedOn,j.ArrivedOn,j.ShippedOn,j.LoadedOn),23) EventDate,
        CASE WHEN d.Number IS NOT NULL THEN CONCAT(''L'', d.Number) END LoadingNumber,
        CASE WHEN j.ArrivalNumber IS NOT NULL THEN CONCAT(''T'', j.ArrivalNumber) END ArrivalNumber,
        CASE WHEN j.ClearedOn IS NOT NULL THEN ''cleared'' WHEN j.ArrivedOn IS NOT NULL THEN ''arrived''
             WHEN j.ShippedOn IS NOT NULL THEN ''shipped'' ELSE ''loaded'' END Stage,
        cargo.NetKg, cargo.GrossKg, cargo.Cbm
    FROM dbo.YarnPurchaseShipmentContainers c JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id=c.BillOfLadingId
    LEFT JOIN dbo.YarnShipmentJourney j ON j.ContainerId=c.Id
    LEFT JOIN dbo.YarnLoadingDocuments d ON d.BillId=b.Id
    JOIN (
        SELECT ContainerId,SUM(NetKg) NetKg,SUM(GrossKg) GrossKg,SUM(Cbm) Cbm
        FROM (
            SELECT l.ContainerId,l.NetKg,l.GrossKg,l.Cbm FROM dbo.YarnLoadingContributions l
            UNION ALL
            SELECT a.ShipmentContainerId,a.NetWeightKg,a.GrossWeightKg,a.CommercialCbm
            FROM dbo.YarnPurchaseCargoAllocations a WHERE a.Status=''Allocated''
            AND NOT EXISTS(SELECT 1 FROM dbo.YarnLoadingContributions l WHERE l.Id=a.Id)
        ) lines GROUP BY ContainerId
    ) cargo ON cargo.ContainerId=c.Id');
IF OBJECT_ID('dbo.YarnClearanceExpenses') IS NULL
BEGIN
    CREATE TABLE dbo.YarnClearanceExpenses (
        Id uniqueidentifier PRIMARY KEY, ContainerId uniqueidentifier NOT NULL REFERENCES dbo.YarnShipmentJourney(ContainerId),
        ExpenseDate date NOT NULL, Category nvarchar(120) NOT NULL, Currency varchar(3) NOT NULL,
        Amount decimal(20,2) NOT NULL CHECK(Amount>0), Notes nvarchar(1000) NULL,
        Manual bit NOT NULL, SharesJson nvarchar(max) NOT NULL CHECK(ISJSON(SharesJson)=1)
    );
    CREATE INDEX IX_YarnClearanceExpenses_Container ON dbo.YarnClearanceExpenses(ContainerId, ExpenseDate);
END;
COMMIT;
