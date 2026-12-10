// MOVA — 10/12: boletos do grupo direto no calendário. Dados SINTÉTICOS; IA simulada; nada sai para o WhatsApp.
// (1) boleto/guia + "agendar pagamento … dia X" vira CONTA A PAGAR com a data dita (nunca pagamento; texto puro segue bloqueado);
// (2) conta já registrada (mesmo valor com vencimento a até 5 dias, mesmo nº do documento, mesmo boleto) não vira conta nova;
// (3) comprovante de conta já quitada COM JUROS é o mesmo pagamento (DUPLICADO);
// (4) marca inequívoca (cadastro consultado, uma só loja com a marca) identifica a loja na primeira mensagem;
// (5) o bloqueio de aplicação é calculado na leitura, com o cadastro de hoje.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALFA, GRUPO, ORG, base, cenario, gw, t } from "./helpers/operacao.js";
import { validarConfiguracao } from "../../src/modules/mova-financeiro/index.js";
import { RESULTADO_UNIDADE, resolverUnidade } from "../../src/modules/mova-financeiro/dominio/unidade.js";
import { bloqueioDeAplicacaoAtual } from "../../src/modules/mova-financeiro/dominio/configuracao.js";
import { leituraDaPendencia } from "../../src/modules/mova-financeiro/infra/postgres.js";
import {
  JANELA_CONTA_DUPLICADA_DIAS, contaJaRegistrada, dataAgendadaDaLegenda, observacaoDoAgendamento, quitadaComEncargo, reinterpretarAgendamento,
} from "../../src/modules/mova-financeiro/dominio/contaAgendada.js";

// Boleto SINTÉTICO (banco 001) com DV geral correto: R$ 400,00, vencimento 30/10/2026 (mesmo do teste do Banco do iFood).
const B400 = "00191161500000400000000000000000000000000123";
const pdf = (marca) => `%PDF-1.4\n% guia sintetica ${marca}\n%%EOF\n`;
const compat = (t) => /sintetico/i.test(t.fornecedor?.nome ?? "");
const conta = (x) => ({ id: "c1", situacao: "EM_ABERTO", valorOriginalCentavos: 4370, pagoCentavos: 0, saldoCentavos: 4370, vencimento: "2026-12-09", descricao: "Guia sintética", fornecedor: { nome: "Fornecedor Sintetico" }, ...x });

// ---------------------------------------------------------------- domínio
test("BC-1 data agendada só com a palavra de ligação; ano resolvido a partir da mensagem; nada inventado", () => {
  assert.equal(dataAgendadaDaLegenda("Agendar pagamento para loja alfa dia 15/12", "2026-12-09"), "2026-12-15");
  assert.equal(dataAgendadaDaLegenda("pagar em 05/01", "2026-12-20"), "2027-01-05", "virada de ano");
  assert.equal(dataAgendadaDaLegenda("agendar para 15/12/2026", "2026-12-09"), "2026-12-15");
  assert.equal(dataAgendadaDaLegenda("guia de 15/12", "2026-12-09"), null, "sem agendar/pagar");
  assert.equal(dataAgendadaDaLegenda("agendar pagamento", "2026-12-09"), null, "sem data");
  assert.equal(dataAgendadaDaLegenda("pagar dia 31/02", "2026-12-09"), null, "data inválida");
});

