// Financeiro 3.0 — estrutura da tela REAL "Fechamento de Frente de Caixa" da SAIPOS (homologação de 02/12 com prints reais,
// guardados FORA do repositório). Valores aqui são SINTÉTICOS; só a forma da tela é a real:
//  · as duas páginas da tela trazem o mesmo cabeçalho (Id. + "Abertura: dd/mm/aaaa hh:mm") e se sobrepõem em uma linha;
//  · "Retiradas(-)" vem impressa com sinal ("-R$ 25,00");
//  · uma linha pode ficar fora das imagens — com ou sem valor em caixa.
import { test } from "node:test";
import assert from "node:assert/strict";
import { leituraDaIa } from "../../src/modules/mova-financeiro/ia/fechamentoSaipos.js";
import { mensagemConsolidada } from "../../src/modules/mova-financeiro/aplicacao/fechamentoSaipos.js";
import { consolidarSessao } from "../../src/modules/financeiro-v2/dominio/fechamentoPorImagem.js";

const cab = { idFrenteCaixa: "90000077", data: "10/10/2026", horaAbertura: "11:00", horaFechamento: null, observacaoAbertura: null, observacaoFechamento: null };
const base = { ehFechamentoSaipos: true, legivel: true, cabecalho: cab, fechamentoConfirmado: false, camposIlegiveis: [], confianca: { geral: 95 } };
const semDinheiro = { abertura: null, vendas: null, sangrias: null, reforcos: null, transferencias: null, esperado: null, contado: null, diferenca: null };
const nulos = { esperado: null, informado: null, diferenca: null };
// Dinheiro: 100,00 + 50,00 − 20,00 = 130,00 esperado; contado 131,00 (sobra 1,00).
const dinheiro = { abertura: "100,00", vendas: "50,00", sangrias: "-20,00", reforcos: "0,00", transferencias: "0,00", esperado: "130,00", contado: "131,00", diferenca: "1,00" };
const ler = (saida, n) => leituraDaIa(saida, { mensagemId: `m${n}`, hashImagem: `h${n}`, recebidoEm: `2026-10-10T23:4${n}:00.000Z`, empresa: "E1" }).leitura;
const sessao = (paginas) => consolidarSessao(paginas.map((p, i) => ler({ ...base, ...p }, i))).sessao;
const p1 = { dinheiro, modalidades: [{ nome: "Crédito Visa", esperado: "40,00", informado: "40,00" }, { nome: "Débito Elo", esperado: "30,00", informado: "30,00" }], totais: nulos };
const ultima = (mods, totais) => ({ dinheiro: semDinheiro, modalidades: mods, totais });

test("TR-1 tela real: retirada impressa com sinal, duas páginas com o mesmo Id e uma linha repetida → COMPLETA", () => {
  const s = sessao([p1, ultima([{ nome: "Débito Elo", esperado: "30,00", informado: "30,00" }, { nome: "Pix na Entrega", esperado: "10,00", informado: "10,00" }],
    { esperado: "210,00", informado: "211,00", diferenca: "1,00" })]);
  assert.equal(s.dinheiro.sangriasCentavos, 2000, "o sinal da linha Retiradas(-) é só apresentação");
  assert.equal(s.validacao.situacao, "COMPLETA");
  assert.equal(s.modalidades.length, 3, "a linha repetida nas duas páginas conta uma vez");
  assert.equal(s.substituicoes.length, 0);
});

test("TR-2 linha fora das imagens com valor em caixa → INCOMPLETA, pede a parte do meio (nunca inventa a linha)", () => {
  const s = sessao([p1, ultima([{ nome: "Pix na Entrega", esperado: "10,00", informado: "10,00" }], { esperado: "225,00", informado: "226,00", diferenca: "1,00" })]);
  assert.equal(s.validacao.situacao, "INCOMPLETA");
  assert.equal(s.validacao.modalidadeNaoVisivelCentavos, 1500);
  assert.equal(s.modalidades.length, 3);
  assert.match(mensagemConsolidada({ sessao: s, registro: null }), /Falta parte da tela: R\$ 15,00/);
});

test("TR-3 linha fora das imagens com esperado e NADA em caixa (total informado fecha, esperado não) → INCOMPLETA, não DIVERGENTE", () => {
  const s = sessao([p1, ultima([{ nome: "Pix na Entrega", esperado: "10,00", informado: "10,00" }], { esperado: "222,00", informado: "211,00", diferenca: "-11,00" })]);
  assert.equal(s.validacao.situacao, "INCOMPLETA");
  assert.equal(s.validacao.modalidadeNaoVisivelCentavos, null);
  assert.equal(s.validacao.modalidadeNaoVisivelEsperadoCentavos, 1200);
  assert.match(mensagemConsolidada({ sessao: s, registro: null }), /Falta parte da tela: R\$ 12,00/);
});

test("TR-4 retirada sem sinal continua aceita; dinheiro que realmente não fecha continua DIVERGENTE", () => {
  const ok = sessao([{ ...p1, dinheiro: { ...dinheiro, sangrias: "20,00" } }, ultima([{ nome: "Pix na Entrega", esperado: "10,00", informado: "10,00" }], { esperado: "210,00", informado: "211,00", diferenca: "1,00" })]);
  assert.equal(ok.validacao.situacao, "COMPLETA");
  const errado = sessao([{ ...p1, dinheiro: { ...dinheiro, vendas: "60,00" } }, ultima([{ nome: "Pix na Entrega", esperado: "10,00", informado: "10,00" }], { esperado: "210,00", informado: "211,00", diferenca: "1,00" })]);
  assert.equal(errado.validacao.situacao, "DIVERGENTE");
});
