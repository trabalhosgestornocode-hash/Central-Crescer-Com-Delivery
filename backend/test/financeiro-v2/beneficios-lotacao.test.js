// VR/VT pela lotação operacional (correção de 10/12/2026): quem trabalha na unidade B com cadastro em A recebe os benefícios DE B (valores e escala de B),
// com elegibilidade individual, sem conceder duas vezes o mesmo dia. Dados 100% FICTÍCIOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ORG_B, UNI_B, ctx, montar } from "./helpers/cenario.js";

const OB = ctx(ORG_B, UNI_B);
const trab = { tipo: "TRABALHO", entrada: "11:00", saida: "20:00" };
const ID = "77777777-7777-4777-8777-777777777771"; const ID2 = "77777777-7777-4777-8777-777777777772";
const externa = (id, nome, beneficiosOrigem = []) => ({ id, nome, situacao: "ATIVO", admissao: "2026-01-01", desligamento: null, vigenciasDeLotacao: [], beneficiosOrigem });
const dias = (...d) => Object.fromEntries(d.map((x) => [`2026-12-${x}`, trab]));

async function cenario(externas) {
  const n = montar().nucleo;
  await n.configurarBeneficio(OB, { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1500, vigenciaInicio: "2026-12-01", justificativa: "Valor confirmado" });
  await n.configurarBeneficio(OB, { escopo: "UNIDADE", tipo: "VT", valorCentavos: 800, vigenciaInicio: "2026-12-01", aplicaATodos: true, justificativa: "Valor confirmado" });
  const e = await n.criarEscalaGestao(OB, { competencia: "2026-12", grade: { [ID]: dias("01", "02", "03"), [ID2]: dias("01", "02") } });
  await n.aprovarEscalaGestao(OB, { escalaId: e.id, cienciaTrabalhista: "Ciência de teste", externas });
  return n;
}

test("cálculo, aprovação e geração de VR/VT para quem tem cadastro em outra unidade: valores e escala de B; um dia já concedido na origem não se repete", async () => {
  const ext = [externa(ID, "Pessoa Lotada Fictícia", [{ tipo: "VR", situacao: "ATIVO", competencia: "2026-12", dias: ["2026-12-01"] }]), externa(ID2, "Outra Lotada Fictícia")];
  const n = await cenario(ext);
  const per = { tipo: "MENSAL" };
  const sem = await n.calcularBeneficiosDiarios(OB, { competencia: "2026-12", periodo: per });
  assert.equal(sem.linhas.length, 0, "sem a leitura por lotação, quem tem cadastro em outra unidade não aparece");
  const calc = await n.calcularBeneficiosDiarios(OB, { competencia: "2026-12", periodo: per, externas: ext });
  const l1 = calc.linhas.find((x) => x.colaboradorId === ID); const l2 = calc.linhas.find((x) => x.colaboradorId === ID2);
  assert.equal(l1.vrCentavos, 2 * 1500, "dias 02 e 03: o dia 01 de VR já foi concedido na unidade de origem"); assert.equal(l1.vtCentavos, 3 * 800);
  assert.ok(l1.revisoes.some((r) => /já concedido em outra unidade/.test(r.motivo)));
  assert.equal(l2.vrCentavos, 2 * 1500);
  const ap = await n.aprovarBeneficiosDiarios(OB, { competencia: "2026-12", periodo: per, externas: ext, justificativa: "Conferido pela gestão" });
  assert.ok(ap.criados.length >= 3, "benefícios gravados na unidade B para as duas pessoas");
  const previa = await n.previaObrigacoesBeneficios(OB, { competencia: "2026-12", periodo: per, externas: ext });
  assert.equal(previa.geraRealmente, false); assert.equal(previa.pendencias.length, 0);
  assert.equal(previa.itens.filter((i) => i.acao === "CRIAR").length, 4, "VR e VT de duas pessoas, pelo valor de B");
  assert.ok(previa.itens.every((i) => i.nome !== "?"), "nomes das pessoas lotadas aqui");
  const ger = await n.gerarObrigacoesBeneficios(OB, { competencia: "2026-12", periodo: per, externas: ext, vencimento: "2026-12-15", justificativa: "Autorizado pela gestão" });
  assert.equal(ger.criadas.length, 4); assert.equal(ger.criadas.filter((x) => x.tipo === "VR").reduce((s, x) => s + x.valorCentavos, 0), 2 * 1500 + 2 * 1500);
  const de_novo = await n.gerarObrigacoesBeneficios(OB, { competencia: "2026-12", periodo: per, externas: ext, justificativa: "Autorizado pela gestão" });
  assert.equal(de_novo.criadas.length, 0); assert.equal(de_novo.idempotente, true, "sem duplicar");
});

test("elegibilidade individual vale para quem tem cadastro em outra unidade; id desconhecido não entra", async () => {
  const ext = [externa(ID, "Pessoa Lotada Fictícia"), externa(ID2, "Outra Lotada Fictícia")];
  const n = await cenario(ext);
  await n.configurarBeneficio(OB, { escopo: "COLABORADOR", colaboradorId: ID2, tipo: "VT", valorCentavos: 800, elegivel: false, vigenciaInicio: "2026-12-01", justificativa: "Mora perto" }, { externas: ext });
  const calc = await n.calcularBeneficiosDiarios(OB, { competencia: "2026-12", periodo: { tipo: "MENSAL" }, externas: ext });
  assert.equal(calc.linhas.find((x) => x.colaboradorId === ID2).vtCentavos, 0); assert.equal(calc.linhas.find((x) => x.colaboradorId === ID).vtCentavos, 3 * 800);
  await assert.rejects(n.configurarBeneficio(OB, { escopo: "COLABORADOR", colaboradorId: "88888888-8888-4888-8888-888888888888", tipo: "VT", valorCentavos: 800, vigenciaInicio: "2026-12-02", justificativa: "x" }, { externas: ext }), (e) => e.codigo === "FV2_NAO_ENCONTRADO");
  const fora = await n.calcularBeneficiosDiarios(OB, { competencia: "2026-12", periodo: { tipo: "MENSAL" }, externas: [{ id: "99999999-9999-4999-8999-999999999999", nome: "Forjada" }] });
  assert.equal(fora.linhas.find((x) => x.nome === "Forjada")?.totalCentavos ?? 0, 0, "quem não está na escala aprovada de B não ganha dia nenhum");
});
