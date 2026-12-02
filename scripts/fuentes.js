// scripts/fuentes.js
// Descarga y organiza los datos del IMD y de favoley.net.
// `http` es un objeto { get(url), post(url, campos) } que devuelve el HTML como texto,
// para poder usar estas funciones tanto en Node como en el navegador.

const L = typeof module !== "undefined" ? require("./lib.js") : window.__lib;

const IMD_PAGINA = "https://imd.sevilla.org/apps/jjddmm_resultados/";
const IMD_URL = IMD_PAGINA + "resultados.php";
const FAV_BASE = "https://favoley.net/publico/seccion.php?seccion=competicion";
const FAV_IMPRIMIR = "https://favoley.net/publico/competicion_imprimir.php";

const hoyISO = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // aprox. hora de Madrid

const CATEGORIAS = ["BENJAMIN", "ALEVIN", "INFANTIL", "CADETE", "JUVENIL", "JUNIOR", "SENIOR"];
function categoriaDe(texto) {
  const t = L.norm(texto);
  for (const c of CATEGORIAS) if (t.includes(c)) return c;
  return "SENIOR"; // Primera/Segunda División y Sénior
}

const diaDe = p => (p.fecha || p.finde?.desde || "9999") + (p.hora || "");

function separarPartidos(partidos, nombre, hoy) {
  const N = L.norm(nombre);
  const mios = partidos.filter(p => L.norm(p.local) === N || L.norm(p.visitante) === N)
    // Por fecha (o, si no la tiene aún, por el fin de semana de su jornada).
    .sort((a, b) => diaDe(a).localeCompare(diaDe(b)) || (a.jornada ?? 0) - (b.jornada ?? 0));
  const jugados = mios.filter(p => p.resultado);
  const proximos = mios.filter(p => !p.resultado && (p.fecha || p.finde?.hasta || "9999") >= hoy);
  return { todos: mios, ultimos: jugados.slice(-2).reverse(), proximos: proximos.slice(0, 3) };
}

// ------------------------------------------------------------------ IMD

async function recogerImd(http, cfg, log = console.log) {
  const base = { opc: 2, provisional: 1, com: "", dis: "", busqueda: "", idequipo: "", jor: "" };
  // Como un navegador: primero la página (da la cookie de sesión) y luego las consultas.
  const pagina = await http.get(IMD_PAGINA);
  let com = cfg.competicion || L.imdCompeticiones(pagina)[0];
  if (!com) com = L.imdCompeticiones(await http.post(IMD_URL, base))[0];
  if (!com) throw new Error("no encuentro la lista de temporadas del IMD");
  log(`IMD: competición ${com}`);

  const lista = L.imdEquipos(await http.post(IMD_URL, { ...base, com, busqueda: cfg.busqueda }));
  const pref = L.norm(cfg.prefijo || cfg.busqueda);
  const equipos = lista.filter(e => L.norm(e.nombre).startsWith(pref) && /VOLEI/i.test(e.deporte));
  log(`IMD: ${equipos.length} equipos (${lista.length} resultados de la búsqueda)`);

  // Equipos del club con otro nombre (config.json → imd.equiposExtra), p. ej. "LAS FLORES DE PÍO XII".
  for (const extra of cfg.equiposExtra || []) {
    const N = L.norm(extra);
    // Se busca por el nombre completo y, si no aparece, por su palabra más larga.
    const palabra = N.split(" ").sort((a, b) => b.length - a.length)[0];
    let encontrados = [];
    for (const q of [extra, palabra]) {
      const r = L.imdEquipos(await http.post(IMD_URL, { ...base, com, busqueda: q }));
      encontrados = r.filter(e => L.norm(e.nombre) === N && /VOLEI/i.test(e.deporte));
      if (encontrados.length) break;
    }
    if (!encontrados.length) log(`  aviso: no encuentro el equipo extra "${extra}" en el IMD`);
    for (const e of encontrados) if (!equipos.some(x => x.id === e.id)) equipos.push(e);
  }
  if (!equipos.length) throw new Error(`la búsqueda "${cfg.busqueda}" no devuelve equipos de voleibol`);

  const hoy = hoyISO();
  const out = [];
  for (const e of equipos) {
    const cal = L.imdPartidos(await http.post(IMD_URL, { ...base, com, idequipo: e.id, jor: "Todas" }));
    const cla = L.imdClasificacion(await http.post(IMD_URL, { ...base, opc: 3, com, idequipo: e.id }));
    const p = separarPartidos(cal, e.nombre, hoy);
    log(`  ${e.nombre} (${e.categoria}): ${p.todos.length} partidos, clasificación ${cla ? cla.filas.length + " equipos" : "no disponible"}`);
    out.push({
      fuente: "imd", id: e.id, nombre: e.nombre, categoria: categoriaDe(e.categoria),
      competicion: `${e.categoria} · Grupo ${e.grupo}`, distrito: e.distrito,
      slug: `imd_${L.slug(e.categoria)}_${L.slug(e.nombre)}`,
      clasificacion: cla, partidos: p.todos, proximos: p.proximos, ultimos: p.ultimos,
      enlace: "https://imd.sevilla.org/apps/jjddmm_resultados/"
    });
  }
  return { competicion: com, equipos: out };
}

