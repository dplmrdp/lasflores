# Calendarios C.D. Las Flores Sevilla

Web: https://dplmrdp.github.io/lasflores/

- **IMD (Juegos Deportivos Municipales):** próximos partidos, resultados, clasificación y un calendario
  `.ics` por equipo para suscribirse desde el móvil. Se recogen automáticamente todos los equipos de
  voleibol cuyo nombre empieza por `LFS` en la temporada actual del IMD.
- **Federado (favoley.net):** próximos partidos, últimos resultados y clasificación de las competiciones
  listadas en `config.json`.

## Cómo funciona

Las webs del IMD y de la federación no admiten conexiones desde servidores de fuera de España, así que
los datos se descargan **desde el PC**: `actualizar.cmd` descarga los datos, regenera la web y la sube a
GitHub, y GitHub Pages la publica. Una tarea programada de Windows lo lanza al iniciar sesión y a las 8,
12, 16 y 20 h; si el PC estaba apagado, se ejecuta al encenderlo.

Para no saturar favoley.net se usa su página de impresión (`modo=todo`): una petición por competición
trae clasificaciones y calendarios de todos los grupos. El pabellón de los próximos partidos se consulta
aparte, solo para los partidos con fecha en los próximos días, y se recuerda. Si alguna web falla o activa su verificación anti-consultas, se conservan los datos
anteriores y se vuelve a intentar en la siguiente ejecución.

## Puesta en marcha (una sola vez)

Hace falta tener instalados [Git](https://git-scm.com/download/win) y [Node.js](https://nodejs.org) (18 o superior).

```
cd %USERPROFILE%\Documents
git clone https://github.com/dplmrdp/lasflores.git
cd lasflores
actualizar.cmd
```

La primera vez, Git puede pedir iniciar sesión en GitHub para poder subir los cambios. Después, doble
clic en **`instalar_tarea.cmd`** para crear la tarea programada.

## Uso diario

- No hay que hacer nada: la tarea se ejecuta sola.
- Para actualizar en el momento: doble clic en `actualizar.cmd` (añadir `--forzar` desde la consola para
  descargar también el federado aunque no hayan pasado 6 horas).
- Qué ha pasado en cada ejecución: `actualizar.log`.

## Cambiar equipos o competiciones

Todo está en `config.json`:

- `imd.busqueda` / `imd.prefijo`: texto con el que se buscan los equipos en el IMD (ahora `LFS`).
  `imd.competicion` vacío = la temporada más reciente.
- `federado.competiciones`: un enlace de favoley.net por competición (`...&id=1300`). Se muestran
  todos los grupos de esa competición en los que aparece `federado.filtro` (`LAS FLORES`).

## Archivos

| Archivo | Qué es |
|---|---|
| `scripts/lib.js` | Lectura del HTML del IMD y de favoley.net |
| `scripts/fuentes.js` | Descarga y organización de los datos |
| `scripts/web.js` | Generación de `index.html`, `equipos/*.html` y `calendarios/*.ics` |
| `scripts/actualizar.js` | Programa principal (`node scripts/actualizar.js`) |
| `data/datos.json` | Últimos datos descargados |
