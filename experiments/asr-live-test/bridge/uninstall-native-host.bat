@echo off
setlocal enabledelayedexpansion
set "NODE_EXE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%~dp0node-path.txt" set /p NODE_EXE=<"%~dp0node-path.txt"
if not defined NODE_EXE (
  echo [ERROR] node.exe not found.
  pause
  exit /b 1
)
"!NODE_EXE!" "%~dp0uninstall-native-host.js"
echo.
pause
