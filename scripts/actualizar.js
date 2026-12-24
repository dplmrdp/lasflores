// scripts/actualizar.js  (Node 18 o superior, sin dependencias)
//   node scripts/actualizar.js --imd        → descarga el IMD y guarda data/imd.json        (en el PC)
//   node scripts/actualizar.js --federado   → descarga el federado y guarda data/federado.json (en GitHub)
//   node scripts/actualizar.js --copa       → descarga la Copa de España y guarda data/copa.json (en GitHub;
//                                  solo en las fechas de config.json → copa, salvo con --forzar)
//   node scripts/actualizar.js --web [dir]  → genera la web en `dir` (por defecto, _site) con los datos guardados
//                                  (añadir --tema v2 para usar otro diseño; por defecto, el de config.json)
// Se pueden combinar. Si una descarga falla, se conservan los datos anteriores de esa fuente.

const fs = require("fs");
const path = require("path");
const { recogerImd, recogerFederado } = require("./fuentes.js");
const { construirWeb } = require("./web.js");
const { recogerCopa } = require("./copa.js");

const RAIZ = path.join(__dirname, "..");
const DATOS = { imd: path.join(RAIZ, "data", "imd.json"), federado: path.join(RAIZ, "data", "federado.json"), copa: path.join(RAIZ, "data", "copa.json") };
const cfg = JSON.parse(fs.readFileSync(path.join(RAIZ, "config.json"), "utf8"));
const args = new Set(process.argv.slice(2));

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const dormir = ms => new Promise(r => setTimeout(r, ms));

class Bloqueado extends Error { constructor(m) { super(m); this.name = "Bloqueado"; } }
let ultimaRespuesta = null; // para diagnóstico si algo falla

// Cliente HTTP con pausa mínima entre peticiones al mismo servidor.
function crearHttp(pausaMs) {
  let ultima = 0;
  const cookies = new Map(); // nombre → valor (sesión del servidor, como haría un navegador)
  async function pedir(url, opciones = {}) {
    const espera = ultima + pausaMs - Date.now();
    if (espera > 0) await dormir(espera);
    let error;
    for (let intento = 1; intento <= 3; intento++) {
      ultima = Date.now();
      try {
        const r = await fetch(url, {
          ...opciones,
          headers: {
            "User-Agent": UA, "Accept-Language": "es-ES,es;q=0.9",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            ...(cookies.size ? { Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
            ...(opciones.headers || {})
          },
          signal: AbortSignal.timeout(30000)
        });
        for (const c of r.headers.getSetCookie?.() || []) {
          const [kv] = c.split(";"); const i = kv.indexOf("=");
          if (i > 0) cookies.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
        }
        const html = await r.text();
        ultimaRespuesta = { url, estado: r.status, html };
        // Páginas de comprobación anti-robots de favoley.net ("Verificación de acceso", "Un momento…").
        if (/Verificaci[oó]n de acceso|<title>\s*Un momento/i.test(html.slice(0, 1500))) {
          throw new Bloqueado("la web ha activado su verificación anti-consultas; se reintentará en la próxima ejecución");
        }
        if (/The requested URL was rejected/i.test(html.slice(0, 2000))) {
          throw new Error(`el servidor ha rechazado la petición (cortafuegos) en ${url}`);
        }
        if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
        return html;
      } catch (e) {
        if (e instanceof Bloqueado) throw e;
        error = e;
        await dormir(3000 * intento);
      }
    }
    throw error;
  }
  return {
    get: url => pedir(url),
    post: (url, campos) => pedir(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        "Origin": new URL(url).origin,
        "Referer": new URL(".", url).href
      },
      body: new URLSearchParams(campos).toString()
    })
  };
}

function log(m) {
  const linea = `[${new Date().toLocaleString("es-ES")}] ${m}`;
  console.log(linea);
}

// Red de seguridad frente a respuestas raras de las webs (páginas a medias, cambios puntuales…):
// - si un equipo viene sin partidos o sin clasificación y antes los tenía, se conservan los anteriores;
// - si un equipo que estaba deja de aparecer, se mantiene hasta 7 días por si es algo pasajero.
function protegerEquipos(nuevos, previos = [], clave, fuente) {
  const ahora = new Date().toISOString();
  const antes = new Map((previos || []).map(e => [clave(e), e]));
  const out = nuevos.map(e => {
    const p = antes.get(clave(e));
    const r = { ...e, visto: ahora };
    if (p) {
      if (!r.partidos?.length && p.partidos?.length) {
        log(`  ⚠ ${fuente}: ${e.nombre} ha llegado sin partidos; se conservan los anteriores`);
        Object.assign(r, { partidos: p.partidos, proximos: p.proximos, ultimos: p.ultimos });
      }
      if (!r.clasificacion?.filas?.length && p.clasificacion?.filas?.length) {
        log(`  ⚠ ${fuente}: ${e.nombre} ha llegado sin clasificación; se conserva la anterior`);
        r.clasificacion = p.clasificacion;
      }
    }
    return r;
  });
  const vistos = new Set(out.map(clave));
  for (const p of previos || []) {
    if (vistos.has(clave(p))) continue;
    const dias = (Date.now() - Date.parse(p.visto || ahora)) / 864e5;
    if (dias < 7) { log(`  ⚠ ${fuente}: ${p.nombre} no aparece hoy; se mantiene (visto hace ${dias.toFixed(1)} días)`); out.push(p); }
  }
  return out;
}

