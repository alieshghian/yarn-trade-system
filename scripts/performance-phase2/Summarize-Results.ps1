param([string]$Directory = 'artifacts/performance-phase2')
$ErrorActionPreference = 'Stop'
$records = foreach($file in Get-ChildItem -LiteralPath $Directory -Filter 'search-*.jsonl' -File) {
    foreach($line in Get-Content -LiteralPath $file.FullName) {
        if($line.Trim()) { $line | ConvertFrom-Json }
    }
}
$plannedRoundCount = 3 * 4 * 5 * 3
$http = @($records | Where-Object { $_.id -like 'LS-HTTP-*' -and $_.round -and $_.samples -ge 1000 })
if (!$http.Count) { throw 'No scored HTTP rounds with at least 1000 requests.' }
$unique = @{}
foreach($cell in $http) {
    $key = "$($cell.rows)/$($cell.users)/$($cell.id)/$($cell.round)"
    if (!$unique.ContainsKey($key)) { $unique[$key] = $cell }
    elseif ($unique[$key].status -eq 'PASS' -and $cell.status -eq 'FAIL') { $unique[$key] = $cell }
}
$cells = @($unique.Values)
$passed = @($cells | Where-Object { $_.status -eq 'PASS' }).Count
$failed = @($cells | Where-Object { $_.status -eq 'FAIL' }).Count
[pscustomobject]@{
    scoredRounds = $cells.Count
    expectedRounds = $plannedRoundCount
    passed = $passed
    failed = $failed
    unscored = $plannedRoundCount - $cells.Count
    coveragePercent = [Math]::Round(100 * $cells.Count / $plannedRoundCount, 2)
    passingAmongScoredPercent = [Math]::Round(100 * $passed / $cells.Count, 2)
    passingAmongPlannedPercent = [Math]::Round(100 * $passed / $plannedRoundCount, 2)
    validatedResponses = ($cells | Measure-Object -Property correct -Sum).Sum
    tenantExposure = ($cells | Measure-Object -Property tenantExposure -Sum).Sum
}
$cells | Group-Object rows,users,id | ForEach-Object {
    [pscustomobject]@{
        scenario = $_.Name
        rounds = $_.Count
        worstP95Ms = ($_.Group | ForEach-Object { $_.api.p95 } | Measure-Object -Maximum).Maximum
        worstP99Ms = ($_.Group | ForEach-Object { $_.api.p99 } | Measure-Object -Maximum).Maximum
        statuses = ($_.Group.status -join ',')
    }
} | Sort-Object scenario
