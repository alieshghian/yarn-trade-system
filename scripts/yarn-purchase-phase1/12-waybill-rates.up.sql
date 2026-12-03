SET XACT_ABORT ON;
IF CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (
        SELECT 1 FROM sys.database_recovery_status WHERE database_id = DB_ID()
        AND ((DB_NAME() = N'YarnTrade_LocalPurchaseRestore_ac221c709d' AND database_guid = '477634B1-6254-44CE-9656-0A9CE6D36C86')
          OR (DB_NAME() = N'YarnTrade_Phase1_20261127_173e8f' AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285'))
    )
    THROW 51000, 'Use the verified Phase 1 restore.', 1;

BEGIN TRANSACTION;
IF OBJECT_ID('dbo.YarnPurchaseWaybillRates') IS NULL
    CREATE TABLE dbo.YarnPurchaseWaybillRates (
        BillId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseBillsOfLading(Id) ON DELETE CASCADE,
        EquipmentType nvarchar(24) NOT NULL,
        BaseUsd decimal(20,6) NOT NULL CHECK (BaseUsd >= 0),
        ExtraUsd decimal(20,6) NOT NULL CHECK (ExtraUsd >= 0),
        PRIMARY KEY (BillId, EquipmentType)
    );
COMMIT;
