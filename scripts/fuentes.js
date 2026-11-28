// scripts/fuentes.js
// Descarga y organiza los datos del IMD y de favoley.net.
// `http` es un objeto { get(url), post(url, campos) } que devuelve el HTML como texto,
// para poder usar estas funciones tanto en Node como en el navegador.

const L = typeof module !== "undefined" ? require("./lib.js") : window.__lib;

const IMD_PAGINA = "https://imd.sevilla.org/apps/jjddmm_resultados/";
const IMD_URL = IMD_PAGINA + "resultados.php";
const FAV_BASE = "https://favoley.net/publico/seccion.php?seccion=competicion";

const hoyISO = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // aprox. hora de Madrid

const CATEGORIAS = ["BENJAMIN", "ALEVIN", "INFANTIL", "CADETE", "JUVENIL", "JUNIOR", "SENIOR"];
function categoriaDe(texto) {
  const t = L.norm(texto);
  for (const c of CATEGORIAS) if (t.includes(c)) return c;
  return "SENIOR"; // Primera/Segunda División y Sénior
}

function separarPartidos(partidos, nombre, hoy) {
  const N = L.norm(nombre);
  const mios = partidos.filter(p => L.norm(p.local) === N || L.norm(p.visitante) === N)
    .sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
  const jugados = mios.filter(p => p.resultado);
  const proximos = mios.filter(p => !p.resultado && (!p.fecha || p.fecha >= hoy));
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

// `previo`: datos del federado de la ejecución anterior (para reutilizar los grupos descubiertos
// y conservar los equipos de las competiciones que no se lleguen a descargar).
async function recogerFederado(http, cfg, log = console.log, previo = null) {
  const filtro = L.norm(cfg.filtro || "LAS FLORES");
  const diasRedescubrir = cfg.diasRedescubrir ?? 7;
  const cache = previo?.grupos || {};
  // Por competición: los grupos de los enlaces que traen grupo y fase, y además, si hay un enlace
  // a la competición entera, todos los grupos de esa competición en los que aparece el club.
  const porComp = new Map();
  for (const u of cfg.competiciones) {
    const r = leerUrl(u);
    if (!porComp.has(r.id)) porComp.set(r.id, { fijados: [], buscar: false });
    const c = porComp.get(r.id);
    if (r.grupo && r.fase) c.fijados.push({ grupo: r.grupo, fase: r.fase });
    else c.buscar = true;
  }

  const hoy = hoyISO();
  const out = [], grupos = {};
  let incompleto = false;
  for (const [id, { fijados, buscar }] of porComp) {
    try {
      const urlComp = `${FAV_BASE}&id=${id}`;
      let titulo = "";
      const lista = [...fijados];
      if (buscar) {
        // Grupos donde juega el club: de la caché si es reciente; si no, se revisan todos.
        const c = cache[id];
        let encontrados = c && Date.now() - Date.parse(c.fecha) < diasRedescubrir * 864e5 ? c.lista : null;
        if (!encontrados) {
          const portada = await http.get(urlComp);
          titulo = L.favTitulo(portada);
          encontrados = [];
          for (const g of L.favGruposFases(portada)) {
            if (fijados.some(x => x.grupo === g.grupo && x.fase === g.fase)) continue;
            const html = await http.get(`${urlComp}&vista=clasificacion&grupo=${g.grupo}&fase=${g.fase}`);
            const cla = L.favClasificacion(html);
            if (cla && cla.filas.some(f => L.norm(f[1]).includes(filtro))) encontrados.push(g);
          }
          log(`  ${titulo}: grupos con "${cfg.filtro}" revisados (${encontrados.length} además de los fijados)`);
        }
        grupos[id] = { fecha: c && encontrados === c.lista ? c.fecha : new Date().toISOString(), lista: encontrados };
        for (const g of encontrados) if (!lista.some(x => x.grupo === g.grupo && x.fase === g.fase)) lista.push(g);
      }

      const candidatos = [];
      for (const { grupo, fase } of lista) {
        const urlCla = `${urlComp}&vista=clasificacion&grupo=${grupo}&fase=${fase}`;
        const html = await http.get(urlCla);
        titulo = titulo || L.favTitulo(html);
        const cla = L.favClasificacion(html);
        const nuestros = cla ? cla.filas.map(f => f[1]).filter(n => L.norm(n).includes(filtro)) : [];
        if (!nuestros.length) { log(`  aviso: ${titulo} grupo ${grupo}/fase ${fase} sin equipos "${cfg.filtro}"`); continue; }
        candidatos.push({ grupo, fase, cla, nuestros, nombreFase: L.favNombreFase(html, grupo, fase), urlCla });
      }
      // Si un mismo equipo aparece en varias fases de un mismo grupo (fases sucesivas),
      // se queda solo con la más reciente.
      const elegidos = [];
      for (const c of candidatos.sort((a, b) => b.fase - a.fase)) {
        const nuevos = c.nuestros.filter(n => !elegidos.some(e => e.grupo === c.grupo && e.nuestros.includes(n)));
        if (nuevos.length) elegidos.push({ ...c, nuestros: nuevos });
      }

      const deEsta = [];
      for (const c of elegidos) {
        const partidos = await partidosFederado(http, `${urlComp}&vista=calendario&grupo=${c.grupo}&fase=${c.fase}`, hoy);
        for (const nombre of c.nuestros) {
          const p = separarPartidos(partidos, nombre, hoy);
          log(`  ${nombre} · ${titulo} · ${c.nombreFase}: ${c.cla ? c.cla.filas.length : 0} equipos, ${p.proximos.length} próximos`);
          deEsta.push({
            fuente: "federado", nombre, categoria: categoriaDe(titulo), idCompeticion: id,
            competicion: [titulo, c.nombreFase].filter(Boolean).join(" · "),
            slug: `fed_${id}_${c.grupo}_${c.fase}_${L.slug(nombre)}`,
            clasificacion: c.cla, proximos: p.proximos, ultimos: p.ultimos,
            enlace: c.urlCla
          });
        }
      }
      out.push(...deEsta);
    } catch (e) {
      if (e.name !== "Bloqueado") throw e;
      // favoley.net ha activado su verificación: se para aquí y se conservan los datos
      // anteriores de esta competición y de las que faltan.
      if (!incompleto) log(`  ⚠ ${e.message}`);
      incompleto = true;
      if (cache[id] && !grupos[id]) grupos[id] = cache[id];
      out.push(...(previo?.equipos || []).filter(eq => eq.idCompeticion === id || eq.slug.startsWith(`fed_${id}_`)));
    }
  }
  log(`Federado: ${out.length} equipos${incompleto ? " (algunos con datos anteriores)" : ""}`);
  return { equipos: out, grupos, incompleto };
}

// Partidos de la jornada anterior, la actual y la siguiente (2 peticiones más, como mucho).
async function partidosFederado(http, urlCal, hoy) {
  const html = await http.get(urlCal);
  const jornadas = L.favJornadas(html);
  let actual = jornadas.findIndex(j => j.actual);
  if (actual < 0) {
    // Sin jornada marcada: la primera que aún no ha terminado (o la última).
    const fin = j => { const m = j.texto.match(/(\d{2})-(\d{2})-(\d{4})\s*$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };
    actual = jornadas.findIndex(j => fin(j) >= hoy);
    if (actual < 0) actual = jornadas.length - 1;
  }
  const partidos = [];
  if (!jornadas.length) return L.favPartidos(html);
  for (let i = Math.max(0, actual - 1); i <= Math.min(jornadas.length - 1, actual + 1); i++) {
    const h = jornadas[i].actual ? html : await http.get(`${urlCal}&jornada=${jornadas[i].n}`);
    partidos.push(...L.favPartidos(h));
  }
  return partidos;
}

const fuentes = { recogerImd, recogerFederado, categoriaDe };
if (typeof module !== "undefined") module.exports = fuentes;
else window.__fuentes = fuentes;
