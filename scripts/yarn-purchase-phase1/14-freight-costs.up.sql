SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id = DB_ID()
    AND DB_NAME() = N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid = '477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID('dbo.YarnPurchaseFreightCosts') IS NULL
BEGIN
    CREATE TABLE dbo.YarnPurchaseFreightCosts (
        Id uniqueidentifier NOT NULL PRIMARY KEY,
        BillId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseBillsOfLading(Id),
        ContainerId uniqueidentifier NULL REFERENCES dbo.YarnPurchaseShipmentContainers(Id),
        SupplierId uniqueidentifier NULL REFERENCES dbo.Persons(Id),
        Amount decimal(20,6) NOT NULL CHECK (Amount >= 0),
        Currency int NOT NULL CHECK (Currency IN (1, 2)),
        WithTax bit NOT NULL,
        VatPercent decimal(9,6) NULL,
        CostDate date NOT NULL,
        RateDate date NULL,
        RateSource nvarchar(256) NULL,
        BaseCnyPerUsd decimal(20,6) NULL,
        EffectiveCnyPerUsd decimal(20,6) NULL,
        AmountUsd decimal(20,6) NOT NULL CHECK (AmountUsd >= 0),
        Payer nvarchar(120) NOT NULL,
        IsLocked bit NOT NULL DEFAULT 0,
        RowVersion rowversion NOT NULL,
        CONSTRAINT CK_YarnPurchaseFreightCosts_Scope CHECK (ContainerId IS NOT NULL OR SupplierId IS NULL)
    );
    CREATE UNIQUE INDEX IX_YarnPurchaseFreightCosts_Scope ON dbo.YarnPurchaseFreightCosts(BillId, ContainerId, SupplierId);
END;
COMMIT;
