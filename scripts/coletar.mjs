// Coleta anúncios de casas e apartamentos à venda em Londrina-PR e grava data/imoveis.json.
// Roda no GitHub Actions (botão "Nova pesquisa de mercado" e diariamente). Sem dependências: Node 20+.
import { readFile, writeFile, mkdir } from "node:fs/promises";

const OUT = new URL("../data/imoveis.json", import.meta.url);
const PRICE_MIN = 150000, PRICE_MAX = 1200000, MIN_Q = 2;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA, "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "accept-language": "pt-BR,pt;q=0.9" }, redirect: "follow", signal: AbortSignal.timeout(40000) });
      if (r.ok) return await r.text();
      if (r.status === 404) return "";
      if (r.status === 403 || r.status === 429) throw new Error(`HTTP ${r.status} (bloqueado pelo site)`);
      throw new Error(`HTTP ${r.status}`);
    } catch (e) { if (i === 1) throw e; await sleep(3000); }
  }
}

// numa página que falha depois de já ter dados, segue com o que tem
const pageGet = async (url, have) => { try { return await get(url); } catch (e) { if (have) { console.log("  aviso: " + url + " -> " + e.message); return ""; } throw e; } };

const num = s => { if (s == null) return null; if (typeof s === "number") return isFinite(s) ? s : null; let t = String(s).trim(); if (/^\d+\.\d{1,2}$/.test(t)) return parseFloat(t); const n = parseFloat(t.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".")); return isFinite(n) ? n : null; };
const strip = h => h.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const titleCase = s => s.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
const suites = t => { const m = /(\d+)\s*su[ií]tes?/i.exec(t || ""); if (m) return +m[1]; return /\bsu[ií]te\b/i.test(t || "") ? 1 : null; };
const financia = t => /aceita\s+financiamento|financi[aá]vel|aceita\s+(o\s+)?fgts/i.test(t || "");

// ---------- LugarCerto ----------
async function lugarCerto(log) {
  const out = [];
  for (const [path, t] of [["casa", "casa"], ["casa-em-condominio", "cond"], ["apartamento", "ap"]]) {
    for (let page = 0; page < 15; page++) {
      let h;
      try { h = await get(`https://www.lugarcerto.com.br/busca/compra-e-venda/pr/londrina/${path}?offset=${page * 20}`); }
      catch (e) { log(`LugarCerto/${path} página ${page + 1}: ${e.message}`); if (!out.length && page === 0 && path === "apartamento") throw e; break; }
      const m = [...h.matchAll(/window\.dados_anuncios\["(\d+)"\]=(\{[\s\S]*?\});\s*eventoGA/g)];
      if (!m.length) break;
      for (const [, id, js] of m) {
        let o; try { o = JSON.parse(js); } catch { continue; }
        const txt = `${o.descricaoanuncio} ${o.descricao}`;
        out.push({ id: "lc-" + id, site: "LugarCerto", t, b: o.bairro || "", p: num(o.preco), a: o.area || null, q: o.numquartos, s: suites(o.descricaoanuncio) ?? suites(o.descricao), v: o.numvagas, c: null,
          url: "https:" + o.urldestino, img: o.urlthumbgrande, fin: financia(txt) });
      }
      await sleep(800);
    }
    log(`LugarCerto/${path}: ${out.length}`);
  }
  return out;
}

