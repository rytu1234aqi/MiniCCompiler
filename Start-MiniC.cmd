@echo off
cd /d "%~dp0"
node web\serve.mjs --open
if errorlevel 1 pause
