const { chromium } = require("playwright-core");
const fs = require("fs");
(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome" });
  const page = await browser.newPage();
  const log = [];
  page.on("response", async (r) => {
    const t = r.request().resourceType();
    if (!["xhr", "fetch", "script", "document"].includes(t)) return;
    let body = "";
    try { if (t === "xhr" || t === "fetch") body = (await r.text()).slice(0, 20000); } catch {}
    log.push({ t, status: r.status(), method: r.request().method(), url: r.url(), post: r.request().postData(), body });
  });
  const base = "https://esvoley.es/voleibol/competiciones-de-menores/copas-de-espana/";
  fs.mkdirSync("out", { recursive: true });
  for (const sede of ["copa-de-espana-2026-valladolid", "copa-de-espana-2026-almeria", "copa-de-espana-2026-guadalajara"]) {
    log.length = 0;
    const url = base + sede + "/resultados" + (sede.includes("valladolid") ? "?division=214" : "");
    try { await page.goto(url, { waitUntil: "networkidle", timeout: 60000 }); } catch (e) { console.log("ERR", e.message); }
    await page.waitForTimeout(5000);
    const selects = await page.$$eval("select", (ss) => ss.map((s) => ({ name: s.name, id: s.id, options: [...s.options].map((o) => [o.value, o.textContent.trim()]) })));
    fs.writeFileSync(`out/${sede}-red.json`, JSON.stringify(log, null, 1));
    fs.writeFileSync(`out/${sede}-pagina.html`, await page.content());
    fs.writeFileSync(`out/${sede}-texto.txt`, await page.innerText("body"));
    console.log("==== ", sede, "\nSELECTS", JSON.stringify(selects));
    for (const l of log) if (l.t === "xhr" || l.t === "fetch") console.log("XHR", l.status, l.method, l.url, l.post || "", "\n   ", l.body.slice(0, 800).replace(/\s+/g, " "));
    for (const l of log) if (l.t === "script") console.log("JS", l.url);
  }
  await browser.close();
})();
