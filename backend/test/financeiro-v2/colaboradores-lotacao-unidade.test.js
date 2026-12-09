// 09/12/2026 — Em qual unidade o colaborador aparece: pela LOTAÇÃO OPERACIONAL vigente na competência, nunca pela empregadora.
// Pessoa em duas unidades aparece nas duas; o custo conta UMA vez (onde está a lotação principal), sem rateio presumido.
// Dados 100% FICTÍCIOS. Roda em memória e no PostgreSQL isolado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { presencaNaUnidade } from "../../src/modules/financeiro-v2/dominio/colaboradores.js";
import { UNI_A, UNI_A2, ctx, montar } from "./helpers/cenario.js";

const A = ctx();
const OUTRA = UNI_A2;
const lot = (unidadeLotacaoId, vigenciaInicio, vigenciaFim = null, principal = true) => ({ unidadeLotacaoId, vigenciaInicio, vigenciaFim, principal, situacao: "ATIVA" });

test("domínio: aparece pela lotação da competência; compartilhado sem rateio = distribuição pendente; rateio registrado = fração", () => {
  assert.deepEqual(presencaNaUnidade([], UNI_A, "2026-11"), { aparece: true, custoAqui: true, fracaoBp: 10000, distribuicaoPendente: false, semLotacao: true, compartilhado: false, unidades: [] });
  const so = presencaNaUnidade([lot(OUTRA, "2026-11-01")], UNI_A, "2026-11");
  assert.deepEqual([so.aparece, so.custoAqui], [false, false], "lotado só em outra unidade: não aparece aqui");
  const ceo = [lot(UNI_A, "2026-11-01"), lot(OUTRA, "2026-11-01", null, false)];
  const pa = presencaNaUnidade(ceo, UNI_A, "2026-11"); const pb = presencaNaUnidade(ceo, OUTRA, "2026-11");
  assert.deepEqual([pa.aparece, pb.aparece, pa.fracaoBp, pb.fracaoBp, pa.distribuicaoPendente, pb.distribuicaoPendente], [true, true, 0, 0, true, true],
    "duas unidades sem rateio: aparece nas duas, custo NÃO é atribuído automaticamente à principal (pendente)");
  const comRateio = [{ ...lot(UNI_A, "2026-11-01"), percentualRateioBp: 6000 }, { ...lot(OUTRA, "2026-11-01", null, false), percentualRateioBp: 4000 }];
  assert.deepEqual([presencaNaUnidade(comRateio, UNI_A, "2026-11").fracaoBp, presencaNaUnidade(comRateio, OUTRA, "2026-11").fracaoBp], [6000, 4000], "rateio registrado: a fração de cada unidade");
  // transferência no meio do mês: aparece nas duas; sem rateio registrado, distribuição pendente (não se presume)
  const transf = [lot(UNI_A, "2026-11-01", "2026-11-15"), lot(OUTRA, "2026-11-16")];
  assert.deepEqual([presencaNaUnidade(transf, UNI_A, "2026-11").aparece, presencaNaUnidade(transf, UNI_A, "2026-11").distribuicaoPendente, presencaNaUnidade(transf, OUTRA, "2026-11").distribuicaoPendente], [true, true, true]);
  assert.equal(presencaNaUnidade(transf, UNI_A, "2026-12").aparece, false, "mês seguinte: só na nova");
  assert.equal(presencaNaUnidade([lot(OUTRA, "2026-10-01", "2026-10-31")], UNI_A, "2026-11").semLotacao, true, "lotação encerrada antes do mês não conta");
});

