const API = "https://intranet.esvoley.es/api";
const j = async (p) => (await fetch(API + p)).json();
const IDS = [78317, 78318, 78302, 78308, 78311, 78313, 78319, 78322];
const esFl = (s) => /flores/i.test(s || "");
(async () => {
  for (const ag of [1, 2, 3]) {
    const a = (await j(`/agrupacionesweb/getAgrupacion?agrupacionId=${ag}`)).content;
    console.log("AG", ag, a.nombre);
    for (const c of a.competiciones) for (const d of c.divisiones) {
      const r = (await j(`/encuentros/getFasesGruposPartidos?competicionFinal_Id=${d.competicionFinalId}`)).content;
      if (!r) continue;
      const txt = JSON.stringify(r);
      const fl = /flores/i.test(txt) || IDS.some((i) => txt.includes(String(i)));
      if (d.competicionFinalId === 214) {
        console.log("TOPKEYS", JSON.stringify({ equipos: (r.equipos || []).slice(0, 2), encuentros: (r.encuentros || []).slice(0, 1), clasificacionesFinales: (r.clasificacionesFinales || []).slice(0, 2) }));
        const f2 = r.fases[1]; console.log("FASE2", f2.nombre, JSON.stringify(f2.grupos[0].partidos[0]), JSON.stringify(f2.grupos[0].Clasificacion?.[0]));
        const fz = r.fases[r.fases.length - 1]; console.log("FASEFIN", fz.nombre, JSON.stringify(fz.grupos[0].partidos[0]));
      }
      if (!fl) continue;
      console.log(`DIV ${d.competicionFinalId} ${a.nombre} · ${c.nombre} · ${d.nombre}`);
      for (const e of r.equipos || []) if (esFl(JSON.stringify(e)) || IDS.includes(e.equipoTemporadaId || e.id)) console.log("   EQ", JSON.stringify(e));
      for (const f of r.fases) for (const g of f.grupos) {
        for (const cl of g.Clasificacion || []) if (esFl(cl.nombre)) console.log("   CL", f.nombre, "|", g.nombre, "|", cl.nombre, cl.equipoTemporadaId, "pos", cl.Posicion);
        for (const p of g.partidos || []) if (esFl(p.equipoLocal) || esFl(p.equipoVisitante)) console.log("   P", f.nombre, "|", g.nombre, "|", p.fecha, p.hora, p.pabellon, "pista", p.pista, "|", p.equipoLocal, "vs", p.equipoVisitante, p.estaFinalizado ? p.resultadoLocal + "-" + p.resultadoVisitante : "");
      }
    }
  }
})();
