SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID()
    AND DB_NAME()=N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid='477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.YarnDomesticReceiptChanges',N'U') IS NULL
    CREATE TABLE dbo.YarnDomesticReceiptChanges (
        Id uniqueidentifier NOT NULL PRIMARY KEY,
        ReceiptId uniqueidentifier NOT NULL UNIQUE REFERENCES dbo.YarnDomesticReceipts(Id),
        ReplacementId uniqueidentifier NULL REFERENCES dbo.YarnDomesticReceipts(Id),
        RequestHash char(64) NOT NULL,
        Reason nvarchar(500) NOT NULL,
        RecordedBy uniqueidentifier NOT NULL,
        RecordedAtUtc datetime2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
IF OBJECT_ID(N'dbo.YarnDomesticReceiptObservations',N'U') IS NULL
    CREATE TABLE dbo.YarnDomesticReceiptObservations (
        Id uniqueidentifier NOT NULL PRIMARY KEY,
        WaybillLineId uniqueidentifier NOT NULL REFERENCES dbo.YarnDomesticWaybillLines(Id),
        Kind varchar(8) NOT NULL CHECK(Kind IN ('Surplus','Damage')),
        NetKg decimal(20,6) NOT NULL,
        GrossKg decimal(20,6) NOT NULL,
        Packages int NOT NULL,
        Reason nvarchar(500) NOT NULL,
        RecordedBy uniqueidentifier NOT NULL,
        RecordedAtUtc datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_DomesticObservation_Quantity CHECK(NetKg>=0 AND GrossKg>=NetKg AND Packages>=0
            AND (GrossKg>0 OR Packages>0))
    );
EXEC(N'CREATE OR ALTER VIEW dbo.YarnActiveDomesticReceiptLines AS
    SELECT l.* FROM dbo.YarnDomesticReceiptLines l
    WHERE NOT EXISTS(SELECT 1 FROM dbo.YarnDomesticReceiptChanges c WHERE c.ReceiptId=l.ReceiptId)');
COMMIT TRANSACTION;
