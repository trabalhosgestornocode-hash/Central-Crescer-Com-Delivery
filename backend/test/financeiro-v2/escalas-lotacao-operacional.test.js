// Escala da gestão por LOTAÇÃO OPERACIONAL (correção de 10/12/2026): quem tem lotação na unidade entra na escala dela mesmo com o cadastro em
// outra unidade/empresa (caso real: AF lotada na Subway Saci). A lotação vale dia a dia; isolamento e permissões preservados. Dados 100% FICTÍCIOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ORG_A, ORG_B, UNI_A, UNI_B, ctx, montar } from "./helpers/cenario.js";

const CAB = ["Colaborador", "Data", "Tipo", "Entrada", "Saída intervalo", "Retorno", "Saída"];
const linha = (nome, data, tipo = "Trabalho") => (tipo === "Trabalho" ? [nome, data, tipo, "11:00", "15:00", "16:00", "20:00"] : [nome, data, tipo, "", "", "", ""]);
const abas = (linhas) => [{ nome: "Escala", linhas: [CAB, ...linhas] }];
const A = ctx(ORG_A, UNI_A); const B = ctx(ORG_B, UNI_B);
const leituraDeB = { ...ctx(ORG_A, UNI_A, ["financeiro_v2.ver"]), leituraPorLotacaoDe: UNI_B };

// o mesmo mapeamento que a camada HTTP faz (pessoasLotadasAqui)
async function externasDe(n, competencia = "2026-12") {
  const r = await n.consultarColaboradores(leituraDeB, { competencia });
  return r.colaboradores.map((x) => ({ id: x.id, nome: x.nome, situacao: x.situacao, admissao: x.admissao ?? null, desligamento: x.desligamento ?? null, vigenciasDeLotacao: x.vigenciasDeLotacao ?? [] }));
}
async function cenario() {
  const m = montar(); const n = m.nucleo;
  const lot = (colaboradorId, unidadeLotacaoId, vigenciaInicio, extra = {}) => n.registrarLotacao(A, { colaboradorId, unidadeLotacaoId, unidadeLotacaoNome: unidadeLotacaoId === UNI_B ? "Loja B" : "Loja A", vigenciaInicio, justificativa: "Lotação fictícia", ...extra });
  const ana = await n.cadastrarColaborador(A, { nome: "Ana Lotada Em B", chave: "ana" }); await lot(ana.id, UNI_B, "2026-11-01");
  const compartilhada = await n.cadastrarColaborador(A, { nome: "Carla Principal A E B", chave: "car" }); await lot(compartilhada.id, UNI_A, "2026-11-01", { principal: true }); await lot(compartilhada.id, UNI_B, "2026-11-01", { principal: false });
  const tardia = await n.cadastrarColaborador(A, { nome: "Teresa Lotada Em B Dia Dez", chave: "ter" }); await lot(tardia.id, UNI_A, "2026-11-01", { vigenciaFim: "2026-12-09" }); await lot(tardia.id, UNI_B, "2026-12-10");
  const so_a = await n.cadastrarColaborador(A, { nome: "Sara Só Da Unidade A", chave: "sa" }); await lot(so_a.id, UNI_A, "2026-11-01");
  const local = await n.cadastrarColaborador(B, { nome: "Lia Cadastrada Em B", chave: "lia" }); await n.registrarLotacao(B, { colaboradorId: local.id, unidadeLotacaoId: UNI_B, unidadeLotacaoNome: "Loja B", vigenciaInicio: "2026-11-01", justificativa: "Lotação fictícia" });
  return { n, ana, compartilhada, tardia, so_a, local };
}

test("importação na unidade de lotação: sem as externas só o cadastro local é reconhecido; com elas, quem tem lotação aqui entra", async () => {
  const { n } = await cenario();
  const planilha = abas([linha("Ana Lotada Em B", "2026-12-02"), linha("Carla Principal A E B", "2026-12-02"), linha("Lia Cadastrada Em B", "2026-12-02")]);
  const sem = await n.previaPlanilhaDeEscala(B, { competencia: "2026-12", abas: planilha });
  assert.equal(sem.pessoas, 1, "só a Lia (cadastro de B)"); assert.equal(sem.erros.length, 2);
  const externas = await externasDe(n);
  assert.deepEqual(externas.map((x) => x.nome).sort(), ["Ana Lotada Em B", "Carla Principal A E B", "Teresa Lotada Em B Dia Dez"], "a origem devolve só quem trabalha em B");
  const com = await n.previaPlanilhaDeEscala(B, { competencia: "2026-12", abas: planilha, externas });
  assert.equal(com.pessoas, 3); assert.equal(com.erros.length, 0);
  const criada = await n.importarPlanilhaDeEscala(B, { competencia: "2026-12", abas: planilha, externas });
  assert.equal(criada.estado, "RASCUNHO", "entra como rascunho, nunca aprovada");
});

