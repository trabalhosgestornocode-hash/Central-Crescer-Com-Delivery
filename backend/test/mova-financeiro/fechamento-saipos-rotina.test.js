// Financeiro 3.0 — ROTINA do fechamento SAIPOS por imagens no grupo do Açaí (MOVA). Leitor de imagem SIMULADO (respostas no formato
// da IA, valores como texto), Financeiro v2 real em memória, banco do MOVA no PostgreSQL isolado. Tudo SINTÉTICO: nenhuma imagem,
// frente de caixa, valor ou pessoa real. A homologação com imagens REAIS continua pendente (nenhuma recebida).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ROTINA, centavosDoTexto, criarLeiturasFechamentoMemoria, leituraDaIa, validarConfiguracao } from "../../src/modules/mova-financeiro/index.js";
import { JANELA_COMPLEMENTO_MS, consolidarSessao, prontaParaConfirmar } from "../../src/modules/financeiro-v2/dominio/fechamentoPorImagem.js";
import { AGORA, TODAS, ctx } from "../financeiro-v2/helpers/cenario.js";
import { ALFA, CONFIG, FIN, GRUPO, OPER, ORG, cenario, gw, t } from "./helpers/operacao.js";

const GRUPO_ACAI = "120363000000000277@g.us";
const ESTRANHO = "5500000000288@s.whatsapp.net";
const comRotina = (extra = {}) => ({
  ...CONFIG,
  gruposAutorizados: [...CONFIG.gruposAutorizados, { grupoId: GRUPO_ACAI, unidades: [ALFA], acesso: "LISTA", politicaResposta: "GRUPO_FINANCEIRO", rotina: ROTINA.FECHAMENTO_SAIPOS_IMAGENS,
    participantes: [{ ids: [FIN], perfil: "FINANCEIRO" }, { ids: [OPER], perfil: "OPERACIONAL" }], ...extra }],
});
const REGRAS = { consolidarSessao, prontaParaConfirmar, janelaMs: JANELA_COMPLEMENTO_MS };
// Respostas SIMULADAS da IA (o que ela transcreveria): página 1 com cabeçalho e dinheiro; página 2 sem cabeçalho.
const PAG1 = { ehFechamentoSaipos: true, legivel: true, fechamentoConfirmado: false, camposIlegiveis: [], confianca: { geral: 97 },
  cabecalho: { idFrenteCaixa: "90000007", data: "14/10/2026", horaAbertura: "11:00", horaFechamento: null, observacaoAbertura: null, observacaoFechamento: null },
  dinheiro: { abertura: "106,00", vendas: "200,00", sangrias: "50,00", reforcos: "0,00", transferencias: "0,00", esperado: "256,00", contado: "256,00", diferenca: "0,00" },
  modalidades: [{ nome: "Crédito Visa", esperado: "100,00", informado: "100,00" }], totais: { esperado: null, informado: null, diferenca: null } };
const PAG2 = { ...PAG1, cabecalho: { idFrenteCaixa: null, data: null, horaAbertura: null, horaFechamento: null, observacaoAbertura: null, observacaoFechamento: null },
  dinheiro: Object.fromEntries(Object.keys(PAG1.dinheiro).map((k) => [k, null])), modalidades: [{ nome: "Pago Online", esperado: "30,00", informado: "30,00" }],
  totais: { esperado: "586,00", informado: "586,00", diferenca: "0,00" } };

async function montar({ ligada = true, respostas = [], membros = null } = {}) {
  const fila = [...respostas];
  const enviadas = [];
  let agora = new Date(AGORA); // relógio dos testes: 15/10/2026 (o caixa é de 14/10)
  const s = await cenario({
    config: comRotina(),
    extras: ({ m }) => (ligada ? { fechamentoSaipos: {
      leitor: { ler: async () => fila.shift() ?? { ehFechamentoSaipos: false } },
      registrarFechamento: (escopo, e) => m.nucleo.registrarFechamentoPorImagem(ctx(escopo.organizacaoId, escopo.unidadeId, TODAS), e),
      enviar: async (grupoId, texto) => { enviadas.push({ grupoId, texto }); },
      regras: REGRAS, relogio: () => agora,
      // Lógica da rotina com o armazenamento em memória e `enviar` direto; a persistência (0032) é provada em fechamento-saipos-persistencia.
      armazenamento: criarLeiturasFechamentoMemoria(),
    } } : {}),
  });
  const cx = ctx(ORG, ALFA, TODAS);
  await s.m.nucleo.configurarUnidade(cx, { nomeExibicao: "Loja Alfa", justificativa: "Teste sintético." });
  await s.m.nucleo.definirFundoFixo(cx, { valorCentavos: 10600, vigenteDesde: "2026-10-01", justificativa: "Fundo fixo sintético." });
  if (membros) await s.mova.armazenamento.membros.registrar({ grupoId: GRUPO_ACAI, membros, verificadoEm: agora.toISOString() });
  const imagem = (n, de = OPER) => gw({ imagem: Buffer.from(`imagem-sintetica-${n}`), grupo: GRUPO_ACAI, de });
  return { s, cx, enviadas, imagem, avancar: (ms) => { agora = new Date(agora.getTime() + ms); }, agoraIso: () => agora.toISOString(), fechamentos: async () => s.m.nucleo.consultarRegistros(cx, { tipo: "FECHAMENTO_CAIXA" }) };
}

