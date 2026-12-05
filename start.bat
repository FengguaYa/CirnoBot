@echo off
setlocal
cd /d "%~dp0"

echo ============================================
echo   CirnoBot Launcher
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 goto no_node

for /f "tokens=*" %%v in ('node -v') do set "NODEVER=%%v"
echo Node.js: %NODEVER%
echo.

if not exist "node_modules" goto install
echo [1/3] Dependencies already installed, skip.
goto check_web

:install
echo [1/3] Installing dependencies...
call npm install --no-audit --no-fund
if errorlevel 1 goto install_failed

:check_web
if exist "webui\dist\index.html" goto start
echo [2/3] Building frontend...
rem Point TEMP/TMP into the project: esbuild may fail to clean files under %TEMP%
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"
if not exist "%~dp0.tmp" mkdir "%~dp0.tmp"
pushd webui
if not exist "node_modules" call npm install --no-audit --no-fund
call npm run build
if errorlevel 1 goto build_failed
popd
goto start

:start
echo [3/3] Starting CirnoBot...
echo.
echo   Open:    http://127.0.0.1:3081
echo   Password is printed in the log below (first run generates one).
echo   Press Ctrl+C to stop.
echo.
call npm start
goto end

:no_node
echo [ERROR] Node.js not found.
echo         Please install Node.js 22+ from https://nodejs.org/
echo.
pause
exit /b 1

:install_failed
echo [ERROR] Failed to install dependencies.
echo         Check your network or proxy settings.
echo.
pause
exit /b 1

:build_failed
echo [ERROR] Failed to build the frontend.
popd
echo.
pause
exit /b 1

:end
echo.
echo Service stopped.
pause