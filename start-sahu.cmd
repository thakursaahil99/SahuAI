@echo off
rem Sahu AI - one-click start on Windows (no Docker). Double-click this file.
title Sahu AI
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22 or newer is needed: https://nodejs.org & pause & exit /b 1)
where pnpm >nul 2>nul || (echo pnpm is needed. Run once in a terminal: corepack enable pnpm & pause & exit /b 1)
if not exist node_modules (
  echo [sahu] installing dependencies, first run only...
  call pnpm install || (pause & exit /b 1)
)
node infra\scripts\start-local.mjs %*
pause
