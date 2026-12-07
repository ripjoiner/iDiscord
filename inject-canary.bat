@echo off
rem Re-injects iDiscord into Discord Canary after a Canary update.
rem Closes Canary, injects into the newest version folder, then starts Canary again.
cd /d "%~dp0"
echo Closing Discord Canary...
taskkill /IM DiscordCanary.exe /F >nul 2>&1
ping -n 4 127.0.0.1 >nul
call npm run inject -- canary
if errorlevel 1 (
    echo.
    echo Injection failed. See the message above.
    pause
    exit /b 1
)
call npm run status -- canary
echo Starting Discord Canary...
start "" "%LOCALAPPDATA%\DiscordCanary\Update.exe" --processStart DiscordCanary.exe
ping -n 4 127.0.0.1 >nul
