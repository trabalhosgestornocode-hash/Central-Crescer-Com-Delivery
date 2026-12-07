// 07/12 (produção): um print de valores, lido como RELATORIO_VENDAS, foi ANEXADO como nota do entregador e anunciado no grupo.
// Documento que não é nota fiscal nunca é anexado, nunca é anunciado, e a semana continua aguardando a nota. Dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarEntregadoresMova, AUTOMACAO } from "../../src/modules/mova-financeiro/aplicacao/entregadoresMova.js";
import { criarArmazenamentoMemoria } from "../../src/modules/mova-financeiro/infra/memoria.js";
import { FRASE_NOTA_FISCAL, conferirNotaDoEntregador, mesPorExtenso } from "../../src/modules/mova-financeiro/dominio/entregadores.js";
import { base } from "./helpers/operacao.js";

const ORG = "eeeeeeee-0000-4000-8000-0000000000f1";
const ALFA = "eeeeeeee-0000-4000-8000-0000000000a1";
const GRUPO_ALFA = "120363000000000001@g.us";
const PRIV = "5585999990011@s.whatsapp.net";
const ENT = { organizacaoId: ORG, unidadeId: ALFA, chave: "ent-sint-1", telefoneE164: "+5585999990011", privado: PRIV, nome: "Entregador Sintético Um", ativo: true, ids: [] };
const CFG = Object.freeze({
  identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000000aa" },
  unidades: [{ organizacaoId: ORG, unidadeId: ALFA, nome: "Loja Alfa Sintética", empresa: "Empresa Alfa Sintética", documentos: ["11222333000181"] }],
  gruposAutorizados: [
    { grupoId: GRUPO_ALFA, unidades: [ALFA], privada: false, politicaResposta: "GRUPO_FINANCEIRO", participantes: [{ telefones: ["+5585999990001"] }] },
    { grupoId: PRIV, unidades: [ALFA], privada: true, entregador: { chave: ENT.chave, unidadeId: ALFA, nome: ENT.nome }, participantes: [] },
  ],
  entregadores: [ENT],
});
const F = { semanaInicio: "2026-11-16", semanaFim: "2026-11-22", prazoDaNota: "2026-11-24", vencimento: "2026-11-25", entregas: 30, valorCentavos: 45000,
  ajustesCentavos: 0, situacaoDocumental: "AGUARDANDO_NF", situacaoPagamento: "A_VENCER", duplicidade: null, entregador: { chave: ENT.chave, nome: ENT.nome } };
const NOTA = (x = {}) => base({ tipoDocumento: "NOTA_FISCAL", intencao: "OUTRA", valorCentavos: 45000, competencia: "2026-11", dataEmissao: "2026-11-23", favorecido: ENT.nome,
  pagador: "Empresa Alfa Sintética", documentoDestinatario: "11.222.333/0001-81", identificadorDocumento: "123", confianca: "ALTA", ...x });
const evento = (sha) => ({ eventoId: `ev-${sha}`, texto: "nota", tipo: "documento", midia: { mime: "application/pdf", referencia: "mova/evidencias/sint", sha256: sha.repeat(64) } });
const grupo = CFG.gruposAutorizados[1];

function montar(leituras, fx = {}, extra = {}) {
  const a = criarArmazenamentoMemoria({ relogio: () => new Date("2026-11-23T13:00:00Z") });
  const enviados = []; // gateway simulado: nada sai de verdade
  const armazenamento = { ...a, saida: { ...a.saida, async enfileirar(r) { enviados.push(r); return a.saida.enfileirar(r); } } };
  const fechamentos = [{ ...F, ...fx }];
  const porta = { async ler(nome, escopo, args) {
    if (nome === "detalharFechamentoDoEntregador") { const f = fechamentos.find((x) => x.semanaInicio === args.inicio && x.entregador.chave === args.entregador); if (!f) throw Object.assign(new Error("x"), { codigo: "FV2_NAO_ENCONTRADO" }); return f; }
    if (nome === "consultarEntregador") return { fechamentos: fechamentos.filter((x) => x.entregador.chave === args.entregador) };
    if (nome === "consultarEntregadoresProprios") return { fechamentos };
    throw new Error(`leitura inesperada ${nome}`);
  } };
  const anexos = [];
  const operacional = { identidade: "svc", async pode() { return true; }, async chamar(acao, esc, args) { anexos.push({ acao, args }); return { documento: { id: `doc-${anexos.length}` }, situacaoDocumental: extra.situacaoApos ?? "NF_RECEBIDA" }; } };
  let i = 0;
  const extrator = { async extrair() { return leituras[Math.min(i++, leituras.length - 1)](); } };
  const e = criarEntregadoresMova({ cfg: CFG, porta, armazenamento, extrator, operacional, obterEvidencia: async () => new Uint8Array([37, 80, 68, 70]), relogio: () => new Date("2026-11-23T13:00:00Z"), leitorDeNota: extra.leitorDeNota ?? null, leitorNotaIa: extra.leitorNotaIa ?? null });
  return { e, a, enviados, fechamentos, anexos };
}
const notas = (s) => s.a.notasEntregador.listar({ organizacaoId: ORG, unidadeId: ALFA });

