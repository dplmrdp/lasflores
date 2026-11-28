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

function separarPartidos(partidos, nombre, hoy) {
  const N = L.norm(nombre);
  const mios = partidos.filter(p => L.norm(p.local) === N || L.norm(p.visitante) === N)
    // Por fecha; los partidos aún sin fecha van detrás, por orden de jornada.
    .sort((a, b) => ((a.fecha || "9999") + a.hora).localeCompare((b.fecha || "9999") + b.hora) || (a.jornada ?? 0) - (b.jornada ?? 0));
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

// Federado con las páginas de impresión de favoley.net: por cada competición, una petición trae
// las clasificaciones de todos sus grupos y otra el calendario completo (2 peticiones por competición).
// `previo`: datos de la ejecución anterior, para conservar las competiciones que no se lleguen a
// descargar si favoley.net activa su verificación anti-consultas.
async function recogerFederado(http, cfg, log = console.log, previo = null) {
  const filtro = L.norm(cfg.filtro || "LAS FLORES");
  const ids = [...new Set(cfg.competiciones.map(u => leerUrl(u).id))];
  const hoy = hoyISO();
  const out = [];
  let incompleto = false;

  for (const id of ids) {
    try {
      const imp = modo => `${FAV_IMPRIMIR}?id_competicion=${id}&modo=${modo}`;
      const htmlCla = await http.get(imp("clasificacion"));
      const titulo = L.favImpTitulo(htmlCla);
      const secciones = L.favImpClasificaciones(htmlCla)
        .map(c => ({ ...c, nuestros: c.clasificacion.filas.map(f => f[1]).filter(n => L.norm(n).includes(filtro)) }))
        .filter(c => c.nuestros.length);
      if (!secciones.length) { log(`  aviso: ${titulo || "competición " + id}: ningún equipo "${cfg.filtro}"`); continue; }

      const calendarios = new Map(L.favImpCalendarios(await http.get(imp("calendario"))).map(c => [c.clave, c.partidos]));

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
        const etiqueta = [sec.grupo, sec.fase].filter(Boolean).join(" · ");
        log(`  ${nombre} · ${titulo} · ${etiqueta}: ${sec.clasificacion.filas.length} equipos, ${p.proximos.length} próximos`);
        out.push({
          fuente: "federado", nombre, categoria: categoriaDe(titulo), idCompeticion: id,
          competicion: [titulo, etiqueta].filter(Boolean).join(" · "),
          slug: `fed_${id}_${L.slug(etiqueta)}_${L.slug(nombre)}`,
          clasificacion: sec.clasificacion, proximos: p.proximos, ultimos: p.ultimos,
          enlace: `${FAV_BASE}&id=${id}`
        });
      }
    } catch (e) {
      if (e.name !== "Bloqueado") throw e;
      if (!incompleto) log(`  ⚠ ${e.message}`);
      incompleto = true;
      out.push(...(previo?.equipos || []).filter(eq => eq.idCompeticion === id || eq.slug.startsWith(`fed_${id}_`)));
    }
  }
  log(`Federado: ${out.length} equipos${incompleto ? " (algunos con datos anteriores)" : ""}`);
  return { equipos: out, incompleto };
}

const fuentes = { recogerImd, recogerFederado, categoriaDe };
if (typeof module !== "undefined") module.exports = fuentes;
else window.__fuentes = fuentes;
