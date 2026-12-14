[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Prepare','Seed','SeedStock','Start','StartApi','Stop','Status','Backup','Reset')][string]$Action,
    [ValidateSet(1000,100000,1000000,5000000,10000000)][int]$Scale = 1000,
    [ValidateRange(4,1000000)][int]$StockKeys = 10000
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$state = 'C:/project/global-trade-testing'
$entry = Get-Content -LiteralPath (Join-Path $state 'registration.json') -Raw | ConvertFrom-Json
$id = [Guid]::Empty
if ($entry.catalog -cne 'GlobalTrade_Performance' -or
    ![Guid]::TryParseExact($entry.databaseGuid,'D',[ref]$id) -or $id -eq [Guid]::Empty -or
    $entry.marker -cne 'Performance-v1' -or $entry.ui -cne 'http://127.0.0.1:5175' -or
    $entry.api -cne 'http://127.0.0.1:5225') { throw 'Invalid permanent test enrollment.' }
$evidence = Join-Path $state 'evidence'
$processFile = Join-Path $state 'processes.json'
$binary = Join-Path $root 'src/YarnTrade.Api/bin/Release/net8.0/YarnTrade.Api.dll'
$backupFile = Join-Path $state 'baseline.json'
$verify = @"
SET NOCOUNT ON;
IF NOT EXISTS(SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID() AND
    DB_NAME() COLLATE Latin1_General_100_BIN2=N'GlobalTrade_Performance' AND database_guid='$id')
    OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND
        name=N'GlobalTrade.ConcurrentTestFixture' AND CONVERT(nvarchar(128),value)=N'Performance-v1')
    THROW 51000,'Performance identity mismatch.',1;
"@

function Invoke-VerifiedSql([string]$Sql) {
    & sqlcmd.exe -S . -E -C -d GlobalTrade_Performance -l 4 -t 180 -b -Q ($verify+[Environment]::NewLine+$Sql)
    if ($LASTEXITCODE) { throw 'SQL Performance operation failed.' }
}

function Require-FreeTestPorts {
    if (Get-NetTCPConnection -LocalPort 5175,5225 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Stop the existing test pair before another test phase.'
    }
}

function Set-TestEnvironment {
    $env:ASPNETCORE_ENVIRONMENT = 'Development'
    $env:ConnectionStrings__DefaultConnection = 'Server=.;Database=GlobalTrade_Performance;Integrated Security=True;TrustServerCertificate=True'
    $env:Testing__Performance = 'true'
    $env:Testing__PreparePerformance = 'false'
    $env:Testing__PerformanceGuid = $id.ToString()
    $env:Testing__ContentRoot = $state
    $env:Testing__LogisticsScripts = Join-Path $root 'scripts/yarn-purchase-phase1'
    $env:Database__AutoMigrate = 'false'
    $env:Seed__Enabled = 'false'
    $env:YarnPurchase__RestoredLocal = 'false'
    $env:YarnPurchase__Local = 'false'
    $env:Seed__AdminEmail = 'admin@globaltrade.example.test'
    $env:Security__DevelopmentAutoLogin__UserEmail = $env:Seed__AdminEmail
    $env:Security__PublicAppOrigin = $entry.ui
    $env:Cors__Origins__0 = $entry.ui
    $env:AllowedHosts = '127.0.0.1'
    $env:Logging__LogLevel__Microsoft = 'Warning'
    $env:Translation__Enabled = 'false'
    $env:Security__Authentication__PermitLimit = '150'
    $env:AuthenticationEmail__Host = ''
    $env:VITE_RESTORED_PREVIEW = '0'
    $env:VITE_APPROVED_OPERATIONAL_FIXTURE = '1'
    $env:VITE_GLOBAL_TRADE_TEST_SITE = '1'
    $env:VITE_API_PROXY_TARGET = $entry.api
}

function Wait-TestEndpoint([string]$Url,[Diagnostics.Process]$Process,[string]$Expected) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while ($clock.Elapsed.TotalSeconds -lt 30 -and !$Process.HasExited) {
        try {
            $response=Invoke-RestMethod $Url -TimeoutSec 2
            if ([string]$response -ceq $Expected) { return }
        } catch {}
        Start-Sleep -Milliseconds 400
    }
    throw "Test endpoint did not prove its identity: $Url"
}

