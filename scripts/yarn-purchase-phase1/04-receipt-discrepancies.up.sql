SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;
BEGIN TRANSACTION;
CREATE TABLE dbo.YarnPurchaseReceiptDiscrepancies (
    AllocationId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.YarnPurchaseCargoAllocations(Id),
    ActualNetKg decimal(20,6) NOT NULL,
    ActualGrossKg decimal(20,6) NOT NULL,
    ActualPackages int NOT NULL,
    Reason nvarchar(500) NOT NULL,
    CorrectionId uniqueidentifier NULL,
    CorrectedBy uniqueidentifier NULL REFERENCES dbo.AspNetUsers(Id),
    CorrectedAtUtc datetime2 NULL,
    CorrectionReason nvarchar(500) NULL,
    CHECK (ActualNetKg >= 0 AND ActualGrossKg >= ActualNetKg AND ActualPackages >= 0),
    CHECK ((CorrectionId IS NULL AND CorrectedBy IS NULL AND CorrectedAtUtc IS NULL AND CorrectionReason IS NULL)
        OR (CorrectionId IS NOT NULL AND CorrectedBy IS NOT NULL AND CorrectedAtUtc IS NOT NULL AND CorrectionReason IS NOT NULL))
);
CREATE UNIQUE INDEX UX_YarnPurchaseReceiptDiscrepancies_Correction
    ON dbo.YarnPurchaseReceiptDiscrepancies(CorrectionId) WHERE CorrectionId IS NOT NULL;
CREATE UNIQUE INDEX UX_InventoryMovements_YarnPurchaseReceiptCorrection
    ON dbo.InventoryMovements(SourceDocumentId) WHERE SourceDocumentType = N'YarnPurchaseReceiptCorrection';
COMMIT;
