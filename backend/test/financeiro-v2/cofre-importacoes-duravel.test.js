// Centro de Importações 3.0 — cofre das importações com cópia DURÁVEL (armazenamento privado da plataforma). Supabase FALSO.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarArmazenamentoDuravelDeImportacoes, criarCofreDeImportacoes } from "../../src/modules/fv2-integracao/cofreImportacoes.js";
import { criarCofreTemporario } from "../../src/modules/fv2-integracao/cofreTemporario.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";
import { ctx, montar } from "./helpers/cenario.js";
import { unicredExtrato } from "./helpers/arquivos.js";

const A = { organizacaoId: "11111111-1111-4111-8111-111111111111", unidadeId: "22222222-2222-4222-8222-222222222222" };
const B = { organizacaoId: "11111111-1111-4111-8111-111111111111", unidadeId: "33333333-3333-4333-8333-333333333333" };
const bytes = (t) => new TextEncoder().encode(t);

/** Storage falso com a mesma API usada (getBucket, list, upload, download, remove). */
function supabaseFalso({ publico = false, agora }) {
  const objetos = new Map(); // caminho → { conteudo, tipo, created_at }
  const chamadas = [];
  const storage = {
    async getBucket() { return { data: { public: publico }, error: null }; },
    from() {
      return {
        async list(p, { search } = {}) { chamadas.push(["list", p]); return { data: [...objetos.entries()].filter(([k]) => k.startsWith(`${p}/`) && !k.slice(p.length + 1).includes("/")).map(([k, v]) => ({ name: k.slice(p.length + 1), created_at: v.created_at })).filter((x) => !search || x.name.includes(search)), error: null }; },
        async upload(c, conteudo, { contentType, upsert }) { chamadas.push(["upload", c]); if (objetos.has(c) && !upsert) return { error: { message: "exists" } }; objetos.set(c, { conteudo: Uint8Array.from(conteudo), tipo: contentType, created_at: new Date(agora()).toISOString() }); return { error: null }; },
        async download(c) { const o = objetos.get(c); return o ? { data: { type: o.tipo, arrayBuffer: async () => o.conteudo.buffer.slice(0) }, error: null } : { data: null, error: { message: "not found" } }; },
        async remove(lista) { for (const c of lista) objetos.delete(c); chamadas.push(["remove", lista.length]); return { error: null }; },
      };
    },
  };
  return { supabase: { storage }, objetos, chamadas };
}

test("CD-1 recebido sobrevive a reinício: o cofre temporário novo (processo novo) não tem o arquivo, a cópia durável tem — com hash conferido", async () => {
  let t = Date.parse("2026-12-05T12:00:00Z");
  const agora = () => t;
  const sb = supabaseFalso({ agora });
  const duravel = criarArmazenamentoDuravelDeImportacoes({ supabase: sb.supabase, bucket: "privado", agora });
  const g = await criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel }).guardar(A, { conteudo: bytes("relatorio;sintetico\n1;2"), tipoMime: "text/csv" });
  assert.deepEqual([g.duravel, g.retencaoDias], [true, 7]);
  assert.ok([...sb.objetos.keys()][0].startsWith(`fv2-importacoes/${A.organizacaoId}/${A.unidadeId}/`), "pasta da empresa e da unidade");
  // "Reinício": cofre temporário vazio.
  t += 2 * 3600 * 1000;
  const depois = criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel });
  const lido = await depois.ler(A, g.arquivoId);
  assert.equal(new TextDecoder().decode(lido.conteudo), "relatorio;sintetico\n1;2");
  assert.equal(lido.hashSha256, g.hashSha256);
});

test("CD-2 isolamento: outra unidade não lê o arquivo (mesmo hash); bucket público é recusado e a importação segue só com o temporário", async () => {
  const agora = () => Date.parse("2026-12-05T12:00:00Z");
  const sb = supabaseFalso({ agora });
  const duravel = criarArmazenamentoDuravelDeImportacoes({ supabase: sb.supabase, bucket: "privado", agora });
  const g = await criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel }).guardar(A, { conteudo: bytes("x;y\n1;2"), tipoMime: "text/csv" });
  const outro = criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel });
  await assert.rejects(outro.ler(B, g.arquivoId), (e) => e.codigo === "FV2_NAO_ENCONTRADO");
  const publico = supabaseFalso({ publico: true, agora });
  const cofre = criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel: criarArmazenamentoDuravelDeImportacoes({ supabase: publico.supabase, bucket: "aberto", agora }) });
  const r = await cofre.guardar(A, { conteudo: bytes("x;y\n1;2"), tipoMime: "text/csv" });
  assert.equal(r.duravel, false, "público: não guarda, mas a importação continua (30 min em memória)");
  assert.equal(publico.objetos.size, 0);
  assert.equal(new TextDecoder().decode((await cofre.ler(A, r.arquivoId)).conteudo), "x;y\n1;2");
});

