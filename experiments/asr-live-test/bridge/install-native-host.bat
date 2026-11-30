@echo off
setlocal enabledelayedexpansion
rem One-time installer for the native messaging host. ASCII only: all paths use %~dp0.
set "NODE_EXE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE (
  for /f "delims=" %%i in ('dir /b /s "%USERPROFILE%\.workbuddy\binaries\node\versions\*\node.exe" 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
)
if not defined NODE_EXE if exist "%~dp0node-path.txt" set /p NODE_EXE=<"%~dp0node-path.txt"
if not defined NODE_EXE (
  echo [ERROR] node.exe not found.
  echo Create a file named node-path.txt next to this script containing the full path to node.exe,
  echo or install Node.js and make sure it is on PATH.
  pause
  exit /b 1
)
echo Using node: !NODE_EXE!
"!NODE_EXE!" "%~dp0install-native-host.js"
echo.
pause
