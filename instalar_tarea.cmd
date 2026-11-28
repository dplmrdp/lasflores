@echo off
rem Doble clic para crear la tarea programada que actualiza la web automaticamente.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\instalar_tarea.ps1"
echo.
pause
