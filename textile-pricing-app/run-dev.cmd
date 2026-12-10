@echo off
cd /d "%~dp0"
pwsh -NoProfile -File "%~dp0Tools\Start-PricingDevelopment.ps1"
exit /b %errorlevel%
