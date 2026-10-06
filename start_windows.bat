@echo off
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
 echo Install Python 3.12 or newer from python.org, then run this file again.
 pause
 exit /b 1
)
py -3 -c "import sys; assert sys.version_info >= (3,12), 'Python 3.12 or newer required'"
if errorlevel 1 (pause & exit /b 1)
if not exist .venv\Scripts\python.exe py -3 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 (pause & exit /b 1)
set OPEN_BROWSER=1
.venv\Scripts\python.exe app.py
pause
