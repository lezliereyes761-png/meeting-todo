@echo off
setlocal DisableDelayedExpansion
set "NODE_CMD=%~dp0..\runtime\node.exe"
if not exist "%NODE_CMD%" set "NODE_CMD=node.exe"
"%NODE_CMD%" "%~dp0install.mjs" %*
set "RUN_STATUS=%ERRORLEVEL%"
pause
exit /b %RUN_STATUS%