test("BC-2 boleto + PEDIR_PAGAMENTO ⇒ REGISTRAR_CONTA com a data dita; comprovante, texto puro e documento sem cobrança não mudam", () => {
  const saida = base({ tipoDocumento: "BOLETO", intencao: "PEDIR_PAGAMENTO", valorCentavos: 4370, vencimento: "2026-12-09", camposAusentes: [] });
  const r = reinterpretarAgendamento({ saida, legenda: "Agendar pagamento para loja alfa dia 15/12", dataMensagem: "2026-12-09", comDocumento: true });
  assert.deepEqual([r.intencao, r.tipoDocumento, r.vencimento], ["REGISTRAR_CONTA", "BOLETO", "2026-12-15"]);
  assert.deepEqual({ ...r.agendamento }, { agendadoPara: "2026-12-15", vencimentoImpresso: "2026-12-09" });
  assert.equal(observacaoDoAgendamento(r.agendamento), "pagamento agendado no grupo para 15/12/2026; vencimento impresso 09/12/2026");
  // sem data dita: o vencimento impresso
  assert.equal(reinterpretarAgendamento({ saida, legenda: "pagar esse boleto", dataMensagem: "2026-12-09", comDocumento: true }).vencimento, "2026-12-09");
  // guia lida como OUTRO só vale com linha digitável conferida
  assert.equal(reinterpretarAgendamento({ saida: { ...saida, tipoDocumento: "OUTRO" }, legenda: "agendar", dataMensagem: "2026-12-09", comDocumento: true }), null);
  assert.equal(reinterpretarAgendamento({ saida: { ...saida, tipoDocumento: "OUTRO", linhaDigitavel: B400 }, legenda: "agendar", dataMensagem: "2026-10-01", comDocumento: true }).tipoDocumento, "BOLETO");
  for (const x of [{ tipoDocumento: "COMPROVANTE_PAGAMENTO" }, { valorCentavos: null }, { intencao: "PEDIR_EXCLUSAO" }]) {
    assert.equal(reinterpretarAgendamento({ saida: { ...saida, ...x }, legenda: "agendar dia 15/12", dataMensagem: "2026-12-09", comDocumento: true }), null, JSON.stringify(x));
  }
  assert.equal(reinterpretarAgendamento({ saida, legenda: "faça o pix dia 15/12", dataMensagem: "2026-12-09", comDocumento: false }), null, "texto puro segue bloqueado");
});

test("BC-3 conta já registrada: mesmo valor com vencimento a até 5 dias (aberta ou quitada); 6 dias, cancelada ou outro fornecedor não", () => {
  const achar = (todas, x = {}) => contaJaRegistrada({ todas, valorCentavos: 4370, vencimento: "2026-12-12", favorecido: "Fornecedor Sintetico", compativel: compat, ...x });
  assert.equal(JANELA_CONTA_DUPLICADA_DIAS, 5);
  assert.equal(achar([conta()])?.motivo, "MESMO_VALOR_E_VENCIMENTO_PROXIMO");
  assert.equal(achar([conta({ situacao: "PAGO", saldoCentavos: 0, pagoCentavos: 4500 })])?.conta.id, "c1", "quitada com juros: o valor ORIGINAL é o do boleto");
  assert.equal(achar([conta({ vencimento: "2026-12-18" })]), null, "6 dias");
  assert.equal(achar([conta({ situacao: "CANCELADO" })]), null);
  assert.equal(achar([conta({ fornecedor: { nome: "Outra Empresa" } })]), null, "favorecido informado e incompatível");
  assert.equal(achar([conta({ vencimento: "2026-12-15" })], { vencimento: "2026-12-20", vencimentosExtras: ["2026-12-14"] })?.conta.id, "c1", "pela data agendada OU pelo vencimento impresso");
  // mesmo nº do documento (6+ dígitos) na descrição da conta, qualquer vencimento
  assert.equal(achar([conta({ vencimento: "2027-03-01", descricao: "NF 700123 guia" })], { identificador: "700123" })?.motivo, "MESMO_IDENTIFICADOR");
  assert.equal(achar([conta({ vencimento: "2027-03-01", descricao: "NF 700123 guia" })], { identificador: "813" }), null, "identificador curto não basta");
  // mesmo boleto pela linha digitável (valor nominal + vencimento do código de barras)
  assert.equal(contaJaRegistrada({ todas: [conta({ valorOriginalCentavos: 40000, vencimento: "2026-10-30" })], valorCentavos: 40000, vencimento: null, linhaDigitavel: B400, compativel: () => false })?.motivo, "MESMA_LINHA_DIGITAVEL");
});

test("BC-4 comprovante de conta quitada COM JUROS: o mesmo pagamento só com fornecedor compatível ou o mesmo boleto", () => {
  const quitada = conta({ situacao: "PAGO", valorOriginalCentavos: 850000, pagoCentavos: 912345, saldoCentavos: 0, vencimento: "2026-11-28" });
  const q = (x = {}) => quitadaComEncargo({ todas: [quitada], valorCentavos: 912345, dataPagamento: "2026-11-30", compativel: compat, ...x });
  assert.equal(q()?.motivo, "QUITADA_COM_ENCARGO");
  assert.equal(q({ compativel: () => false }), null, "só o valor nunca basta");
  assert.equal(q({ valorCentavos: 850000 }), null, "valor igual ao original é o fluxo normal (buscarSemelhantes)");
  assert.equal(q({ dataPagamento: "2027-01-30" }), null, "longe do vencimento");
  assert.equal(quitadaComEncargo({ todas: [conta({ ...quitada, situacao: "EM_ABERTO", saldoCentavos: 100 })], valorCentavos: 912345, dataPagamento: "2026-11-30", compativel: compat }), null, "conta aberta não é quitada");
});

