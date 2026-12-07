// 06/12 — tela de Despesas compartilhadas e bloco na Central (funções puras). Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blocoNaLinha, despesasCompartilhadas } from "../financeiro-v2/telasDespesasCompartilhadas.js";

const P1 = { organizacaoId: "o1", unidadeId: "u1", nome: "Loja <1>", valorCentavos: 80000, percentualObservado: "80,00%", estaEmpresa: true };
const P2 = { organizacaoId: "o2", unidadeId: "u2", nome: "Loja 2", valorCentavos: 20000, percentualObservado: "20,00%", estaEmpresa: false };
const cobranca = {
  cobrancaId: "c1", descricao: "Água sintética", fornecedorNome: "Água", competencia: "2026-11", vencimento: "2026-11-12", valorIntegralCentavos: 100000,
  partes: [P1, P2], residualCentavos: 0, modalidade: "ANTECIPACAO", rotuloModalidade: "Uma paga tudo e recebe ANTES", pagadora: { unidadeId: "u1" }, pagadoraAqui: true,
  situacao: "CONCILIADA", minhaParte: { valorCentavos: 80000, situacaoConta: "QUITADA" },
  explicacao: { valorIntegralCentavos: 100000, saidaCentavos: 100000, minhaParte: { valorCentavos: 80000 }, foraDaDreDestaEmpresaCentavos: 20000, residualCentavos: 0,
    outras: [{ nome: "Loja 2", valorCentavos: 20000, antecipadoCentavos: 20000, reembolsoRegistradoCentavos: 0, pendenteCentavos: 0 }], pendencias: [], acoes: [] },
};

test("DC-F1 tela: escapa nomes, mostra divisão, parte desta empresa e o que fica fora da DRE; formulários só com permissão", () => {
  const html = despesasCompartilhadas({ relacoes: [], cobrancas: [cobranca], totais: { despesaDestaEmpresaCentavos: 80000, integralCentavos: 100000, residualPendenteCentavos: 0 } }, { unidadeNome: "Loja 1" });
  assert.match(html, /Loja &lt;1&gt;/);
  assert.doesNotMatch(html, /<1>/);
  assert.match(html, /80,00%/);
  assert.match(html, /Fora da DRE desta empresa/);
  assert.doesNotMatch(html, /data-acao=/, "sem permissão, nenhuma ação");
  const comPermissao = despesasCompartilhadas({ relacoes: [], cobrancas: [], totais: {} }, { permissoes: ["financeiro_v2.configurar_despesa_compartilhada"] });
  assert.match(comPermissao, /despesas-compartilhadas\/configurar/);
});

test("DC-F2 Central: bloco da linha ligada explica a cobrança; sugestão oferece conciliar pela cobrança só com permissão", () => {
  assert.equal(blocoNaLinha(null, {}), "");
  assert.match(blocoNaLinha({ situacao: "LIGADA", papel: "SAIDA_INTEGRAL", cobranca }, {}), /saída integral da cobrança/);
  const sug = { situacao: "SUGESTAO", acao: "Concilie pela cobrança.", relacoes: [{ fornecedorNome: "Água", tipoDivisao: "PERCENTUAL_FIXO", formaAcerto: "ANTECIPACAO" }],
    cobrancasEmAberto: [{ cobrancaId: "c1", descricao: "Água", competencia: "2026-11", valorIntegralCentavos: 100000, parteCentavos: 80000, valorCompativel: true }] };
  assert.doesNotMatch(blocoNaLinha(sug, { movimentacao: { id: "m1" } }, {}), /data-acao/);
  assert.match(blocoNaLinha(sug, { movimentacao: { id: "m1" } }, { permissoes: ["financeiro_v2.registrar_despesa_compartilhada"] }), /despesas-compartilhadas\/conciliar/);
});