const PRINT = () => base({ tipoDocumento: "RELATORIO_VENDAS", intencao: "OUTRA", valorCentavos: 128700, competencia: null, dataEmissao: null, favorecido: "Empresa Alfa Sintética", confianca: "ALTA" });

test("NN-1 print/relatório lido como não-nota: não anexa, não avisa o grupo, recusa com explicação e a semana segue aguardando", async () => {
  const s = montar([async () => PRINT()]);
  const r = await s.e.atender({ ...evento("b"), tipo: "imagem", midia: { mime: "image/jpeg", referencia: "mova/evidencias/sint", sha256: "b".repeat(64) } }, grupo);
  assert.deepEqual([r.decisao, r.motivo], ["BLOQUEADO", "NAO_E_NOTA_FISCAL"]);
  assert.match(r.resposta, /não é uma nota fiscal/);
  assert.equal(s.anexos.length, 0, "nada anexado no Financeiro");
  assert.equal(s.enviados.filter((x) => x.grupoId === GRUPO_ALFA || x.destino === GRUPO_ALFA).length, 0, "o grupo não recebe 'nota anexada'");
  const [n] = await notas(s);
  assert.equal(n.estado, "RECUSADA"); assert.equal(n.motivo, "NAO_E_NOTA_FISCAL");
  assert.equal(s.fechamentos[0].situacaoDocumental, "AGUARDANDO_NF");
});
test("NN-2 a nota fiscal verdadeira enviada depois segue o fluxo normal (anexada)", async () => {
  const s = montar([async () => PRINT(), async () => NOTA()]);
  await s.e.atender({ ...evento("c"), tipo: "imagem", midia: { mime: "image/jpeg", referencia: "mova/evidencias/sint", sha256: "c".repeat(64) } }, grupo);
  const r = await s.e.atender(evento("d"), grupo);
  assert.equal(r.motivo, "NOTA_ANEXADA");
  assert.equal(s.anexos.length, 1);
});

import { respostaDeImagemNaoFiscal } from "../../src/modules/mova-financeiro/dominio/entregadores.js";
test("NN-3 o print de dúvida é respondido: a soma das duas empresas é explicada (caso real 07/12: 802 + 485 = 1.287)", () => {
  const f = (v, e) => ({ ...F, semanaInicio: "2026-11-30", semanaFim: "2026-12-06", valorCentavos: v, entregas: e });
  const m = respostaDeImagemNaoFiscal({ valorLido: 128700, secoes: [{ empresa: "Empresa Beta", f: f(80200, 88) }, { empresa: "Empresa Alfa", f: f(48500, 55) }] });
  assert.match(m, /não anexei nada/);
  assert.match(m, /R\$ 1\.287,00\) é a SOMA/);
  assert.match(m, /Empresa Beta: R\$ 802,00 \(88 entrega/);
  assert.match(m, /Empresa Alfa: R\$ 485,00 \(55 entrega/);
  assert.match(m, /cada uma precisa da sua própria nota fiscal/);
  const um = respostaDeImagemNaoFiscal({ valorLido: 48500, secoes: [{ empresa: "Empresa Alfa", f: f(48500, 55) }] });
  assert.match(um, /confere com o seu fechamento/);
  const nao = respostaDeImagemNaoFiscal({ valorLido: 99900, secoes: [{ empresa: "Empresa Alfa", f: f(48500, 55) }] });
  assert.match(nao, /não batem com o da imagem/);
  assert.doesNotMatch(nao, /confere/);
});

test("NN-4 caso real 07/12: o print foi anexado e o Financeiro REJEITOU — a nota verdadeira enviada depois é anexada (não fica 'já tem nota')", async () => {
  const s = montar([async () => NOTA()], { situacaoDocumental: "NF_REJEITADA" });
  const { nota } = await s.a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: ENT.chave, semanaInicio: F.semanaInicio, sha256: "e".repeat(64), eventoId: "ev-print" });
  await s.a.notasEntregador.concluir(nota.id, { estado: "ANEXADA", documentoId: "doc-print", situacaoDocumental: "NF_RECEBIDA" });
  const r = await s.e.atender(evento("f"), grupo);
  assert.equal(r.motivo, "NOTA_ANEXADA");
  assert.equal(s.anexos.length, 1);
});
// Mesmo entregador em DUAS empresas (o caso real): a semana rejeitada da Alfa tem que voltar a aceitar nota pelo WhatsApp.
const BETA = "eeeeeeee-0000-4000-8000-0000000000b2";
const CFG2 = Object.freeze({ ...CFG,
  unidades: [...CFG.unidades, { organizacaoId: ORG, unidadeId: BETA, nome: "Loja Beta Sintética", empresa: "Empresa Beta Sintética", documentos: ["44555666000199"] }],
  gruposAutorizados: [CFG.gruposAutorizados[0], { ...CFG.gruposAutorizados[1], unidades: [ALFA, BETA], entregadores: [{ chave: ENT.chave, unidadeId: ALFA, nome: ENT.nome }, { chave: ENT.chave, unidadeId: BETA, nome: ENT.nome }] }],
  entregadores: [ENT, { ...ENT, unidadeId: BETA }] });
