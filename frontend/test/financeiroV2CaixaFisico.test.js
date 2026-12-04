// Financeiro 3.0 — telas do DINHEIRO FÍSICO e da COBERTURA DAS IMPORTAÇÕES. Os dados vêm das MESMAS funções puras que o servidor
// usa (calendário do caixa físico, posição do cofre, calendário de cobertura), com identificadores SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as cf from "../financeiro-v2/telasCaixaFisico.js";
import { coberturaDaFonte } from "../financeiro-v2/telasImportacoesCanais.js";
import { calendarioDoCaixaFisico, posicaoDoCofre } from "../../backend/src/modules/financeiro-v2/dominio/caixaFisico.js";
import { calendarioDeCobertura } from "../../backend/src/modules/financeiro-v2/importacao/incremental.js";
import { CONSULTAS } from "../../backend/src/modules/fv2-integracao/consultas.js";
import { ESCRITAS } from "../../backend/src/modules/fv2-integracao/escritas.js";

const envelopes = [
  { id: "e1", data: "2026-12-01", caixa: "90000001", origem: "MOVA_PRINT", declaradoCentavos: 14450, conferidoCentavos: null, situacao: "A_CONFERIR" },
  { id: "e2", data: "2026-12-02", caixa: "1", origem: "MANUAL", declaradoCentavos: 20000, conferidoCentavos: 20000, situacao: "CONFERIDO" },
  { id: "e3", data: "2026-12-03", caixa: "1", origem: "MANUAL", declaradoCentavos: 10000, conferidoCentavos: 10000, situacao: "CONFERIDO" },
];
const movimentos = [{ id: "m1", tipo: "DEPOSITO", situacao: "COMPROVADO", valorCentavos: 10000, alocacoes: [{ envelopeId: "e3", valorCentavos: 10000 }] }];
const payloadCaixa = () => ({
  ...calendarioDoCaixaFisico({ inicio: "2026-12-01", fim: "2026-12-31", envelopes, movimentos, porDia: new Map([["2026-12-04", { vendasEmDinheiroCentavos: 5000, sangriasCentavos: 0, reforcosCentavos: 0 }]]) }),
  cofre: posicaoDoCofre(envelopes, movimentos), movimentos, observacao: "Dinheiro físico é patrimonial.",
});

