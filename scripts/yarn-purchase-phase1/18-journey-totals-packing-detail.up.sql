SET XACT_ABORT ON;
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID()
    AND DB_NAME()=N'YarnTrade_LocalPurchaseRestore_ac221c709d'
    AND database_guid='477634B1-6254-44CE-9656-0A9CE6D36C86')
    THROW 51000, 'Use the verified local purchase restore.', 1;
BEGIN TRANSACTION;
EXEC(N'CREATE OR ALTER VIEW dbo.YarnShipmentJourneyReport AS
    SELECT c.Id, b.Id BillId, b.BillNumber, c.ContainerNumber, c.ContainerType,
        c.TransportMode, j.Origin, j.Destination, j.LoadedOn, j.ShippedOn, j.ArrivedOn, j.ClearedOn,
        CONVERT(char(10),COALESCE(j.ClearedOn,j.ArrivedOn,j.ShippedOn,j.LoadedOn),23) EventDate,
        CASE WHEN d.Number IS NOT NULL THEN CONCAT(''L'', d.Number) END LoadingNumber,
        CASE WHEN j.ArrivalNumber IS NOT NULL THEN CONCAT(''T'', j.ArrivalNumber) END ArrivalNumber,
        CASE WHEN j.ClearedOn IS NOT NULL THEN ''cleared'' WHEN j.ArrivedOn IS NOT NULL THEN ''arrived''
             WHEN j.ShippedOn IS NOT NULL THEN ''shipped'' ELSE ''loaded'' END Stage,
        cargo.NetKg, cargo.GrossKg, cargo.Cbm
    FROM dbo.YarnPurchaseShipmentContainers c JOIN dbo.YarnPurchaseBillsOfLading b ON b.Id=c.BillOfLadingId
    LEFT JOIN dbo.YarnShipmentJourney j ON j.ContainerId=c.Id
    LEFT JOIN dbo.YarnLoadingDocuments d ON d.BillId=b.Id
    JOIN (
        SELECT ContainerId,SUM(NetKg) NetKg,SUM(GrossKg) GrossKg,SUM(Cbm) Cbm
        FROM (
            SELECT l.ContainerId,l.NetKg,l.GrossKg,l.Cbm FROM dbo.YarnLoadingContributions l
            UNION ALL
            SELECT a.ShipmentContainerId,a.NetWeightKg,a.GrossWeightKg,a.CommercialCbm
            FROM dbo.YarnPurchaseCargoAllocations a WHERE a.Status=''Allocated''
            AND NOT EXISTS(SELECT 1 FROM dbo.YarnLoadingContributions l WHERE l.Id=a.Id)
            AND NOT EXISTS(SELECT 1 FROM dbo.YarnPurchasePackingDetails p WHERE p.AllocationId=a.Id)
        ) lines GROUP BY ContainerId
    ) cargo ON cargo.ContainerId=c.Id');
COMMIT;