test("BC-5 marca inequívoca identifica a loja com o cadastro CONSULTADO; marca de rede, cadastro indisponível e conflito continuam perguntando", () => {
  const ORG_S = "aaaaaaaa-0000-4000-8000-000000000001"; const ORG_G = "aaaaaaaa-0000-4000-8000-000000000002";
  const SANDUBA = "bbbbbbbb-0000-4000-8000-0000000000a1"; const GELATO = "bbbbbbbb-0000-4000-8000-0000000000b1"; const NORTE = "bbbbbbbb-0000-4000-8000-0000000000a2";
  const fontes = { situacao: "CONFIRMADA", sistemaDeLoja: "SAIPOS", plataformas: ["IFOOD"], anotaAiPelaSaipos: false };
  const cfg = (situacao) => validarConfiguracao({
    modo: "SIMULACAO", identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000000a2" },
    unidades: [
      { organizacaoId: ORG_S, unidadeId: SANDUBA, nome: "Sanduba Centro", apelidos: ["sanduba", "sanduba centro"], fontes },
      { organizacaoId: ORG_G, unidadeId: GELATO, nome: "Gelato no Ponto Centro", apelidos: ["gelato", "gelato centro", "gelato no ponto"], fontes },
    ],
    gruposAutorizados: [{ grupoId: "120000000000000001@g.us", unidades: [SANDUBA, GELATO], acesso: "ABERTO", multiempresa: true }],
    unidadesNaoHabilitadas: situacao === "CONSULTADO" ? [{ organizacaoId: ORG_S, unidadeId: NORTE, nome: "Matriz Sanduba Norte Shopping" }] : [],
    cadastroDeUnidades: situacao,
  });
  const r = (c, texto) => resolverUnidade({ cfg: c, grupo: { unidades: [SANDUBA, GELATO] }, textos: [texto] });
  const ok = r(cfg("CONSULTADO"), "Morangos gelato no ponto");
  assert.deepEqual([ok.resultado, ok.unidade?.unidadeId], [RESULTADO_UNIDADE.IDENTIFICADA, GELATO]);
  assert.equal(r(cfg("CONSULTADO"), "conta de luz sanduba").resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA, "marca com outra loja conhecida");
  assert.equal(r(cfg("INDISPONIVEL"), "Morangos gelato no ponto").resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA, "sem cadastro consultado");
  assert.equal(r(cfg("CONSULTADO"), "Rescisão a pagar dia 10/12").resultado, RESULTADO_UNIDADE.NAO_IDENTIFICADA, "sem loja nenhuma: pergunta");
  assert.equal(r(cfg("CONSULTADO"), "gelato no ponto aeroporto").evidencia, "LOJA_DESCONHECIDA", "marca + lugar de outra loja");
  assert.equal(r(cfg("CONSULTADO"), "gelato no ponto e sanduba norte shopping").resultado, RESULTADO_UNIDADE.NAO_HABILITADA, "loja não habilitada citada: bloqueia");
});

test("BC-6 bloqueio de aplicação na LEITURA: conta a pagar nunca depende das fontes; receita sim; proposta decidida mantém o gravado", () => {
  const cfg = { unidades: [{ unidadeId: "u1", fontes: { situacao: "A_CONFIRMAR" } }] };
  const b = (x) => bloqueioDeAplicacaoAtual(cfg, { unidadeId: "u1", estado: "AGUARDANDO_REVISAO", bloqueioGravado: "REQUISITOS_FINANCEIROS_INCOMPLETOS", ...x });
  assert.equal(b({ tipo: "NOVA_OBRIGACAO" }), null, "flag antigo congelado deixa de valer");
  assert.equal(b({ tipo: "DESPESA_PAGA" }), null);
  assert.equal(b({ tipo: "RECEITA_SINTETICA" }), "REQUISITOS_FINANCEIROS_INCOMPLETOS");
  assert.equal(b({ tipo: "NOVA_OBRIGACAO", estado: "REJEITADA" }), "REQUISITOS_FINANCEIROS_INCOMPLETOS");
  assert.equal(bloqueioDeAplicacaoAtual({ unidades: [{ unidadeId: "u1", fontes: { situacao: "CONFIRMADA" } }] }, { unidadeId: "u1", tipo: "RECEITA_SINTETICA", estado: "AGUARDANDO_REVISAO" }), null);
});

