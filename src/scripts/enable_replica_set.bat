@echo off
echo Requesting administrator privileges...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0enable_replica_set.ps1"
pause
