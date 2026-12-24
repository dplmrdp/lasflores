# Calendarios C.D. Las Flores Sevilla

Web: https://dplmrdp.github.io/lasflores/

- **IMD (Juegos Deportivos Municipales):** próximos partidos, resultados, clasificación y un calendario
  `.ics` por equipo para suscribirse desde el móvil. Se recogen automáticamente todos los equipos de
  voleibol cuyo nombre empieza por `LFS` en la temporada actual del IMD.
- **Federado (favoley.net):** próximos partidos (con pabellón), últimos resultados, clasificación, enlaces al
  calendario oficial y un calendario `.ics` por equipo. Los partidos sin fecha aparecen en el fin de semana
  de su jornada (sábado a domingo) hasta que la federación les pone día y hora.

## Cómo funciona

| Qué | Dónde se ejecuta | Cuándo |
|---|---|---|
| **IMD** → `data/imd.json` | En el PC (`actualizar.cmd`), porque el IMD solo responde a conexiones desde España | Al iniciar sesión y a las 8, 12, 16 y 20 h (o al encender el PC si se pasó la hora) |
| **Federado** → `data/federado.json` | En GitHub (`.github/workflows/publicar.yml`) | A las 7:47, 13:47 y 19:47 (tarea programada de Claude que lanza el workflow), aunque el PC esté apagado. Respaldo: la programación propia de GitHub y cada subida del IMD desde el PC, si el federado tiene más de 3–5 horas |
| **Web** (GitHub Pages) | En GitHub, con los dos archivos de datos | Cada vez que llegan datos nuevos del IMD o del federado |

Para no saturar favoley.net se usa su página de impresión (`modo=todo`): una petición por competición
trae clasificaciones y calendarios de todos los grupos. El pabellón de los próximos partidos se consulta
aparte, solo para los partidos con fecha en los próximos días, y se recuerda. Si alguna web falla, se
conservan los datos anteriores y se vuelve a intentar en la siguiente ejecución.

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
- Para actualizar el IMD en el momento: doble clic en `actualizar.cmd`.
- Para actualizar el federado en el momento: en GitHub, pestaña *Actions* → *Federado y web* → *Run workflow*.
- Qué ha pasado en cada ejecución: `actualizar.log`.

## Cambiar equipos o competiciones

Todo está en `config.json`:

- `imd.busqueda` / `imd.prefijo`: texto con el que se buscan los equipos en el IMD (ahora `LFS`).
  `imd.competicion` vacío = la temporada más reciente. `imd.equiposExtra`: equipos del club con otro
  nombre, escritos tal cual aparecen en el IMD (por ejemplo `"LAS FLORES DE PÍO XII"`).
- `federado.competiciones`: un enlace de favoley.net por competición (`...&id=1300`). Se muestran
  todos los grupos de esa competición en los que aparece `federado.filtro` (`LAS FLORES`).

- `colores`: color del icono de cada equipo (por ejemplo `"TORRE DEL ORO": "morado"`). Colores disponibles:
  `morado`, `amarillo`, `purpura`, `albero`, `granate`, `verde`, `naranja`, `turquesa`, `rojo`, `rosa`, `gris`, `azul`.

- `direcciones` (opcional): favoley.net solo publica el pabellón, la pista y la localidad, no la calle. Si
  quieres que aparezca la dirección, añádela aquí por pabellón, por ejemplo
  `"PABELLÓN ENTRETORRES": "C/ Ejemplo 1, Dos Hermanas"`; se mostrará en la web y en los calendarios.

- `copa` (Copa de España de menores, RFEVB): `nombre`, fechas (`desde`, `hasta`) y una entrada por sede con
  su número de `agrupacion` en la web esvoley.es y el enlace a su web. Se buscan solos, en todas las categorías
  y divisiones de cada sede, los equipos cuyo nombre contiene `copa.filtro` (`LAS FLORES`). Solo se descarga
  desde 3 días antes hasta el día siguiente al último (`--copa --forzar` para descargar fuera de fechas);
  durante la Copa, GitHub la descarga cada media hora. La web la muestra en `/copa/`, con un aviso en la
  portada hasta dos semanas después. Para otra edición, cambiar nombre, fechas y sedes (el número de
  agrupación aparece en las peticiones que hace la página «Resultados» de cada sede).

- `tema` (opcional): `"v2"` activa el diseño nuevo (`style-v2.css`). Sin esta línea se usa el original
  (`style.css`). La vista previa del diseño v2 siempre está en `/preview/`.

## Archivos

| Archivo | Qué es |
|---|---|
| `scripts/lib.js` | Lectura del HTML del IMD y de favoley.net |
| `scripts/fuentes.js` | Descarga y organización de los datos |
| `scripts/copa.js` | Descarga y organización de la Copa de España (API de esvoley.es) |
| `scripts/web.js` | Generación de `index.html`, `equipos/*.html`, `copa/*.html` y `calendarios/*.ics` |
| `scripts/actualizar.js` | Programa principal (`--imd`, `--federado`, `--copa`, `--web`) |
| `data/imd.json`, `data/federado.json`, `data/copa.json` | Últimos datos descargados |
