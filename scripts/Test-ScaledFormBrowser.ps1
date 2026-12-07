param([Parameter(Mandatory)][ValidatePattern('^YarnTrade_A4_Test_[0-9a-f]{32}$')][string]$Database)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/..").Path
$binary=$env:YARN_FORM_BROWSER_API
if(!(Test-Path -LiteralPath $binary -PathType Leaf)){throw 'Build the test API first.'}
if(Get-NetTCPConnection -LocalPort 5236,5186 -State Listen -ErrorAction SilentlyContinue){throw 'Test ports occupied.'}
$api=$null
$ui=$null
$logRoot = if ($env:YARN_FORM_BROWSER_LOGS) { $env:YARN_FORM_BROWSER_LOGS } else { Join-Path ([IO.Path]::GetTempPath()) "global-trade-browser-$Database" }
[void](New-Item -ItemType Directory -Force -Path $logRoot)
$apiLog = Join-Path $logRoot 'api.stdout.log'
$apiErrors = Join-Path $logRoot 'api.stderr.log'
$uiLog = Join-Path $logRoot 'ui.stdout.log'
$uiErrors = Join-Path $logRoot 'ui.stderr.log'
try{
    $env:ConnectionStrings__DefaultConnection="Server=.;Database=$Database;Trusted_Connection=True;TrustServerCertificate=True"
    $env:ASPNETCORE_ENVIRONMENT='Development'
    $env:DOTNET_ROLL_FORWARD='Major'
    $env:Database__AutoMigrate='false'
    $env:Seed__Enabled='false'
    $env:Security__DevelopmentAutoLogin__Enabled='true'
    $env:Security__DevelopmentAutoLogin__UserEmail='a5@example.test'
    $api=Start-Process dotnet -ArgumentList ('"'+$binary+'" --urls http://127.0.0.1:5236') -WorkingDirectory (Split-Path $binary) -WindowStyle Hidden -PassThru -RedirectStandardOutput $apiLog -RedirectStandardError $apiErrors
    $env:VITE_API_PROXY_TARGET='http://127.0.0.1:5236'
    $ui=Start-Process node -ArgumentList 'node_modules/vite/bin/vite.js --host 127.1.0.1 --port 5186 --strictPort' -WorkingDirectory "$root/frontend" -WindowStyle Hidden -PassThru -RedirectStandardOutput $uiLog -RedirectStandardError $uiErrors
    $env:FORM_TEST_URL='http://127.1.0.1:5186'
    $env:FORM_TEST_ROUTE_AUDIT='1'
    $ready=$false
    $healthError = ''
    for($i=0;$i -lt 50;$i++){
        if($api.HasExited){throw "Temporary API exited with code $($api.ExitCode)."}
        if($ui.HasExited){throw "Temporary Vite server exited with code $($ui.ExitCode)."}
        try{$r=Invoke-RestMethod 'http://127.1.0.1:5186/health' -NoProxy -TimeoutSec 2;if($r.status -eq 'healthy'){$ready=$true;break}}catch{$healthError = $_.Exception.Message}
        Start-Sleep -Milliseconds 400
    }
    if(!$ready){throw "Temporary app did not become ready. Last health error: $healthError"}
    & node "$root/frontend/tests/yarn-purchase-registered-preview.browser.mjs" 2>&1 | Tee-Object -FilePath (Join-Path $logRoot 'browser.log')
    if($LASTEXITCODE -ne 0){throw 'Scaled browser check failed.'}
}catch{
    foreach($log in @($apiLog,$apiErrors,$uiLog,$uiErrors)){
        if(Test-Path -LiteralPath $log){ Get-Content -LiteralPath $log -Tail 15 }
    }
    throw
}finally{
    Write-Output "Scaled form evidence: $logRoot"
    foreach($service in @($api,$ui)){if($service -and !$service.HasExited){$service.Kill();$service.WaitForExit(5000) | Out-Null}}
}
