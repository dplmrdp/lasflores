const API = "https://intranet.esvoley.es/api";
const j = async (p) => (await fetch(API + p)).json();
(async () => {
  for (const ag of [1, 2, 3, 4, 5]) {
    let a; try { a = (await j(`/agrupacionesweb/getAgrupacion?agrupacionId=${ag}`)).content; } catch (e) { console.log("AG", ag, "ERR", e.message); continue; }
    if (!a) { console.log("AG", ag, "vacía"); continue; }
    console.log("AG", ag, a.nombre, a.temporada, Object.keys(a).join(","));
    for (const c of a.competiciones) for (const d of c.divisiones) {
      const r = (await j(`/encuentros/getFasesGruposPartidos?competicionFinal_Id=${d.competicionFinalId}`)).content;
      const txt = JSON.stringify(r);
      const fl = txt.includes("FLORES");
      console.log(`  DIV ${d.competicionFinalId} ${c.nombre} ${d.nombre} fases=${(r?.fases||[]).map(f=>f.nombre+"("+f.grupos.length+")").join("|")} ${fl ? "<<< LAS FLORES" : ""}`);
      if (d.competicionFinalId === 214) {
        console.log("DUMP214_KEYS fase:", Object.keys(r.fases[0]).join(","), " grupo:", Object.keys(r.fases[0].grupos[0]).join(","), " top:", Object.keys(r).join(","));
        const g = r.fases[0].grupos[0];
        for (const k of Object.keys(g)) if (Array.isArray(g[k]) && k !== "Clasificacion") console.log("DUMP214", k, JSON.stringify(g[k].slice(0, 2), null, 1));
      }
      if (fl) {
        for (const f of r.fases) for (const g of f.grupos) {
          const gs = JSON.stringify(g);
          if (!gs.includes("FLORES")) continue;
          const arrs = Object.keys(g).filter((k) => Array.isArray(g[k]) && k !== "Clasificacion");
          for (const k of arrs) for (const p of g[k]) if (JSON.stringify(p).includes("FLORES")) console.log("    FL", f.nombre, g.nombre, k, JSON.stringify(p));
        }
      }
    }
  }
})();
