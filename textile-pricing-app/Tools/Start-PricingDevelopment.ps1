$ErrorActionPreference = "Stop"
$documents = [Environment]::GetFolderPath("MyDocuments")
$root = Join-Path $documents "ChatGPT/Textile Pricing Development/phase-one-catalog"
$executable = Join-Path $root "TextilePricingApp.exe"
$database = Join-Path $root "App_Data/pricing.db"
$url = "http://127.0.0.1:5299"

if (!(Test-Path -LiteralPath $executable -PathType Leaf) -or !(Test-Path -LiteralPath $database -PathType Leaf) -or
    (Get-Item -LiteralPath $database -ErrorAction Stop).LinkType) {
    throw "The fixed 5299 deployment or its SQLite database is unavailable."
}
$existing = @(Get-NetTCPConnection -State Listen -LocalPort 5299 -ErrorAction SilentlyContinue)
if ($existing.Count) {
    foreach ($listener in $existing) {
        $owner = Get-Process -Id $listener.OwningProcess -ErrorAction Stop
        if ($owner.Path -ine $executable -or $listener.LocalAddress -ne "127.0.0.1") {
            throw "Port 5299 is occupied by a different listener. The application will not move to another port."
        }
    }
} else {
    $arguments = @("--urls", $url, "--environment", "Development",
        "--Auth:BypassInDevelopment=true", "--Licensing:Enabled=false", "--Integrity:Enabled=false",
        "--Rubika:EnableBackgroundWorkers=false", "--Features:ProductionAnalysis=true")
    $process = Start-Process -FilePath $executable -ArgumentList $arguments -WorkingDirectory $root -WindowStyle Hidden -PassThru
}

for ($attempt = 0; $attempt -lt 20; $attempt++) {
    try {
        $response = Invoke-WebRequest -Uri "$url/Home" -TimeoutSec 3
        if ($response.StatusCode -eq 200) {
            "$url/Home"
            return
        }
    } catch {
        Start-Sleep -Milliseconds 300
    }
    if ($process -and $process.HasExited) { throw "The fixed 5299 application exited before becoming ready." }
}
throw "The application did not respond on port 5299."
