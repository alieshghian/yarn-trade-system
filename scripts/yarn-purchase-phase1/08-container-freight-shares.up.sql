SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;
BEGIN TRANSACTION;
CREATE TABLE dbo.YarnPurchaseContainerFreightShares (
    ContainerId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseContainerFreight(ContainerId),
    AllocationId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseCargoAllocations(Id),
    Cbm decimal(20,6) NOT NULL CHECK (Cbm >= 0),
    NetWeightKg decimal(20,6) NOT NULL CHECK (NetWeightKg > 0),
    PercentOfFreight decimal(9,6) NOT NULL CHECK (PercentOfFreight BETWEEN 0 AND 100),
    OriginalAmount decimal(20,6) NOT NULL CHECK (OriginalAmount >= 0),
    BookedUsd decimal(20,6) NULL CHECK (BookedUsd IS NULL OR BookedUsd >= 0),
    PRIMARY KEY (ContainerId, AllocationId),
    UNIQUE (AllocationId)
);
COMMIT;