function montarDuas(leitura, sitAlfa, sitBeta) {
  const a = criarArmazenamentoMemoria({ relogio: () => new Date("2026-11-23T13:00:00Z") });
  const fech = { [ALFA]: [{ ...F, situacaoDocumental: sitAlfa }], [BETA]: [{ ...F, valorCentavos: 80000, situacaoDocumental: sitBeta }] };
  const porta = { async ler(nome, esc, args) {
    const l = fech[esc.unidadeId];
    if (nome === "detalharFechamentoDoEntregador") return l.find((x) => x.semanaInicio === args.inicio);
    if (nome === "consultarEntregador" || nome === "consultarEntregadoresProprios") return { fechamentos: l };
    throw new Error(`leitura inesperada ${nome}`);
  } };
  const anexos = [];
  const operacional = { identidade: "svc", async pode() { return true; }, async chamar(acao, esc, args) { anexos.push({ unidadeId: esc.unidadeId, args }); return { documento: { id: "d" }, situacaoDocumental: "NF_RECEBIDA" }; } };
  const e = criarEntregadoresMova({ cfg: CFG2, porta, armazenamento: a, extrator: { extrair: async () => leitura() }, operacional, obterEvidencia: async () => new Uint8Array([37, 80, 68, 70]), relogio: () => new Date("2026-11-23T13:00:00Z") });
  return { e, a, anexos, grupo: CFG2.gruposAutorizados[1] };
}
test("NN-5 duas empresas: depois que o Financeiro REJEITA o print anexado na Alfa, a NFS-e da Alfa enviada pelo WhatsApp é anexada na Alfa", async () => {
  const s = montarDuas(() => NOTA(), "NF_REJEITADA", "NF_APROVADA");
  const { nota } = await s.a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: ENT.chave, semanaInicio: F.semanaInicio, sha256: "e".repeat(64), eventoId: "ev-print" });
  await s.a.notasEntregador.concluir(nota.id, { estado: "ANEXADA", documentoId: "doc-print", situacaoDocumental: "NF_RECEBIDA" });
  const r = await s.e.atender(evento("f"), s.grupo);
  assert.equal(r.motivo, "NOTA_ANEXADA");
  assert.deepEqual(s.anexos.map((x) => x.unidadeId), [ALFA]);
});

// ---------------------------------------------------------------- 07/12: foto / PDF de impressão → leitura por IA + dica do PDF original
import { DICA_PDF_ORIGINAL } from "../../src/modules/mova-financeiro/aplicacao/entregadoresMova.js";
import { leituraDaNotaPorImagem, criarLeitorNotaImagemAnthropic } from "../../src/modules/mova-financeiro/ia/notaFiscalImagem.js";
const LIDA = Object.freeze({ chaveAcesso: "1".repeat(50), numero: "124", competencia: "2026-11-22", emissao: "2026-11-23", prestador: { documento: "11222333000181", nome: "X" }, tomador: { documento: "11222333000181", nome: "Y" }, valorCentavos: 45000 });
const imagem = (sha) => ({ ...evento(sha), tipo: "imagem", midia: { mime: "image/jpeg", referencia: "mova/evidencias/sint", sha256: sha.repeat(64) } });

