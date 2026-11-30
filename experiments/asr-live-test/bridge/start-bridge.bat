@echo off
setlocal enabledelayedexpansion
rem Manual launcher. ASCII only; paths are resolved via %~dp0.
cd /d "%~dp0"
echo ============================================
echo  Local ASR bridge (crispasr + Qwen3-ASR)
echo ============================================
set "NODE_EXE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE (
  for /f "delims=" %%i in ('dir /b /s "%USERPROFILE%\.workbuddy\binaries\node\versions\*\node.exe" 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
)
if not defined NODE_EXE if exist "%~dp0node-path.txt" set /p NODE_EXE=<"%~dp0node-path.txt"
if not defined NODE_EXE (
  echo [ERROR] node.exe not found. Create node-path.txt with the full path to node.exe.
  pause
  exit /b 1
)
"!NODE_EXE!" server.js
echo.
pause
