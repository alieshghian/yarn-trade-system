param([ValidateSet("daily", "before-change")][string]$Reason = "daily")

$ErrorActionPreference = "Stop"
$documents = [Environment]::GetFolderPath("MyDocuments")
$source = Join-Path $documents "ChatGPT/Textile Pricing Development/phase-one-catalog/App_Data/pricing.db"
$backupRoot = Join-Path $documents "Project Backups/Textile Pricing/5299"
$repository = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "../..")).Path
$reference = "refs/heads/codex/textile-pricing-development"

if (!(Test-Path -LiteralPath $source -PathType Leaf) -or (Get-Item -LiteralPath $source).LinkType) {
    throw "The fixed 5299 database is missing or is a link."
}
$commit = git -C $repository rev-parse --verify $reference
if ($LASTEXITCODE -ne 0) { throw "The pricing development Git branch is unavailable." }
$null = Get-Command node.exe -ErrorAction Stop

$tehran = [TimeZoneInfo]::FindSystemTimeZoneById("Iran Standard Time")
$time = [TimeZoneInfo]::ConvertTime([DateTimeOffset]::UtcNow, $tehran)
$stamp = $time.ToString("yyyy-MM-dd_HHmmss", [Globalization.CultureInfo]::InvariantCulture)
$name = "$stamp-$Reason-$([Guid]::NewGuid().ToString('N').Substring(0,8))"
$folder = Join-Path $backupRoot $name
New-Item -ItemType Directory -Path $folder | Out-Null
$snapshot = Join-Path $folder "pricing.sqlite"
$bundle = Join-Path $folder "pricing-development.bundle"
$restore = Join-Path ([IO.Path]::GetTempPath()) ("verify-pricing-" + [Guid]::NewGuid().ToString("N") + ".sqlite")

$sqlite = @'
const { DatabaseSync, backup } = require('node:sqlite');
const fs = require('node:fs');
const [source, snapshot, restore] = process.argv.slice(1);
async function copy(from, to) {
  const db = new DatabaseSync(from, { readOnly: true });
  try { await backup(db, to); } finally { db.close(); }
}
function check(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const health = db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check);
    if (health.length !== 1 || health[0] !== 'ok') throw new Error('SQLite integrity check failed');
    return db.prepare('SELECT count(*) AS n FROM ProductRecipes').get().n;
  } finally { db.close(); }
}
(async () => {
  await copy(source, snapshot);
  await copy(snapshot, restore);
  if (check(snapshot) !== check(restore)) throw new Error('Restored product count differs');
  console.log('SQLite snapshot and restore passed integrity_check');
})().catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => fs.rmSync(restore, { force: true }));
'@

node.exe --disable-warning=ExperimentalWarning -e $sqlite $source $snapshot $restore
if ($LASTEXITCODE -ne 0) { throw "SQLite online backup or recovery check failed." }
git -C $repository bundle create $bundle $reference
if ($LASTEXITCODE -ne 0) { throw "Git bundle creation failed." }
git -C $repository bundle verify $bundle
if ($LASTEXITCODE -ne 0) { throw "Git bundle verification failed." }
$bundled = git bundle list-heads $bundle $reference
if ($LASTEXITCODE -ne 0 -or $bundled -notlike "$commit *") {
    throw "The source branch moved during backup. Run the backup again."
}

$artifacts = @($snapshot, $bundle)
$layoutDirectory = Join-Path (Split-Path -Parent $source) "FormLayouts"
foreach ($name in @("fabric-catalog.json", "production-analysis.json")) {
    $layout = Join-Path $layoutDirectory $name
    if (Test-Path -LiteralPath $layout -PathType Leaf) {
        $destination = Join-Path $folder $name
        Copy-Item -LiteralPath $layout -Destination $destination
        $null = Get-Content -LiteralPath $destination -Raw | ConvertFrom-Json
        $artifacts += $destination
    }
}

$hashes = @(Get-FileHash -LiteralPath $artifacts -Algorithm SHA256 | ForEach-Object {
    $_.Hash.ToLowerInvariant() + " *" + (Split-Path -Leaf $_.Path)
})
[IO.File]::WriteAllLines((Join-Path $folder "SHA256SUMS.txt"), [string[]]$hashes)
$record = [ordered]@{
    time = $time.ToString("O")
    reason = $Reason
    sourceDatabase = $source
    sourceCommit = $commit
    sqliteRestore = "integrity_check ok, product count matched"
    gitBundle = "verified"
}
[IO.File]::WriteAllText((Join-Path $folder "BACKUP.json"), ($record | ConvertTo-Json))
"Backup folder: $folder"
