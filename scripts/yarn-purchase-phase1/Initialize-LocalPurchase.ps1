param(
    [ValidateSet('Restore', 'Local')][string]$Target = 'Restore',
    [string]$BackupPath,
    [string]$VerifiedRestore = 'YarnTrade_LocalPurchaseRestore_ac221c709d'
)
$ErrorActionPreference = 'Stop'

$database, $guid = if ($Target -eq 'Restore') {
    'YarnTrade_LocalPurchaseRestore_ac221c709d', '477634B1-6254-44CE-9656-0A9CE6D36C86'
} else {
    'YarnTrade', 'B2FD3041-7800-4292-A535-1193F8DA9854'
}
if ($Target -eq 'Local') {
    if (-not $BackupPath -or -not [IO.Path]::IsPathFullyQualified($BackupPath)) {
        throw 'Supply the checked local database backup.'
    }
    if ($VerifiedRestore -cne 'YarnTrade_LocalPurchaseRestore_ac221c709d' -and
        $VerifiedRestore -cnotmatch '^YarnTrade_FreightVerify_[0-9a-f]{10}$') {
        throw 'Unexpected verification database name.'
    }
    $backup = [IO.Path]::GetFullPath($BackupPath).Replace("'", "''")
    & sqlcmd -E -S . -d master -b -Q "RESTORE VERIFYONLY FROM DISK = N'$backup' WITH CHECKSUM;"
    if ($LASTEXITCODE -ne 0) { throw 'SQL backup verification failed.' }
    & sqlcmd -E -S . -d master -b -Q @"
IF NOT EXISTS (
    SELECT 1 FROM msdb.dbo.restorehistory r
    JOIN msdb.dbo.backupset s ON s.backup_set_id = r.backup_set_id
    JOIN msdb.dbo.backupmediafamily m ON m.media_set_id = s.media_set_id
    WHERE r.destination_database_name = N'$VerifiedRestore'
        AND s.database_name = N'YarnTrade' AND m.physical_device_name = N'$backup'
) THROW 51000, 'Restore and verify this exact backup before local activation.', 1;
IF DATABASEPROPERTYEX(N'$VerifiedRestore', N'Status') <> N'ONLINE'
    THROW 51000, 'The verification database is not online.', 1;
DBCC CHECKDB ([$VerifiedRestore]) WITH NO_INFOMSGS;
"@
    if ($LASTEXITCODE -ne 0) { throw 'The verified backup was not restored to the expected test catalog.' }
}

$identity = @"
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> N'$database'
    OR CONVERT(nvarchar(128), SERVERPROPERTY('ServerName')) <> N'DESKTOP-GPMG5JH'
    OR NOT EXISTS (SELECT 1 FROM sys.database_recovery_status
        WHERE database_id = DB_ID() AND database_guid = '$guid')
    THROW 51000, 'Unexpected database identity.', 1;
BEGIN TRANSACTION;
"@

$migrations = foreach ($file in (Get-ChildItem $PSScriptRoot -Filter '*.up.sql' | Sort-Object Name)) {
    # Loading, FOB and packing-detail changes remain on the verified restore.
    if ($Target -eq 'Local' -and [int]($file.Name.Split('-')[0]) -ge 13) { continue }
    $source = Get-Content -LiteralPath $file.FullName -Raw
    $batch = [regex]::Match($source, "(?is)THROW 51000, 'Use the verified (?:Phase 1|local purchase) restore\.', 1;\s*BEGIN TRANSACTION;\s*(.+)\s*COMMIT(?: TRANSACTION)?;\s*$")
    if (-not $batch.Success) { throw "Unexpected migration structure in $($file.Name)." }
    $batch.Groups[1].Value
    'GO'
}

$sql = [IO.Path]::GetTempFileName()
try {
    Set-Content -LiteralPath $sql -Encoding utf8NoBOM -Value @($identity, 'GO', $migrations, 'COMMIT TRANSACTION;', 'GO')
    & sqlcmd -E -S . -d $database -b -f 65001 -i $sql
    if ($LASTEXITCODE -ne 0) { throw 'Yarn purchase schema transaction failed.' }
} finally {
    Remove-Item -LiteralPath $sql
}