test("CD-3 retenção de 7 dias: vencido não é lido (envie de novo) e é apagado na limpeza da própria unidade; limite de tamanho mantido", async () => {
  let t = Date.parse("2026-12-01T12:00:00Z");
  const agora = () => t;
  const sb = supabaseFalso({ agora });
  const duravel = criarArmazenamentoDuravelDeImportacoes({ supabase: sb.supabase, bucket: "privado", agora });
  const cofre = () => criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel });
  const g = await cofre().guardar(A, { conteudo: bytes("velho;1\n1;1"), tipoMime: "text/csv" });
  t += 8 * 86400000;
  await assert.rejects(cofre().ler(A, g.arquivoId), (e) => e.codigo === "FV2_NAO_ENCONTRADO" && /7 dias/.test(e.message));
  await cofre().guardar(A, { conteudo: bytes("novo;2\n2;2"), tipoMime: "text/csv" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sb.objetos.size, 1, "o vencido foi apagado; fica só o novo");
  await assert.rejects(cofre().guardar(A, { conteudo: new Uint8Array(6 * 1024 * 1024).fill(65), tipoMime: "text/csv" }), (e) => e.codigo === "FV2_DOCUMENTO_INVALIDO");
});

test("CD-4 arquivo adulterado no armazenamento: a leitura recusa (hash não confere)", async () => {
  const agora = () => Date.parse("2026-12-05T12:00:00Z");
  const sb = supabaseFalso({ agora });
  const duravel = criarArmazenamentoDuravelDeImportacoes({ supabase: sb.supabase, bucket: "privado", agora });
  const g = await criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel }).guardar(A, { conteudo: bytes("ok;1\n1;1"), tipoMime: "text/csv" });
  const [caminho] = sb.objetos.keys();
  sb.objetos.get(caminho).conteudo = bytes("adulterado");
  await assert.rejects(criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel }).ler(A, g.arquivoId), (e) => e.codigo === "FV2_DOCUMENTO_INVALIDO");
});

test("CD-5 sem armazenamento durável configurado: é exatamente o cofre temporário (comportamento anterior)", () => {
  const t = criarCofreTemporario();
  assert.equal(criarCofreDeImportacoes({ temporario: t, duravel: null }), t);
});

test("CD-6 ponta a ponta: recebido → REINÍCIO do servidor (cofre de memória vazio, mesmo banco) → confirmação usa a cópia durável; resposta diz onde ficou guardado; reenvio cai na mesma importação", async () => {
  let t = Date.parse("2026-12-05T12:00:00Z");
  const agora = () => t;
  const sb = supabaseFalso({ agora });
  const duravel = criarArmazenamentoDuravelDeImportacoes({ supabase: sb.supabase, bucket: "privado", agora });
  const c = ctx();
  const antes = montar({ cofre: criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel }) });
  const arquivo = unicredExtrato({ saldoInicial: 10000, lancamentos: [{ data: "02/09/2026", historico: "PIX RECEBIDO SINTETICO", valor: 5000 }, { data: "03/09/2026", historico: "TARIFA SINTETICA", valor: -1000 }] });
  const corpo = { tipoRelatorio: "UNICRED_EXTRATO", periodoInicio: "2026-09-01", periodoFim: "2026-09-30", arquivoBase64: Buffer.from(arquivo).toString("base64"), nomeArquivo: "extrato.csv", tipoMime: "text/csv" };
  const r = await ESCRITAS["/importacao/receber"].fazer(antes.nucleo, c, corpo);
  assert.deepEqual(r.guarda, { duravel: true, retencaoDias: 7 });
  // Reinício: processo novo, memória vazia, 3 horas depois (o cofre de 30 min já teria perdido o arquivo).
  t += 3 * 3600 * 1000;
  const depois = montar({ repositorio: antes.repositorio, cofre: criarCofreDeImportacoes({ temporario: criarCofreTemporario({ agora }), duravel }) });
  const conf = await ESCRITAS["/importacao/confirmar"].fazer(depois.nucleo, c, { importacao: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, ...(r.previa.totalDivergencias ? { aceitarPendencias: true, justificativa: "Sintético." } : {}) });
  assert.equal(conf.importacao.estado, "IMPORTADO");
  assert.equal((await depois.nucleo.listarRegistrosImportados(c, { importacaoId: r.importacao.id })).length, 2);
  const de_novo = await ESCRITAS["/importacao/receber"].fazer(depois.nucleo, c, corpo);
  assert.deepEqual([de_novo.repetido, de_novo.importacao.id], [true, r.importacao.id], "idempotente: nada duplicado");
  assert.equal(sb.objetos.size, 1, "um objeto só por arquivo (endereço = hash)");
  // Sem durável (configuração desligada): continua dizendo a verdade — 30 minutos.
  const so = montar({ cofre: criarCofreTemporario() });
  const r2 = await ESCRITAS["/importacao/receber"].fazer(so.nucleo, c, corpo);
  assert.deepEqual(r2.guarda, { duravel: false, validadeMinutos: 30 });
});