$mutex = [Threading.Mutex]::new($false,'Local\GlobalTradePermanentTestSite')
$locked = $false
try {
    try { $locked=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked=$true }
    if (!$locked) { throw 'Another permanent test action holds the lock.' }
    if ($Action -notin @('Stop','Status')) { Require-FreeTestPorts }
    switch -Regex ($Action) {
        '^Prepare$' {
            Set-TestEnvironment
            & node (Join-Path $root 'frontend/tools/quality-api-build.mjs') build (Split-Path -Parent $binary)
            if ($LASTEXITCODE) { throw 'The verified Performance API build failed.' }
            $env:Testing__PreparePerformance='true'
            $env:Seed__AdminPassword=('Gt!'+[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(20))+'a7')
            try {
                & dotnet.exe $binary *> (Join-Path $evidence 'prepare.log')
                if ($LASTEXITCODE) { throw 'Performance migration failed. See evidence/prepare.log.' }
            } finally { Remove-Item Env:Seed__AdminPassword -ErrorAction SilentlyContinue }
        }
        '^Seed$' {
            & sqlcmd.exe -S . -E -C -d GlobalTrade_Performance -l 4 -t 0 -b -i (Join-Path $root 'scripts/performance-phase2/seed-permanent.sql') -v "Scale=$Scale" "FixtureGuid=$id"
            if ($LASTEXITCODE) { throw 'Synthetic seed failed. Committed batches were retained.' }
        }
        '^SeedStock$' {
            & sqlcmd.exe -S . -E -C -d GlobalTrade_Performance -l 4 -t 0 -b -i (Join-Path $root 'scripts/performance-phase2/seed-sellable-stock.sql') -v "StockKeys=$StockKeys" "FixtureGuid=$id"
            if ($LASTEXITCODE) { throw 'Synthetic stock seed failed. Committed batches were retained.' }
        }
        '^Start(?:Api)?$' {
            Set-TestEnvironment
            & node (Join-Path $root 'frontend/tools/quality-api-build.mjs') build (Split-Path -Parent $binary)
            if ($LASTEXITCODE) { throw 'The verified Performance API build failed.' }
            $stamp=(& node (Join-Path $root 'frontend/tools/quality-identity.mjs'))
            if ($LASTEXITCODE -or $stamp -cnotmatch '^[a-f0-9]{40}\.[a-f0-9]{64}\.[a-f0-9]{64}$') { throw 'Invalid source identity.' }
            $env:YARN_TRADE_SOURCE_ID=$stamp
            $api=$null; $ui=$null
            try {
                $api=Start-Process dotnet.exe -ArgumentList @('"' + $binary + '"') -WorkingDirectory $state -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence 'api.out.log') -RedirectStandardError (Join-Path $evidence 'api.err.log')
                Wait-TestEndpoint ($entry.api+'/health/performance-db') $api $id.ToString()
                Wait-TestEndpoint ($entry.api+'/health/source') $api $stamp
                if ($Action -eq 'Start') {
                $ui=Start-Process node.exe -ArgumentList @('node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5175','--strictPort') -WorkingDirectory (Join-Path $root 'frontend') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence 'ui.out.log') -RedirectStandardError (Join-Path $evidence 'ui.err.log')
                Wait-TestEndpoint ($entry.ui+'/__yarntrade/source') $ui $stamp
                Wait-TestEndpoint ($entry.ui+'/health/performance-db') $ui $id.ToString()
                }
                @($api,$ui) | Where-Object { $_ } | ForEach-Object { @{id=$_.Id; started=$_.StartTime.ToUniversalTime().Ticks; name=$_.ProcessName} } |
                    ConvertTo-Json | Set-Content -LiteralPath $processFile
                "TEST READY $stamp"
            } catch {
                foreach($p in @($ui,$api)) { if ($p -and !$p.HasExited) { Stop-Process -Id $p.Id } }
                throw
            }
        }
        '^Stop$' {
            $processes = foreach($saved in (Get-Content -LiteralPath $processFile -Raw | ConvertFrom-Json)) {
                $p=Get-Process -Id $saved.id -ErrorAction SilentlyContinue
                if(!$p){continue}
                if($p.ProcessName -cne $saved.name -or $p.StartTime.ToUniversalTime().Ticks -ne [long]$saved.started) {
                    throw 'Process identity changed. No unrecognized process was stopped.'
                }
                $p
            }
            foreach($p in $processes){
                Stop-Process -Id $p.Id
                $p.WaitForExit(10000) | Out-Null
            }
            Require-FreeTestPorts
            Remove-Item -LiteralPath $processFile
        }
        '^Status$' {
            Invoke-VerifiedSql "SELECT database_guid FROM sys.database_recovery_status WHERE database_id=DB_ID();"
            Get-NetTCPConnection -LocalPort 5175,5225 -State Listen -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,OwningProcess
        }
        '^Backup$' {
            $path=Join-Path $state ('baseline-'+(Get-Date -Format 'yyyyMMdd-HHmmssfff')+'.bak')
            Invoke-VerifiedSql "BACKUP DATABASE [GlobalTrade_Performance] TO DISK=N'$path' WITH COPY_ONLY,CHECKSUM; RESTORE VERIFYONLY FROM DISK=N'$path' WITH CHECKSUM;"
            @{path=$path;sha256=(Get-FileHash -LiteralPath $path).Hash;databaseGuid=$id.ToString()} | ConvertTo-Json | Set-Content -LiteralPath $backupFile
        }
        '^Reset$' {
            $backup=Get-Content -LiteralPath $backupFile -Raw | ConvertFrom-Json
            $path=(Resolve-Path -LiteralPath $backup.path).Path
            if((Split-Path -Parent $path) -ine (Resolve-Path $state).Path -or
               (Split-Path -Leaf $path) -cnotmatch '^baseline-\d{8}-\d{9}\.bak$' -or
               $backup.databaseGuid -ine $id.ToString() -or (Get-FileHash -LiteralPath $path).Hash -cne $backup.sha256) {
                throw 'Permanent baseline path, identity or checksum did not verify.'
            }
            Invoke-VerifiedSql 'SELECT 1;'
            $restore=@"
IF NOT EXISTS (SELECT 1 FROM sys.database_recovery_status WHERE database_id=DB_ID(N'GlobalTrade_Performance') AND database_guid='$id')
 OR EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE is_user_process=1 AND database_id=DB_ID(N'GlobalTrade_Performance'))
 THROW 51001,'Performance restore identity or exclusive access not verified.',1;
RESTORE VERIFYONLY FROM DISK=N'$path' WITH CHECKSUM;
RESTORE DATABASE [GlobalTrade_Performance] FROM DISK=N'$path' WITH REPLACE,CHECKSUM;
"@
            & sqlcmd.exe -S . -E -C -d master -l 4 -t 180 -b -Q $restore
            if($LASTEXITCODE){throw 'Permanent baseline restore failed.'}
            Invoke-VerifiedSql 'SELECT 1 AS verified_reset;'
        }
    }
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
