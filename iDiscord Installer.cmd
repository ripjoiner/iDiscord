@echo off
setlocal EnableDelayedExpansion
title iDiscord Installer
cd /d "%~dp0"

echo.
echo   iDiscord Installer
echo   ------------------
echo.

rem --- Node.js -------------------------------------------------------------------------
where node >nul 2>&1
if errorlevel 1 (
    echo   Node.js is needed and wasn't found.
    echo   Install the LTS version from https://nodejs.org, then run this again.
    echo.
    pause
    exit /b 1
)
if not exist "node_modules\tsx" (
    echo   Setting up for the first time. This takes a minute...
    call npm install --no-audit --no-fund --loglevel=error
    if errorlevel 1 (
        echo   Setup failed. See the message above.
        pause
        exit /b 1
    )
    echo.
)

rem --- Which Discord ------------------------------------------------------------------
set COUNT=0
for %%B in (Discord:stable DiscordPTB:ptb DiscordCanary:canary) do (
    for /f "tokens=1,2 delims=:" %%x in ("%%B") do (
        if exist "%LOCALAPPDATA%\%%x\Update.exe" (
            set /a COUNT+=1
            set "DIR!COUNT!=%%x"
            set "CH!COUNT!=%%y"
            echo   !COUNT!. %%x
        )
    )
)
if %COUNT%==0 (
    echo   No Discord install was found in %LOCALAPPDATA%.
    pause
    exit /b 1
)
echo.
if %COUNT%==1 (set PICK=1) else (set /p PICK="  Which Discord? [1-%COUNT%]: ")
if not defined DIR%PICK% (
    echo   That isn't one of the choices.
    pause
    exit /b 1
)
set "DDIR=!DIR%PICK%!"
set "CHANNEL=!CH%PICK%!"

echo.
echo   1. Install
echo   2. Repair   (reinstall, e.g. after a Discord update)
echo   3. Uninstall
echo   4. Status
echo.
set /p ACTION="  Choose [1-4]: "

if "%ACTION%"=="4" (
    call npm run --silent status -- %CHANNEL%
    echo.
    pause
    exit /b 0
)

echo.
echo   Closing %DDIR%...
taskkill /IM %DDIR%.exe /F >nul 2>&1
ping -n 4 127.0.0.1 >nul

if "%ACTION%"=="1" call npm run --silent inject -- %CHANNEL%
if "%ACTION%"=="2" (
    call npm run --silent uninject -- %CHANNEL% >nul 2>&1
    call npm run --silent inject -- %CHANNEL%
)
if "%ACTION%"=="3" call npm run --silent uninject -- %CHANNEL%
if not "%ACTION%"=="1" if not "%ACTION%"=="2" if not "%ACTION%"=="3" (
    echo   That isn't one of the choices.
    pause
    exit /b 1
)
if errorlevel 1 (
    echo.
    echo   Something went wrong. See the message above.
    pause
    exit /b 1
)

echo.
echo   Done. Starting %DDIR%...
start "" "%LOCALAPPDATA%\%DDIR%\Update.exe" --processStart %DDIR%.exe
ping -n 3 127.0.0.1 >nul
exit /b 0
