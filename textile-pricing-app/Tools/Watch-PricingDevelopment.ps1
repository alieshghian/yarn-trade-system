$ErrorActionPreference = 'Stop'
$program = Join-Path $PSScriptRoot 'TextilePricingApp.exe'
$database = Join-Path $PSScriptRoot 'App_Data/pricing.db'
$log = Join-Path $PSScriptRoot 'App_Data/pricing-watchdog.log'
$url = 'http://127.0.0.1:5299'
$arguments = @('--urls',$url,'--environment','Development','--Auth:BypassInDevelopment=true',
    '--Licensing:Enabled=false','--Integrity:Enabled=false','--Rubika:EnableBackgroundWorkers=false','--Features:ProductionAnalysis=true',
    '--LocalPricing:EnableMaintenance=true')

function Write-WatchLog([string]$message) {
    Add-Content -LiteralPath $log -Value ("{0:o} {1}" -f [DateTimeOffset]::Now, $message) -Encoding UTF8
}

$started = $null
$unhealthy = 0
$lastError = ''
$lastErrorAt = [DateTime]::MinValue
while ($true) {
    try {
        if (!(Test-Path -LiteralPath $program -PathType Leaf) -or
            !(Test-Path -LiteralPath $database -PathType Leaf) -or (Get-Item -LiteralPath $database).LinkType) {
            throw 'The fixed deployment or its database is unavailable.'
        }
        $maintenanceLease = Join-Path $PSScriptRoot 'App_Data/pricing-update.lock'
        try {
            $probe = [IO.File]::Open($maintenanceLease, 'Open', 'Read', 'ReadWrite')
            $probe.Dispose()
        } catch [IO.FileNotFoundException] {
            # No update has used the lease yet.
        } catch [IO.IOException] {
            if (($_.Exception.GetBaseException().HResult -band 0xffff) -notin @(32, 33)) { throw }
            $ack = Join-Path $PSScriptRoot 'App_Data/pricing-update-paused'
            [IO.File]::WriteAllText($ack, [DateTime]::UtcNow.ToString('O'))
            $unhealthy = 0
            Start-Sleep -Seconds 1
            continue
        }
        $listeners = @(Get-NetTCPConnection -LocalPort 5299 -State Listen -ErrorAction SilentlyContinue)
        foreach ($listener in $listeners) {
            $owner = Get-Process -Id $listener.OwningProcess -ErrorAction Stop
            if ($owner.Path -ine $program -or $listener.LocalAddress -ne '127.0.0.1') {
                throw 'Port 5299 is occupied by a different listener.'
            }
        }

        if (!$listeners.Count) {
            $unhealthy = 0
            if (!$started -or $started.HasExited) {
                $knownProcess = Get-Process -Name 'TextilePricingApp' -ErrorAction SilentlyContinue |
                    Where-Object { $_.Path -ieq $program } | Select-Object -First 1
                if (!$knownProcess) {
                    $started = Start-Process -FilePath $program -ArgumentList $arguments -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
                    Write-WatchLog "Started PID $($started.Id) on port 5299."
                } else {
                    $started = $knownProcess
                }
            } elseif (((Get-Date) - $started.StartTime).TotalSeconds -ge 60) {
                Write-WatchLog "Restarting PID $($started.Id) after 60 seconds without a listener."
                Stop-Process -InputObject $started
            }
        } else {
            try {
                $response = Invoke-WebRequest -UseBasicParsing -Uri "$url/Home" -TimeoutSec 5
                if ($response.StatusCode -ne 200) { throw "HTTP $($response.StatusCode)" }
                $unhealthy = 0
            } catch {
                $unhealthy++
                if ($unhealthy -ge 3) {
                    $processId = $listeners[0].OwningProcess
                    $owner = Get-Process -Id $processId -ErrorAction Stop
                    if ($owner.Path -ieq $program) {
                        Write-WatchLog "Restarting PID $processId after three failed health checks."
                        Stop-Process -InputObject $owner
                    }
                    $unhealthy = 0
                }
            }
        }
        $lastError = ''
    } catch {
        if ($_.Exception.Message -ne $lastError -or ((Get-Date) - $lastErrorAt).TotalMinutes -ge 10) {
            $lastError = $_.Exception.Message
            $lastErrorAt = Get-Date
            Write-WatchLog $lastError
        }
    }
    Start-Sleep -Seconds 15
}
