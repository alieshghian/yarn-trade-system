# Global Trade performance laboratory

Use the permanent application environment for current tests. It uses the canonical checkout, the retained GlobalTrade_Performance database, UI 127.0.0.1:5175 and API 127.0.0.1:5225. A4 keeps the same ports in its own test phase and the existing barcode catalog stays separate.

Run node scripts/performance-phase2/screen-permanent.mjs <users> <yarn-code|container|stock> on the enrolled site. Every run retains all 100 attempts, including timeouts and correctness failures. Set PERF_SEARCH_ACCEPTANCE=1 to enforce the live-search limit. Use the existing approved browser screen separately for local interaction and rendering.

Run scripts/Invoke-GlobalTradeTest.ps1 with -Action Prepare after schema changes, -Action Seed -Scale 1000 for screening, and -Action Backup after expanding a baseline. Supported persistent scale steps are 100,000, 1,000,000, 5,000,000 and 10,000,000 catalog rows. Start and Stop operate on the test listeners only. Reset restores the verified baseline to the same enrolled Performance catalog. See docs/quality-execution.md.

Run node scripts/performance-phase2/screen-permanent.mjs 1 for 100 serial container queries, or use 100 to exercise 100 distinct authenticated reader accounts against inventory. SQL reports EF command duration and excludes non-EF operations. API timing ends at headers; the client timing includes the response body. Throughput on a small fixture does not establish scale acceptance.

## Historical disposable experiments

The original runner details below are retained for interpreting historical evidence. Do not use the disposable commands for routine tests under the permanent local contract.

The runner targets the default local SQL Server instance with Windows authentication.
General experiments refuse to start unless `PERF_PHASE2_ALLOW_DISPOSABLE_DATABASE`
is set to `1`. Set it only for an explicitly authorized legacy run. Such a run
creates a database with a fresh `GlobalTradePerfPhase2_<guid>` name and
drops that same database after the run. The server login needs permission to
create a database and run actual execution plans. The application database and
frontends are outside this runner. The HTTP probes bind to an ephemeral loopback
port with synthetic data.

```powershell
dotnet build scripts/performance-phase2 -c Release
$runner = 'scripts/performance-phase2/bin/Release/net10.0/PerformancePhase2.dll'
$output = 'artifacts/performance-phase2'
# Only for an authorized legacy experiment. Remove this variable after the run.
$env:PERF_PHASE2_ALLOW_DISPOSABLE_DATABASE = '1'
$env:PERF_PHASE2_REVISION = git rev-parse HEAD
$env:PERF_PHASE2_FINGERPRINT = ((Get-ChildItem scripts/performance-phase2 -File | Sort-Object Name | Get-FileHash).Hash -join ',')

# SQL timing, actual query plans, and I/O and CPU diagnostics
dotnet $runner search 500000 20 100 1 $output

# Independent loopback API, with synthetic permission checks
$env:PERF_PHASE2_API = '1'
$env:PERF_PHASE2_CASES = 'prefix,normalized-prefix,exact-normalized'
dotnet $runner search 500000 20 1000 3 $output

# Same normalized lookup and ordered result across five access methods
$env:PERF_PHASE2_DRIVERS = '1'
dotnet $runner search 500000 20 1000 3 $output
Remove-Item Env:PERF_PHASE2_DRIVERS, Env:PERF_PHASE2_CASES

# Ten warehouses, three historical movements per package
dotnet $runner barcode 10000000 40 400 1 $output

# Matched read/write lock control on separate disposable databases
foreach ($mode in @('OFF', 'ON')) {
    $env:PERF_PHASE2_RCSI = $mode
    dotnet $runner rcsi 500000 20 200 3 $output
}
```

Changing the input size also changes seeding time. The contains-and-count
control is intentionally expensive. Run comparison cells sequentially on an
otherwise idle host and retain the result files separately per run. A repeated
query input in this runner measures a warm plan and warm data. The first
sample for each predicate is recorded separately and does not require flushing
the server cache.

The operational API and browser probes live in `tests/YarnTrade.Tests/FormScaleTests.cs`.
On the local test machine, set `YARN_TRADE_SQL_TEST_CONNECTION` to an administrative
connection for the disposable test SQL instance, `YARN_VOLUME_TEST=1`, and
`YARN_FORM_SCALE` to `500000` or `5000000`. Set `YARN_FORM_SEARCH_LOAD=1` for the
20-user application baseline. For browser evidence, set
`YARN_FORM_BROWSER_SCRIPT` to the absolute path of `scripts/Test-ScaledFormBrowser.ps1`,
`YARN_FORM_BROWSER_API` to the absolute test API DLL, and optionally
`YARN_FORM_BROWSER_LOGS` to a dedicated log directory.

`YARN_FORM_MIXED_LOAD=1` also runs the real route workload. Supply
`YARN_LOGISTICS_TEST_SCRIPTS` as the absolute schema-script directory
`scripts/yarn-purchase-phase1`. Set `YARN_FORM_MIXED_USERS`,
`YARN_FORM_MIXED_RATE` and `YARN_FORM_MIXED_REQUESTS` for a single matrix cell.
The default workload uses the current broad and exact endpoints. Set
`YARN_FORM_MIXED_SEARCH_MODE=exact` for a matched control that uses each
search slot for the existing exact endpoint. This control deliberately varies
the search method to measure its effect on the other workload categories.
The instrumented continuous sales test uses `YARN_WRITE_TIMING=1` on
`Sales_volume_half_million_goods_and_twenty_thousand_saved_documents`.
`YARN_WRITE_DOCUMENTS` selects 20000, 100000, or 500000 documents. Each 10,000-document
interval captures API timing, application and SQL command timing, transaction-log and file
capacity, and the observed Query Store plans. The workload saves drafts with a supplied
number, so numbering, posting every document, and full user workflow need separate runs.
These flags only affect test execution.

## Phase 3 short experiments

- `write-drivers 1000 20 1000 3 <output-directory>` runs the conditional dispatch-approval
  transaction using six access methods on a disposable reduced schema. Each method
  verifies ownership, stale versions, concurrent approval, rollback, and final rows.
- `PERF_PHASE3_RCSI_MIXED=1` adds a matched 80/20 hot-row read/write workload to the RCSI
  experiment, including lost-update verification and sampled version-store usage.
- `barcode-short <output-directory>` requires `PERF_PHASE3_BARCODE_FIXTURE` to name an existing
  disposable barcode database created by the long runner. Use a retained fixture with
  10 million packages and fresh probe ranges near its upper IDs. The runner tests the
  original physical 10-million-row index and incrementally copies existing rows into
  a physical index for the 500,000 and 1–9 million stages. It runs 80 requests at each of
  two concurrency levels per size. The smaller stages share the lookup/procedure shape
  and start with no historical movements. The script adds dedicated fixture objects and
  retains them as evidence. Run once per fixture; a second run requires a clean fixture
  or a deliberate reset of the test objects and probe rows in the disposable database.
