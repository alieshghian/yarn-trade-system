param(
    [Parameter(Mandatory)][string]$ExportPath
)
$ErrorActionPreference = 'Stop'
$encoding = [Text.UTF8Encoding]::new($false)
$html = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $ExportPath), $encoding)
$rows = [regex]::Matches($html, '(?is)<tr\b[^>]*>.*?</tr>')
$header = $true
$branches = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
foreach ($row in $rows) {
    $cells = @([regex]::Matches($row.Value, '(?is)<t[dh]\b[^>]*>(.*?)</t[dh]>') | ForEach-Object {
        ([System.Net.WebUtility]::HtmlDecode(($_.Groups[1].Value -replace '<[^>]+>', '')) -replace '[\r\n\t ]+', ' ').Trim()
    })
    if ($header) {
        $header = $false
        if ($cells.Count -ne 11 -or $cells[0] -ne 'نام' -or $cells[3] -ne 'کد اختصاصی' -or $cells[4] -ne 'بانک') {
            throw 'Unexpected Central Bank branch export headers.'
        }
        continue
    }
    if ($cells.Count -ne 11) { throw 'Malformed branch export row.' }
    if ($cells[0] -and $cells[4] -and ($cells[3] -or $cells[1])) {
        [void]$branches.Add(($cells[4], $cells[3], $cells[1], $cells[0] -join "`t"))
    }
}
if ($branches.Count -lt 10000) { throw 'Expected the complete, unfiltered branch export.' }
$sorted = [string[]]@($branches)
[Array]::Sort($sorted, [StringComparer]::Ordinal)
$target = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..')) 'src/YarnTrade.Api/Contracts/IranianBankBranches.tsv.gz'
$stream = [IO.File]::Create($target)
try {
    $zip = [IO.Compression.GZipStream]::new($stream, [IO.Compression.CompressionLevel]::Optimal, $true)
    try {
        $writer = [IO.StreamWriter]::new($zip, $encoding, 16384, $true)
        try {
            $writer.NewLine = "`n"
            foreach ($branch in $sorted) { $writer.WriteLine($branch) }
        } finally { $writer.Dispose() }
    } finally { $zip.Dispose() }
} finally { $stream.Dispose() }
"Saved $($branches.Count) branch records."