test("FS-1 configuração: rotina só em grupo de UMA unidade com GRUPO_FINANCEIRO; sem rotina o grupo segue como sempre", () => {
  const cfg = validarConfiguracao(comRotina());
  assert.equal(cfg.gruposAutorizados.find((g) => g.grupoId === GRUPO_ACAI).rotina, "FECHAMENTO_SAIPOS_IMAGENS");
  assert.equal(cfg.gruposAutorizados.find((g) => g.grupoId === GRUPO).rotina, null, "o grupo de Contas a Pagar não ganha rotina");
  assert.throws(() => validarConfiguracao(comRotina({ unidades: [ALFA, CONFIG.unidades[1].unidadeId] })), /rotina/);
  assert.throws(() => validarConfiguracao(comRotina({ politicaResposta: "PRIVADO_RESTRITO" })), /rotina/);
  assert.throws(() => validarConfiguracao(comRotina({ rotina: "QUALQUER" })), /rotina/);
});

test("FS-2 leitura da IA: valores por regra estrita (nada aproximado), 'Dinheiro' não vira modalidade, ilegível listado", () => {
  assert.deepEqual(["1.234,56", "-3,50", "R$ 10,00", "12.34", "1,5", null].map(centavosDoTexto), [123456, -350, 1000, null, null, null]);
  const r = leituraDaIa({ ...PAG1, dinheiro: { ...PAG1.dinheiro, contado: "25G,00" }, modalidades: [...PAG1.modalidades, { nome: "Dinheiro", esperado: "256,00", informado: "256,00" }] },
    { mensagemId: "m1", hashImagem: "h1", recebidoEm: "2026-10-14T23:40:00.000Z", empresa: "LOJA" });
  assert.equal(r.leitura.dinheiro.contadoCentavos, null);
  assert.ok(r.ilegiveis.includes("dinheiro.contado"));
  assert.deepEqual(r.leitura.modalidades.map((m) => m.nome), ["Crédito Visa"]);
  assert.equal(r.leitura.cabecalho.data, "2026-10-14");
  assert.equal(leituraDaIa({ ehFechamentoSaipos: false }, {}).naoEFechamento, true);
});

t("FS-3 desligada (padrão, inclusive em produção): imagem no grupo da rotina é ignorada em silêncio; nada é lido nem registrado", async () => {
  const u = await montar({ ligada: false, respostas: [PAG1] });
  const r = await u.s.enviar(u.imagem(1));
  assert.deepEqual(r, { status: "IGNORADO", motivo: "NAO_ACIONADO" }, "descartada antes de guardar qualquer coisa, como hoje");
  assert.equal((await u.s.mova.armazenamento.historico.todos()).length, 0);
  assert.equal((await u.fechamentos()).length, 0);
  assert.equal((await u.s.saida()).length, 0, "nenhuma resposta");
});

t("FS-4 ligada: duas imagens viram UMA sessão (a 2ª sem cabeçalho complementa a do mesmo participante); repetida não soma; texto ignorado; sangria pendente; envelope à conferir", async () => {
  const u = await montar({ respostas: [PAG1, PAG2] });
  const img1 = u.imagem(1);
  await u.s.enviar(img1);
  assert.equal((await u.s.ultima()).motivo, "ROTINA_IMAGEM_REGISTRADA");
  await u.s.enviar(u.imagem(2));
  assert.equal((await u.s.ultima()).motivo, "ROTINA_IMAGEM_COMPLEMENTAR_REGISTRADA");
  await u.s.enviar({ ...u.imagem(1), mensagemId: "OUTRA-ID-MESMA-IMAGEM", eventoId: "bly:OUTRA-ID-MESMA-IMAGEM" });
  assert.equal((await u.s.ultima()).decisao, "DUPLICADO", "a mesma imagem reenviada não soma");
  assert.deepEqual(await u.s.enviar(gw({ texto: "fechei o caixa", grupo: GRUPO_ACAI, de: OPER })), { status: "IGNORADO", motivo: "NAO_ACIONADO" }, "texto da equipe: descartado, nada guardado");
  const [f] = await u.fechamentos();
  assert.deepEqual([f.data, f.caixa, f.dados.origem, f.dados.extraido.mensagens.length], ["2026-10-14", "90000007", "MOVA_PRINT", 2]);
  const sangrias = await u.s.m.nucleo.consultarRegistros(u.cx, { tipo: "SANGRIA_CAIXA" });
  assert.deepEqual(sangrias.map((x) => [x.valorCentavos, x.destino]), [[5000, "SANGRIA_DESTINO_NAO_IDENTIFICADO"]]);
  const env = await u.s.m.nucleo.consultarRegistros(u.cx, { tipo: "ENVELOPE_CAIXA" });
  assert.deepEqual(env.map((e) => [e.declaradoCentavos, e.situacao]), [[15000, "A_CONFERIR"]], "contado 256,00 − fundo 106,00");
  assert.equal((await u.s.saida()).length, 0, "nenhuma resposta imediata: só a consolidada");
  assert.equal((await u.s.m.nucleo.consultarRegistros(u.cx, { tipo: "OBRIGACAO" })).length, 0, "nenhuma despesa");
});

