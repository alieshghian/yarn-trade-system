SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;
BEGIN TRANSACTION;
CREATE TABLE dbo.YarnPurchaseContainerFreight (
    ContainerId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.YarnPurchaseShipmentContainers(Id),
    InvoiceId uniqueidentifier NOT NULL REFERENCES dbo.PurchaseInvoices(Id),
    Amount decimal(20,6) NOT NULL CHECK (Amount >= 0),
    Currency int NOT NULL CHECK (Currency BETWEEN 0 AND 3),
    BookedUsd decimal(20,6) NULL,
    RateDate date NULL,
    CurrencyPerUsd decimal(20,6) NULL,
    RateSourceId uniqueidentifier NULL REFERENCES dbo.ExchangeRates(Id),
    RateSource nvarchar(256) NULL,
    RowVersion rowversion NOT NULL
);
CREATE INDEX IX_YarnPurchaseContainerFreight_Invoice ON dbo.YarnPurchaseContainerFreight(InvoiceId);
COMMIT;
