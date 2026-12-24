@echo off
chcp 65001 >nul
cd /d "%~dp0"
set NODE_USE_SYSTEM_CA=1
node scripts\launch-desktop.mjs %*
