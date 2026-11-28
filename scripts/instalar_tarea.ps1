# Crea (o actualiza) la tarea programada "Calendarios Las Flores".
# Se ejecuta al iniciar sesion y cada dia a las 8, 12, 16 y 20 h.
# Si el PC estaba apagado a esa hora, se ejecuta en cuanto se encienda.
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$vbs = Join-Path $raiz 'scripts\lanzar_oculto.vbs'

$accion = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"' + $vbs + '"') -WorkingDirectory $raiz

$disparadores = @()
$alIniciar = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$alIniciar.Delay = 'PT3M'
$disparadores += $alIniciar
foreach ($h in 8, 12, 16, 20) {
  $disparadores += New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.AddHours($h))
}

$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName 'Calendarios Las Flores' -Action $accion -Trigger $disparadores -Settings $ajustes `
  -Description 'Descarga calendarios IMD y clasificaciones federadas de Las Flores y los sube a GitHub Pages.' -Force | Out-Null

Write-Host ''
Write-Host 'Tarea "Calendarios Las Flores" creada.' -ForegroundColor Green
Write-Host 'Se ejecutara al iniciar sesion y a las 8, 12, 16 y 20 h (o al encender el PC si se paso la hora).'
Write-Host 'Registro de cada ejecucion: actualizar.log, en esta carpeta.'
