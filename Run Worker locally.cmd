@echo off
rem Double-click to run the Worker on this computer only (for trying the extension). Close the window to stop.
title Gmail Tracker - local Worker
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0tools\node\node.exe" set "NODE=%~dp0tools\node\node.exe"
where "%NODE%" >nul 2>nul || if not exist "%NODE%" (
  echo Node.js was not found. Install it from https://nodejs.org ^(the LTS version^), then double-click this file again.
  pause
  exit /b 1
)
"%NODE%" launcher\deploy.mjs --local %*
echo.
pause
