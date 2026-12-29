@echo off
rem Start Stockfished. The first run downloads the engines and model it needs.
setlocal
cd /d "%~dp0"
title Stockfished

set "PY="
for %%P in (python py python3) do (
  if not defined PY (
    %%P -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" >nul 2>nul && set "PY=%%P"
  )
)
if not defined PY (
  echo Stockfished needs Python 3.8 or newer.
  echo Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
  echo Then run start.bat again.
  pause
  exit /b 1
)

%PY% "%~dp0launch.py" %*
if errorlevel 1 (
  echo.
  echo Stockfished stopped because of the error above.
  pause
  exit /b 1
)
