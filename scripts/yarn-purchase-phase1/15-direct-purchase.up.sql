SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID()
    AND DB_NAME()=N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid='477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.YarnDirectPurchaseSnapshots', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.YarnDirectPurchaseSnapshots (
        PurchaseInvoiceId uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.PurchaseInvoices(Id),
        SupplierId uniqueidentifier NOT NULL REFERENCES dbo.Persons(Id),
        SupplierInvoiceNumber nvarchar(120) NOT NULL,
        SupplierInvoiceDate date NOT NULL,
        CurrencyCode varchar(3) NOT NULL CHECK (CurrencyCode IN ('USD','CNY')),
        OriginalAmount decimal(20,6) NOT NULL CHECK (OriginalAmount >= 0),
        CurrencyPerUsd decimal(20,6) NOT NULL CHECK (CurrencyPerUsd > 0),
        GoodsUsd decimal(20,6) NOT NULL CHECK (GoodsUsd >= 0),
        RateId uniqueidentifier NULL REFERENCES dbo.ExchangeRates(Id),
        RequestHash char(64) NOT NULL,
        FinalizedLinesJson nvarchar(max) NOT NULL CHECK (ISJSON(FinalizedLinesJson)=1),
        FinalizedBy uniqueidentifier NOT NULL,
        FinalizedAtUtc datetime2 NOT NULL,
        CONSTRAINT UQ_YarnDirectPurchase_SupplierInvoice UNIQUE (SupplierId, SupplierInvoiceNumber)
    );
END;
COMMIT;
