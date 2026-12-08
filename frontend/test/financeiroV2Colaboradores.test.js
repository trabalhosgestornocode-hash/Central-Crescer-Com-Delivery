// 07/12 — tela Colaboradores (funções puras). Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENDPOINT_COLABORADORES, SECOES_COLABORADORES, colaboradores } from "../financeiro-v2/telasColaboradores.js";

const VER = ["financeiro_v2.ver", "financeiro_v2.colaboradores_ver"];
const TUDO = [...VER, "financeiro_v2.colaboradores_sensivel", "financeiro_v2.colaboradores_gerir", "financeiro_v2.colaboradores_conferir", "financeiro_v2.colaboradores_aprovar_folha"];
const lista = { competencia: "2026-11", colaboradores: [{ id: "c1", nome: "Pessoa <Sintética>", nomeNormalizado: "PESSOA", situacao: "ATIVO", documentoMascarado: "***.456.789-**", cargo: "Atendente", lotacao: { unidadeLotacaoId: "u2", unidadeLotacaoNome: "Loja 2", centroCusto: "CC2" }, outrasLotacoes: [{ unidadeLotacaoId: "u1", unidadeLotacaoNome: "Loja 1" }], identificadores: [{ tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "ext-1" }] }],
  resumo: { ativos: 1, afastados: 0, desligados: 0, semLotacao: 0, semVinculoPonto: 0, comInconsistencias: 0, folha: { id: "f", estado: "DIVERGENTE", versao: 2, divergencias: 3, pendentes: 1 } } };

test("COL-F1: sete seções no menu e um endpoint por seção", () => {
  assert.deepEqual(SECOES_COLABORADORES.map(([, t]) => t), ["Visão Geral", "Cadastro de Colaboradores", "Ponto Eletrônico", "Adicionais e Horas Extras", "Folha de Pagamento", "Benefícios", "Integrações"]);
  for (const [k] of SECOES_COLABORADORES) assert.ok(ENDPOINT_COLABORADORES[k], k);
});

test("COL-F2: sem colaboradores_ver não mostra dados; desligado explica", () => {
  assert.match(colaboradores(lista, {}, { permissoes: ["financeiro_v2.ver"] }), /não tem acesso a Colaboradores/);
  assert.doesNotMatch(colaboradores(lista, {}, { permissoes: ["financeiro_v2.ver"] }), /Sintética/);
  assert.match(colaboradores({ desligado: true, motivo: "Módulo desligado" }, {}, { permissoes: VER }), /Módulo desligado/);
});

test("COL-F3: escapa nomes, mascara salário sem a permissão sensível e não mostra formulários sem permissão", () => {
  const html = colaboradores(lista, { secao: "cadastro" }, { permissoes: VER, unidadeNome: "Empresa A", competencia: "2026-11" });
  assert.match(html, /Pessoa &lt;Sintética&gt;/);
  assert.doesNotMatch(html, /<Sintética>/);
  assert.match(html, /•••/);
  assert.match(html, /mascarados para o seu perfil/);
  assert.doesNotMatch(html, /data-acao=/);
  assert.match(html, /Loja 2/);
  const comPermissao = colaboradores(lista, { secao: "cadastro" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(comPermissao, /\/colaboradores\/cadastrar/);
  assert.doesNotMatch(comPermissao, /mascarados para o seu perfil/);
});

test("COL-F4: filtros por unidade de lotação (inclui outras unidades) e colaborador; visão geral mostra estado da folha", () => {
  const html = colaboradores(lista, {}, { permissoes: VER, competencia: "2026-11" });
  assert.match(html, /data-filtro-local="colaboradores"/);
  assert.match(html, /<option value="u2">Loja 2<\/option>/);
  assert.match(html, /<option value="u1">Loja 1<\/option>/);
  assert.match(html, /Divergente/);
});

test("COL-F5: folha mostra divergência com origem e diferença; aprovar só em CONFERIDA; prévia avisa que nada é criado", () => {
  const folha = { competencia: "2026-11", folhas: [
    { id: "f2", origem: "FOLHA_OFICIAL", versaoFolha: 2, estado: "CONFERIDA", colaboradores: 1, totais: null, divergencias: [{ chave: "k", rubrica: "ADICIONAL_NOTURNO", origem: "MARCACOES", referencia: "FOLHA_OFICIAL", diferencaCentavos: null, diferencaMinutos: 43, justificativa: "Ajuste em dezembro" }], diferencasDaVersaoAnterior: 1 },
    { id: "f1", origem: "FOLHA_OFICIAL", versaoFolha: 1, estado: "APROVADA", colaboradores: 1, totais: { proventosCentavos: 100, descontosCentavos: 10, liquidoCentavos: 90, encargosCentavos: 8, custoEmpresaCentavos: 108 }, divergencias: [] },
  ], ajustesRetroativos: [] };
  const html = colaboradores(folha, { secao: "folha" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Marcações efetivas/);
  assert.match(html, /\+43 min/);
  assert.match(html, /\/colaboradores\/folha\/aprovar/);
  assert.match(html, /nenhuma conta é criada nesta fase/);
  assert.match(html, /Encargos patronais \(custo da empresa\)/);
  assert.equal((html.match(/folha\/aprovar/g) ?? []).length, 1, "só a versão CONFERIDA oferece aprovação");
});

test("COL-F6: integrações mostram conexão desligada e nunca credencial", () => {
  const html = colaboradores({ versaoContrato: "ponto-v1", conector: { habilitado: false, fornecedor: null }, sincronizacoes: [], identificadoresDoPonto: 0 }, { secao: "integracoes" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Conexão desligada/);
  assert.match(html, /nenhuma credencial fica no navegador/);
  assert.doesNotMatch(html, /token|senha|Bearer/i);
});
