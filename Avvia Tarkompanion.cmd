@echo off
title Tarkompanion
cd /d "%~dp0web"
if not exist node_modules call bun install || goto :error
call bun run build || goto :error
bun src/server/index.ts %* && exit /b 0
:error
pause