test("NI-1 foto da nota: a leitura da IA vai junto no anexo e, sem liberação, o entregador recebe a dica do PDF original", async () => {
  const chamadas = [];
  const s = montar([async () => NOTA()], {}, { leitorNotaIa: { async ler(x) { chamadas.push(x.midia.mime); return LIDA; } } });
  const r = await s.e.atender(imagem("1"), grupo);
  assert.equal(r.motivo, "NOTA_ANEXADA");
  assert.deepEqual(chamadas, ["image/jpeg"]);
  assert.deepEqual(s.anexos[0].args.leituraAssistida, LIDA);
  assert.ok(r.resposta.endsWith(DICA_PDF_ORIGINAL));
});
test("NI-2 foto liberada na hora (leitura confere): sem dica; PDF original: sem IA e sem dica; IA falhou: anexa assim mesmo", async () => {
  const lib = montar([async () => NOTA()], {}, { situacaoApos: "LIBERADO_PAGAMENTO", leitorNotaIa: { async ler() { return LIDA; } } });
  const r1 = await lib.e.atender(imagem("2"), grupo);
  assert.ok(!r1.resposta.includes("Dica:"));
  let usou = false;
  const pdf = montar([async () => NOTA()], {}, { leitorDeNota: () => ({ modelo: "DANFSE_NACIONAL", numero: "1", valorCentavos: 45000, prestador: {}, tomador: {} }), leitorNotaIa: { async ler() { usou = true; return LIDA; } } });
  const r2 = await pdf.e.atender(evento("3"), grupo);
  assert.equal(r2.motivo, "NOTA_ANEXADA"); assert.equal(usou, false); assert.ok(!r2.resposta.includes("Dica:"));
  const falha = montar([async () => NOTA()], {}, { leitorNotaIa: { async ler() { throw new Error("IA_INDISPONIVEL"); } } });
  const r3 = await falha.e.atender(imagem("4"), grupo);
  assert.equal(r3.motivo, "NOTA_ANEXADA"); assert.equal(falha.anexos[0].args.leituraAssistida, undefined);
});
test("NI-3 transcrição da IA → leitura: datas, centavos e dígitos estritos; não-NFS-e ou ilegível = null", () => {
  const s = { ehNfse: true, legivel: true, chaveAcesso: "2211 0012 ...", numero: "124", competencia: "15/11/2026", emissao: "16/11/2026", prestadorDocumento: "11.222.333/0001-81", prestadorNome: "Fulano",
    tomadorDocumento: "44.555.666/0001-99", tomadorNome: "Empresa", tomadorNaoIdentificado: false, valorTotal: "1.234,50", valorLiquido: "", descricao: "entregas de 09/11/2026 a 15/11/2026" };
  const l = leituraDaNotaPorImagem(s);
  assert.deepEqual([l.competencia, l.emissao, l.valorCentavos, l.valorLiquidoCentavos, l.prestador.documento, l.tomador.documento, l.periodo], ["2026-11-15", "2026-11-16", 123450, null, "11222333000181", "44555666000199", { inicio: "2026-11-09", fim: "2026-11-15" }]);
  assert.equal(leituraDaNotaPorImagem({ ...s, valorTotal: "uns 1200" }).valorCentavos, null, "valor fora do padrão: nunca aproximado");
  assert.equal(leituraDaNotaPorImagem({ ...s, ehNfse: false }), null);
  assert.equal(leituraDaNotaPorImagem({ ...s, legivel: false }), null);
});
test("NI-4 leitor Anthropic: PDF vai como documento, foto como imagem; saída estruturada e modelo permitido", async () => {
  const pedidos = [];
  const cliente = { beta: { messages: { async create(p) { pedidos.push(p); return { model: p.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ ehNfse: false, legivel: true }) }] }; } } } };
  const l = criarLeitorNotaImagemAnthropic({ cliente, obterEvidencia: async () => new Uint8Array([1, 2]) });
  assert.equal(await l.ler({ midia: { mime: "application/pdf", referencia: "r" } }), null);
  await l.ler({ midia: { mime: "image/png", referencia: "r" } });
  assert.deepEqual(pedidos.map((p) => p.messages[0].content[0].type), ["document", "image"]);
  assert.equal(pedidos[0].output_config.format.type, "json_schema");
  await assert.rejects(l.ler({ midia: { mime: "audio/ogg", referencia: "r" } }));
});
