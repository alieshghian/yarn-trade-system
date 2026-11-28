SET NOCOUNT ON;
SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;

BEGIN TRANSACTION;

-- Refuse to discard Phase 1 data. TABLELOCK prevents inserts between the guard and DROP.
IF EXISTS (SELECT 1 FROM dbo.YarnPurchaseCargoAllocations WITH (TABLOCKX, HOLDLOCK))
    OR EXISTS (SELECT 1 FROM dbo.YarnPurchaseShipmentDocuments WITH (TABLOCKX, HOLDLOCK))
    OR EXISTS (SELECT 1 FROM dbo.YarnPurchaseShipmentContainers WITH (TABLOCKX, HOLDLOCK))
    OR EXISTS (SELECT 1 FROM dbo.YarnPurchaseBillsOfLading WITH (TABLOCKX, HOLDLOCK))
    OR EXISTS (SELECT 1 FROM dbo.YarnPurchaseCurrencySnapshots WITH (TABLOCKX, HOLDLOCK))
    THROW 51001, 'Retain Phase 1 data separately before downgrading.', 1;

DROP VIEW dbo.YarnPurchaseLegacyReview;
DROP TABLE dbo.YarnPurchaseShipmentDocuments;
DROP TABLE dbo.YarnPurchaseCargoAllocations;
DROP TABLE dbo.YarnPurchaseShipmentContainers;
DROP TABLE dbo.YarnPurchaseBillsOfLading;
DROP TABLE dbo.YarnPurchaseCurrencySnapshots;

COMMIT TRANSACTION;
