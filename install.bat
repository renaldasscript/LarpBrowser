@echo off
title LarpBrowser Installer
rem LarpBrowser installer - Windows CMD entry point.
rem One-liner in CMD:
rem   curl -fsSL https://raw.githubusercontent.com/renaldasscript/LarpBrowser/main/install.bat -o %TEMP%\larp-install.bat ^& %TEMP%\larp-install.bat
rem If install.ps1 sits next to this file (local clone), run it directly -
rem it prints the ASCII logo and handles the download. Otherwise fetch it.
if exist "%~dp0install.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/renaldasscript/LarpBrowser/main/install.ps1 | iex"
)
echo.
pause
