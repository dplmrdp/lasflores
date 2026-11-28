// scripts/actualizar.js
// Se ejecuta en el PC (Node 18 o superior, sin dependencias):
//   node scripts/actualizar.js            → descarga IMD y federado (si toca) y regenera la web
//   node scripts/actualizar.js --solo-web → regenera la web con los datos ya guardados
//   node scripts/actualizar.js --forzar   → descarga el federado aunque no hayan pasado las horas mínimas
//
// Si una fuente falla, se conservan sus datos anteriores y la otra sigue adelante.

const fs = require("fs");
const path = require("path");
const { recogerImd, recogerFederado } = require("./fuentes.js");
const { construirWeb } = require("./web.js");

const RAIZ = path.join(__dirname, "..");
const DATOS = path.join(RAIZ, "data", "datos.json");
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
        if (/Verificaci[oó]n de acceso/i.test(html.slice(0, 600))) {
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
  let datos = { imd: null, federado: null };
  try { datos = JSON.parse(fs.readFileSync(DATOS, "utf8")); } catch {}
  let errores = 0;

  if (!args.has("--solo-web")) {
    // IMD: en cada ejecución (son ~20 peticiones).
    try {
      const imd = await recogerImd(crearHttp(800), cfg.imd, log);
      datos.imd = { actualizado: new Date().toISOString(), ...imd };
    } catch (e) {
      errores++;
      log(`❌ IMD: ${e.message}. Se mantienen los datos anteriores.`);
      volcar("imd");
    }

    // Federado: como mucho cada N horas, con pausas largas para no saturar favoley.net.
    const horas = cfg.federado.horasMinimas ?? 6;
    const ultimo = datos.federado ? Date.parse(datos.federado.actualizado) : 0;
    if (args.has("--forzar") || Date.now() - ultimo > horas * 3600e3) {
      try {
        const fed = await recogerFederado(crearHttp((cfg.federado.pausaSegundos ?? 5) * 1000), cfg.federado, log, datos.federado);
        const { incompleto, ...resto } = fed;
        // Si se ha quedado a medias, se guarda lo nuevo pero sin actualizar la fecha,
        // para que la próxima ejecución lo vuelva a intentar.
        datos.federado = { ...resto, actualizado: incompleto ? (datos.federado?.actualizado || new Date(0).toISOString()) : new Date().toISOString() };
        if (incompleto) { errores++; volcar("federado"); }
      } catch (e) {
        errores++;
        log(`❌ Federado: ${e.message}. Se mantienen los datos anteriores.`);
        volcar("federado");
      }
    } else {
      log(`Federado: actualizado hace menos de ${horas} h, no se descarga.`);
    }

    fs.mkdirSync(path.dirname(DATOS), { recursive: true });
    fs.writeFileSync(DATOS, JSON.stringify(datos, null, 1));
  }

  const n = construirWeb(RAIZ, datos, cfg);
  log(`✅ Web generada: ${n.equipos} equipos, ${n.calendarios} calendarios.`);
  process.exitCode = errores && !datos.imd && !datos.federado ? 1 : 0;
})().catch(e => { log("❌ " + (e.stack || e)); process.exitCode = 1; });
