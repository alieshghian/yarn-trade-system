SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID()
    AND DB_NAME()=N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid='477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.YarnPurchaseEntryDrafts', N'U') IS NULL
    CREATE TABLE dbo.YarnPurchaseEntryDrafts (
        UserId uniqueidentifier NOT NULL CONSTRAINT PK_YarnPurchaseEntryDrafts PRIMARY KEY,
        Payload nvarchar(max) NOT NULL CONSTRAINT CK_YarnPurchaseEntryDrafts_Json CHECK (ISJSON(Payload)=1),
        UpdatedUtc datetime2 NOT NULL,
        Version rowversion NOT NULL
    );
IF OBJECT_ID(N'dbo.YarnPurchaseContainerLoadingClosures', N'U') IS NULL
    CREATE TABLE dbo.YarnPurchaseContainerLoadingClosures (
        ContainerId uniqueidentifier NOT NULL CONSTRAINT PK_YarnPurchaseContainerLoadingClosures PRIMARY KEY
            CONSTRAINT FK_YarnPurchaseContainerLoadingClosures_Container FOREIGN KEY REFERENCES dbo.YarnPurchaseShipmentContainers(Id),
        ClosedBy uniqueidentifier NOT NULL,
        ClosedUtc datetime2 NOT NULL
    );
COMMIT TRANSACTION;
