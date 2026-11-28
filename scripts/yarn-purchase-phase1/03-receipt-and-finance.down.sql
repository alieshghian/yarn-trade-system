SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;
BEGIN TRANSACTION;
IF EXISTS (SELECT 1 FROM dbo.YarnPurchaseContainerReceipts WITH (TABLOCKX,HOLDLOCK))
    OR EXISTS (SELECT 1 FROM dbo.YarnPurchaseCurrencySnapshots WITH (TABLOCKX,HOLDLOCK) WHERE FinalizedAtUtc IS NOT NULL)
    OR EXISTS (SELECT 1 FROM dbo.YarnPurchaseTaxTerms WITH (TABLOCKX,HOLDLOCK))
    THROW 51001, 'Retain Phase 1B data separately before downgrading.', 1;
DROP INDEX UX_InventoryMovements_YarnPurchaseAllocation ON dbo.InventoryMovements;
DROP TABLE dbo.YarnPurchaseContainerReceipts;
DROP INDEX UX_YarnPurchaseCurrency_PartnerInvoiceNumber ON dbo.YarnPurchaseCurrencySnapshots;
DECLARE @drop nvarchar(max);
SELECT @drop=STRING_AGG(N'ALTER TABLE dbo.YarnPurchaseCurrencySnapshots DROP CONSTRAINT ' + QUOTENAME(f.name), N';')
FROM sys.foreign_keys f WHERE f.parent_object_id=OBJECT_ID(N'dbo.YarnPurchaseCurrencySnapshots')
    AND f.referenced_object_id IN (OBJECT_ID(N'dbo.ExchangeRates'),OBJECT_ID(N'dbo.AspNetUsers'));
EXEC sys.sp_executesql @drop;
ALTER TABLE dbo.YarnPurchaseCurrencySnapshots DROP COLUMN PartnerInvoiceNumber,PartnerInvoiceDate,SupplierInvoiceDate,
    RateSourceId,RateSource,BaseCnyPerUsd,VatPercent,EffectivePercent,AgreedAdjustmentPercentagePoints,FinalizedBy,FinalizedAtUtc;
DROP TABLE dbo.YarnPurchaseTaxTerms;
COMMIT;
