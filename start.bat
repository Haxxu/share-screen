@echo off
rem Double-click to start screen sharing. Ctrl+C or closing the window stops everything.
chcp 65001 >nul
title Screen Share
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
echo.
pause
