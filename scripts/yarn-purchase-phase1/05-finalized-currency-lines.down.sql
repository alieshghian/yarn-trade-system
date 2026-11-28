SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;
BEGIN TRANSACTION;
IF EXISTS (SELECT 1 FROM dbo.YarnPurchaseCurrencySnapshots WITH (TABLOCKX,HOLDLOCK) WHERE FinalizedLinesJson IS NOT NULL)
    THROW 51001, 'Retain the finalized line snapshots and their financial history.', 1;
ALTER TABLE dbo.YarnPurchaseCurrencySnapshots DROP CONSTRAINT CK_YarnPurchaseCurrencySnapshot_LinesJson;
ALTER TABLE dbo.YarnPurchaseCurrencySnapshots DROP COLUMN FinalizedLinesJson;
COMMIT;