t("FS-5 mensagem consolidada: uma por versão, depois da janela; sem retrato dos membros sai SEM valores; com todos autorizados, com valores", async () => {
  const sem = await montar({ respostas: [PAG1] });
  await sem.s.enviar(sem.imagem(1));
  const rot = sem.s.mova.fechamentoSaipos;
  const grupo = sem.s.mova.cfg.gruposAutorizados.find((g) => g.grupoId === GRUPO_ACAI);
  assert.deepEqual(await rot.consolidar(grupo), [], "dentro da janela de complemento: espera");
  sem.avancar(JANELA_COMPLEMENTO_MS + 1000);
  const [e] = await rot.consolidar(grupo);
  assert.equal(e.comValores, false);
  assert.doesNotMatch(sem.enviadas[0].texto, /R\$/);
  assert.deepEqual(await rot.consolidar(grupo), [], "mesma versão: não repete");

  const com = await montar({ respostas: [PAG1], membros: [FIN, OPER] });
  await com.s.enviar(com.imagem(1));
  com.avancar(JANELA_COMPLEMENTO_MS + 1000);
  await com.s.mova.armazenamento.membros.registrar({ grupoId: GRUPO_ACAI, membros: [FIN], verificadoEm: com.agoraIso() });
  const [e2] = await com.s.mova.fechamentoSaipos.consolidar(com.s.mova.cfg.gruposAutorizados.find((g) => g.grupoId === GRUPO_ACAI));
  assert.equal(e2.comValores, true, e2.politica);
  assert.match(com.enviadas[0].texto, /Envelope para conferência: R\$ 150,00/);
  assert.match(com.enviadas[0].texto, /Sangrias: R\$ 50,00 — destino a confirmar \(não é despesa\)/);
});

t("FS-6 imagens problemáticas: ilegível, que não é fechamento e sem cabeçalho sem sessão anterior — nada é registrado nem inventado", async () => {
  const u = await montar({ respostas: [{ ...PAG1, legivel: false, dinheiro: Object.fromEntries(Object.keys(PAG1.dinheiro).map((k) => [k, null])), modalidades: [] }, { ehFechamentoSaipos: false }, PAG2] });
  await u.s.enviar(u.imagem(1));
  assert.equal((await u.s.ultima()).motivo, "ROTINA_IMAGEM_ILEGIVEL");
  await u.s.enviar(u.imagem(2));
  assert.equal((await u.s.ultima()).motivo, "ROTINA_IMAGEM_NAO_E_FECHAMENTO");
  await u.s.enviar(u.imagem(3));
  assert.equal((await u.s.ultima()).motivo, "ROTINA_IMAGEM_SEM_CABECALHO");
  assert.equal((await u.fechamentos()).length, 0);
});

t("FS-7 permissões e isolamento: quem não está na lista é ignorado; o grupo de Contas a Pagar continua no fluxo de sempre", async () => {
  const u = await montar({ respostas: [PAG1] });
  assert.deepEqual(await u.s.enviar(u.imagem(1, ESTRANHO)), { status: "IGNORADO", motivo: "PARTICIPANTE_NAO_AUTORIZADO" });
  assert.equal((await u.fechamentos()).length, 0);
  await u.s.conta("2026-10-16", 30000);
  await u.s.enviar(gw({ texto: "MOVA, contas a pagar da semana da alfa" }));
  assert.notEqual((await u.s.ultima()).motivo, "ROTINA_SEM_IMAGEM", "texto no grupo de Contas a Pagar não passa pela rotina");
  assert.ok((await u.s.saida()).some((x) => x.destino !== GRUPO_ACAI), "o fluxo de Contas a Pagar respondeu");
});
