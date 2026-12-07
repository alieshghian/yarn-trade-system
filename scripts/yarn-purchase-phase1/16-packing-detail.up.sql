SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID()
    AND DB_NAME()=N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid='477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.YarnPurchasePackingDetails', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.YarnPurchasePackingDetails (
        AllocationId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.YarnPurchaseCargoAllocations(Id),
        ContributionId uniqueidentifier NOT NULL REFERENCES dbo.YarnLoadingContributions(Id),
        CONSTRAINT CK_YarnPurchasePackingDetails_Child CHECK (AllocationId <> ContributionId)
    );
    CREATE INDEX IX_YarnPurchasePackingDetails_Contribution ON dbo.YarnPurchasePackingDetails(ContributionId);
END;
COMMIT;
