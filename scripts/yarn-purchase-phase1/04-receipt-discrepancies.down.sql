SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;
BEGIN TRANSACTION;
IF EXISTS (SELECT 1 FROM dbo.YarnPurchaseReceiptDiscrepancies WITH (TABLOCKX,HOLDLOCK))
    THROW 51001, 'Retain the discrepancy history before downgrading.', 1;
DROP INDEX UX_InventoryMovements_YarnPurchaseReceiptCorrection ON dbo.InventoryMovements;
DROP TABLE dbo.YarnPurchaseReceiptDiscrepancies;
COMMIT;
