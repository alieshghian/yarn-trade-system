-- Phase 1 only. The live database is deliberately excluded.
SET NOCOUNT ON;
SET XACT_ABORT ON;
IF DB_NAME() <> N'YarnTrade_Phase1_20261127_173e8f'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = 'B0640345-DAFC-4A46-9D63-9B9A2E168285')
    THROW 51000, 'Use the verified Phase 1 restore.', 1;

BEGIN TRANSACTION;

CREATE TABLE dbo.YarnPurchaseBillsOfLading (
    Id uniqueidentifier NOT NULL PRIMARY KEY,
    BillNumber nvarchar(120) NOT NULL UNIQUE,
    RowVersion rowversion NOT NULL,
    CONSTRAINT CK_YarnPurchaseBill_Number CHECK (LEN(TRIM(BillNumber)) > 0)
);

CREATE TABLE dbo.YarnPurchaseShipmentContainers (
    Id uniqueidentifier NOT NULL PRIMARY KEY,
    BillOfLadingId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseBillsOfLading(Id),
    ContainerNumber nvarchar(40) NOT NULL,
    ContainerType nvarchar(24) NOT NULL,
    VerifiedPayloadKg decimal(20,6) NULL,
    RowVersion rowversion NOT NULL,
    CONSTRAINT UQ_YarnPurchaseContainer_Bill_Number UNIQUE (BillOfLadingId, ContainerNumber),
    CONSTRAINT CK_YarnPurchaseContainer_Number CHECK (LEN(TRIM(ContainerNumber)) > 0),
    CONSTRAINT CK_YarnPurchaseContainer_Payload CHECK (VerifiedPayloadKg > 0)
);

-- Invoice and supplier are derived from the invoice line. Two independent foreign
-- keys to the header and line would allow a contribution to claim the wrong invoice.
CREATE TABLE dbo.YarnPurchaseCargoAllocations (
    Id uniqueidentifier NOT NULL PRIMARY KEY,
    ShipmentContainerId uniqueidentifier NOT NULL REFERENCES dbo.YarnPurchaseShipmentContainers(Id),
    PurchaseInvoiceItemId uniqueidentifier NOT NULL REFERENCES dbo.PurchaseInvoiceItems(Id),
    AllocatedQuantityKg decimal(20,6) NOT NULL,
    PackageCount int NOT NULL,
    NetWeightKg decimal(20,6) NOT NULL,
    GrossWeightKg decimal(20,6) NOT NULL,
    CommercialCbm decimal(20,6) NOT NULL,
    PackageLengthMm int NULL,
    PackageWidthMm int NULL,
    PackageHeightMm int NULL,
    Status varchar(12) NOT NULL,
    RowVersion rowversion NOT NULL,
    CONSTRAINT CK_YarnPurchaseAllocation_Quantity CHECK (
        AllocatedQuantityKg > 0 AND NetWeightKg > 0 AND GrossWeightKg > NetWeightKg
        AND PackageCount >= 0 AND CommercialCbm >= 0),
    CONSTRAINT CK_YarnPurchaseAllocation_Dimensions CHECK (
        (PackageLengthMm IS NULL AND PackageWidthMm IS NULL AND PackageHeightMm IS NULL)
        OR (PackageLengthMm IS NOT NULL AND PackageWidthMm IS NOT NULL AND PackageHeightMm IS NOT NULL
            AND PackageLengthMm > 0 AND PackageWidthMm > 0 AND PackageHeightMm > 0)),
    CONSTRAINT CK_YarnPurchaseAllocation_Status CHECK (Status IN ('Allocated', 'Cancelled'))
);
CREATE INDEX IX_YarnPurchaseAllocation_InvoiceLine
    ON dbo.YarnPurchaseCargoAllocations(PurchaseInvoiceItemId, Status)
    INCLUDE (AllocatedQuantityKg, GrossWeightKg, NetWeightKg, PackageCount, CommercialCbm);
