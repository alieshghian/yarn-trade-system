SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID()
    AND DB_NAME()=N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid='477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
IF COL_LENGTH('dbo.YarnLoadingContributions','PurchaseOrderItemId') IS NULL
BEGIN
    ALTER TABLE dbo.YarnLoadingContributions ADD PurchaseOrderItemId uniqueidentifier NULL;
    EXEC(N'ALTER TABLE dbo.YarnLoadingContributions ADD CONSTRAINT FK_YarnLoadingContributions_PurchaseOrderItems FOREIGN KEY (PurchaseOrderItemId) REFERENCES dbo.PurchaseOrderItems(Id);
      CREATE INDEX IX_YarnLoadingContributions_PurchaseOrderItemId ON dbo.YarnLoadingContributions(PurchaseOrderItemId) INCLUDE (NetKg) WHERE PurchaseOrderItemId IS NOT NULL;');
END;
COMMIT;


