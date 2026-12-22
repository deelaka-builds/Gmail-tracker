@echo off
rem Double-click to deploy the tracking Worker to your Cloudflare account.
title Gmail Tracker - deploy Worker
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0tools\node\node.exe" set "NODE=%~dp0tools\node\node.exe"
where "%NODE%" >nul 2>nul || if not exist "%NODE%" (
  echo Node.js was not found. Install it from https://nodejs.org ^(the LTS version^), then double-click this file again.
  pause
  exit /b 1
)
"%NODE%" launcher\deploy.mjs %*
echo.
pause
