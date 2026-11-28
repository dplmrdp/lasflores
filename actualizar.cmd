@echo off
rem Descarga los datos (IMD y federado), regenera la web y la sube a GitHub.
rem Se puede ejecutar a mano con doble clic; la tarea programada lo lanza oculto.
setlocal
cd /d "%~dp0"
set "LOG=%~dp0actualizar.log"
echo. >> "%LOG%"
echo ===== %date% %time% ===== >> "%LOG%"

git pull --rebase --autostash -q >> "%LOG%" 2>&1
node scripts\actualizar.js %* >> "%LOG%" 2>&1
if errorlevel 1 goto fin

git add -A index.html equipos calendarios data >> "%LOG%" 2>&1
git diff --cached --quiet
if not errorlevel 1 (
  echo Sin cambios que subir. >> "%LOG%"
  goto fin
)
git commit -q -m "Actualizacion automatica de calendarios y clasificaciones" >> "%LOG%" 2>&1
git push -q >> "%LOG%" 2>&1
if errorlevel 1 (echo ERROR al subir a GitHub. >> "%LOG%") else (echo Subido a GitHub. >> "%LOG%")

:fin
rem Conservar solo las ultimas 2000 lineas del registro
powershell -NoProfile -Command "$f='%LOG%'; $l=Get-Content $f -Tail 2000; Set-Content $f $l -Encoding UTF8" >nul 2>&1
endlocal
