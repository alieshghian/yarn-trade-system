param([string]$Application)

$ErrorActionPreference='Stop'
$project=Join-Path $PSScriptRoot '../../src/YarnTrade.Api'
if (!$Application) { $Application=Join-Path $project 'bin/Debug/net8.0/YarnTrade.Api.dll' }
if (!(Test-Path -LiteralPath $application)) { throw 'Build the isolated API first.' }
$secretsFile=Join-Path $env:APPDATA 'Microsoft/UserSecrets/yarn-trade-api-local/secrets.json'
$secrets=Get-Content -Raw -LiteralPath $secretsFile | ConvertFrom-Json
$connection=[System.Data.Common.DbConnectionStringBuilder]::new()
$connection.set_ConnectionString($secrets.'ConnectionStrings:DefaultConnection')
$connection['Database']='YarnTrade_Phase1_20261127_173e8f'
if ($connection.ContainsKey('Initial Catalog')) { [void]$connection.Remove('Initial Catalog') }
$verifiedConnection=$connection.get_ConnectionString()
if ([string]::IsNullOrWhiteSpace($verifiedConnection) -or $connection['Database'] -cne 'YarnTrade_Phase1_20261127_173e8f') {
    throw 'The isolated database connection was not set. The API was not started.'
}
$env:YARN_PHASE1B_SQL_CONNECTION=$verifiedConnection
$env:ASPNETCORE_ENVIRONMENT='Development'
$env:DOTNET_ROLL_FORWARD='Major'
$env:Database__AutoMigrate='false'
$env:Seed__Enabled='false'
$env:InternetSecurity__DevelopmentAutoLogin__Enabled='true'
$env:InternetSecurity__DevelopmentAutoLogin__UserEmail='admin@yarntrade.local'
dotnet $application --YarnPurchaseIsolated=true --urls http://127.0.0.1:5224
exit $LASTEXITCODE
