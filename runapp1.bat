@echo off
setlocal
cd /d "%~dp0"
set ASPNETCORE_ENVIRONMENT=Development
set DOTNET_ROLL_FORWARD=Major
dotnet test tests/YarnTrade.Tests/YarnTrade.Tests.csproj --no-restore --filter FullyQualifiedName~FormDesignBackupTests -p:UseAppHost=false
if errorlevel 1 exit /b 1
set "YARN_TRADE_SOURCE_ID="
for /f "delims=" %%I in ('node frontend/tools/quality-identity.mjs') do set "YARN_TRADE_SOURCE_ID=%%I"
if not defined YARN_TRADE_SOURCE_ID exit /b 1
dotnet run --project src/YarnTrade.Api --no-launch-profile --urls http://127.1.0.1:5223
