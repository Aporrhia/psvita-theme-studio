@echo off
title Vita Theme Studio
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python was not found. Opening the app without music conversion.
  start "" "Vita Theme Studio.html"
  timeout /t 5 >nul
  exit /b
)
python -I studio.py
if errorlevel 1 pause