// ------------------------------------------------------------------ Federado (favoley.net)

function leerUrl(u) {
  const q = new URL(u).searchParams;
  return { id: +q.get("id"), grupo: q.get("grupo") ? +q.get("grupo") : null, fase: q.get("fase") ? +q.get("fase") : null };
}

// Federado con la página de impresión de favoley.net (modo=todo): una sola petición por competición
// trae las clasificaciones y los calendarios completos de todos sus grupos.
// `previo`: datos de la ejecución anterior, para conservar las competiciones que no se lleguen a
// descargar si favoley.net activa su verificación anti-consultas.
async function recogerFederado(http, cfg, log = console.log, previo = null) {
  const filtro = L.norm(cfg.filtro || "LAS FLORES");
  const ids = [...new Set(cfg.competiciones.map(u => leerUrl(u).id))];
  const hoy = hoyISO();
  const out = [];
  let incompleto = false;
  const gruposIds = { ...(previo?.gruposIds || {}) };

  for (const id of ids) {
    try {
      // modo=todo: clasificaciones y calendarios de todos los grupos en una sola página.
      const html = await http.get(`${FAV_IMPRIMIR}?id_competicion=${id}&modo=todo`);
      const titulo = L.favImpTitulo(html);
      // Si la página no tiene la estructura esperada (otra página, error, comprobación anti-robots…),
      // no es que no haya equipos: se conservan los datos anteriores de esta competición.
      if (!L.favImpClasificaciones(html).length) {
        const e = new Error(`la página de la competición ${id} no tiene clasificaciones ("${titulo || "sin título"}")`);
        e.name = "Bloqueado";
        throw e;
      }
      const secciones = L.favImpClasificaciones(html)
        .map(c => ({ ...c, nuestros: c.clasificacion.filas.map(f => f[1]).filter(n => L.norm(n).includes(filtro)) }))
        .filter(c => c.nuestros.length);
      if (!secciones.length) { log(`  aviso: ${titulo || "competición " + id}: ningún equipo "${cfg.filtro}"`); continue; }

      const calendarios = new Map(L.favImpCalendarios(html).filter(c => c.partidos.length).map(c => [c.clave, c.partidos]));
      const mapa = await mapaGrupos(http, id, gruposIds);

      // Cada equipo, en su sección; si aparece en varias (fases sucesivas), en la que tiene
      // el partido más reciente.
      const elegidas = new Map(); // nombre → {seccion, partidos}
      for (const sec of secciones) {
        const partidos = calendarios.get(sec.clave) || [];
        for (const nombre of sec.nuestros) {
          const ultima = partidos.filter(p => L.norm(p.local) === L.norm(nombre) || L.norm(p.visitante) === L.norm(nombre))
            .map(p => p.fecha).filter(Boolean).sort().pop() || "";
          const actual = elegidas.get(nombre + "|" + sec.grupo);
          if (!actual || ultima > actual.ultima) elegidas.set(nombre + "|" + sec.grupo, { nombre, sec, partidos, ultima });
        }
      }

      for (const { nombre, sec, partidos } of elegidas.values()) {
        const p = separarPartidos(partidos, nombre, hoy);
        p.todos.forEach(x => { x._comp = id; x._clave = sec.clave; });
        const g = mapa[sec.clave] || mapa["*"];
        const vista = v => g ? `${FAV_BASE}&id=${id}&vista=${v}&grupo=${g.grupo}&fase=${g.fase}` : `${FAV_IMPRIMIR}?id_competicion=${id}&modo=${v}`;
        const etiqueta = [sec.grupo, sec.fase].filter(Boolean).join(" · ");
        log(`  ${nombre} · ${titulo} · ${etiqueta}: ${sec.clasificacion.filas.length} equipos, ${p.proximos.length} próximos`);
        out.push({
          fuente: "federado", nombre, categoria: categoriaDe(titulo), idCompeticion: id,
          competicion: [titulo, etiqueta].filter(Boolean).join(" · "),
          slug: `fed_${id}_${L.slug(etiqueta)}_${L.slug(nombre)}`,
          clasificacion: sec.clasificacion, partidos: p.todos, proximos: p.proximos, ultimos: p.ultimos,
          enlace: vista("clasificacion"), enlaceCalendario: vista("calendario")
        });
      }
    } catch (e) {
      if (e.name !== "Bloqueado") throw e;
      if (!incompleto) log(`  ⚠ ${e.message}`);
      incompleto = true;
      out.push(...(previo?.equipos || []).filter(eq => eq.idCompeticion === id || eq.slug.startsWith(`fed_${id}_`)));
    }
  }
  let pabellones = previo?.pabellones || {};
  // Jornadas consultadas para pabellones (solo las de los últimos días).
  const consultadas = Object.fromEntries(Object.entries(previo?.consultadas || {}).filter(([, f]) => Date.now() - Date.parse(f) < 7 * 864e5));
  if (!incompleto) {
    try {
      pabellones = await completarPabellones(http, out, pabellones, gruposIds, cfg, log, consultadas);
    } catch (e) {
      if (e.name !== "Bloqueado") throw e;
      log(`  ⚠ pabellones: ${e.message} (se completarán en la próxima ejecución)`);
    }
  }
  // Pabellones ya conocidos (también para los equipos que conservan datos anteriores).
  for (const eq of out) for (const x of [...(eq.partidos || []), ...(eq.proximos || []), ...(eq.ultimos || [])]) {
    if (x._comp !== undefined) { const k = clavePartido(x); if (pabellones[k]) x.lugar = pabellones[k]; }
    delete x._comp; delete x._clave;
  }
  // Red de seguridad: nunca dejar el federado vacío si antes había equipos.
  if (!out.length && previo?.equipos?.length) {
    log("  ⚠ no se ha obtenido ningún equipo: se conservan los datos anteriores");
    return { equipos: previo.equipos, incompleto: true, pabellones: previo.pabellones || {}, gruposIds: previo.gruposIds || {}, consultadas: previo.consultadas || {} };
  }
  log(`Federado: ${out.length} equipos${incompleto ? " (algunos con datos anteriores)" : ""}`);
  return { equipos: out, incompleto, pabellones, gruposIds, consultadas };
}

