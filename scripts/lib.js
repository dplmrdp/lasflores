// scripts/lib.js
// Funciones puras de lectura de HTML (IMD y favoley.net). No usan Node ni dependencias,
// así que también se pueden probar pegándolas en la consola del navegador.

const ENT = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ntilde: "ñ", Ntilde: "Ñ",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É",
  Iacute: "Í", Oacute: "Ó", Uacute: "Ú", uuml: "ü", Uuml: "Ü", ordm: "º", ordf: "ª", middot: "·" };

function decode(s) {
  return String(s || "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => (n in ENT ? ENT[n] : m));
}

function text(html) {
  return decode(String(html || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

// Devuelve las filas de un fragmento HTML como arrays de textos de celda.
function rows(html) {
  const out = [];
  for (const tr of String(html).split(/<tr[\s>]/i).slice(1)) {
    const body = tr.split(/<\/tr>/i)[0];
    const cells = body.split(/<t[dh](?=[\s>])/i).slice(1).map(c => text(c.replace(/^[^>]*>/, "").split(/<\/t[dh]>/i)[0]));
    out.push(cells);
  }
  return out;
}

const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

function slug(s) {
  return norm(s).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

// ------------------------------------------------------------------ IMD

// Opciones de competición (temporadas) que ofrece la página.
function imdCompeticiones(html) {
  return [...String(html).matchAll(/<option[^>]*value=(?:'([^']+)'|"([^"]+)")/gi)].map(m => decode(m[1] || m[2]))
    .filter(v => /JUEGOS DEPORTIVOS/i.test(v));
}

// Resultado de una búsqueda: equipos con su id.
function imdEquipos(html) {
  const out = [];
  for (const tr of String(html).split(/<tr[\s>]/i).slice(1)) {
    const body = tr.split(/<\/tr>/i)[0];
    const m = body.match(/datosequipo\('([^']+)'\)/i);
    if (!m) continue;
    const c = rows("<tr>" + body + "</tr>")[0];
    if (c.length < 5) continue;
    out.push({ id: m[1], nombre: c[0], deporte: c[1], categoria: c[2], distrito: c[3], grupo: c[4] });
  }
  return out;
}

// Calendario de un equipo (jor = 'Todas'): todos los partidos del grupo, por jornada.
function imdPartidos(html) {
  const out = [];
  let jornada = null;
  for (const c of rows(html)) {
    const jt = c.join(" ").match(/^Jornada N\S*\s*(\d+)/i);
    if (c.length <= 2 && jt) { jornada = +jt[1]; continue; }
    if (c.length < 6) continue;
    const f = (c[0] || "").match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (!f) continue;
    const h = (c[1] || "").match(/(\d{1,2}):(\d{2})/);
    const clean = v => (v && v !== "-" ? v : "");
    out.push({
      jornada,
      fecha: `${f[3]}-${f[2]}-${f[1]}`,
      hora: h ? `${h[1].padStart(2, "0")}:${h[2]}` : "",
      local: c[2], visitante: c[3],
      resultado: /^0\s*-\s*0$/.test(c[4] || "") ? "" : clean(c[4]), lugar: clean(c[5]), // "0-0" = sin jugar
      obs: [clean(c[6]), clean(c[7])].filter(Boolean).join(" · ")
    });
  }
  return out;
}

// Clasificación (opc=3). Cabecera: Equipo, PJ, PG, ... Puntos. Filas: "1 - NOMBRE", 4, 4, ...
function imdClasificacion(html) {
  const rs = rows(html);
  const hi = rs.findIndex(r => r.length >= 4 && /^Equipo$/i.test(r[0] || "") && r.some(x => /^PJ$/i.test(x)));
  if (hi < 0) return null;
  const cab = ["Pos.", ...rs[hi]];
  const filas = [];
  for (let i = hi + 1; i < rs.length; i++) {
    const r = rs[i];
    const m = (r[0] || "").match(/^(\d+)\s*-\s*(.+)$/);
    if (r.length !== cab.length - 1 || !m) { if (filas.length) break; else continue; }
    filas.push([m[1], m[2], ...r.slice(1)]);
  }
  return { cabecera: cab, filas };
}

// ------------------------------------------------------------------ favoley.net

function favTitulo(html) {
  const m = String(html).match(/<title>([^<]*)<\/title>/i);
  return m ? text(m[1]).replace(/^Federaci[oó]n Andaluza de Voleibol\s*-\s*/i, "") : "";
}

// Todos los pares grupo/fase con clasificación que enlaza la página de una competición.
function favGruposFases(html) {
  const set = new Set();
  for (const m of String(html).matchAll(/vista=clasificacion&(?:amp;)?grupo=(\d+)&(?:amp;)?fase=(\d+)/g)) set.add(m[1] + "/" + m[2]);
  return [...set].map(s => { const [grupo, fase] = s.split("/"); return { grupo: +grupo, fase: +fase }; });
}

// Nombre del grupo/fase activo (p. ej. "LIGA ORO · LIGA REGULAR GRUPO C").
function favNombreFase(html, grupo, fase) {
  const h = String(html);
  // Cada grupo es un botón <strong>GRUPO</strong><small>FASE</small> seguido del desplegable de sus fases.
  const re = /<strong>([^<]*)<\/strong>\s*<small>([^<]*)<\/small>[\s\S]*?portal-comp-fases-dropdown([\s\S]*?)<\/div>/g;
  for (const m of h.matchAll(re)) {
    if (new RegExp(`grupo=${grupo}&(?:amp;)?fase=${fase}\\b`).test(m[3])) {
      const fases = [...m[3].matchAll(/fase=(\d+)"[^>]*>([\s\S]*?)<\/a>/g)];
      const f = fases.find(x => +x[1] === fase);
      const nombreFase = f ? text(f[2]).replace(/^leaderboard\s*/i, "") : text(m[2]);
      return [text(m[1]), nombreFase].filter(Boolean).join(" · ");
    }
  }
  return "";
}

function favClasificacion(html) {
  const t = String(html).match(/<table[^>]*portal-clasificacion-tabla[\s\S]*?<\/table>/i);
  if (!t) return null;
  const rs = rows(t[0]);
  return { cabecera: rs[0], filas: rs.slice(1).filter(r => r.length > 2) };
}

// Jornadas del desplegable: [{n, texto, actual}]
function favJornadas(html) {
  const sel = String(html).match(/<select[^>]*portalJornadaSelect[\s\S]*?<\/select>/i);
  if (!sel) return [];
  return [...sel[0].matchAll(/<option[^>]*value="[^"]*jornada=(\d+)"([^>]*)>([^<]*)/g)]
    .map(m => ({ n: +m[1], actual: /selected/i.test(m[2]), texto: text(m[3]) }));
}

function favPartidos(html) {
  const out = [];
  for (const m of String(html).matchAll(/<button[^>]*js-portal-match-open[^>]*>([\s\S]*?)<\/button>/g)) {
    const b = m[1];
    const jor = (b.match(/<strong>\s*Jornada\s*(\d+)/i) || [])[1];
    const estado = text((b.match(/<em[^>]*>([\s\S]*?)<\/em>/) || [])[1]);
    const prog = b.match(/portal-comp-partido-programacion">([\s\S]*?)<\/span>\s*<span class="portal-comp-partido-equipo/);
    let fecha = "", hora = "", lugar = "";
    if (prog) {
      const f = prog[1].match(/(\d{2})-(\d{2})-(\d{4})(?:\s*·\s*(\d{1,2}):(\d{2}))?/);
      if (f) { fecha = `${f[3]}-${f[2]}-${f[1]}`; hora = f[4] ? `${f[4].padStart(2, "0")}:${f[5]}` : ""; }
      lugar = text((prog[1].match(/<small>([\s\S]*?)<\/small>/) || [])[1]);
    }
    const eq = [...b.matchAll(/portal-comp-partido-equipo">[\s\S]*?<b>([\s\S]*?)<\/b>\s*<strong>([\s\S]*?)<\/strong>/g)]
      .map(x => ({ nombre: text(x[1]), sets: text(x[2]).replace(/^[–-]$/, "") }));
    if (eq.length < 2) continue;
    out.push({
      jornada: jor ? +jor : null, estado, fecha, hora, lugar,
      local: eq[0].nombre, visitante: eq[1].nombre,
      resultado: eq[0].sets !== "" && eq[1].sets !== "" ? `${eq[0].sets}-${eq[1].sets}` : ""
    });
  }
  return out;
}

const lib = { decode, text, rows, norm, slug, imdCompeticiones, imdEquipos, imdPartidos, imdClasificacion,
  favTitulo, favGruposFases, favNombreFase, favClasificacion, favJornadas, favPartidos };
if (typeof module !== "undefined") module.exports = lib;
