@echo off
setlocal
where py >nul 2>nul
if not errorlevel 1 (
  py -3 "%~dp0companion.py" %*
) else (
  python "%~dp0companion.py" %*
)
if errorlevel 1 echo Install Python 3 from python.org with the Python launcher or PATH option enabled.
pause