// Las páginas de impresión solo dan la localidad. El pabellón está en la vista normal del calendario,
// que va por jornada y grupo (y necesita los números de grupo y fase, que se sacan de la portada de
// la competición). Solo se consulta para los próximos partidos con fecha en los próximos días, y cada
// pabellón se recuerda: solo se vuelve a pedir si cambian la fecha o la hora del partido.
function clavePartido(x) {
  return [x._comp ?? "", L.norm(x.local), L.norm(x.visitante), x.jornada, x.fecha, x.hora].join("|");
}

async function completarPabellones(http, equipos, pabellones, gruposIds, cfg, log, consultadas = {}) {
  const hoy = hoyISO();
  // Todos los partidos con fecha (jugados y por jugar) cuyo pabellón aún no se conoce.
  const vistos = new Set(), pendientes = [];
  for (const eq of equipos) for (const x of eq.partidos || eq.proximos || []) {
    if (!x._comp || !x.fecha) continue;
    const k = clavePartido(x);
    if (pabellones[k] || vistos.has(k)) continue;
    vistos.add(k); pendientes.push(x);
  }
  // Olvidar pabellones de partidos de hace más de un año (que no crezca sin fin).
  const corte = new Date(Date.parse(hoy) - 365 * 864e5).toISOString().slice(0, 10);
  const vigentes = {};
  for (const [k, v] of Object.entries(pabellones)) if ((k.split("|")[4] || "") >= corte) vigentes[k] = v;
  pabellones = vigentes;

  // Prioridad: los partidos más cercanos a hoy (jugados o por jugar) antes; a igual distancia, el futuro.
  const dist = x => Math.abs(Date.parse(x.fecha) - Date.parse(hoy)) + (x.fecha < hoy ? 1 : 0);
  pendientes.sort((a, b) => dist(a) - dist(b));

  // Una petición por grupo y jornada: trae todos los partidos de esa jornada con su pabellón.
  // Como mucho `maxConsultasPabellon` por ejecución; el resto, en las siguientes.
  const max = cfg.maxConsultasPabellon ?? 12;
  const peticiones = new Map();
  for (const x of pendientes) {
    const mapa = gruposIds[x._comp]?.mapa || {};
    const g = mapa[x._clave] || mapa["*"];
    if (!g) continue;
    const url = `${FAV_BASE}&id=${x._comp}&vista=calendario&grupo=${g.grupo}&fase=${g.fase}&jornada=${x.jornada}`;
    // Si esa jornada ya se consultó hace poco sin encontrar el partido, no insistir cada vez.
    if (consultadas[url] && Date.now() - Date.parse(consultadas[url]) < 3 * 864e5 && x.fecha < hoy) continue;
    if (!peticiones.has(url)) peticiones.set(url, x._comp);
    if (peticiones.size >= max) break;
  }
  let nuevos = 0;
  for (const [url, comp] of peticiones) {
    for (const m of L.favPartidos(await http.get(url))) {
      if (!m.lugar) continue;
      const k = clavePartido({ ...m, _comp: comp });
      if (!pabellones[k]) nuevos++;
      pabellones[k] = m.lugar;
    }
    consultadas[url] = new Date().toISOString();
  }
  const faltan = pendientes.filter(x => !pabellones[clavePartido(x)]).length;
  if (peticiones.size || faltan) log(`  pabellones: ${peticiones.size} consultas, ${nuevos} nuevos, faltan ${faltan}`);
  return pabellones;
}

// Números de grupo y fase de cada sección de una competición (de su portada; se renueva cada semana).
// Hacen falta para enlazar al calendario oficial y para buscar pabellones.
async function mapaGrupos(http, id, gruposIds) {
  const c = gruposIds[id];
  if (c && Date.now() - Date.parse(c.fecha) < 7 * 864e5) return c.mapa;
  const portada = await http.get(`${FAV_BASE}&id=${id}`);
  const mapa = {};
  const pares = L.favGruposFases(portada);
  for (const g of pares) mapa[L.norm(L.favNombreFase(portada, g.grupo, g.fase))] = g;
  if (pares.length === 1) mapa["*"] = pares[0];
  gruposIds[id] = { fecha: new Date().toISOString(), mapa };
  return mapa;
}

const fuentes = { recogerImd, recogerFederado, categoriaDe };
if (typeof module !== "undefined") module.exports = fuentes;
else window.__fuentes = fuentes;