test("lotação vale dia a dia: trabalho antes da lotação na unidade é erro; a partir dela, não; sem lotação aqui nunca entra", async () => {
  const { n } = await cenario(); const externas = await externasDe(n);
  const antes = await n.previaPlanilhaDeEscala(B, { competencia: "2026-12", abas: abas([linha("Teresa Lotada Em B Dia Dez", "2026-12-09")]), externas });
  assert.ok(antes.erros.some((e) => e.codigo === "FORA_DA_LOTACAO" && e.data === "2026-12-09"), "09/12 ainda era lotada em A");
  const depois = await n.previaPlanilhaDeEscala(B, { competencia: "2026-12", abas: abas([linha("Teresa Lotada Em B Dia Dez", "2026-12-10")]), externas });
  assert.equal(depois.erros.length, 0);
  const estranha = await n.previaPlanilhaDeEscala(B, { competencia: "2026-12", abas: abas([linha("Sara Só Da Unidade A", "2026-12-10")]), externas });
  assert.equal(estranha.pessoas, 0); assert.ok(estranha.erros.length >= 1, "quem não tem lotação em B não é reconhecida nem vinculada");
});

test("lotação principal e secundária: a pessoa compartilhada aparece nas duas escalas, cada uma com os próprios dias (sem custo nem jornada duplicados)", async () => {
  const { n, compartilhada } = await cenario(); const externas = await externasDe(n);
  const emB = await n.importarPlanilhaDeEscala(B, { competencia: "2026-12", abas: abas([linha("Carla Principal A E B", "2026-12-03")]), externas });
  const emA = await n.importarPlanilhaDeEscala(A, { competencia: "2026-12", abas: abas([linha("Carla Principal A E B", "2026-12-04")]) });
  const eb = await n.consultarEscalasGestao(B, { competencia: "2026-12", escalaId: emB.id, externas }); const ea = await n.consultarEscalasGestao(A, { competencia: "2026-12", escalaId: emA.id });
  assert.deepEqual(eb.atual.linhas.map((l) => l.colaboradorId), [compartilhada.id]); assert.deepEqual(ea.atual.linhas.map((l) => l.colaboradorId), [compartilhada.id]);
  assert.equal(eb.atual.linhas[0].dias["2026-12-04"], undefined, "a escala de B não leva o dia de A"); assert.equal(ea.atual.linhas[0].dias["2026-12-03"], undefined);
  assert.equal(eb.validacao.erros.length, 0);
});

test("aprovação com externas: mesmos conflitos e ciência trabalhista; sem a leitura da origem falha FECHADA e nada é aprovado", async () => {
  const { n } = await cenario(); const externas = await externasDe(n);
  const e = await n.importarPlanilhaDeEscala(B, { competencia: "2026-12", abas: abas([linha("Ana Lotada Em B", "2026-12-02")]), externas });
  await assert.rejects(n.aprovarEscalaGestao(B, { escalaId: e.id, estrito: true }), (x) => x.codigo === "FV2_OPERACAO_INVALIDA" && /lotação nesta unidade não pôde ser confirmada/.test(x.message));
  const ok = await n.aprovarEscalaGestao(B, { escalaId: e.id, externas, estrito: true }); assert.equal(ok.estado, "APROVADA");
});

test("segurança: externas forjadas são ignoradas se repetem cadastro próprio; sessão de leitura por lotação não importa nem aprova; sem gerir não escreve", async () => {
  const { n, local } = await cenario(); const externas = await externasDe(n);
  const forjada = [...externas, { id: local.id, nome: "Lia Cadastrada Em B", situacao: "ATIVO", vigenciasDeLotacao: [] }];
  const r = await n.previaPlanilhaDeEscala(B, { competencia: "2026-12", abas: abas([linha("Lia Cadastrada Em B", "2026-12-02")]), externas: forjada });
  assert.equal(r.pessoas, 1); assert.equal(r.erros.length, 0);
  await assert.rejects(n.importarPlanilhaDeEscala(leituraDeB, { competencia: "2026-12", abas: abas([linha("Ana Lotada Em B", "2026-12-02")]), externas }), (x) => x.codigo === "FV2_PERMISSAO_INSUFICIENTE");
  await assert.rejects(n.importarPlanilhaDeEscala(ctx(ORG_B, UNI_B, ["financeiro_v2.colaboradores_ver"]), { competencia: "2026-12", abas: abas([linha("Ana Lotada Em B", "2026-12-02")]), externas }), (x) => x.codigo === "FV2_PERMISSAO_INSUFICIENTE");
  const naoUuid = await n.previaPlanilhaDeEscala(B, { competencia: "2026-12", abas: abas([linha("Zé Forjado", "2026-12-02")]), externas: [{ id: "x", nome: "Zé Forjado", situacao: "ATIVO" }] });
  assert.equal(naoUuid.pessoas, 0, "id inválido é descartado");
});