async function cenario() {
  const m = montar();
  const n = m.nucleo;
  const mk = async (nome, chave) => n.cadastrarColaborador(A, { nome, admissao: "2026-01-10", chave });
  const local = await mk("Pessoa Local Fictícia", "l");
  const fora = await mk("Pessoa de Outra Loja Fictícia", "f");
  const ceo = await mk("Gestora das Duas Lojas Fictícia", "c");
  const sem = await mk("Pessoa Sem Lotação Fictícia", "s");
  const reg = (col, u, principal = true) => n.registrarLotacao(A, { colaboradorId: col.id, unidadeLotacaoId: u, unidadeLotacaoNome: u === UNI_A ? "Loja A" : "Loja B", principal, vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  await reg(local, UNI_A); await reg(fora, OUTRA); await reg(ceo, UNI_A); await reg(ceo, OUTRA, false);
  for (const [col, sal] of [[local, 200000], [fora, 300000], [ceo, 500000]]) {
    await n.registrarContrato(A, { colaboradorId: col.id, cargo: "Cargo fictício", salarioBaseCentavos: sal, cargaMensalHoras: 220, vigenciaInicio: "2026-11-01", fonte: "Contrato fictício", justificativa: "Admissão" });
  }
  for (const col of [local, fora, ceo]) await n.registrarBeneficio(A, { colaboradorId: col.id, tipo: "VR", competencia: "2026-11", valorCentavos: 10000 });
  return { n, local, fora, ceo, sem };
}

test("equipe: a unidade mostra quem tem lotação aqui (e quem não tem lotação); a empregadora vê todos só pedindo", async () => {
  const { n, local, fora, ceo, sem } = await cenario();
  const r = await n.consultarColaboradores(A, { competencia: "2026-11" });
  const ids = new Set(r.colaboradores.map((c) => c.id));
  assert.ok(ids.has(local.id) && ids.has(ceo.id) && ids.has(sem.id) && !ids.has(fora.id), "lotado em outra unidade não aparece; sem lotação aparece");
  assert.deepEqual([r.resumo.lotadosEmOutrasUnidades, r.resumo.ativos, r.resumo.visao], [1, 3, "UNIDADE"]);
  assert.equal(r.colaboradores.find((c) => c.id === sem.id).presenca.semLotacao, true);
  const emp = await n.consultarColaboradores(A, { competencia: "2026-11", todasAsLotacoes: true });
  assert.deepEqual([emp.colaboradores.length, emp.resumo.visao], [4, "EMPREGADORA"]);
});

test("benefícios e acompanhamento: totais só de quem tem custo aqui (sem duplicar, sem rateio); cadastro e folha intactos", async () => {
  const { n, local, fora, ceo } = await cenario();
  const ben = await n.consultarBeneficios(A, { competencia: "2026-11" });
  assert.deepEqual(new Set(ben.beneficios.map((b) => b.colaboradorId)), new Set([local.id, ceo.id]));
  assert.equal(ben.beneficios.find((b) => b.colaboradorId === ceo.id).distribuicaoPendente, true, "compartilhado: aparece, distribuição pendente");
  const g = await n.consultarGestaoSalarial(A, { competencia: "2026-11" });
  const nomes = g.colaboradores.map((l) => l.colaboradorId);
  assert.ok(nomes.includes(local.id) && nomes.includes(ceo.id) && !nomes.includes(fora.id));
  const soma = g.colaboradores.filter((l) => l.presenca.fracaoBp === 10000).reduce((s, l) => s + (l.brutoPrevistoCentavos ?? 0), 0);
  assert.equal(g.totais.brutoPrevistoCentavos, soma, "total operacional = só a parte desta unidade (compartilhado sem rateio fora)");
  assert.deepEqual([g.totais.distribuicaoPendente.colaboradores, g.totais.distribuicaoPendente.brutoPrevistoCentavos > 0], [1, true]);
  // painel: a reconciliação com a empregadora fecha (operacional + pendente + outras unidades = total)
  const painel = await n.consultarPainelDeColaboradores(A, { competencia: "2026-11" });
  const r = painel.reconciliacao;
  assert.equal(r.fecha, true);
  assert.equal(r.empregadoraCentavos, r.operacionalDaUnidadeCentavos + r.distribuicaoPendenteCentavos + r.emOutrasUnidadesCentavos);
  assert.deepEqual(r.colaboradoresDistribuicaoPendente.map((x) => x.colaboradorId), [ceo.id]);
  // unidade de REFERÊNCIA explícita (leitura entre organizações): mesma regra por lotação — aparece quem tem lotação ali (inclusive o
  // compartilhado, nas DUAS unidades); a fração e a distribuição pendente são medidas para a unidade de referência
  const outra = await n.consultarGestaoSalarial(A, { competencia: "2026-11", lotacao: OUTRA });
  assert.deepEqual(new Set(outra.colaboradores.map((l) => l.colaboradorId)), new Set([fora.id, ceo.id]));
  const naOutra = outra.colaboradores.find((l) => l.colaboradorId === ceo.id).presenca;
  assert.deepEqual([naOutra.distribuicaoPendente, naOutra.fracaoBp], [true, 0], "Jailton/Vanessa: aparecem nas duas; custo não vai a nenhuma sem rateio");
  // nada foi gravado/alterado pela leitura: o cadastro continua com as 4 pessoas
  assert.equal((await n.consultarColaboradores(A, { competencia: "2026-11", todasAsLotacoes: true })).colaboradores.length, 4);
});


test("contrato: carga mensal (divisor) individual do documento; inválida recusada; nunca trocada pelo padrão da unidade", async () => {
  const m = montar(); const n = m.nucleo;
  const p = await n.cadastrarColaborador(A, { nome: "Pessoa Carga Fictícia", admissao: "2026-01-10", chave: "carga" });
  const k = await n.registrarContrato(A, { colaboradorId: p.id, cargo: "Cargo fictício", salarioBaseCentavos: 167500, cargaMensalHoras: 210, vigenciaInicio: "2026-11-01", fonte: "Documento fictício", justificativa: "Do documento" });
  assert.equal(k.cargaMensalHoras, 210);
  const { CODIGO } = await import("../../src/modules/financeiro-v2/index.js");
  await assert.rejects(n.registrarContrato(A, { colaboradorId: p.id, cargo: "x", salarioBaseCentavos: 100, cargaMensalHoras: 999, vigenciaInicio: "2026-12-01", fonte: "x", justificativa: "x" }), (e) => e.codigo === CODIGO.ENTRADA_INVALIDA);
});