test("BC-7 leitura da pendência na Caixa: só os campos da conta, nunca o evento nem a pergunta", () => {
  const l = leituraDaPendencia({ tipoDocumento: "BOLETO", intencao: "REGISTRAR_CONTA", valorCentavos: 45000, vencimento: "2026-12-10", favorecido: "Fornecedor Sintetico", evento: { texto: "x" }, divergencia: { tipo: "UNIDADE" }, pagador: "SEGREDO" });
  assert.deepEqual(l, { tipoDocumento: "BOLETO", intencao: "REGISTRAR_CONTA", valorCentavos: 45000, vencimento: "2026-12-10", favorecido: "Fornecedor Sintetico", fonte: "PENDENCIA" });
  assert.equal(leituraDaPendencia(null), null);
  assert.equal(leituraDaPendencia({}), null);
});

// ---------------------------------------------------------------- motor (banco isolado)
const GUIA = (x = {}) => base({ tipoDocumento: "BOLETO", intencao: "PEDIR_PAGAMENTO", valorCentavos: 4370, vencimento: "2026-10-14", dataEmissao: "2026-10-10",
  favorecido: "Fornecedor Sintético", competencia: "2026-10", categoriaSugerida: "INSUMOS", ...x });
const propostas = (s) => s.mova.armazenamento.propostas.listar({ organizacaoId: ORG, unidadeId: ALFA });

t("BC-8 caso real (sintético): guia + 'Agendar pagamento para alfa dia 20/10' ⇒ proposta de CONTA A PAGAR com vencimento 20/10, nada pago", async () => {
  const s = await cenario({ responder: () => GUIA() });
  await s.enviar(gw({ texto: "Agendar pagamento para loja alfa dia 20/10", doc: pdf("BC8"), grupo: GRUPO }));
  const h = await s.ultima();
  assert.notEqual(h.decisao, "BLOQUEADO", `não é pedido de pagamento ao MOVA (${h.motivo})`);
  const [p] = await propostas(s);
  assert.ok(p, `proposta criada (decisão ${h.decisao}:${h.motivo})`);
  assert.equal(p.tipo, "NOVA_OBRIGACAO");
  assert.equal(p.datas.vencimento, "2026-10-20");
  assert.match(p.comando.entrada.observacao ?? "", /agendado no grupo para 20\/10\/2026; vencimento impresso 14\/10\/2026/);
  assert.equal((await s.m.nucleo.consultarRegistros(s.c(ORG, ALFA), { tipo: "LIQUIDACAO" })).length, 0, "nenhum pagamento");
});

t("BC-9 a mesma guia já registrada (mesmo valor, vencimento 3 dias depois) ⇒ DUPLICADO, nenhuma proposta nova", async () => {
  const s = await cenario({ responder: () => GUIA({ intencao: "REGISTRAR_CONTA" }) });
  await s.conta("2026-10-17", 4370);
  await s.enviar(gw({ texto: "guia da loja alfa", doc: pdf("BC9") }));
  const h = await s.ultima();
  assert.deepEqual([h.decisao, h.motivo], ["DUPLICADO", "OBRIGACAO_JA_REGISTRADA"]);
  assert.equal((await propostas(s)).length, 0);
});

t("BC-10 documento que NÃO é cobrança (comprovante) com pedido de pagamento continua BLOQUEADO: nada criado", async () => {
  const s = await cenario({ responder: () => GUIA({ tipoDocumento: "COMPROVANTE_PAGAMENTO", vencimento: null }) });
  await s.enviar(gw({ texto: "agendar pagamento da loja alfa dia 20/10", doc: pdf("BC10") }));
  const h = await s.ultima();
  assert.deepEqual([h.decisao, h.motivo], ["BLOQUEADO", "INTENCAO_PROIBIDA:PEDIR_PAGAMENTO"]);
  assert.equal((await propostas(s)).length, 0);
});

