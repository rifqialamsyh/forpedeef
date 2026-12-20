@echo off
title forpedeef
cd /d "%~dp0"
if not exist dist\index.html (
  echo Building the app for the first time...
  call npm ci || goto :failed
  call npm run build || goto :failed
)
if not exist node_modules\electron\dist\electron.exe call npm run window || goto :failed
echo Close the forpedeef window to stop.
node server\serve.mjs
if errorlevel 1 goto :failed
exit /b 0
:failed
pause
