@echo off
REM Starts the Sensor Health Validator web UI and opens it in the browser.
REM Keep this window open while using the page; close it to stop the server.
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
set PY=python
if exist "%~dp0.venv\Scripts\python.exe" set PY="%~dp0.venv\Scripts\python.exe"
if not exist "%~dp0.venv\Scripts\python.exe" if exist "C:\Python313\python.exe" set PY="C:\Python313\python.exe"
start "" http://localhost:8090
%PY% sensor_health_web.py --port 8090
pause