CREATE INDEX IX_YarnPurchaseAllocation_Container
    ON dbo.YarnPurchaseCargoAllocations(ShipmentContainerId, Status)
    INCLUDE (PurchaseInvoiceItemId, AllocatedQuantityKg, GrossWeightKg, NetWeightKg, PackageCount, CommercialCbm);

CREATE TABLE dbo.YarnPurchaseShipmentDocuments (
    Id uniqueidentifier NOT NULL PRIMARY KEY,
    BillOfLadingId uniqueidentifier NULL REFERENCES dbo.YarnPurchaseBillsOfLading(Id),
    ShipmentContainerId uniqueidentifier NULL REFERENCES dbo.YarnPurchaseShipmentContainers(Id),
    ContributingInvoiceId uniqueidentifier NULL REFERENCES dbo.PurchaseInvoices(Id),
    AttachmentId uniqueidentifier NOT NULL REFERENCES dbo.Attachments(Id),
    Category varchar(24) NOT NULL,
    CONSTRAINT CK_YarnPurchaseShipmentDocument_Target CHECK (
        (BillOfLadingId IS NOT NULL AND ShipmentContainerId IS NULL)
        OR (BillOfLadingId IS NULL AND ShipmentContainerId IS NOT NULL)),
    CONSTRAINT CK_YarnPurchaseShipmentDocument_Category CHECK (
        Category IN ('BillOfLading', 'PackingList', 'ContainerPhoto', 'CommercialInvoice', 'Other')
        AND (Category <> 'PackingList' OR (ShipmentContainerId IS NOT NULL AND ContributingInvoiceId IS NOT NULL))
        AND (Category <> 'ContainerPhoto' OR ShipmentContainerId IS NOT NULL)),
    CONSTRAINT UQ_YarnPurchaseShipmentDocument_Link UNIQUE (
        BillOfLadingId, ShipmentContainerId, ContributingInvoiceId, AttachmentId, Category)
);
CREATE INDEX IX_YarnPurchaseShipmentDocument_Container
    ON dbo.YarnPurchaseShipmentDocuments(ShipmentContainerId, Category);
CREATE INDEX IX_YarnPurchaseShipmentDocument_Attachment
    ON dbo.YarnPurchaseShipmentDocuments(AttachmentId);

-- An explicit source triplet, with no conversion of the historical invoice columns.
CREATE TABLE dbo.YarnPurchaseCurrencySnapshots (
    PurchaseInvoiceId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.PurchaseInvoices(Id),
    OriginalCnyAmount decimal(20,6) NOT NULL,
    AgreedCnyPerUsd decimal(20,6) NOT NULL,
    RecordedUsdAmount decimal(20,6) NOT NULL,
    RowVersion rowversion NOT NULL,
    CONSTRAINT CK_YarnPurchaseCurrencySnapshot_Amounts CHECK (
        OriginalCnyAmount >= 0 AND AgreedCnyPerUsd > 0 AND RecordedUsdAmount >= 0)
);

EXEC(N'CREATE VIEW dbo.YarnPurchaseLegacyReview AS
SELECT i.PurchaseInvoiceId, i.Id AS PurchaseInvoiceItemId,
       CAST(CASE WHEN i.NetWeight <= 0 THEN 1 ELSE 0 END AS bit) AS MissingOrInvalidNetWeight,
       CAST(CASE WHEN i.GrossWeight <= i.NetWeight OR i.GrossWeight <= 0 THEN 1 ELSE 0 END AS bit) AS MissingOrInvalidGrossWeight,
       CAST(CASE WHEN snapshot.PurchaseInvoiceId IS NULL THEN 1 ELSE 0 END AS bit) AS CurrencySourceUnrecorded
FROM dbo.PurchaseInvoiceItems AS i
LEFT JOIN dbo.YarnPurchaseCurrencySnapshots AS snapshot ON snapshot.PurchaseInvoiceId = i.PurchaseInvoiceId
WHERE i.NetWeight <= 0 OR i.GrossWeight <= i.NetWeight OR i.GrossWeight <= 0 OR snapshot.PurchaseInvoiceId IS NULL;');

COMMIT TRANSACTION;
