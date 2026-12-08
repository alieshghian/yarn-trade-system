[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ConfigPath,
    [switch]$ServicesOnly,
    [switch]$Stop
)

$ErrorActionPreference = 'Stop'
$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$runtime = (Resolve-Path -LiteralPath $config.RuntimeRoot).Path
$frontend = Join-Path $root 'frontend'
$apiAddress = 'http://127.0.0.1:5224'
$sites = 'http://127.1.0.1:5173', 'http://127.0.0.1:5173'
$stamp = node (Join-Path $frontend 'tools/quality-identity.mjs')
if ($LASTEXITCODE -or $stamp -cnotmatch '^[a-f0-9]{40}\.[a-f0-9]{64}\.[a-f0-9]{64}$' -or
    $stamp -cne $config.SourceIdentity) { throw 'The canonical checkout does not match the enabled development source.' }
if (!(Test-Path -LiteralPath (Join-Path $runtime 'App_Data') -PathType Container)) {
    throw 'The existing App_Data directory is required.'
}

function Read-Local([string]$Address) {
    try { Invoke-RestMethod -Uri $Address -TimeoutSec 3 }
    catch { $null }
}

function Get-ServiceListener([uri]$Address) {
    Get-NetTCPConnection -LocalPort $Address.Port -State Listen -ErrorAction SilentlyContinue |
        Where-Object LocalAddress -in @($Address.Host, '0.0.0.0', '::', ('::ffff:' + $Address.Host))
}

function Start-Logged([string]$Program, [string[]]$Arguments, [string]$Directory, [string]$Name) {
    $prefix = Join-Path (Split-Path -Parent $ConfigPath) ($Name + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    Start-Process -FilePath $Program -ArgumentList $Arguments -WorkingDirectory $Directory -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput ($prefix + '.log') -RedirectStandardError ($prefix + '.error.log')
}

function Wait-Source([uri]$Address, [string]$Endpoint, $Process) {
    $elapsed = [Diagnostics.Stopwatch]::StartNew()
    do {
        if ((Read-Local ($Address.OriginalString + $Endpoint)) -ceq $stamp) { return }
        if ($Process.HasExited) { break }
        Start-Sleep -Milliseconds 500
    } while ($elapsed.Elapsed.TotalSeconds -lt 60)
    throw "Source identity did not verify at $Address. Check the service log."
}

$mutex = New-Object Threading.Mutex($false, 'Local\GlobalTradeVerifiedStartup')
$locked = $false
try {
    try { $locked = $mutex.WaitOne([TimeSpan]::FromSeconds(60)) }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Global Trade startup is already running.' }

    $services = @(@{ Address = $apiAddress; Endpoint = '/health/source' }) +
        @($sites | ForEach-Object { @{ Address = $_; Endpoint = '/__yarntrade/source' } })
    foreach ($service in $services) {
        $service.Listeners = @(Get-ServiceListener $service.Address)
        if ($service.Listeners.Count -and (Read-Local ($service.Address + $service.Endpoint)) -cne $stamp) {
            throw "An unidentified process is listening at $($service.Address)."
        }
    }

    if ($Stop) {
        $processes = @($services | ForEach-Object { $_.Listeners } | Select-Object -ExpandProperty OwningProcess -Unique)
        foreach ($process in $processes) { Stop-Process -Id $process -ErrorAction Stop }
        foreach ($service in $services) {
            if ($service.Listeners.Count) {
                Wait-Process -Id $service.Listeners.OwningProcess -Timeout 10 -ErrorAction SilentlyContinue
            }
        }
        'Global Trade development services stopped.'
        return
    }

    if (!$services[0].Listeners.Count) {
        $env:ASPNETCORE_ENVIRONMENT = 'Development'
        $env:DOTNET_ROLL_FORWARD = 'Major'
        $env:Database__AutoMigrate = 'false'
        $env:Seed__Enabled = 'false'
        $env:YarnPurchase__RestoredLocal = 'true'
        $env:ConnectionStrings__DefaultConnection = 'Server=.;Database=YarnTrade_LocalPurchaseRestore_ac221c709d;Trusted_Connection=True;TrustServerCertificate=True'
        $env:YARN_TRADE_SOURCE_ID = $stamp
        $binaryStamp = Join-Path $runtime 'source-identity.txt'
        $binary = Join-Path $runtime 'YarnTrade.Api.dll'
        if (!(Test-Path -LiteralPath $binary) -or !(Test-Path -LiteralPath $binaryStamp) -or
            (Get-Content -LiteralPath $binaryStamp -Raw).Trim() -cne $stamp) {
            dotnet build (Join-Path $root 'src/YarnTrade.Api') -c Release --no-restore -o $runtime -p:UseAppHost=false
            if ($LASTEXITCODE) { throw 'Building the canonical API failed.' }
            if ((node (Join-Path $frontend 'tools/quality-identity.mjs')) -cne $stamp) { throw 'Source changed during the API build.' }
            Set-Content -LiteralPath $binaryStamp -Value $stamp -Encoding ascii
        }
        $apiProcess = Start-Logged 'dotnet.exe' @('"' + $binary + '"', '--urls', $apiAddress) $runtime 'api'
        Wait-Source $apiAddress '/health/source' $apiProcess
    }

    $database = Read-Local "$apiAddress/health/yarn-purchase-restore"
    if ($database.databaseGuid -ine '477634b1-6254-44ce-9656-0a9ce6d36c86') { throw 'Development database identity did not verify.' }
    for ($index = 0; $index -lt $sites.Length; $index++) {
        $site = $sites[$index]
        if (!$services[$index + 1].Listeners.Count) {
            $arguments = @('/d', '/c', 'runapp2.bat', 'restored')
            if ($index -eq 1) { $arguments += 'loopback' }
            $ui = Start-Logged $env:ComSpec $arguments $root ('frontend-' + $index)
            Wait-Source $site '/__yarntrade/source' $ui
        }
        if ((Read-Local "$site/health/source") -cne $stamp) { throw "API identity did not verify through $site." }
    }
    "STARTUP READY $stamp"
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}

if (!$ServicesOnly) {
    Start-Process -FilePath $config.BrowserTarget -ArgumentList $config.BrowserArguments -WorkingDirectory $config.BrowserWorkingDirectory
}