// ---------- Chaves na Mão (agrega várias imobiliárias) ----------
async function chavesNaMao(log) {
  const out = [], seen = new Set();
  for (const [path, tipo] of [["casas-a-venda", "casa"], ["apartamentos-a-venda", "ap"]]) {
    for (let pg = 1; pg <= 40; pg++) {
      const h = (await pageGet(`https://www.chavesnamao.com.br/${path}/pr-londrina/?pg=${pg}`, out.length)).replace(/\\"/g, '"');
      const m = [...h.matchAll(/"listingPreview":(\{[^{}]*\})/g)];
      if (!m.length) break;
      let novos = 0;
      for (const [, js] of m) {
        let o; try { o = JSON.parse(js); } catch { continue; }
        if (seen.has(o.id) || o.transaction !== "sale") continue;
        seen.add(o.id); novos++;
        const rt = o.realtyType || "";
        if (!/casa|sobrado|apartamento|cobertura/i.test(rt)) continue;
        const t = /apartamento|cobertura/i.test(rt) ? "ap" : (/condom/i.test(rt + " " + o.title) ? "cond" : tipo === "ap" ? "ap" : "casa");
        out.push({ id: "cm-" + o.id, site: "Chaves na Mão", t, b: (o.location || "").split(",")[0].trim(), p: o.price, a: num(o.area), q: o.bedrooms, s: suites(o.title), v: o.garages ?? null, c: null,
          url: "https://www.chavesnamao.com.br" + o.url, img: o.image ? "https://www.chavesnamao.com.br/imn/0340X0250/N/80/imoveis/" + o.image : null, fin: financia(o.title) });
      }
      if (!novos) break;
      await sleep(1000);
    }
    log(`Chaves na Mão/${path}: ${out.length}`);
  }
  return out;
}

// ---------- Imobiliária Perez ----------
async function perez(log) {
  const out = [];
  for (const [path, tipo] of [["casa", "casa"], ["apartamento", "ap"]]) {
    for (let pg = 1; pg <= 25; pg++) {
      const h = await pageGet(`https://www.imobiliariaperez.com.br/venda/${path}/pr/londrina?pagina=${pg}`, out.length);
      const parts = h.split(/<a [^>]*href="\/imovel\//).slice(1);
      if (!parts.length) break;
      let n = 0;
      for (const part of parts) {
        const slug = part.slice(0, part.indexOf('"'));
        const cod = /cod-(\d+)$/.exec(slug); if (!cod) continue;
        const txt = strip(part.slice(0, 6000));
        const pm = /R\$\s*([\d.]+)/.exec(txt); if (!pm) continue;
        const bm = /Cód\.\s*\d+\s+(.+?),\s*Londrina\/PR/.exec(txt);
        const g = re => { const m = re.exec(txt); return m ? num(m[1]) : null; };
        const img = /src="https:\/\/cdn\.keyspot\.com\.br\/\?[^"]*?src=([^"&]+)/.exec(part);
        out.push({ id: "pz-" + cod[1], site: "Imobiliária Perez", t: /condom/i.test(slug + txt.slice(0, 300)) && tipo === "casa" ? "cond" : tipo, b: bm ? bm[1] : "", p: num(pm[1]),
          a: g(/([\d.,]+)\s*m²\s*Privativ/), ter: g(/([\d.,]+)\s*m²\s*Total/), q: g(/(\d+)\s*Quarto/) ?? 0, s: g(/(\d+)\s*Su[ií]te/) ?? 0, v: g(/(\d+)\s*Vaga/) ?? 0, c: null,
          url: "https://www.imobiliariaperez.com.br/imovel/" + slug, img: img ? decodeURIComponent(img[1]) : null, fin: financia(txt) });
        n++;
      }
      if (!n) break;
      await sleep(800);
    }
    log(`Perez/${path}: ${out.length}`);
  }
  // o mesmo código aparece em vários cards da página; fica o primeiro
  const u = new Map(); for (const x of out) if (!u.has(x.id)) u.set(x.id, x);
  return [...u.values()];
}

// ---------- Deztop (antiga MGF Imóveis) ----------
// Fora da coleta: o site devolve JSON em vez da página para acessos automatizados.
async function deztop(log) {
  const out = [];
  for (const [path, tipo] of [["casa", "casa"], ["apartamento", "ap"]]) {
    for (let pg = 1; pg <= 15; pg++) {
      const h = await pageGet(`https://deztop.com/br/imoveis/pr/londrina/venda/${path}?pricemin=${PRICE_MIN}&pricemax=${PRICE_MAX}&page=${pg}`, out.length);
      const parts = h.split(/<h3 class="fs-6/).slice(1);
      if (!parts.length) break;
      for (const part of parts) {
        const hm = /href="(\/br\/imovel\/(\d+)\/([^"]+))"/.exec(part); if (!hm) continue;
        const chunk = part.slice(0, 5000), txt = strip(chunk);
        const pm = /venda por R\$\s*([\d.]+)/.exec(txt); if (!pm) continue;
        const slug = hm[3];
        const bm = /^(?:casa|apartamento|sobrado|cobertura)[a-z-]*?(?:-\d+-quartos)?-(.+?)-londrina-pr/.exec(slug);
        const g = re => { const m = re.exec(txt); return m ? num(m[1]) : null; };
        const img = /<img[^>]+src="(https:\/\/[^"]+)"/.exec(part.slice(0, 200)) || /data-src="(https:\/\/[^"]+)"/.exec(part.slice(0, 200));
        out.push({ id: "dz-" + hm[2], site: "Deztop (MGF)", t: tipo === "casa" && /condom/i.test(txt.slice(0, 200)) ? "cond" : tipo, b: bm ? titleCase(bm[1]) : "", p: num(pm[1]),
          a: g(/([\d.,]+)\s*m²\s*de\s*Área\s*(?:Privada|Útil|Construída)/i) ?? g(/([\d.,]+)\s*m²/), q: g(/(\d+)\s*Dormit/i) ?? g(/(\d+)\s*quartos?/i) ?? 0, s: g(/sendo\s*(\d+)\s*Su[ií]te/i) ?? 0, v: g(/(\d+)\s*Vagas?/i) ?? 0,
          c: g(/Condomínio por R\$\s*([\d.]+)/i), url: "https://deztop.com" + hm[1], img: img ? img[1] : null, fin: financia(txt) });
      }
      await sleep(1000);
    }
    log(`Deztop/${path}: ${out.length}`);
  }
  return out;
}

// ---------- Raul Fulgencio (só a 1ª página, que traz os mais recentes) ----------
async function raul(log) {
  const out = [];
  const slugify = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  for (const [path, tipo] of [["casas", "casa"], ["apartamentos", "ap"]]) {
    const h = await get(`https://raulfulgencio.com.br/comprar/londrina-pr/${path}`);
    const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(h); if (!m) continue;
    const find = o => { if (o && typeof o === "object") { if (o.initialPropertys) return o.initialPropertys; for (const k in o) { const r = find(o[k]); if (r) return r; } } };
    const ip = find(JSON.parse(m[1])); if (!ip) continue;
    for (const d of ip.docs) {
      if (!d.valSales) continue;
      let photo = null; try { photo = JSON.parse(d.jsonPhotos || "[]")[0]?.urlPhoto || null; } catch {}
      const cond = d.namCondominium && !/^n[aã]o/i.test(d.namCondominium) ? d.namCondominium : "";
      out.push({ id: "rf-" + d.idtProperty, site: "Raul Fulgencio", t: tipo === "casa" && cond ? "cond" : tipo, b: d.namDistrict + (cond ? " · " + cond : ""), p: d.valSales,
        a: tipo === "ap" ? (d.prop_char_95 || null) : (d.prop_char_1 || null), ter: tipo === "casa" ? (d.prop_char_2 || null) : null, q: d.prop_char_5 || 0, s: suites(d.desTitleSite) ?? 0, v: d.totalGarages || d.prop_char_12 || 0,
        c: d.valCondominium || null, url: `https://raulfulgencio.com.br/imovel/venda/${path}/londrina/${slugify(d.namDistrict + (cond ? " " + cond : ""))}/${d.idtProperty}`, img: photo, fin: false });
    }
    await sleep(800);
  }
  log(`Raul Fulgencio: ${out.length}`);
  return out;
}

// ---------- nota de localização (estimativa nossa, 1 a 5) ----------
const LOC = {
  5: ["gleba palhano", "gleba fazenda palhano", "palhano", "royal park"],
  4: ["centro", "terra bonita", "bela suica", "judith", "jardim do sol", "lago parque", "champagnat", "universitario", "burle marx", "dom pedro", "sao jorge", "higienopolis", "guanabara", "santa rosa", "morumbi", "esperanca", "caicaras", "ipiranga", "quebec", "tucanos", "alphaville"],
  3: ["aurora", "andrade", "colinas", "alpes", "estados", "vania", "heimtal", "vila larsen", "jardim america", "versalhes", "imperio do sol", "bancarios", "monte belo", "aeroporto", "san izidro", "petropolis", "continental", "taruma", "cafezal", "san remo", "ouro verde", "lagoa dourada", "coliseu", "abussafe", "sao pedro", "presidente", "alvorada", "santa rita", "oriente", "simon frazer", "vila siam", "california", "messianico", "bandeirantes", "ideal", "shangri", "fujita", "rodocentro", "ouro branco", "vale do cedro", "agari", "londrilar", "brasilia", "canada", "tokio", "igapo", "boa vista", "matarazzo", "castelo", "piza"],
  2: ["marumbi", "leonor", "sabara", "leblon", "ernani", "paraty", "santa cruz", "sao vicente", "jardim das americas", "cinco conjuntos", "parigot", "maria celina", "columbia", "belem", "planalto", "nova esperanca", "novo amparo", "violim", "monte carlo", "loris sahyun", "acapulco", "belo horizonte", "moema", "palmeiras", "perola", "itaparica", "claudia", "pequena londres", "conjunto", "cj ", "cafe", "franca", "marajoara", "vista bela", "jamaica", "lago norte", "cidade industrial", "luiz de sa", "molina", "semiramis", "paiquere", "imagawa", "carnascialli", "farid libos", "maria cecilia", "santiago", "milton gavetti", "aquiles stenghel", "chefe newton", "pq das industrias", "uniao da vitoria"]
};
const norm = s => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
function locOf(b) {
  const n = " " + norm(b) + " ";
  for (const lv of [5, 4, 3, 2]) for (const k of LOC[lv]) if (n.includes(k)) return { loc: lv, locEst: false };
  return { loc: 3, locEst: true };
}

function flags(x) {
  const f = [];
  if (!x.a) f.push(x.ter ? "só a área do terreno foi informada" : "área não informada");
  else {
    const ppm = x.p / x.a;
    if (ppm < 2500) f.push("preço/m² muito baixo: confirmar área e estado");
    if (x.t !== "ap" && x.a > 280 && !x.ter) f.push("área pode ser do terreno");
  }
  if (x.s > x.q && x.q) f.push("suítes a confirmar");
  return f.join("; ") || undefined;
}

// ---------- execução ----------
const SOURCES = [["LugarCerto", lugarCerto], ["Chaves na Mão", chavesNaMao], ["Imobiliária Perez", perez], ["Raul Fulgencio", raul]];
let prev = { items: [] };
try { prev = JSON.parse(await readFile(OUT, "utf8")); } catch {}
const prevById = new Map(prev.items.map(x => [x.id, x]));
const now = new Date().toISOString();
const status = [], all = [];
for (const [name, fn] of SOURCES) {
  try {
    const items = await fn(m => console.log("  " + m));
    status.push({ site: name, ok: true, n: items.length });
    all.push(...items);
  } catch (e) {
    console.log(`! ${name}: ${e.message}`);
    // mantém os anúncios anteriores desse site, marcados como não atualizados
    const old = prev.items.filter(x => x.site === name).map(x => ({ ...x, stale: true }));
    status.push({ site: name, ok: false, n: old.length, erro: e.message });
    all.push(...old);
  }
}

// filtra, normaliza e junta o mesmo imóvel anunciado em mais de um site
const keep = all.filter(x => x.p >= PRICE_MIN && x.p <= PRICE_MAX && x.q >= MIN_Q);
const byKey = new Map();
for (const x of keep) {
  x.s = x.s ?? 0; x.v = x.v ?? 0;
  Object.assign(x, locOf(x.b));
  x.first = prevById.get(x.id)?.first || now;
  x.isNew = prevById.size > 0 && !prevById.has(x.id);
  const k = `${x.t === "ap" ? "ap" : "casa"}|${x.p}|${x.a ? Math.round(x.a) : "?"}|${x.q}`;
  const ex = byKey.get(k);
  if (ex && x.a) { (ex.also ||= []).push({ site: x.site, p: x.p, url: x.url }); if (!ex.img && x.img) ex.img = x.img; ex.fin ||= x.fin; continue; }
  byKey.set(k, x);
}
const items = [...byKey.values()].map(x => { const f = flags(x); if (f) x.f = f; return x; });
await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(OUT, JSON.stringify({ updatedAt: now, range: [PRICE_MIN, PRICE_MAX], sources: status, items }));
console.log(`OK: ${items.length} imóveis (${all.length} coletados) em ${now}`);
for (const s of status) console.log(` - ${s.site}: ${s.ok ? "ok" : "FALHOU (" + s.erro + ")"} ${s.n}`);
