@echo off
rem Descarga los datos del IMD (que solo responde desde Espana) y los sube a GitHub.
rem GitHub se encarga del federado y de publicar la web.
rem Se puede ejecutar a mano con doble clic; la tarea programada lo lanza oculto.
setlocal
cd /d "%~dp0"
set "LOG=%~dp0actualizar.log"
echo. >> "%LOG%"
echo ===== %date% %time% ===== >> "%LOG%"

rem Identidad de Git para los cambios automaticos (solo en esta carpeta)
git config user.name >nul 2>&1 || git config user.name "Daniel"
git config user.email >nul 2>&1 || git config user.email "dplmrdp@users.noreply.github.com"
git config core.autocrlf false

git pull --rebase --autostash -q >> "%LOG%" 2>&1
node scripts\actualizar.js --imd >> "%LOG%" 2>&1
if errorlevel 1 goto subir

git add data/imd.json >> "%LOG%" 2>&1
git diff --cached --quiet
if not errorlevel 1 (
  echo Sin cambios nuevos. >> "%LOG%"
  goto subir
)
git commit -q -m "IMD: datos actualizados" >> "%LOG%" 2>&1
if errorlevel 1 (
  echo ERROR: no se ha podido guardar el cambio en Git. >> "%LOG%"
  goto fin
)

:subir
rem Sube todo lo pendiente (tambien lo que no se pudo subir en ejecuciones anteriores)
git push -q >> "%LOG%" 2>&1
if errorlevel 1 (echo ERROR al subir a GitHub. >> "%LOG%") else (echo GitHub al dia. >> "%LOG%")

:fin
rem Conservar solo las ultimas 2000 lineas del registro
powershell -NoProfile -Command "$f='%LOG%'; $l=Get-Content $f -Tail 2000 -Encoding UTF8; Set-Content $f $l -Encoding UTF8" >nul 2>&1
endlocal