test("BC-11 documento do pagador EXCLUSIVO da loja identifica a loja mesmo com outras lojas da empresa; sem a marca, pergunta", async () => {
  const { validarConfiguracao } = await import("../../src/modules/mova-financeiro/index.js");
  const { resolverUnidade } = await import("../../src/modules/mova-financeiro/dominio/unidade.js");
  const O = "00000000-0000-4000-8000-00000000000f", L = "00000000-0000-4000-8000-0000000000f1", G = "120000000000000077@g.us";
  const fontes = { situacao: "CONFIRMADA", sistemaDeLoja: "SAIPOS", plataformas: ["IFOOD"], anotaAiPelaSaipos: false };
  const montar = (exclusivo) => validarConfiguracao({ modo: "SIMULACAO", identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000000f2" },
    unidades: [{ organizacaoId: O, unidadeId: L, nome: "Loja Alfa", apelidos: ["alfa"], fontes, pagadores: [{ documento: "11222333000181", ...(exclusivo ? { exclusivoDaLoja: true } : {}) }] }],
    gruposAutorizados: [{ grupoId: G, unidades: [L], acesso: "ABERTO" }],
    unidadesNaoHabilitadas: [{ organizacaoId: O, unidadeId: "00000000-0000-4000-8000-0000000000f3", nome: "Loja Beta" }], cadastroDeUnidades: "CONSULTADO" });
  const r = (cfg) => resolverUnidade({ cfg, grupo: { unidades: [L] }, textos: [], documentoPagador: "11.222.333/0001-81" });
  assert.equal(r(montar(false)).resultado, "UNIDADE_NAO_IDENTIFICADA");
  const x = r(montar(true));
  assert.deepEqual([x.resultado, x.unidade?.unidadeId, x.evidencia], ["IDENTIFICADA", L, "DOCUMENTO_EXCLUSIVO_DO_PAGADOR"]);
});

test("BC-12 a IA sugerir a outra empresa não vence o CNPJ exclusivo do pagador nem a resposta da pessoa; sem elas, o conflito continua", async () => {
  const { validarConfiguracao } = await import("../../src/modules/mova-financeiro/index.js");
  const { resolverUnidade } = await import("../../src/modules/mova-financeiro/dominio/unidade.js");
  const O1 = "00000000-0000-4000-8000-00000000010f", L1 = "00000000-0000-4000-8000-0000000001f1";
  const O2 = "00000000-0000-4000-8000-00000000020f", L2 = "00000000-0000-4000-8000-0000000002f1";
  const G = "120000000000000078@g.us";
  const fontes = { situacao: "CONFIRMADA", sistemaDeLoja: "SAIPOS", plataformas: ["IFOOD"], anotaAiPelaSaipos: false };
  const cfg = validarConfiguracao({ modo: "SIMULACAO", identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000001f2" },
    unidades: [
      { organizacaoId: O1, unidadeId: L1, nome: "Sanduba Centro", apelidos: ["sanduba", "sanduba centro"], fontes, pagadores: [{ nome: "SANDUBA LTDA" }, { documento: "11222333000181", exclusivoDaLoja: true }] },
      { organizacaoId: O2, unidadeId: L2, nome: "Gelato Centro", apelidos: ["gelato", "gelato centro"], fontes, pagadores: [{ nome: "GELATO LTDA" }] }],
    gruposAutorizados: [{ grupoId: G, unidades: [L1, L2], acesso: "ABERTO", multiempresa: true }],
    unidadesNaoHabilitadas: [{ organizacaoId: O1, unidadeId: "00000000-0000-4000-8000-0000000001f3", nome: "Sanduba Shopping" }], cadastroDeUnidades: "CONSULTADO" });
  const r = (x) => resolverUnidade({ cfg, grupo: { unidades: [L1, L2] }, sugestaoIa: "Gelato Centro", ...x });
  const a = r({ textos: ["senha: 1234"], pagador: "SANDUBA LTDA", documentoPagador: "11.222.333/0001-81" });
  assert.deepEqual([a.resultado, a.unidade?.unidadeId, a.evidencia], ["IDENTIFICADA", L1, "DOCUMENTO_EXCLUSIVO_DO_PAGADOR"]);
  const b = r({ textos: ["Sanduba Centro"], marcaBasta: true });
  assert.deepEqual([b.resultado, b.unidade?.unidadeId, b.evidencia], ["IDENTIFICADA", L1, "RESPOSTA_DA_PESSOA"]);
  assert.equal(r({ textos: ["Sanduba Centro"] }).resultado, "UNIDADE_CONFLITANTE", "sem ser resposta à pergunta, a divergência com a IA continua parando");
  assert.equal(r({ textos: ["senha: 1234"], pagador: "SANDUBA LTDA" }).resultado, "UNIDADE_CONFLITANTE", "só o nome do pagador não vence a IA");
});
