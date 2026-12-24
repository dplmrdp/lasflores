const zlib = require("zlib");
const API = "https://intranet.esvoley.es/api";
const j = async (p) => (await fetch(API + p)).json();
(async () => {
  const out = { agrupaciones: {}, divisiones: {} };
  for (const ag of [1, 2, 3]) {
    out.agrupaciones[ag] = await j(`/agrupacionesweb/getAgrupacion?agrupacionId=${ag}`);
  }
  for (const d of [214, 216, 217, 201, 203, 223, 229]) out.divisiones[d] = await j(`/encuentros/getFasesGruposPartidos?competicionFinal_Id=${d}`);
  const b = zlib.gzipSync(JSON.stringify(out)).toString("base64");
  console.log("LEN", b.length);
  for (let i = 0; i < b.length; i += 3000) console.log("B64:" + b.slice(i, i + 3000));
})();
