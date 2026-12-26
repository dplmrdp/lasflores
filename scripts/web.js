// scripts/web.js
// Genera index.html, equipos/*.html y calendarios/*.ics (solo IMD) a partir de data/datos.json.

const fs = require("fs");
const path = require("path");
const { norm, slug } = require("./lib.js");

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
const LIMITE_HORAS = { imd: 36, federado: 30, copa: 4 };
const NOMBRE_FUENTE = { imd: "IMD", federado: "Federado", copa: "Copa de España" };
function sello(fuente, iso) {
  const nombre = NOMBRE_FUENTE[fuente];
  const horas = iso ? (Date.now() - Date.parse(iso)) / 36e5 : Infinity;
  const viejo = horas > LIMITE_HORAS[fuente];
  return `<span class="sello${viejo ? " viejo" : ""}" title="${viejo ? "Hace tiempo que no se actualiza: los datos pueden no estar al día" : ""}">${viejo ? "⚠ " : ""}${nombre}: ${esc(fechaActualizado(iso))}</span>`;
}

// Color del icono: primero los nombres de config.json ("colores"), luego el color del propio nombre.
let COLORES = {}, DIRECCIONES = {}, COPA_CFG = {}, TEMA = "", VERSION_CSS = "";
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
  const etiqueta = NOMBRE_FUENTE[eq.fuente];
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Las Flores//Calendarios//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsTexto(`${eq.nombre} (${etiqueta}${eq.fuente === "federado" ? " " + (NOMBRE_CAT[eq.categoria] || "") : ""})`)}`,
    "X-WR-TIMEZONE:Europe/Madrid", "REFRESH-INTERVAL;VALUE=DURATION:PT6H", ...VTIMEZONE];
  for (const p of eq.partidos || []) {
    if (!p.fecha && !p.finde) continue;
    // UID estable (no depende de la fecha): al ponerle fecha a un partido, se actualiza el mismo evento.
    // (Copa: el id del partido en la RFEVB, que no cambia al conocerse los equipos de un cruce.)
    const uid = p.id ? `${eq.fuente}-${eq.id}-${p.id}@lasflores`
      : `${eq.fuente}-${eq.id || eq.slug}-j${p.jornada}-${norm(p.local + "-" + p.visitante).replace(/[^A-Z0-9]+/g, "")}@lasflores`;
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
    const desc = [`${eq.competicion}`, p.fase ? [p.fase, p.grupo].filter(Boolean).join(" · ") : `Jornada ${p.jornada ?? "?"}`,
      p.sets && `Sets: ${p.sets}`, !p.fecha && "Fecha y hora por confirmar",
      p.resultado && `Resultado: ${p.resultado}`, p.obs && `Obs.: ${p.obs}`].filter(Boolean).join("\n");
    L.push(`SUMMARY:${icsTexto(`🏐 ${p.local} vs ${p.visitante}${p.resultado ? ` (${p.resultado})` : !p.fecha ? " (por confirmar)" : ""}`)}`,
      `LOCATION:${icsTexto((p.lugarIcs || lugarCompleto(p.lugar)) || "Por confirmar")}`, `DESCRIPTION:${icsTexto(desc)}`, "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.map(plegar).join("\r\n") + "\r\n";
}

// ------------------------------------------------------------------ HTML

const PIE = "Datos del IMD de Sevilla y de la Federación Andaluza de Voleibol. Los horarios pueden cambiar: consulta siempre la información oficial del club.";
function pagina(titulo, cuerpo, raiz = "", pie = PIE) {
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
<footer>${pie}</footer>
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

function bloqueCalendario(eq, cfg) {
  if (!eq.partidos?.length) return "";
  {
    const url = new URL(`calendarios/${eq.slug}.ics`, cfg.web).href;
    const webcal = url.replace(/^https?:/, "webcal:");
    return `<section class="tarjeta">
  <h2>Calendario</h2>
  <p>Suscríbete y los partidos aparecerán en tu calendario; se actualizan solos.</p>
  <div class="botones">
    <a class="boton" data-no-android href="${esc(webcal)}">📅 Suscribirse (iPhone / Outlook)</a>
    <a class="boton secundario" data-no-android href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}">Añadir a Google Calendar (ordenador)</a>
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
  <details class="ayuda" data-ayuda-android>
    <summary>¿Cómo se añade en Android (Google Calendar)?</summary>
    <p><b>Importante:</b> Google no deja añadir calendarios desde el móvil con un botón ni desde la app: aunque diga «añadido», muchas veces no se guarda. Hay que hacerlo una vez con la versión para ordenador de la web de Google (en el móvil vale). Se tarda un minuto:</p>
    <ol>
      <li>Pulsa <b>🔗 Copiar enlace</b> (arriba).</li>
      <li>Abre <b>Chrome</b> y escribe <b>calendar.google.com</b> en la barra de direcciones. Si te pide entrar, usa la cuenta de Google donde quieres el calendario.</li>
      <li>En el menú <b>⋮</b> de Chrome (arriba a la derecha), marca <b>Versión para ordenador</b>.</li>
      <li>A la izquierda, junto a <b>Otros calendarios</b>, pulsa <b>+</b> y luego <b>Desde URL</b>. (Si no ves la columna de la izquierda, pulsa el menú ☰ arriba a la izquierda.)</li>
      <li>Mantén pulsado el recuadro <b>URL del calendario</b>, elige <b>Pegar</b> y pulsa <b>Añadir calendario</b>.</li>
      <li>Abre la app <b>Google Calendar</b>: en <b>menú ☰ → Ajustes</b> aparecerá el calendario del equipo. Tócalo y comprueba que <b>Sincronizar</b> está activado.</li>
    </ol>
    <p>Los partidos pueden tardar un rato en aparecer la primera vez. Después, Google actualiza el calendario cada pocas horas: un cambio de última hora se ve antes en esta web. Para quitarlo: en calendar.google.com (versión para ordenador), ⋮ junto al calendario → <b>Anular suscripción</b>.</p>
  </details>
</section>
<script>
document.querySelectorAll("[data-copiar]").forEach(b => b.addEventListener("click", async () => {
  const t = b.textContent;
  try { await navigator.clipboard.writeText(b.dataset.copiar); b.textContent = "✓ Enlace copiado"; }
  catch { prompt("Copia este enlace:", b.dataset.copiar); }
  setTimeout(() => { b.textContent = t; }, 2500);
}));
// En Android, los botones de suscripción no funcionan bien: se ocultan y se muestran los pasos.
if (/Android/i.test(navigator.userAgent)) {
  document.querySelectorAll("[data-no-android]").forEach(a => { a.style.display = "none"; });
  document.querySelectorAll("[data-copiar]").forEach(b => b.classList.remove("secundario"));
  document.querySelectorAll("[data-ayuda-android]").forEach(d => { d.open = true; d.parentNode.insertBefore(d, d.parentNode.querySelector(".ayuda")); });
}
</script>`;
  }
}

function paginaEquipo(eq, cfg, actualizado) {
  const fuente = eq.fuente === "imd" ? "IMD · Juegos Deportivos Municipales" : "Federado";
  const suscribir = bloqueCalendario(eq, cfg);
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
${avisoCopa(datos.copa && { ...COPA_CFG, ...datos.copa })}
<p class="actualizado arriba">Actualizado · ${sello("imd", datos.imd?.actualizado)} · ${sello("federado", datos.federado?.actualizado)}</p>
${nav}
${secciones || `<p class="vacio">Todavía no hay datos.</p>`}
<p class="actualizado">Última actualización · ${sello("imd", datos.imd?.actualizado)} · ${sello("federado", datos.federado?.actualizado)}</p>`;
  return pagina("C.D. Las Flores Sevilla · Calendarios", cuerpo);
}

// ------------------------------------------------------------------ Copa de España

const MAPS = q => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
const pabellonCopa = (p, ciudad) => p.lugar ? `${p.lugar}${p.pista ? " · pista " + p.pista : ""}` : "";
const mapaCopa = (p, ciudad) => MAPS(`Pabellón ${p.lugar}, ${ciudad}`);
const faseTexto = (fase, grupo) => {
  const f = String(fase || "").toLowerCase().replace(/^\p{L}/u, l => l.toUpperCase());
  const g = String(grupo || "").trim();
  return /^GRUPO\s/i.test(g) ? `${f} · ${g.replace(/^GRUPO\s+/i, "grupo ")}` : f;
};
const grupoActual = eq => eq.grupos?.[eq.grupos.length - 1];
function posCopa(eq) {
  const g = grupoActual(eq);
  const f = g?.clasificacion?.find(c => c.nuestro);
  // Solo cuando ya han jugado: antes, el orden de la tabla no significa nada.
  return f && f.pj > 0 && g.clasificacion.length > 1 ? { pos: f.pos, de: g.clasificacion.length } : null;
}
// Visto desde nuestro equipo.
function ladoCopa(p, eq) {
  const local = p.localId === eq.id || p.nosotros === "local";
  const m = (p.resultado || "").match(/(\d+)-(\d+)/);
  const res = m ? (local ? [+m[1], +m[2]] : [+m[2], +m[1]]) : null;
  const sets = p.sets ? p.sets.split(", ").map(s => { const [a, b] = s.split("-"); return local ? `${a}-${b}` : `${b}-${a}`; }).join(", ") : "";
  return { rival: local ? p.visitante : p.local, res, sets };
}

function listaCopa(partidos, eq, ciudad, opciones = {}) {
  if (!partidos?.length) return `<p class="vacio">${opciones.vacio || "No hay partidos."}</p>`;
  return `<ul class="partidos">${partidos.map((p, i) => {
    const { rival: r, res, sets } = ladoCopa(p, eq);
    const etiqueta = !res && !opciones.posible ? cuando(p) : "";
    return `<li class="partido${opciones.destacar && i === 0 ? " destacado" : ""}">
  ${etiqueta ? `<span class="p-cuando">${esc(etiqueta)}</span>` : ""}<div class="p-fecha">${esc(fechaLarga(p))}${opciones.sinFase ? "" : `<span class="p-jor">${esc(faseTexto(p.fase, p.grupo))}</span>`}</div>
  <div class="p-rival"><span class="p-lugar-tipo">vs</span> ${esc(r)}${res ? ` <span class="res ${res[0] > res[1] ? "gana" : res[0] < res[1] ? "pierde" : ""}">${res[0]}-${res[1]}</span>` : ""}${p.aplazado ? ` <span class="lv visitante">Aplazado</span>` : ""}</div>
  ${sets ? `<div class="p-lugar">Sets: ${esc(sets)}</div>` : ""}
  ${!res && p.lugar ? `<div class="p-lugar">📍 <a href="${esc(mapaCopa(p, ciudad))}" target="_blank" rel="noopener">${esc(pabellonCopa(p))}</a></div>` : ""}
</li>`;
  }).join("")}</ul>`;
}

function tablaCopa(g) {
  if (!g?.clasificacion?.length) return `<p class="vacio">Clasificación no disponible todavía.</p>`;
  return `<div class="tabla-scroll"><table class="clasif">
<thead><tr><th>#</th><th>Equipo</th><th>Pts</th><th>PJ</th><th>PG</th><th>PP</th><th class="extra">SF</th><th class="extra">SC</th></tr></thead>
<tbody>${g.clasificacion.map(c => `<tr class="${c.nuestro ? "nuestro" : ""}"><td>${c.pos}</td><td>${esc(c.nombre)}</td><td>${c.pts}</td><td>${c.pj}</td><td>${c.pg}</td><td>${c.pp}</td><td class="extra">${c.sf}</td><td class="extra">${c.sc}</td></tr>`).join("")}</tbody>
</table></div>`;
}

const CAT_ORDEN = n => { const i = ORDEN.findIndex(c => norm(n).includes(c)); return i < 0 ? 99 : i; };
const ordenCopa = (a, b) => CAT_ORDEN(a.categoria) - CAT_ORDEN(b.categoria) || a.division.localeCompare(b.division) || a.nombre.localeCompare(b.nombre, "es");
const PIE_COPA = "Datos de la Real Federación Española de Voleibol (esvoley.es). Los horarios pueden cambiar: consulta siempre la información oficial.";

function paginaEquipoCopa(eq, copa, cfg) {
  const sede = copa.sedes.find(s => s.nombre === eq.sede) || { ciudad: eq.sede, web: "" };
  const hoy = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
  const jugados = eq.partidos.filter(p => p.resultado).reverse();
  const pendientes = eq.partidos.filter(p => !p.resultado && (p.fecha || "9999") >= hoy);
  const g = grupoActual(eq);
  const pos = posCopa(eq);
  // Siguiente fase según el puesto: solo mientras el grupo actual no ha terminado.
  const grupoAbierto = g && eq.partidos.some(p => p.fase === g.fase && p.grupo === g.grupo && !p.resultado);
  const posibles = grupoAbierto && eq.posibles?.length ? `<section class="tarjeta"><h2>Siguiente fase</h2>
<p class="meta copa-nota">Depende de cómo terminen en ${esc(faseTexto(g.fase, g.grupo).replace(/^\p{L}/u, l => l.toLowerCase()))}. Cuando se sepa, los partidos aparecerán en «Próximos partidos».</p>
${eq.posibles.map(b => `<details class="ayuda copa-posible"><summary>Si quedan ${b.pos}º → ${esc(faseTexto(b.fase, b.grupo))}</summary>${listaCopa(b.partidos, eq, sede.ciudad, { posible: true, sinFase: true })}</details>`).join("")}
</section>` : "";
  const enlaces = [`<a href="${esc(eq.enlace)}" target="_blank" rel="noopener">Cuadro oficial (${esc(eq.categoria.toLowerCase())} ${esc(eq.division)}) ↗</a>`,
    sede.web && `<a href="${esc(sede.web)}/info-general" target="_blank" rel="noopener">Información de la sede ↗</a>`,
    sede.web && `<a href="${esc(sede.web)}/pabellones" target="_blank" rel="noopener">Pabellones ↗</a>`].filter(Boolean).join(" · ");
  const ics = { ...eq, partidos: eq.partidos.map(p => ({ ...p, lugarIcs: p.lugar ? `${pabellonCopa(p)}, ${sede.ciudad}` : "" })) };
  const cuerpo = `<a class="volver" href="index.html">← Copa de España</a>
<header class="cabecera-equipo"${v2() ? ` style="--c:${colorDe(eq.nombre)}"` : ""}>
  <img src="../${icono(eq.nombre)}" alt="">
  <div><h1>${esc(eq.nombre)}</h1><p class="meta">${esc(copa.nombre || "Copa de España")} · ${esc(eq.sede)}<br>${esc(eq.categoria)} · División ${esc(eq.division)}</p></div>${v2() && pos ? `
  <span class="cab-pos"><b>${pos.pos}º</b><small>de ${pos.de}</small></span>` : ""}
</header>
<p class="actualizado arriba">Datos actualizados · ${sello("copa", copa.actualizado)}</p>
<section class="tarjeta"><h2>Próximos partidos</h2>${listaCopa(pendientes, eq, sede.ciudad, { destacar: v2(), vacio: eq.puestoFinal ? `Competición terminada: ${eq.puestoFinal}º puesto.` : "No hay más partidos confirmados por ahora." })}</section>
${posibles}
${jugados.length ? `<section class="tarjeta"><h2>Resultados</h2>${listaCopa(jugados, eq, sede.ciudad)}</section>` : ""}
<section class="tarjeta"><h2>Clasificación${g ? ` · ${esc(faseTexto(g.fase, g.grupo))}` : ""}</h2>${tablaCopa(g)}<p class="fuente">${enlaces}</p></section>
${bloqueCalendario(ics, cfg)}`;
  return { html: pagina(`${eq.nombre} · Copa de España`, cuerpo, "../", PIE_COPA), ics };
}

function filaCopa(eq) {
  const hoy = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
  const prox = eq.partidos.find(p => !p.resultado && (p.fecha || "9999") >= hoy);
  const ult = eq.partidos.filter(p => p.resultado).pop();
  let linea = "Sin partidos pendientes";
  if (prox) linea = `${fechaLarga(prox)} · vs ${ladoCopa(prox, eq).rival}`;
  else if (ult) { const l = ladoCopa(ult, eq); linea = `Último: ${l.res[0]}-${l.res[1]} vs ${l.rival}`; }
  const pos = posCopa(eq);
  const pronto = v2() && prox ? cuando(prox) : "";
  return `<li><a class="equipo" href="${eq.slug}.html"${v2() ? ` style="--c:${colorDe(eq.nombre)}"` : ""}>
  <img src="../${icono(eq.nombre)}" alt="">
  <span class="e-texto"><span class="e-nombre">${esc(eq.nombre)} <span class="e-etiqueta">${esc(eq.categoria)} · División ${esc(eq.division)}</span></span><span class="e-prox">${pronto ? `<span class="e-cuando">${esc(pronto)}</span> ` : ""}${esc(linea)}</span></span>
  ${pos ? `<span class="e-pos" title="Posición en el grupo">${pos.pos}º<small>/${pos.de}</small></span>` : ""}
</a></li>`;
}

function paginaCopa(copa) {
  const sedes = copa.sedes.filter(s => copa.equipos.some(e => e.sede === s.nombre));
  const nav = sedes.length > 1 ? `<nav class="cats">${sedes.map(s => `<a href="#${slug(s.nombre)}">${esc(s.nombre)}</a>`).join("")}</nav>` : "";
  const secciones = sedes.map(s => {
    const lista = copa.equipos.filter(e => e.sede === s.nombre).sort(ordenCopa);
    const cats = [...new Set(lista.map(e => e.categoria.replace(/\s+(Femenino|Masculino)$/i, "")))].join(", ");
    return `<section class="tarjeta categoria" id="${slug(s.nombre)}"><h2>${esc(s.nombre)} <small class="copa-cats">${esc(cats)}</small></h2>
<div class="bloque bloque-federado"><ul class="equipos">${lista.map(filaCopa).join("")}</ul></div>
<p class="fuente">${s.web ? `<a href="${esc(s.web)}/resultados" target="_blank" rel="noopener">Resultados oficiales ↗</a> · <a href="${esc(s.web)}/info-general" target="_blank" rel="noopener">Información ↗</a> · <a href="${esc(s.web)}/pabellones" target="_blank" rel="noopener">Pabellones ↗</a>` : ""}</p>
</section>`;
  }).join("\n");
  const fechas = copa.desde && copa.hasta ? `${diaCorto(copa.desde)} – ${diaCorto(copa.hasta)}` : "";
  const cuerpo = `<a class="volver" href="../index.html">← Todos los equipos</a>
<header class="cabecera-equipo cabecera-copa">
  <span class="copa-trofeo">🏆</span>
  <div><h1>${esc(copa.nombre || "Copa de España")}</h1><p class="meta">${esc(fechas)}${fechas ? " · " : ""}${copa.equipos.length} equipos de Las Flores</p></div>
</header>
<p class="actualizado arriba">Actualizado · ${sello("copa", copa.actualizado)}</p>
${nav}
${secciones || `<p class="vacio">Todavía no hay equipos de Las Flores en la Copa.</p>`}`;
  return pagina(`${copa.nombre || "Copa de España"} · Las Flores`, cuerpo, "../", PIE_COPA);
}

// Aviso en la portada: desde que hay datos hasta dos semanas después de la Copa.
function avisoCopa(copa) {
  if (!copa?.equipos?.length) return "";
  if (copa.hasta && Date.now() > Date.parse(copa.hasta) + 15 * 864e5) return "";
  const fechas = copa.desde && copa.hasta ? `${diaCorto(copa.desde)} – ${diaCorto(copa.hasta)} · ` : "";
  return `<a class="tarjeta aviso-copa" href="copa/index.html"><span class="copa-trofeo">🏆</span><span><b>${esc(copa.nombre || "Copa de España")}</b><small>${esc(fechas)}${copa.equipos.length} equipos · horarios, resultados y cruces</small></span><span class="copa-flecha">›</span></a>`;
}

// ------------------------------------------------------------------ escritura

// Genera la web completa en `destino` (se vacía antes), copiando style.css e iconos desde `raiz`.
function construirWeb(destino, raiz, datos, cfg, opciones = {}) {
  TEMA = opciones.tema ?? cfg.tema ?? "";
  COLORES = cfg.colores || {};
  DIRECCIONES = cfg.direcciones || {};
  COPA_CFG = cfg.copa || {};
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
  // Copa de España: copa/index.html, una página por equipo y su calendario.
  let nCopa = 0;
  if (datos.copa?.equipos?.length) {
    const copa = { ...cfg.copa, ...datos.copa };
    const dirCopa = path.join(destino, "copa");
    fs.mkdirSync(dirCopa, { recursive: true });
    fs.writeFileSync(path.join(dirCopa, "index.html"), paginaCopa(copa));
    for (const eq of copa.equipos) {
      const { html, ics: eqIcs } = paginaEquipoCopa(eq, copa, cfg);
      fs.writeFileSync(path.join(dirCopa, eq.slug + ".html"), html);
      if (eq.partidos?.length) { fs.writeFileSync(path.join(dirCal, eq.slug + ".ics"), ics(eqIcs)); calendarios.add(eq.slug + ".ics"); }
      nCopa++;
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
  return { equipos: equipos.length, calendarios: calendarios.size, copa: nCopa };
}

module.exports = { construirWeb, ics };
