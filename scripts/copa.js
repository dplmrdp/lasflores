// scripts/copa.js
// Copa de España de menores (RFEVB): descarga los partidos de los equipos del club desde la API
// pública que usa la web esvoley.es (intranet.esvoley.es/api) y los organiza para la web.
// Es independiente del IMD y del federado: datos en data/copa.json y página en copa/index.html.

const { norm, slug } = require("./lib.js");

const API = "https://intranet.esvoley.es/api";
const dormir = ms => new Promise(r => setTimeout(r, ms));

async function pedirJson(url) {
  let error;
  for (let intento = 1; intento <= 3; intento++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
      const j = await r.json();
      if (j?.Error?.HasError) throw new Error(`${j.Error.Message || "error de la API"} en ${url}`);
      return j.content;
    } catch (e) { error = e; await dormir(3000 * intento); }
  }
  throw error;
}

// "9:00" → "09:00"; "27/12/2026" → "2026-12-27".
const hora = h => (h || "").replace(/^(\d):/, "0$1:");
const fechaIso = f => { const m = (f || "").match(/(\d+)\/(\d+)\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : ""; };

// "Las Flores Torre del Oro Infantil Femenino" → "Las Flores Torre del Oro" (quita la categoría,
// esté al final o en medio: "Metrikamedia EECCVB Juvenil Femenino A" → "Metrikamedia EECCVB A").
function limpiar(nombre, categoria) {
  let n = String(nombre || "").normalize("NFC").replace(/\s+/g, " ").trim();
  const c = norm(categoria);
  if (!c) return n;
  const i = (" " + norm(n) + " ").indexOf(" " + c + " ");
  if (i >= 0 && norm(n) !== c) n = (n.slice(0, i) + n.slice(i + c.length)).replace(/\s+/g, " ").trim();
  return n;
}

// Cruce aún sin equipo: "FASE DE GRUPOS - GRUPO GRUPO C - 1" → { fase, grupo: "C", pos: 1 }.
function hueco(nombre) {
  const m = String(nombre || "").match(/^(.*?)\s+-\s+GRUPO\s+(.*?)\s+-\s+(\d+)\s*$/i);
  if (!m) return null;
  return { fase: m[1].trim(), grupo: m[2].replace(/^GRUPO\s+/i, "").trim(), pos: +m[3] };
}
const textoHueco = h => `${h.pos}º ${/^\d+$/.test(h.grupo) || h.grupo.length <= 2 ? "grupo " + h.grupo : h.grupo.toLowerCase()}${/GRUPO/i.test(h.fase) ? "" : " (" + h.fase.toLowerCase() + ")"}`;
const nombreRival = (n, cat) => { const h = hueco(n); return h ? textoHueco(h) : limpiar(n, cat); };

function partido(p, fase, grupo, cat) {
  const sets = [];
  for (let i = 1; i <= 5; i++) {
    const a = p[`set${i}Local`], b = p[`set${i}Visitante`];
    if (a || b) sets.push(`${a}-${b}`);
  }
  return {
    id: p.id, fase, grupo: (grupo || "").trim(),
    fecha: fechaIso(p.fecha), hora: hora(p.hora), lugar: (p.pabellon || "").trim(), pista: p.pista || "",
    localId: p.equipoLocalId, visitanteId: p.equipoVisitanteId,
    local: nombreRival(p.equipoLocal, cat), visitante: nombreRival(p.equipoVisitante, cat),
    resultado: p.estaFinalizado ? `${p.resultadoLocal}-${p.resultadoVisitante}` : "",
    sets: p.estaFinalizado ? sets.join(", ") : "",
    aplazado: !!p.estaAplazado
  };
}

const esNuestro = (nombre, filtro) => norm(nombre).includes(norm(filtro));

// Organiza una división (respuesta de getFasesGruposPartidos) para los equipos del club.
function equiposDivision(div, info, cfg) {
  const cat = info.categoria;
  const fases = div?.fases || [];
  // Equipos del club: los que aparecen en alguna clasificación o partido con nombre (no en huecos).
  const ids = new Map();
  for (const f of fases) for (const g of f.grupos || []) {
    for (const c of g.Clasificacion || []) if (esNuestro(c.nombre, cfg.filtro)) ids.set(c.equipoTemporadaId, c.nombre);
    for (const p of g.partidos || []) {
      if (p.equipoLocalId && esNuestro(p.equipoLocal, cfg.filtro)) ids.set(p.equipoLocalId, p.equipoLocal);
      if (p.equipoVisitanteId && esNuestro(p.equipoVisitante, cfg.filtro)) ids.set(p.equipoVisitanteId, p.equipoVisitante);
    }
  }
  const out = [];
  for (const [id, nombreApi] of ids) {
    const nombre = limpiar(nombreApi, cat);
    const partidos = [], grupos = [];
    for (const f of fases) for (const g of f.grupos || []) {
      const fila = (g.Clasificacion || []).find(c => c.equipoTemporadaId === id);
      const mios = (g.partidos || []).filter(p => p.equipoLocalId === id || p.equipoVisitanteId === id);
      for (const p of mios) partidos.push(partido(p, f.nombre, g.nombre, cat));
      if (fila || mios.length) {
        grupos.push({
          fase: f.nombre, grupo: g.nombre.trim(),
          clasificacion: (g.Clasificacion || []).sort((a, b) => a.Posicion - b.Posicion).map(c => ({
            pos: c.Posicion, nombre: nombreRival(c.nombre, cat), nuestro: c.equipoTemporadaId === id,
            pts: c.Puntos, pj: c.PartidosJugados, pg: (c.PartidosGanados3 || 0) + (c.PartidosGanados2 || 0),
            pp: (c.PartidosPerdidos1 || 0) + (c.PartidosPerdidos0 || 0), sf: c.SetsAFavor, sc: c.SetsEnContra
          }))
        });
      }
    }
    // Siguiente fase según el puesto en su último grupo: partidos con huecos que apuntan a ese grupo.
    const ultimo = grupos[grupos.length - 1];
    const posibles = [];
    if (ultimo) {
      const G = norm(ultimo.grupo.replace(/^GRUPO\s+/i, "")), F = norm(ultimo.fase);
      for (const f of fases) for (const g of f.grupos || []) for (const p of g.partidos || []) {
        for (const lado of ["equipoLocal", "equipoVisitante"]) {
          const h = hueco(p[lado]);
          if (!h || norm(h.fase) !== F || norm(h.grupo) !== G) continue;
          let bloque = posibles.find(b => b.pos === h.pos);
          if (!bloque) posibles.push(bloque = { pos: h.pos, fase: f.nombre, grupo: g.nombre.trim(), partidos: [] });
          const pa = partido(p, f.nombre, g.nombre, cat);
          bloque.partidos.push({ ...pa, nosotros: lado === "equipoLocal" ? "local" : "visitante" });
        }
      }
      posibles.sort((a, b) => a.pos - b.pos);
      for (const b of posibles) b.partidos.sort((x, y) => (x.fecha + x.hora).localeCompare(y.fecha + y.hora));
    }
    partidos.sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
    const final = (div.clasificacionesFinales || []).find(c => (c.equipoTemporadaId ?? c.id) === id);
    out.push({
      fuente: "copa", id, slug: "copa_" + slug(`${nombre} ${cat}`), nombre,
      categoria: info.categoria, division: info.division, divisionId: info.divisionId, sede: info.sede,
      competicion: `${info.edicion} ${info.sede} · ${info.categoria} · División ${info.division}`,
      enlace: info.enlace, grupos, partidos, posibles,
      puestoFinal: final ? (final.Posicion ?? final.posicion ?? null) : null
    });
  }
  return out;
}

async function recogerCopa(cfg, log = console.log) {
  const equipos = [], sedes = [];
  let divisiones = 0;
  for (const s of cfg.sedes) {
    const ag = await pedirJson(`${API}/agrupacionesweb/getAgrupacion?agrupacionId=${s.agrupacion}`);
    const sede = { nombre: s.nombre, ciudad: s.ciudad || s.nombre, web: s.web, titulo: ag?.nombre || "" };
    sedes.push(sede);
    for (const c of ag?.competiciones || []) for (const d of c.divisiones || []) {
      const div = await pedirJson(`${API}/encuentros/getFasesGruposPartidos?competicionFinal_Id=${d.competicionFinalId}`);
      divisiones++;
      equipos.push(...equiposDivision(div, {
        edicion: cfg.nombre, sede: s.nombre, categoria: c.nombre, division: d.nombre, divisionId: d.competicionFinalId,
        enlace: `${s.web}/resultados?division=${d.competicionFinalId}`
      }, cfg));
      await dormir((cfg.pausaSegundos ?? 1) * 1000);
    }
  }
  for (const e of equipos) log(`  ${e.sede} · ${e.categoria} ${e.division} · ${e.nombre}: ${e.partidos.length} partidos`);
  log(`Copa: ${equipos.length} equipos en ${divisiones} divisiones`);
  return { sedes, equipos };
}

module.exports = { recogerCopa, equiposDivision, hueco, limpiar };
