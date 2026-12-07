@echo off
setlocal
cd /d "%~dp0"
cd /d "%~dp0frontend"
set "YARN_TRADE_DEV_HOST=127.1.0.1"
if /i "%~1"=="restored" (
  powershell -NoProfile -Command "$ErrorActionPreference='Stop'; $identity=Invoke-RestMethod 'http://127.0.0.1:5224/health/yarn-purchase-restore' -TimeoutSec 5; if ($identity.database -cne 'YarnTrade_LocalPurchaseRestore_ac221c709d' -or $identity.databaseGuid -ine '477634B1-6254-44CE-9656-0A9CE6D36C86') { throw 'Restored database identity did not verify.' }"
  if errorlevel 1 exit /b 1
  set "VITE_RESTORED_PREVIEW=1"
  set "VITE_API_PROXY_TARGET=http://127.0.0.1:5224"
  if /i "%~2"=="loopback" set "YARN_TRADE_DEV_HOST=127.0.0.1"
)
set "YARN_TRADE_SOURCE_ID="
for /f "delims=" %%I in ('node tools/quality-identity.mjs') do set "YARN_TRADE_SOURCE_ID=%%I"
if not defined YARN_TRADE_SOURCE_ID exit /b 1
powershell -NoProfile -Command "$ErrorActionPreference='Stop'; $target=$env:VITE_API_PROXY_TARGET; if(!$target){$target='http://127.1.0.1:5223'}; if((Invoke-WebRequest -UseBasicParsing ($target+'/health/source') -TimeoutSec 5).Content -cne $env:YARN_TRADE_SOURCE_ID){throw 'UI and API must use the same source identity.'}"
if errorlevel 1 exit /b 1
node tools/approved-form-gate.mjs startup
if errorlevel 1 exit /b %errorlevel%
npm run dev -- --host %YARN_TRADE_DEV_HOST% --strictPort
