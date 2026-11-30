// scripts/web.js
// Genera index.html, equipos/*.html y calendarios/*.ics (solo IMD) a partir de data/datos.json.

const fs = require("fs");
const path = require("path");
const { norm } = require("./lib.js");

const ORDEN = ["BENJAMIN", "ALEVIN", "INFANTIL", "CADETE", "JUVENIL", "JUNIOR", "SENIOR"];
const NOMBRE_CAT = { BENJAMIN: "Benjamín", ALEVIN: "Alevín", INFANTIL: "Infantil", CADETE: "Cadete",
  JUVENIL: "Juvenil", JUNIOR: "Júnior", SENIOR: "Sénior" };
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function diaCorto(iso, conMes = true) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}${conMes ? " " + MESES[m - 1] : ""}`;
}

function fechaLarga(p) {
  if (!p.fecha && p.finde) {
    // Sin fecha concreta: el fin de semana de su jornada.
    const { desde, hasta } = p.finde;
    if (desde === hasta) return `${diaCorto(desde)} · hora por confirmar`;
    // "Finde 19–20 dic" (o "Finde 31 ene–1 feb" si cambia de mes).
    const [, m1, d1] = desde.split("-").map(Number), [, m2, d2] = hasta.split("-").map(Number);
    const rango = m1 === m2 ? `${d1}–${d2} ${MESES[m2 - 1]}` : `${d1} ${MESES[m1 - 1]}–${d2} ${MESES[m2 - 1]}`;
    return `Finde ${rango} · por confirmar`;
  }
  if (!p.fecha) return "Fecha por confirmar";
  return `${diaCorto(p.fecha)}${p.hora && p.hora !== "00:00" ? " · " + p.hora : ""}`;
}

function fechaActualizado(iso) {
  if (!iso || iso.startsWith("1970")) return "sin datos";
  const f = new Date(iso);
  const dia = f.toLocaleDateString("es-ES", { timeZone: "Europe/Madrid", weekday: "short", day: "numeric", month: "short" });
  const hora = f.toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });
  return `${dia}, ${hora}`;
}

// Fecha de última actualización de una fuente, con aviso si lleva demasiado tiempo sin actualizarse.
const LIMITE_HORAS = { imd: 36, federado: 30 };
function sello(fuente, iso) {
  const nombre = fuente === "imd" ? "IMD" : "Federado";
  const horas = iso ? (Date.now() - Date.parse(iso)) / 36e5 : Infinity;
  const viejo = horas > LIMITE_HORAS[fuente];
  return `<span class="sello${viejo ? " viejo" : ""}" title="${viejo ? "Hace tiempo que no se actualiza: los datos pueden no estar al día" : ""}">${viejo ? "⚠ " : ""}${nombre}: ${esc(fechaActualizado(iso))}</span>`;
}

// Color del icono: primero los nombres de config.json ("colores"), luego el color del propio nombre.
let COLORES = {}, DIRECCIONES = {}, TEMA = "", VERSION_CSS = "";
const HEX = { morado: "#6600cc", amarillo: "#cccc33", purpura: "#cc00ff", albero: "#cccc99", granate: "#8c1c3a",
  verde: "#1f9a4b", naranja: "#f07c1a", turquesa: "#12a7b3", rojo: "#d62f3a", rosa: "#e64f9d", gris: "#7a7f87", azul: "#3366cc" };
const v2 = () => TEMA === "v2";

function colorDe(nombre) {
  const f = icono(nombre).match(/flores-([a-z]+)\.svg$/);
  return HEX[f ? f[1] : "azul"];
}

// "Hoy", "Mañana", "En 3 días"… para los partidos de la próxima semana.
function cuando(p) {
  const dia = p.fecha || p.finde?.desde;
  if (!dia) return "";
  const hoy = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
  const n = Math.round((Date.parse(dia) - Date.parse(hoy)) / 864e5);
  if (!p.fecha && p.finde) return p.finde.hasta >= hoy && n < 7 ? "Este fin de semana" : "";
  return n === 0 ? "Hoy" : n === 1 ? "Mañana" : n > 1 && n < 7 ? `En ${n} días` : "";
}

// Lugar del partido con la dirección de config.json ("direcciones") si el pabellón está en la lista.
function lugarCompleto(lugar) {
  if (!lugar) return "";
  const n = norm(lugar);
  const d = Object.entries(DIRECCIONES).find(([k]) => n.includes(norm(k)));
  return d ? `${lugar} · ${d[1]}` : lugar;
}
function icono(nombre) {
  const n = norm(nombre);
  const conf = Object.entries(COLORES).find(([k]) => n.includes(norm(k)));
  const color = conf ? conf[1] : ["MORADO", "AMARILLO", "PURPURA", "ALBERO"].find(k => n.includes(k))?.toLowerCase();
  return color && color !== "azul" ? `calendarios/icons/flores-${color}.svg` : "calendarios/icons/flores.svg";
}

function rival(p, nombre) {
  const local = norm(p.local) === norm(nombre);
  return { rival: local ? p.visitante : p.local, casa: local };
}

// Resultado visto desde nuestro equipo: "G 3-1" / "P 0-3".
function resultadoPropio(p, nombre) {
  const m = (p.resultado || "").match(/(\d+)\s*-\s*(\d+)/);
  if (!m) return { txt: p.resultado, clase: "" };
  const local = norm(p.local) === norm(nombre);
  const nos = +(local ? m[1] : m[2]), ellos = +(local ? m[2] : m[1]);
  return { txt: `${nos}-${ellos}`, clase: nos > ellos ? "gana" : nos < ellos ? "pierde" : "" };
}

function posicion(eq) {
  const f = eq.clasificacion?.filas?.find(r => norm(r[1]) === norm(eq.nombre));
  return f ? { pos: f[0], de: eq.clasificacion.filas.length } : null;
}

// ------------------------------------------------------------------ ICS

function icsTexto(s) { return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
function plegar(linea) {
  const out = []; let resto = [...linea]; // por caracteres, sin partir emojis ni tildes
  while (Buffer.byteLength(resto.join("")) > 74) {
    let n = 74; while (Buffer.byteLength(resto.slice(0, n).join("")) > 74) n--;
    out.push(resto.slice(0, n).join("")); resto = [" ", ...resto.slice(n)];
  }
  out.push(resto.join(""));
  return out.join("\r\n");
}

const VTIMEZONE = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Madrid",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE"];

const diaSiguiente = iso => new Date(Date.parse(iso + "T12:00:00Z") + 864e5).toISOString().slice(0, 10).replace(/-/g, "");

function ics(eq) {
  const ahora = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const etiqueta = eq.fuente === "imd" ? "IMD" : "Federado";
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Las Flores//Calendarios//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsTexto(`${eq.nombre} (${etiqueta}${eq.fuente === "federado" ? " " + (NOMBRE_CAT[eq.categoria] || "") : ""})`)}`,
    "X-WR-TIMEZONE:Europe/Madrid", "REFRESH-INTERVAL;VALUE=DURATION:PT6H", ...VTIMEZONE];
  for (const p of eq.partidos || []) {
    if (!p.fecha && !p.finde) continue;
    // UID estable (no depende de la fecha): al ponerle fecha a un partido, se actualiza el mismo evento.
    const uid = `${eq.fuente}-${eq.id || eq.slug}-j${p.jornada}-${norm(p.local + "-" + p.visitante).replace(/[^A-Z0-9]+/g, "")}@lasflores`;
    L.push("BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${ahora}`);
    if (!p.fecha) {
      // Sin fecha concreta: evento de día completo durante el fin de semana de la jornada.
      L.push(`DTSTART;VALUE=DATE:${p.finde.desde.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${diaSiguiente(p.finde.hasta)}`, "TRANSP:TRANSPARENT");
    } else if (p.hora && p.hora !== "00:00") {
      const d = p.fecha.replace(/-/g, "");
      const [h, m] = p.hora.split(":").map(Number);
      const fin = Math.min(h * 60 + m + 90, 23 * 60 + 59); // sin pasar de medianoche
      L.push(`DTSTART;TZID=Europe/Madrid:${d}T${p.hora.replace(":", "")}00`,
        `DTEND;TZID=Europe/Madrid:${d}T${String(Math.floor(fin / 60) % 24).padStart(2, "0")}${String(fin % 60).padStart(2, "0")}00`);
    } else {
      L.push(`DTSTART;VALUE=DATE:${p.fecha.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${diaSiguiente(p.fecha)}`);
    }
    const desc = [`${eq.competicion}`, `Jornada ${p.jornada ?? "?"}`, !p.fecha && "Fecha y hora por confirmar",
      p.resultado && `Resultado: ${p.resultado}`, p.obs && `Obs.: ${p.obs}`].filter(Boolean).join("\n");
    L.push(`SUMMARY:${icsTexto(`🏐 ${p.local} vs ${p.visitante}${p.resultado ? ` (${p.resultado})` : !p.fecha ? " (por confirmar)" : ""}`)}`,
      `LOCATION:${icsTexto(lugarCompleto(p.lugar) || "Por confirmar")}`, `DESCRIPTION:${icsTexto(desc)}`, "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.map(plegar).join("\r\n") + "\r\n";
}

// ------------------------------------------------------------------ HTML

function pagina(titulo, cuerpo, raiz = "") {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titulo)}</title>
<link rel="icon" href="${raiz}calendarios/icons/flores.svg">
<link rel="manifest" href="${raiz}manifest.webmanifest">
<link rel="apple-touch-icon" href="${raiz}calendarios/icons/app-180.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Las Flores">
<link rel="stylesheet" href="${raiz}style${v2() ? "-v2" : ""}.css?v=${VERSION_CSS}">
<meta name="theme-color" content="#5b2a86">
</head>
<body>
<div class="contenedor">
${cuerpo}
<footer>Datos del IMD de Sevilla y de la Federación Andaluza de Voleibol. Los horarios pueden cambiar: consulta siempre la información oficial del club.</footer>
</div>
</body>
</html>
`;
}

function listaPartidos(partidos, nombre, jugados) {
  if (!partidos?.length) return `<p class="vacio">${jugados ? "Aún no hay resultados." : "No hay partidos programados."}</p>`;
  return `<ul class="partidos">${partidos.map((p, i) => {
    const { rival: r, casa } = rival(p, nombre);
    const res = jugados ? resultadoPropio(p, nombre) : null;
    const etiqueta = v2() && !jugados ? cuando(p) : "";
    return `<li class="partido${v2() && !jugados && i === 0 ? " destacado" : ""}">
  ${etiqueta ? `<span class="p-cuando">${esc(etiqueta)}</span>` : ""}<div class="p-fecha">${esc(fechaLarga(p))}${p.jornada ? `<span class="p-jor">J${p.jornada}</span>` : ""}</div>
  <div class="p-rival"><span class="lv ${casa ? "local" : "visitante"}">${casa ? "En casa" : "Fuera"}</span> <span class="p-lugar-tipo">vs</span> ${esc(r)}${res ? ` <span class="res ${res.clase}">${esc(res.txt)}</span>` : ""}</div>
  ${!jugados && p.lugar ? `<div class="p-lugar">📍 <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lugarCompleto(p.lugar))}" target="_blank" rel="noopener">${esc(lugarCompleto(p.lugar))}</a></div>` : ""}
</li>`;
  }).join("")}</ul>`;
}

function tablaClasificacion(eq) {
  const c = eq.clasificacion;
  if (!c?.filas?.length) return `<p class="vacio">Clasificación no disponible todavía.</p>`;
  // Columnas que se muestran: posición, equipo, puntos, PJ, PG, PP (el resto, ocultas en móvil).
  const idx = n => c.cabecera.findIndex(h => norm(h) === n);
  const principales = [0, 1, idx("PTS") >= 0 ? idx("PTS") : idx("PUNTOS"), idx("PJ"), idx("PG"), idx("PP")].filter(i => i >= 0);
  const extra = c.cabecera.map((_, i) => i).filter(i => !principales.includes(i));
  const cols = [...principales, ...extra];
  return `<div class="tabla-scroll"><table class="clasif">
<thead><tr>${cols.map(i => `<th class="${extra.includes(i) ? "extra" : ""}">${esc(c.cabecera[i])}</th>`).join("")}</tr></thead>
<tbody>${c.filas.map(f => `<tr class="${norm(f[1]) === norm(eq.nombre) ? "nuestro" : ""}">${cols.map(i => `<td class="${extra.includes(i) ? "extra" : ""}">${esc(f[i])}</td>`).join("")}</tr>`).join("")}</tbody>
</table></div>`;
}

function paginaEquipo(eq, cfg, actualizado) {
  const fuente = eq.fuente === "imd" ? "IMD · Juegos Deportivos Municipales" : "Federado";
  let suscribir = "";
  if (eq.partidos?.length) {
    const url = new URL(`calendarios/${eq.slug}.ics`, cfg.web).href;
    const webcal = url.replace(/^https?:/, "webcal:");
    suscribir = `<section class="tarjeta">
  <h2>Calendario</h2>
  <p>Suscríbete y los partidos aparecerán en tu calendario; se actualizan solos.</p>
  <div class="botones">
    <a class="boton" href="${esc(webcal)}">📅 Suscribirse (iPhone / Outlook)</a>
    <a class="boton secundario" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}">Añadir a Google Calendar</a>
    <button class="boton secundario" type="button" data-copiar="${esc(url)}">🔗 Copiar enlace</button>
  </div>
  <details class="ayuda">
    <summary>¿Cómo se añade en iPhone o iPad?</summary>
    <ol>
      <li>Pulsa <b>Suscribirse (iPhone / Outlook)</b>. Se abrirá la app Calendario preguntando si quieres suscribirte: pulsa <b>Suscribirse</b>.</li>
      <li>En la siguiente pantalla, en <b>Cuenta</b> elige <b>iCloud</b> (así también aparece en el iPad y el Mac) y pulsa <b>Añadir</b>.</li>
      <li>Si no se abre nada: pulsa <b>Copiar enlace</b> y ve a <b>Ajustes → Calendario → Cuentas → Añadir cuenta → Otra → Añadir calendario suscrito</b>. Pega el enlace, pulsa <b>Siguiente</b> y luego <b>Guardar</b>.</li>
      <li>Para que se actualice antes: <b>Ajustes → Calendario → Cuentas → Obtener datos</b> y elige <b>Cada hora</b>.</li>
    </ol>
    <p>Para quitarlo: en la app Calendario, pulsa <b>Calendarios</b> abajo, toca la ⓘ junto al calendario y <b>Eliminar calendario</b>.</p>
  </details>
  <details class="ayuda">
    <summary>¿Cómo se añade en Android?</summary>
    <ol>
      <li>Pulsa <b>Añadir a Google Calendar</b>. Si se abre la web de Google Calendar y pregunta si quieres añadirlo, pulsa <b>Añadir</b> y ya está.</li>
      <li>Si en su lugar se abre la app o da error: pulsa <b>Copiar enlace</b>, entra en <b>calendar.google.com</b> desde Chrome, activa en el menú ⋮ la <b>Versión para ordenador</b> y ve a <b>Otros calendarios → + → Desde URL</b>. Pega el enlace y pulsa <b>Añadir calendario</b>.</li>
      <li>En la app Google Calendar: <b>menú ☰ → Ajustes</b>, toca el calendario nuevo y activa <b>Sincronizar</b>.</li>
    </ol>
    <p>Google actualiza estos calendarios cada pocas horas. Un cambio de última hora puede tardar en aparecer en el calendario; en esta web se ve en cuanto se publica. Para quitarlo: en calendar.google.com, ⋮ junto al calendario → <b>Anular suscripción</b>.</p>
  </details>
</section>
<script>
document.querySelectorAll("[data-copiar]").forEach(b => b.addEventListener("click", async () => {
  const t = b.textContent;
  try { await navigator.clipboard.writeText(b.dataset.copiar); b.textContent = "✓ Enlace copiado"; }
  catch { prompt("Copia este enlace:", b.dataset.copiar); }
  setTimeout(() => { b.textContent = t; }, 2500);
}));
</script>`;
  }
  const cuerpo = `<a class="volver" href="../index.html">← Todos los equipos</a>
<header class="cabecera-equipo"${v2() ? ` style="--c:${colorDe(eq.nombre)}"` : ""}>
  <img src="../${icono(eq.nombre)}" alt="">
  <div><h1>${esc(eq.nombre)}</h1><p class="meta">${esc(fuente)}<br>${esc(eq.competicion)}</p></div>${v2() && posicion(eq) ? `
  <span class="cab-pos"><b>${esc(posicion(eq).pos)}º</b><small>de ${posicion(eq).de}</small></span>` : ""}
</header>
<p class="actualizado arriba">Datos actualizados · ${sello(eq.fuente, actualizado)}</p>
<section class="tarjeta"><h2>Próximos partidos</h2>${listaPartidos((eq.proximos || []).slice(0, 2), eq.nombre, false)}${eq.enlaceCalendario ? `<p class="fuente"><a href="${esc(eq.enlaceCalendario)}" target="_blank" rel="noopener">Calendario oficial completo ↗</a></p>` : ""}</section>
<section class="tarjeta"><h2>Últimos resultados</h2>${listaPartidos(eq.ultimos, eq.nombre, true)}</section>
<section class="tarjeta"><h2>Clasificación</h2>${tablaClasificacion(eq)}<p class="fuente">
  <a href="${esc(eq.enlace)}" target="_blank" rel="noopener">Clasificación oficial ↗</a>${eq.enlaceCalendario ? ` · <a href="${esc(eq.enlaceCalendario)}" target="_blank" rel="noopener">Calendario oficial ↗</a>` : ""}
</p></section>
${suscribir}`;
  return pagina(`${eq.nombre} · ${NOMBRE_CAT[eq.categoria] || ""}`, cuerpo, "../");
}

function filaIndice(eq, etiqueta) {
  const pos = posicion(eq);
  const prox = eq.proximos?.[0];
  const r = prox && rival(prox, eq.nombre);
  const linea = prox ? `${fechaLarga(prox)} · ${r.casa ? "En casa" : "Fuera"} vs ${r.rival}` : "Sin partidos programados";
  const pronto = v2() && prox ? cuando(prox) : "";
  return `<li><a class="equipo" href="equipos/${eq.slug}.html"${v2() ? ` style="--c:${colorDe(eq.nombre)}"` : ""}>
  <img src="${icono(eq.nombre)}" alt="">
  <span class="e-texto"><span class="e-nombre">${esc(eq.nombre)}${etiqueta ? ` <span class="e-etiqueta">${esc(etiqueta)}</span>` : ""}</span><span class="e-prox">${pronto ? `<span class="e-cuando">${esc(pronto)}</span> ` : ""}${esc(linea)}</span></span>
  ${pos ? `<span class="e-pos" title="Posición en la clasificación">${esc(pos.pos)}º<small>/${pos.de}</small></span>` : ""}
</a></li>`;
}

function paginaIndice(datos) {
  const todos = [...(datos.imd?.equipos || []), ...(datos.federado?.equipos || [])];
  const secciones = ORDEN.filter(c => todos.some(e => e.categoria === c)).map(c => {
    const bloque = (fuente, titulo) => {
      const lista = todos.filter(e => e.categoria === c && e.fuente === fuente).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
      // Si dos equipos se llaman igual (p. ej. 1ª y 2ª División), se indica la competición.
      const repetido = e => lista.filter(o => norm(o.nombre) === norm(e.nombre)).length > 1;
      const etiqueta = e => repetido(e) ? e.competicion.split(" · ")[0].toLowerCase().replace(/^\p{L}/u, l => l.toUpperCase()) : "";
      const sub = fuente === "imd" ? "Juegos Deportivos Municipales" : "Federación Andaluza";
      return lista.length ? `<div class="bloque bloque-${fuente}"><h3 class="comp comp-${fuente}">${titulo}${v2() ? ` <small>${sub}</small>` : ""}</h3><ul class="equipos">${lista.map(e => filaIndice(e, etiqueta(e))).join("")}</ul></div>` : "";
    };
    return `<section class="tarjeta categoria" id="${c.toLowerCase()}"><h2>${NOMBRE_CAT[c]}</h2>${bloque("federado", "Federado")}${bloque("imd", "IMD")}</section>`;
  }).join("\n");
  const cats = ORDEN.filter(c => todos.some(e => e.categoria === c));
  const nav = v2() ? `<nav class="cats">${cats.map(c => `<a href="#${c.toLowerCase()}">${NOMBRE_CAT[c]}</a>`).join("")}</nav>` : "";
  // Instrucciones para guardar la web como app: en v2, un botón discreto en la cabecera que abre
  // una ventanita; en el diseño original, un desplegable bajo la cabecera.
  const pasosApp = `  <p>Así tendrás un icono en la pantalla de inicio y se abrirá a pantalla completa, como una app.</p>
  <h4>iPhone o iPad</h4>
  <ol>
    <li>Abre esta página en <b>Safari</b>.</li>
    <li>Pulsa el botón <b>Compartir</b> (el cuadrado con una flecha hacia arriba, abajo en el centro o arriba a la derecha).</li>
    <li>Desliza hacia abajo y pulsa <b>Añadir a pantalla de inicio</b>.</li>
    <li>Pulsa <b>Añadir</b>.</li>
  </ol>
  <h4>Android</h4>
  <ol>
    <li>Abre esta página en <b>Chrome</b>.</li>
    <li>Pulsa el menú <b>⋮</b> (arriba a la derecha).</li>
    <li>Pulsa <b>Añadir a pantalla de inicio</b> o <b>Instalar aplicación</b>.</li>
    <li>Pulsa <b>Instalar</b> o <b>Añadir</b>.</li>
  </ol>
  <p>La app muestra siempre los datos más recientes de esta web.</p>
`;
  const instalar = v2() ? "" : `<details class="ayuda tarjeta instalar">
  <summary>📲 Guardar esta web como app en el móvil</summary>
${pasosApp}</details>`;
  const cuerpo = `<header class="portada">
  <img src="calendarios/icons/flores.svg" alt="">
  <h1>C.D. Las Flores Sevilla</h1>
  <p class="meta">Calendarios, próximos partidos y clasificaciones</p>${v2() ? `
  <button class="btn-app" type="button" popovertarget="instalar" aria-label="Guardar esta web como app en el móvil">📲 App</button>` : ""}
</header>${v2() ? `
<div id="instalar" class="instalar-pop" popover>
  <div class="pop-cab"><strong>Guardar como app en el móvil</strong><button type="button" popovertarget="instalar" popovertargetaction="hide" aria-label="Cerrar">✕</button></div>
${pasosApp}</div>
<script>
// Navegadores sin "popover": abrir y cerrar con una clase.
if (!HTMLElement.prototype.hasOwnProperty("popover")) {
  const p = document.getElementById("instalar");
  document.querySelectorAll("[popovertarget=instalar]").forEach(b => b.addEventListener("click", () => p.classList.toggle("abierto")));
}
</script>` : ""}
${instalar}
<p class="actualizado arriba">Actualizado · ${sello("imd", datos.imd?.actualizado)} · ${sello("federado", datos.federado?.actualizado)}</p>
${nav}
${secciones || `<p class="vacio">Todavía no hay datos.</p>`}
<p class="actualizado">Última actualización · ${sello("imd", datos.imd?.actualizado)} · ${sello("federado", datos.federado?.actualizado)}</p>`;
  return pagina("C.D. Las Flores Sevilla · Calendarios", cuerpo);
}

// ------------------------------------------------------------------ escritura

// Genera la web completa en `destino` (se vacía antes), copiando style.css e iconos desde `raiz`.
function construirWeb(destino, raiz, datos, cfg, opciones = {}) {
  TEMA = opciones.tema ?? cfg.tema ?? "";
  COLORES = cfg.colores || {};
  DIRECCIONES = cfg.direcciones || {};
  fs.rmSync(destino, { recursive: true, force: true });
  const dirEq = path.join(destino, "equipos"), dirCal = path.join(destino, "calendarios");
  fs.mkdirSync(dirEq, { recursive: true });
  fs.cpSync(path.join(raiz, "calendarios", "icons"), path.join(dirCal, "icons"), { recursive: true });
  const hoja = TEMA === "v2" ? "style-v2.css" : "style.css";
  fs.copyFileSync(path.join(raiz, hoja), path.join(destino, hoja));
  // Versión de la hoja de estilos en el enlace, para que los navegadores no usen una copia antigua.
  VERSION_CSS = require("crypto").createHash("sha1").update(fs.readFileSync(path.join(raiz, hoja))).digest("hex").slice(0, 8);
  const equipos = [...(datos.imd?.equipos || []), ...(datos.federado?.equipos || [])];

  const paginas = new Set(), calendarios = new Set();
  for (const eq of equipos) {
    fs.writeFileSync(path.join(dirEq, eq.slug + ".html"), paginaEquipo(eq, cfg, datos[eq.fuente]?.actualizado));
    paginas.add(eq.slug + ".html");
    if (eq.partidos?.length) {
      fs.writeFileSync(path.join(dirCal, eq.slug + ".ics"), ics(eq));
      calendarios.add(eq.slug + ".ics");
    }
  }
  fs.writeFileSync(path.join(destino, "index.html"), paginaIndice(datos));
  // Para poder guardar la web como app en el móvil.
  fs.writeFileSync(path.join(destino, "manifest.webmanifest"), JSON.stringify({
    name: "C.D. Las Flores Sevilla · Calendarios", short_name: "Las Flores",
    start_url: "./", scope: "./", display: "standalone", background_color: "#f5f3f8", theme_color: "#5b2a86",
    icons: [192, 512].map(n => ({ src: `calendarios/icons/app-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "any" }))
  }, null, 1));
  fs.writeFileSync(path.join(destino, ".nojekyll"), "");
  return { equipos: equipos.length, calendarios: calendarios.size };
}

module.exports = { construirWeb, ics };