test("CF-UI-1 calendário do dinheiro físico: vermelho/amarelo/verde com ícone e texto (cor nunca é a única pista)", () => {
  const html = cf.caixaFisico(payloadCaixa(), { permissoes: [] });
  assert.match(html, /data-cf-dia="2026-12-01" data-principal="VERMELHO"/);
  assert.match(html, /data-cf-dia="2026-12-02" data-principal="AMARELO"/);
  assert.match(html, /data-cf-dia="2026-12-03" data-principal="VERDE"/);
  for (const r of ["À conferir", "Conferido", "Depositado", "Sem envelope"]) assert.ok(html.includes(r), `legenda com "${r}"`);
  assert.match(html, /aria-label="01\/12\/2026: À conferir, 1 envelope\(s\)/);
  assert.ok(!/Sem dados importados|Atualizado retroativamente/.test(html), "o calendário do caixa não mistura a legenda da cobertura");
});

test("CF-UI-2 ações exigem a permissão de conferir; sem ela, só leitura com aviso", () => {
  const dados = payloadCaixa();
  const sem = cf.caixaFisico(dados, { selecionado: "2026-12-01", permissoes: ["financeiro_v2.ver"] });
  assert.ok(!sem.includes('data-acao="/api/fv2/acoes/caixa-fisico/conferir"'));
  assert.ok(!sem.includes('data-acao="/api/fv2/acoes/caixa-fisico/deposito"'));
  assert.match(sem, /exigem a permissão/);
  const com = cf.caixaFisico(dados, { selecionado: "2026-12-01", permissoes: ["financeiro_v2.conferir_caixa_fisico"] });
  assert.ok(com.includes('data-acao="/api/fv2/acoes/caixa-fisico/conferir"'), "conferência do envelope à conferir");
  assert.ok(com.includes('value="e2"') && !com.includes('name="envelopes" value="e1"'), "só envelopes CONFERIDOS com saldo entram no depósito");
  assert.ok(!com.includes('name="envelopes" value="e3"'), "envelope já depositado não aparece");
});

test("CF-UI-3 dia sem envelope com venda em dinheiro mostra o aviso; sangria nunca é chamada de despesa", () => {
  const dados = payloadCaixa();
  const dia = cf.diaDoCaixaFisico(dados.dias.find((d) => d.data === "2026-12-04"));
  assert.match(dia, /Venda em dinheiro sem envelope registrado/);
  assert.match(dia, /nunca despesa presumida/);
});

test("CF-UI-4 visão em lista mostra só os dias com envelope", () => {
  const html = cf.caixaFisico(payloadCaixa(), { visao: "lista" });
  assert.equal((html.match(/<tr><td><button type="button" class="link" data-cf-dia=/g) ?? []).length, 4); // 3 envelopes + o dia com aviso
});

test("CF-UI-5 cobertura das importações: 5 cores, parcial, histórico e seletor de relatório; separado do caixa físico", () => {
  const importacoes = [
    { id: "i1", estado: "IMPORTADO", periodoInicio: "2026-12-01", periodoFim: "2026-12-05", confirmadoEm: "2026-12-06T10:00:00Z", recebidoEm: "2026-12-06" },
    { id: "i2", estado: "IMPORTADO", periodoInicio: "2026-12-01", periodoFim: "2026-12-10", confirmadoEm: "2026-12-10T15:00:00Z", recebidoEm: "2026-12-10",
      relatorio: { incremental: { datasNovas: ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"], datasAlteradas: ["2026-12-03"] } } },
  ];
  const registros = [{ situacao: "ATIVO", dataReferencia: "2026-12-03", valorCentavos: 1500, tipoRegistro: "VENDA" }];
  const cal = { fonte: "SAIPOS", tipoRelatorio: "SAIPOS_VENDAS", ...calendarioDeCobertura({ inicio: "2026-12-01", fim: "2026-12-31", importacoes, registros, pendenciasPorData: new Map([["2026-12-04", 1]]) }) };
  const html = coberturaDaFonte({ cobertura: cal, cobRelatorio: { opcoes: ["SAIPOS_VENDAS", "SAIPOS_FORMAS_PAGAMENTO"], atual: ["SAIPOS", "SAIPOS_VENDAS"] }, cobDia: "2026-12-10" });
  assert.match(html, /data-cob-dia="2026-12-03" data-principal="AMARELO"/);
  assert.match(html, /data-cob-dia="2026-12-04" data-principal="VERMELHO"/);
  assert.match(html, /data-cob-dia="2026-12-07" data-principal="AZUL"/);
  assert.match(html, /data-cob-dia="2026-12-01" data-principal="VERDE"/);
  assert.match(html, /data-cob-dia="2026-12-20" data-principal="CINZA"/);
  assert.match(html, /data-cob-relatorio="SAIPOS_FORMAS_PAGAMENTO"/);
  assert.match(html, /dia ainda em andamento/, "10/12 recebido no próprio dia: parcial");
  assert.match(html, /Importado não significa conciliado/);
  assert.ok(!/À conferir|Depositado/.test(html), "a cobertura não usa a legenda do dinheiro físico");
});

test("CF-UI-6 prévia incremental: datas novas/retroativas, impacto e antes × depois por registro; ausentes nunca apagados", () => {
  const inc = {
    aplicaModificados: false, contagens: { novos: 3, inalterados: 40, modificados: 1, bloqueados: 1, ausentes: 1 },
    resumoDatas: { novas: ["2026-12-11"], jaImportadas: ["2026-12-01"], alteradasRetroativamente: ["2026-12-03"], comBloqueio: ["2026-12-04"], semRegistros: [] },
    impacto: { antesCentavos: 100000, depoisCentavos: 104500, diferencaCentavos: 4500, retroativoCentavos: 500 }, arquivo: { situacao: "COM_BLOQUEIOS" },
    alterados: [
      { data: "2026-12-03", tipoRegistro: "VENDA", idExterno: "X1", antesCentavos: 1000, depoisCentavos: 1500, motivo: null, camposAlterados: [{ campo: "total", antes: "10,00", depois: "15,00" }] },
      { data: "2026-12-04", tipoRegistro: "VENDA", idExterno: "X2", antesCentavos: 2000, depoisCentavos: 0, motivo: "COM_EFEITO_FINANCEIRO", camposAlterados: [{ campo: "status", antes: "PAGO", depois: "CANCELADO" }] },
    ],
    ausentes: [{ data: "2026-12-02", tipoRegistro: "VENDA", idExterno: "X3", valorCentavos: 700 }],
  };
  const html = cf.previaIncremental(inc);
  assert.match(html, /Há registros bloqueados para revisão/);
  assert.match(html, /Datas alteradas retroativamente<\/dt><dd>1 — 03\/12/);
  assert.match(html, /bloqueado: já gerou venda, baixa ou conciliação/);
  assert.match(html, /não será aplicado \(fonte sem atualização automática\)/);
  assert.match(html, /<td>total<\/td><td>10,00<\/td><td>15,00<\/td>/);
  assert.match(html, /continuam gravados até a revisão/);
});

test("CF-UI-7 rotas do servidor existem para tudo o que as telas chamam", () => {
  for (const r of ["/caixa-fisico", "/cobertura-importacoes"]) assert.equal(typeof CONSULTAS[r], "function", `consulta ${r}`);
  for (const r of ["/caixa-fisico/conferir", "/caixa-fisico/deposito", "/caixa-fisico/pagamento-especie"]) assert.ok(ESCRITAS[r], `escrita ${r}`);
  const html = cf.caixaFisico(payloadCaixa(), { selecionado: "2026-12-01", permissoes: ["financeiro_v2.conferir_caixa_fisico"] });
  for (const [rota, campos] of [["/caixa-fisico/conferir", ["envelope", "valor", "justificativa"]], ["/caixa-fisico/deposito", ["envelopes", "data", "valor", "chave"]], ["/caixa-fisico/pagamento-especie", ["envelopes", "data", "valor", "descricao", "chave"]]]) {
    for (const c of campos) assert.ok(ESCRITAS[rota].campos.includes(c), `${rota} aceita o campo ${c} que a tela envia`);
  }
});

test("CF-UI-8 dia completo: esperado/informado/sobra-falta, sangria pendente com classificar (sem criar despesa), comprovante e duplicidade", () => {
  const dados = payloadCaixa();
  const dia = dados.dias.find((d) => d.data === "2026-12-01");
  Object.assign(dia, {
    dinheiro: { aberturaCentavos: 10600, origemDaAbertura: "FUNDO_FIXO", esperadoCentavos: 35600, informadoCentavos: 35400, diferencaCentavos: -200, situacao: "FALTA" },
    sangrias: { totalCentavos: 5000, pendentesCentavos: 5000, possivelDuplicidade: true, itens: [{ id: "s1", caixa: "1", valorCentavos: 5000, origem: "MOVA_PRINT", destino: "SANGRIA_DESTINO_NAO_IDENTIFICADO", rotuloDestino: "Destino pendente de identificação", documentoIds: ["d1"], alertas: [] }] },
    fechamentos: [{ id: "f1", caixa: "1", origem: "MOVA_PRINT", mensagens: 2, situacaoLeitura: "VALIDA", registradoPor: "u1" }],
  });
  const html = cf.diaDoCaixaFisico(dia, { permissoes: ["financeiro_v2.conferir_caixa_fisico"] });
  for (const t of ["Esperado na gaveta", "Informado (contado)", "Sobra / falta", "Falta", "o PDV já desconta as sangrias", "Destino pendente de identificação", "nenhuma despesa nova é criada", "mesma retirada vista duas vezes", "imagens do grupo (2 imagens)"]) assert.ok(html.includes(t), t);
  assert.ok(html.includes('data-acao="/api/fv2/acoes/caixa-fisico/sangria/classificar"'));
  assert.ok(html.includes('data-documento-ver="d1"'));
  assert.match(html, /data-acao="\/api\/fv2\/acoes\/caixa-fisico\/comprovante" data-recarregar="lista" data-envio-evidencia/);
  const leitura = cf.diaDoCaixaFisico(dia, { permissoes: [] });
  assert.ok(!leitura.includes("sangria/classificar"), "sem permissão, sem ações");
});

test("CF-UI-9 cofre: depósito em trânsito com anexar-e-confirmar e estorno; fundo fixo com histórico e sem valor presumido", () => {
  const dados = { ...payloadCaixa(), movimentos: [{ id: "m9", tipo: "DEPOSITO", data: "2026-12-02", valorCentavos: 20000, situacao: "EM_TRANSITO", alocacoes: [{ envelopeId: "e2", valorCentavos: 20000 }], documentoIds: [] }],
    fundosFixos: { vigentes: [{ caixa: null, valorCentavos: 10600, vigenteDesde: "2026-11-01" }, { caixa: null, valorCentavos: 12000, vigenteDesde: "2026-12-10" }], legadoCentavos: null } };
  const html = cf.caixaFisico(dados, { permissoes: ["financeiro_v2.conferir_caixa_fisico", "financeiro_v2.configurar"] });
  assert.ok(html.includes("Anexar e confirmar") && html.includes('data-acao="/api/fv2/acoes/caixa-fisico/estornar"'));
  assert.ok(html.indexOf("10/12/2026") < html.indexOf("01/11/2026"), "vigência mais recente primeiro");
  assert.ok(html.includes('data-acao="/api/fv2/acoes/caixa-fisico/fundo-fixo"'));
  assert.ok(html.includes('id="visualizador"'));
  const sem = cf.caixaFisico({ ...dados, fundosFixos: { vigentes: [], legadoCentavos: null } }, { permissoes: [] });
  assert.match(sem, /Fundo fixo não configurado/);
  assert.ok(!sem.includes("caixa-fisico/fundo-fixo"));
  for (const [rota, campos] of [["/caixa-fisico/comprovante", ["movimento", "sangria", "arquivoBase64"]], ["/caixa-fisico/sangria/classificar", ["sangria", "destino", "lancamento", "liquidacao", "envelope", "justificativa"]], ["/caixa-fisico/sangria/cancelar", ["sangria", "justificativa"]], ["/caixa-fisico/estornar", ["movimento", "justificativa"]], ["/caixa-fisico/fundo-fixo", ["valor", "vigenteDesde", "caixa", "justificativa"]]]) {
    for (const c of campos) assert.ok(ESCRITAS[rota]?.campos.includes(c), `${rota} aceita ${c}`);
  }
});
