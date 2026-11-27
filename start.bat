@echo off
rem Double-click file này để bật app share màn hình. Ctrl+C hoặc đóng cửa sổ = tắt hết.
chcp 65001 >nul
title Screen Share
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
echo.
pause
