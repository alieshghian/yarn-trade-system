SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID()
    AND DB_NAME()=N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid='477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.YarnDomesticWaybills',N'U') IS NULL
BEGIN
    CREATE TABLE dbo.YarnDomesticWaybills (
        Id uniqueidentifier NOT NULL PRIMARY KEY,
        ContainerId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseShipmentContainers(Id),
        WarehouseId uniqueidentifier NOT NULL REFERENCES dbo.Warehouses(Id),
        Number nvarchar(120) NOT NULL,
        SentOn date NOT NULL,
        RecordedBy uniqueidentifier NOT NULL,
        RecordedAtUtc datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
        RequestHash char(64) NOT NULL,
        CONSTRAINT UQ_YarnDomesticWaybill_Container_Number UNIQUE(ContainerId,Number)
    );
    CREATE TABLE dbo.YarnDomesticWaybillLines (
        Id uniqueidentifier NOT NULL PRIMARY KEY,
        WaybillId uniqueidentifier NOT NULL REFERENCES dbo.YarnDomesticWaybills(Id),
        AllocationId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseCargoAllocations(Id),
        NetKg decimal(20,6) NOT NULL,
        GrossKg decimal(20,6) NOT NULL,
        Packages int NOT NULL,
        CONSTRAINT CK_YarnDomesticWaybillLine_Quantity CHECK (NetKg>0 AND GrossKg>=NetKg AND Packages>=0),
        CONSTRAINT UQ_YarnDomesticWaybillLine_Waybill_Allocation UNIQUE(WaybillId,AllocationId)
    );
    CREATE INDEX IX_YarnDomesticWaybillLine_Allocation ON dbo.YarnDomesticWaybillLines(AllocationId);
END;
IF OBJECT_ID(N'dbo.YarnDomesticReceipts',N'U') IS NULL
BEGIN
    CREATE TABLE dbo.YarnDomesticReceipts (
        Id uniqueidentifier NOT NULL PRIMARY KEY,
        WaybillId uniqueidentifier NOT NULL REFERENCES dbo.YarnDomesticWaybills(Id),
        ReceivedOn date NOT NULL,
        RecordedBy uniqueidentifier NOT NULL,
        RecordedAtUtc datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
        RequestHash char(64) NOT NULL
    );
    CREATE INDEX IX_YarnDomesticReceipt_Waybill ON dbo.YarnDomesticReceipts(WaybillId);
    CREATE TABLE dbo.YarnDomesticReceiptLines (
        Id uniqueidentifier NOT NULL PRIMARY KEY,
        ReceiptId uniqueidentifier NOT NULL REFERENCES dbo.YarnDomesticReceipts(Id),
        WaybillLineId uniqueidentifier NOT NULL REFERENCES dbo.YarnDomesticWaybillLines(Id),
        NetKg decimal(20,6) NOT NULL,
        GrossKg decimal(20,6) NOT NULL,
        Packages int NOT NULL,
        ShortNetKg decimal(20,6) NOT NULL DEFAULT 0,
        ShortGrossKg decimal(20,6) NOT NULL DEFAULT 0,
        ShortPackages int NOT NULL DEFAULT 0,
        Reason nvarchar(500) NULL,
        CONSTRAINT CK_YarnDomesticReceiptLine_Quantity CHECK (NetKg>=0 AND GrossKg>=NetKg AND Packages>=0 AND
            ShortNetKg>=0 AND ShortGrossKg>=ShortNetKg AND ShortPackages>=0 AND
            (NetKg>0 OR ShortNetKg>0 OR Packages>0 OR ShortPackages>0)),
        CONSTRAINT UQ_YarnDomesticReceiptLine_Receipt_WaybillLine UNIQUE(ReceiptId,WaybillLineId)
    );
    CREATE INDEX IX_YarnDomesticReceiptLine_WaybillLine ON dbo.YarnDomesticReceiptLines(WaybillLineId);
END;
COMMIT TRANSACTION;
