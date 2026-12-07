SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID()
    AND DB_NAME()=N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid='477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
DECLARE @table int = OBJECT_ID(N'dbo.YarnLoadingInvoices', N'U');
IF @table IS NULL
    THROW 51001, 'Loading invoice schema is missing.', 1;
IF NOT EXISTS (
    SELECT 1 FROM sys.key_constraints
    WHERE parent_object_id=@table AND name=N'PK_YarnLoadingInvoices_BillSupplierInvoice'
)
BEGIN
    DECLARE @oldKey sysname = (SELECT name FROM sys.key_constraints WHERE parent_object_id=@table AND type='PK');
    IF @oldKey IS NULL
        THROW 51002, 'Loading invoices have no primary key.', 1;
    DECLARE @drop nvarchar(max) = N'ALTER TABLE dbo.YarnLoadingInvoices DROP CONSTRAINT ' + QUOTENAME(@oldKey);
    EXEC sys.sp_executesql @drop;
    ALTER TABLE dbo.YarnLoadingInvoices ADD CONSTRAINT PK_YarnLoadingInvoices_BillSupplierInvoice
        PRIMARY KEY (BillId,SupplierId,InvoiceId);
END;
COMMIT;
