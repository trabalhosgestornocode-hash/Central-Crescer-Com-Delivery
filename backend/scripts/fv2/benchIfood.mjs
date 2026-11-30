// Bancada LOCAL do fluxo COMPLETO do iFood (receber → confirmar → conferência → aplicar). Só PostgreSQL local isolado
// (FV2_REPOSITORIO=postgres, banco de scripts/fv2-banco-teste.mjs). Lê um XLSX de conciliação do iFood informado por caminho
// (ou gera um sintético com o mesmo formato). Mede tempo, consultas e formas de SQL repetidas por fase.
// Uso (pasta backend): FV2_REPOSITORIO=postgres FV2_PG_DIR=… FV2_PG_PORTA=… node scripts/fv2/benchIfood.mjs <arquivo.xlsx> [latência ms] [raiz do repo]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const [ARQ, LAT = "0", RAIZ = fileURLToPath(new URL("../../..", import.meta.url)).replaceAll("\\", "/").replace(/\/$/, "")] = process.argv.slice(2);
const B = "file:///" + RAIZ + "/backend/";
const pg = (await import(B + "node_modules/pg/lib/index.js")).default;
let consultas = 0; const latencia = Number(LAT); let fase = "-";
const formas = new Map();
const orig = pg.Client.prototype.query;
pg.Client.prototype.query = function (...a) {
  consultas++;
  const t = typeof a[0] === "string" ? a[0] : (a[0]?.text ?? "");
  const k = fase + " | " + t.replace(/\s+/g, " ").replace(/\$\d+/g, "$").replace(/\(\$(, \$)*\)/g, "(...)").slice(0, 150);
  formas.set(k, (formas.get(k) ?? 0) + 1);
  return latencia ? new Promise((r) => setTimeout(r, latencia)).then(() => orig.apply(this, a)) : orig.apply(this, a);
};
const { ctx, montar } = await import(B + "test/financeiro-v2/helpers/cenario.js");
const { ESCRITAS } = await import(B + "src/modules/fv2-integracao/escritas.js");
const { nucleo: n } = montar({ relogio: () => new Date("2026-11-30T20:00:00Z") });
const c = ctx();
await ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Subway sintética", justificativa: "bancada" });
await n.configurarFontesDeFaturamento(c, { fontes: ["SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"], justificativa: "bancada" });
const conteudo = readFileSync(ARQ);
const fases = [];
const medir = async (nome, fn) => { fase = nome; const q0 = consultas; const t0 = performance.now(); const r = await fn(); fases.push({ fase: nome, segundos: +((performance.now() - t0) / 1000).toFixed(2), consultas: consultas - q0 }); return r; };
// BENCH_SUBST=0.79: antes do arquivo completo, importa a fração inicial dele e o completo entra como SUBSTITUIÇÃO (caso real: v3 substitui a anterior).
let anteriorId = null;
if (process.env.BENCH_SUBST) {
  const XLSX = (await import(B + "node_modules/xlsx/xlsx.mjs")).default ?? (await import(B + "node_modules/xlsx/xlsx.mjs"));
  const wb = XLSX.read(conteudo);
  const linhasX = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
  const sub = linhasX.slice(0, Math.floor(linhasX.length * Number(process.env.BENCH_SUBST)));
  const w = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(w, XLSX.utils.json_to_sheet(sub), "Relatório de Conciliação");
  const buf = XLSX.write(w, { type: "buffer", bookType: "xlsx" });
  const ra = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", conteudo: buf, periodoInicio: "2026-10-31", periodoFim: "2026-11-30" });
  const ca = await n.confirmarImportacao(c, { importacaoId: ra.importacao.id, impressaoPrevia: ra.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: "bancada" });
  anteriorId = ca.importacao.id;
}
const r = await medir("1-receber", () => n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", conteudo, periodoInicio: "2026-10-31", periodoFim: "2026-11-30", ...(anteriorId ? { substituiImportacaoId: anteriorId } : {}) }));
const conf = await medir("2-confirmar", () => n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: "bancada" }));
const previa = await medir("3-conferencia", () => n.previaDaConciliacaoIfood(c, { importacaoId: conf.importacao.id }));
let aplicado = null;
if (previa.podeAplicar) aplicado = await medir("4-aplicar", () => n.aplicarConciliacaoIfood(c, { importacaoId: conf.importacao.id, justificativa: "bancada" }));
const topo = [...formas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => v + " × " + k);
console.log(JSON.stringify({ latenciaMs: latencia, registros: conf.relatorio?.inseridos, podeAplicar: previa.podeAplicar, bloqueios: (previa.bloqueios ?? []).map((b) => b.codigo + ":" + String(b.mensagem).slice(0, 80)).slice(0, 5), valores: previa.valores, fases, topo }, null, 1));
process.exit(0);
