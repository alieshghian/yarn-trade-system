[CmdletBinding()]
param([string]$PublishedDirectory, [switch]$Bootstrap)

$ErrorActionPreference = 'Stop'
$root = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'ChatGPT/Textile Pricing Development/phase-one-catalog'
$exe = Join-Path $root 'TextilePricingApp.exe'
$watchTask = 'Textile Pricing 5299 Watchdog'
$watchdog = Get-ScheduledTask -TaskName $watchTask
$manual = !$Bootstrap -and !$watchdog.Settings.Enabled
$data = Join-Path $root 'App_Data'
$database = Get-Item -LiteralPath (Join-Path $data 'pricing.db')
if ($database.LinkType -or !(Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw 'The fixed 5299 deployment or SQLite database is unavailable.'
}

if ($Bootstrap) {
    $running = Get-Process -Name TextilePricingApp -ErrorAction SilentlyContinue | Where-Object Path -EQ $exe
    if ($watchdog.State -eq 'Running' -or $running -or
        (Get-NetTCPConnection -LocalPort 5299 -State Listen -ErrorAction SilentlyContinue)) {
        throw 'Bootstrap requires the old local watchdog and application to be stopped before replacing any files.'
    }
}

if (!$PublishedDirectory) {
    $runtimeFile = Join-Path $root 'TextilePricingApp.runtimeconfig.json'
    $runtime = (Get-Content -LiteralPath $runtimeFile -Raw | ConvertFrom-Json).runtimeOptions.includedFrameworks |
        Where-Object name -EQ 'Microsoft.NETCore.App' | Select-Object -ExpandProperty version
    if (!$runtime) { throw 'The installed self-contained runtime version is unavailable.' }
    $PublishedDirectory = Join-Path ([IO.Path]::GetTempPath()) ('price-5299-publish-' + [Guid]::NewGuid())
    $project = Join-Path (Split-Path -Parent $PSScriptRoot) 'TextilePricingApp.csproj'
    dotnet publish $project -c Debug -r win-x64 --self-contained true -o $PublishedDirectory "/p:RuntimeFrameworkVersion=$runtime"
    if ($LASTEXITCODE -ne 0) { throw 'The pricing application could not be published.' }
}
$published = (Resolve-Path -LiteralPath $PublishedDirectory).Path
if ($published -ieq $root -or $published.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Publish to a staging directory outside the running application.'
}
foreach ($required in @('TextilePricingApp.exe', 'TextilePricingApp.dll', 'TextilePricingApp.deps.json', 'TextilePricingApp.runtimeconfig.json', 'wwwroot/js/production-analysis.js')) {
    if (!(Test-Path -LiteralPath (Join-Path $published $required) -PathType Leaf)) {
        throw "The published package is missing $required."
    }
}

$backupOutput = & (Join-Path $PSScriptRoot 'Backup-PricingDevelopment.ps1') -Reason before-change
$backupOutput | Write-Output
$backupFolder = ($backupOutput | Where-Object { $_ -like 'Backup folder: *' } | Select-Object -Last 1) -replace '^Backup folder: ', ''
if (!(Test-Path -LiteralPath (Join-Path $backupFolder 'SHA256SUMS.txt') -PathType Leaf)) {
    throw 'The verified deployment backup is unavailable.'
}
$binaryBackup = Join-Path $backupFolder 'server-before-deploy'
New-Item -ItemType Directory -Path $binaryBackup | Out-Null
$changes = foreach ($file in Get-ChildItem -LiteralPath $published -Recurse -File) {
    $relative = [IO.Path]::GetRelativePath($published, $file.FullName)
    if ($file.LinkType -or $relative -notmatch '^(wwwroot[\\/](?!\.gitignore$)|RubikaBridge[\\/]|[^\\/]+\.(?:dll|exe)$|TextilePricingApp\.(?:deps|runtimeconfig|staticwebassets\.endpoints)\.json$)') { continue }
    $destination = Join-Path $root $relative
    $exists = Test-Path -LiteralPath $destination -PathType Leaf
    if ($exists -and (Get-FileHash -LiteralPath $file.FullName).Hash -eq (Get-FileHash -LiteralPath $destination).Hash) { continue }
    [pscustomobject]@{ Source = $file.FullName; Destination = $destination; Old = Join-Path $binaryBackup $relative; Exists = $exists }
}
if ($Bootstrap) {
    $watchdogDestination = Join-Path $root 'Watch-PricingDevelopment.ps1'
    $changes = @($changes | Where-Object { $_ }) + [pscustomobject]@{
        Source = Join-Path $PSScriptRoot 'Watch-PricingDevelopment.ps1'
        Destination = $watchdogDestination
        Old = Join-Path $binaryBackup 'Watch-PricingDevelopment.ps1'
        Exists = Test-Path -LiteralPath $watchdogDestination -PathType Leaf
    }
}
if (!$changes) { 'The published version is already installed.'; return }

$leasePath = Join-Path $data 'pricing-update.lock'
$paused = Join-Path $data 'pricing-update-paused'
$lease = [IO.File]::Open($leasePath, 'OpenOrCreate', 'ReadWrite', 'None')
$leaseStarted = [DateTime]::UtcNow
try {
    if ($Bootstrap) {
        if ((Get-ScheduledTask -TaskName $watchTask).State -eq 'Running' -or
            (Get-Process -Name TextilePricingApp -ErrorAction SilentlyContinue | Where-Object Path -EQ $exe)) {
            throw 'The old application restarted during preparation. No files were replaced.'
        }
    } elseif ($manual) {
        if ((Get-ScheduledTask -TaskName $watchTask).State -ne 'Disabled') {
            throw 'The watchdog was enabled during preparation.'
        }
        foreach ($socket in @(Get-NetTCPConnection -LocalPort 5299 -State Listen -ErrorAction SilentlyContinue)) {
            $owner = Get-Process -Id $socket.OwningProcess -ErrorAction SilentlyContinue
            if ($owner -and ($owner.Path -ine $exe -or $socket.LocalAddress -ne '127.0.0.1')) {
                throw 'An unexpected process owns port 5299.'
            }
        }
        $app = Get-Process -Name TextilePricingApp -ErrorAction SilentlyContinue | Where-Object Path -EQ $exe
        if ($app) {
            Stop-Process -InputObject $app
            foreach ($process in $app) {
                if (!$process.WaitForExit(10000)) { throw 'The local process is still running.' }
            }
        }
    } else {
        $deadline = [DateTime]::UtcNow.AddSeconds(35)
        do {
            $ack = Get-Item -LiteralPath $paused -ErrorAction SilentlyContinue
            $process = Get-Process -Name TextilePricingApp -ErrorAction SilentlyContinue | Where-Object Path -EQ $exe
            $drained = $ack -and $ack.LastWriteTimeUtc -ge $leaseStarted -and !$process
            if ($drained) { break }
            Start-Sleep -Milliseconds 400
        } while ([DateTime]::UtcNow -lt $deadline)
        if (!$drained) {
            throw 'The running watchdog and application did not acknowledge maintenance. No application files were replaced.'
        }
    }
    if (Get-NetTCPConnection -LocalPort 5299 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Port 5299 is still occupied. No application files were replaced.'
    }
    foreach ($change in $changes | Where-Object Exists) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $change.Old) -Force | Out-Null
        Copy-Item -LiteralPath $change.Destination -Destination $change.Old
    }
    $installed = [Collections.Generic.List[object]]::new()
    try {
        foreach ($change in $changes) {
            New-Item -ItemType Directory -Path (Split-Path -Parent $change.Destination) -Force | Out-Null
            $installed.Add($change)
            Copy-Item -LiteralPath $change.Source -Destination $change.Destination -Force
        }
    } catch {
        foreach ($change in $installed) {
            if ($change.Exists) { Copy-Item -LiteralPath $change.Old -Destination $change.Destination -Force }
            else { [IO.File]::Delete($change.Destination) }
        }
        throw
    }
} finally {
    $lease.Dispose()
}

if ($manual) {
    & (Join-Path $PSScriptRoot 'Start-PricingDevelopment.ps1')
    return
}
if ($Bootstrap) { Start-ScheduledTask -TaskName $watchTask }
$deadline = [DateTime]::UtcNow.AddSeconds(30)
do {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5299/Home' -TimeoutSec 2
        if ($response.StatusCode -eq 200) { break }
    } catch {}
    Start-Sleep -Milliseconds 400
} while ([DateTime]::UtcNow -lt $deadline)
if ($response.StatusCode -ne 200) { throw "The updated watchdog did not return HTTP 200 on 5299. Backup: $binaryBackup" }
& (Join-Path $PSScriptRoot 'Start-PricingDevelopment.ps1')
