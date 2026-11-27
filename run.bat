@echo off
setlocal
cd /d "%~dp0"
start "Green Campus AI server" /min python -u backend\server.py
for /L %%i in (1,1,15) do (
  python -c "import json,urllib.request; d=json.load(urllib.request.urlopen('http://127.0.0.1:8765/api/health',timeout=0.5)); assert d.get('app')=='Green Campus AI'" >nul 2>nul && goto :open
  timeout /t 1 /nobreak >nul
)
echo Could not start Green Campus AI. Check Python 3.10+ and make sure port 8765 is available.
pause
exit /b 1
:open
start "" "http://127.0.0.1:8765/"
echo Green Campus AI is open in your browser. Close the minimized server window to stop it.
endlocal

