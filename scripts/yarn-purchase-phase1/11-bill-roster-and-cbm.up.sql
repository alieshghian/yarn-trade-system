SET XACT_ABORT ON;
IF CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (
        SELECT 1 FROM sys.database_recovery_status WHERE database_id = DB_ID()
        AND ((DB_NAME() = N'YarnTrade_LocalPurchaseRestore_ac221c709d' AND database_guid = '477634B1-6254-44CE-9656-0A9CE6D36C86')
          OR (DB_NAME() = N'YarnTrade_Phase1_20261127_173e8f' AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285'))
    )
    THROW 51000, 'Use the verified Phase 1 restore.', 1;

BEGIN TRANSACTION;
IF COL_LENGTH('dbo.YarnPurchaseBillsOfLading', 'EquipmentRosterJson') IS NULL
    ALTER TABLE dbo.YarnPurchaseBillsOfLading ADD EquipmentRosterJson nvarchar(max) NULL
        CONSTRAINT CK_YarnPurchaseBill_EquipmentRosterJson CHECK (ISJSON(EquipmentRosterJson) = 1);
IF COL_LENGTH('dbo.YarnPurchaseCargoAllocations', 'CbmPerTonSnapshot') IS NULL
    ALTER TABLE dbo.YarnPurchaseCargoAllocations ADD CbmPerTonSnapshot decimal(20,6) NULL
        CONSTRAINT CK_YarnPurchaseAllocation_CbmPerTonSnapshot CHECK (CbmPerTonSnapshot > 0);
COMMIT;
