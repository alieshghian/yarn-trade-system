$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '../..')
$output = Join-Path $root 'artifacts/startup-validation/restored-api'
$env:ASPNETCORE_ENVIRONMENT = 'Development'
$env:DOTNET_ROLL_FORWARD = 'Major'
$env:YarnPurchase__RestoredLocal = 'true'
$env:Database__AutoMigrate = 'false'
$env:Seed__Enabled = 'false'
$env:ConnectionStrings__DefaultConnection = 'Server=.;Database=YarnTrade_LocalPurchaseRestore_ac221c709d;Trusted_Connection=True;TrustServerCertificate=True'
dotnet build (Join-Path $root 'src/YarnTrade.Api') -c Release --no-restore -o $output -p:UseAppHost=false
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$data = Join-Path $output 'App_Data'
$designs = Join-Path $root 'src/YarnTrade.Api/bin/Debug/net8.0/App_Data/form-design-backups'
New-Item -ItemType Directory -Force $data | Out-Null
if ((Test-Path -LiteralPath $designs) -and !(Test-Path -LiteralPath (Join-Path $data 'form-design-backups'))) {
    # Bootstrap the preview's own copy of the development registrations. The API still verifies each release.
    Copy-Item -LiteralPath $designs -Destination $data -Recurse
}
$env:YARN_TRADE_SOURCE_ID = node (Join-Path $root 'frontend/tools/quality-identity.mjs')
if ($LASTEXITCODE -or !$env:YARN_TRADE_SOURCE_ID) { throw 'Could not identify the development source.' }
dotnet (Join-Path $output 'YarnTrade.Api.dll') --urls http://127.0.0.1:5224
exit $LASTEXITCODE
