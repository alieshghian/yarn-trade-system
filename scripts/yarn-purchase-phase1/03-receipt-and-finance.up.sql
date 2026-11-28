SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;
BEGIN TRANSACTION;

CREATE TABLE dbo.YarnPurchaseTaxTerms (
    EffectiveFrom date NOT NULL PRIMARY KEY,
    VatPercent decimal(9,6) NOT NULL CHECK (VatPercent BETWEEN 0 AND 100),
    RecordedBy uniqueidentifier NOT NULL REFERENCES dbo.AspNetUsers(Id),
    RecordedAtUtc datetime2 NOT NULL DEFAULT SYSUTCDATETIME()
);
ALTER TABLE dbo.YarnPurchaseCurrencySnapshots ADD
    PartnerInvoiceNumber nvarchar(120) NULL,
    PartnerInvoiceDate date NULL,
    SupplierInvoiceDate date NULL,
    RateSourceId uniqueidentifier NULL REFERENCES dbo.ExchangeRates(Id),
    RateSource nvarchar(256) NULL,
    BaseCnyPerUsd decimal(20,6) NULL,
    VatPercent decimal(9,6) NULL,
    EffectivePercent decimal(9,6) NULL,
    AgreedAdjustmentPercentagePoints decimal(16,14) NULL,
    FinalizedBy uniqueidentifier NULL REFERENCES dbo.AspNetUsers(Id),
    FinalizedAtUtc datetime2 NULL;
EXEC(N'CREATE UNIQUE INDEX UX_YarnPurchaseCurrency_PartnerInvoiceNumber
    ON dbo.YarnPurchaseCurrencySnapshots(PartnerInvoiceNumber) WHERE PartnerInvoiceNumber IS NOT NULL;');

CREATE TABLE dbo.YarnPurchaseContainerReceipts (
    ContainerId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.YarnPurchaseShipmentContainers(Id),
    WarehouseId uniqueidentifier NOT NULL REFERENCES dbo.Warehouses(Id),
    ReceivedBy uniqueidentifier NOT NULL REFERENCES dbo.AspNetUsers(Id),
    ReceivedAtUtc datetime2 NOT NULL
);
CREATE UNIQUE INDEX UX_InventoryMovements_YarnPurchaseAllocation
    ON dbo.InventoryMovements(SourceDocumentId)
    WHERE SourceDocumentType = N'YarnPurchaseCargoAllocation';
COMMIT;