// Guarda la última respuesta recibida en data/diagnostico_<fuente>.html (no se sube a GitHub).
function volcar(fuente) {
  if (!ultimaRespuesta) return;
  try {
    const f = path.join(RAIZ, "data", `diagnostico_${fuente}.html`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `<!-- ${ultimaRespuesta.url} · HTTP ${ultimaRespuesta.estado} -->\n${ultimaRespuesta.html}`);
    log(`   (última respuesta guardada en data/diagnostico_${fuente}.html)`);
  } catch {}
}

(async () => {
  const datos = { imd: null, federado: null, copa: null };
  for (const k of ["imd", "federado", "copa"]) { try { datos[k] = JSON.parse(fs.readFileSync(DATOS[k], "utf8")); } catch {} }
  // Datos de la versión anterior (un solo archivo).
  try {
    const viejo = JSON.parse(fs.readFileSync(path.join(RAIZ, "data", "datos.json"), "utf8"));
    datos.imd = datos.imd || viejo.imd; datos.federado = datos.federado || viejo.federado;
  } catch {}
  const guardar = k => { fs.mkdirSync(path.dirname(DATOS[k]), { recursive: true }); fs.writeFileSync(DATOS[k], JSON.stringify(datos[k], null, 1)); };
  let fallos = 0;

  if (args.has("--imd")) {
    try {
      const imd = await recogerImd(crearHttp(800), cfg.imd, log);
      imd.equipos = protegerEquipos(imd.equipos, datos.imd?.equipos, e => e.id || e.slug, "IMD");
      datos.imd = { actualizado: new Date().toISOString(), ...imd };
      guardar("imd");
    } catch (e) {
      fallos++;
      log(`❌ IMD: ${e.message}. Se mantienen los datos anteriores.`);
      volcar("imd");
    }
  }

  // --si-antiguo N: descargar el federado solo si los datos tienen más de N horas.
  let federado = args.has("--federado");
  const ia = process.argv.indexOf("--si-antiguo");
  if (federado && ia > 0) {
    const horas = Number(process.argv[ia + 1]) || 5;
    const edad = datos.federado?.actualizado ? (Date.now() - Date.parse(datos.federado.actualizado)) / 36e5 : Infinity;
    if (edad < horas) { log(`Federado: actualizado hace ${edad.toFixed(1)} h (< ${horas} h), no se descarga.`); federado = false; }
  }

  if (federado) {
    try {
      const fed = await recogerFederado(crearHttp((cfg.federado.pausaSegundos ?? 5) * 1000), cfg.federado, log, datos.federado);
      fed.equipos = protegerEquipos(fed.equipos, datos.federado?.equipos, e => e.slug, "Federado");
      const { incompleto, ...resto } = fed;
      // Si se ha quedado a medias, se guarda lo nuevo pero sin cambiar la fecha de actualización.
      datos.federado = { ...resto, actualizado: incompleto ? (datos.federado?.actualizado || new Date(0).toISOString()) : new Date().toISOString() };
      guardar("federado");
      if (incompleto) { fallos++; volcar("federado"); }
    } catch (e) {
      fallos++;
      log(`❌ Federado: ${e.message}. Se mantienen los datos anteriores.`);
      volcar("federado");
    }
  }

  // Copa de España: se descarga desde 3 días antes hasta el día siguiente al último (o con --forzar).
  if (args.has("--copa") && cfg.copa) {
    const hoy = new Date(Date.now() + 3600e3).toISOString().slice(0, 10);
    const dia = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
    const enFechas = !cfg.copa.desde || (hoy >= dia(cfg.copa.desde, -3) && hoy <= dia(cfg.copa.hasta || cfg.copa.desde, 1));
    if (!enFechas && !args.has("--forzar")) log(`Copa: fuera de fechas (${cfg.copa.desde} – ${cfg.copa.hasta}), no se descarga.`);
    else {
      try {
        const copa = await recogerCopa(cfg.copa, log);
        if (!copa.equipos.length && datos.copa?.equipos?.length) throw new Error("no aparece ningún equipo del club; se conservan los datos anteriores");
        copa.equipos = protegerEquipos(copa.equipos, datos.copa?.equipos, e => e.id, "Copa");
        datos.copa = { actualizado: new Date().toISOString(), ...copa };
        guardar("copa");
      } catch (e) {
        fallos++;
        log(`❌ Copa: ${e.message}. Se mantienen los datos anteriores.`);
      }
    }
  }

  if (args.has("--web")) {
    const i = process.argv.indexOf("--web");
    const destino = path.resolve(RAIZ, process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : "_site");
    const t = process.argv.indexOf("--tema");
    const n = construirWeb(destino, RAIZ, datos, cfg, t > 0 ? { tema: process.argv[t + 1] || "" } : {});
    log(`✅ Web generada en ${path.relative(RAIZ, destino) || "."}: ${n.equipos} equipos, ${n.calendarios} calendarios${n.copa ? `, ${n.copa} equipos en la Copa` : ""}.`);
  }

  if (!["--imd", "--federado", "--copa", "--web"].some(a => args.has(a))) log("Uso: node scripts/actualizar.js [--imd] [--federado] [--copa [--forzar]] [--web [carpeta]]");
  process.exitCode = fallos ? 1 : 0;
})().catch(e => { log("❌ " + (e.stack || e)); process.exitCode = 1; });
