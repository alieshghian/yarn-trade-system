function Assert-YarnPurchasePhase1B {
    $base = 'http://127.0.0.1:5224'
    $identity = Invoke-RestMethod "$base/health/yarn-phase1b" -TimeoutSec 5
    if ($identity.server -ine 'DESKTOP-GPMG5JH' -or $identity.database -cne 'YarnTrade_Phase1_20261127_173e8f' -or
        $identity.databaseGuid -ine 'B0640345-DAFC-4A46-9D63-9B9A2E168285') {
        throw 'Isolated SQL identity could not be established. No test actions were sent.'
    }
}
