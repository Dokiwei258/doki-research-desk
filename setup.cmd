@echo off
setlocal
cd /d "%~dp0"
where py.exe >nul 2>&1
if errorlevel 1 (
    python -X utf8 tools\bootstrap.py %*
) else (
    py -3.11 -X utf8 tools\bootstrap.py %*
)
if errorlevel 1 (
    echo Setup failed. Read the output above, then see README.md.
    if not defined CI pause
    exit /b 1
)
