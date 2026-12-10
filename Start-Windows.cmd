@echo off
setlocal DisableDelayedExpansion
set "NODE_CMD=%~dp0runtime\node.exe"
if not exist "%NODE_CMD%" set "NODE_CMD=node.exe"
"%NODE_CMD%" "%~dp0server.mjs" %*
set "RUN_STATUS=%ERRORLEVEL%"
if not "%RUN_STATUS%"=="0" pause
exit /b %RUN_STATUS%
