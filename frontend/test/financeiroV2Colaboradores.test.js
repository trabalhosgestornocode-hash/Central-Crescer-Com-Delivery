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
  // 08/12: toda ação vai para a rota de AÇÕES da plataforma (/api/fv2/acoes → /api/v1/financeiro-v2/acoes); "/colaboradores/..." solto dava 404.
  const acoes = [...html.matchAll(/data-acao="([^"]+)"/g)].map((x) => x[1]);
  assert.ok(acoes.length >= 3);
  for (const a of acoes) assert.match(a, /^\/api\/fv2\/acoes\/colaboradores\//, a);
});

test("COL-F6: integrações mostram conexão desligada e nunca credencial", () => {
  const html = colaboradores({ versaoContrato: "ponto-v1", conector: { habilitado: false, fornecedor: null }, sincronizacoes: [], identificadoresDoPonto: 0 }, { secao: "integracoes" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Conexão desligada/);
  assert.match(html, /nenhuma credencial fica no navegador/);
  assert.doesNotMatch(html, /token|senha|Bearer/i);
});

// ── Fase 2: prévias de importação, auditoria e distribuição (dados sintéticos) ──
test("prévia do Fortes: escapa texto, pede confirmação da pessoa só quando o vínculo é por nome e bloqueia confirmar se os totais não conferem", async () => {
  const { previaFortes } = await import("../financeiro-v2/telasColaboradores.js");
  const base = { fornecedor: "FORTES_PESSOAL", versaoSistema: "8.30.1", empresa: { nome: "<b>EMPRESA</b>", cnpj: "11111111000191" }, competencia: "2026-11", emissao: "2026-12-07", jaImportado: [], versaoAtual: null, alertasDeLeitura: [],
    colaboradores: [{ codigo: "900041", nome: "PESSOA <script>", situacao: "CONFIRMADA", colaboradorId: "a" }, { codigo: "900035", nome: "PESSOA DOIS", situacao: "SUGERIDA", colaboradorId: "b" }, { codigo: "900046", nome: "PESSOA TRES", situacao: "SEM_CADASTRO" }],
    totalizadores: { confere: true, checagens: [{ nome: "Total Geral 061 horas", obtido: 1, esperado: 2, confere: true, nota: "ARREDONDAMENTO_DE_IMPRESSAO" }] }, auditoria: { alertas: [], pendencias: [], conferidos: 3 } };
  const h = previaFortes(base);
  assert.ok(!h.includes("<script>") && !h.includes("<b>EMPRESA"));
  assert.match(h, /name="corr\|900035" value="b"/);
  assert.ok(!h.includes('name="corr|900041"'), "vínculo por identificador não pede confirmação");
  assert.match(h, /11\.111\.111\/0001-91/);
  assert.match(h, /arredondamento de impressão/);
  assert.match(h, /sem cadastro correspondente/);
  assert.match(previaFortes({ ...base, totalizadores: { confere: false, checagens: [] } }), /Confirmar importação<\/button>/);
  assert.match(previaFortes({ ...base, totalizadores: { confere: false, checagens: [] } }), /type="submit" class="botao botao--primario" disabled/);
});

test("auditoria na folha: alerta referência × valor com memória e hipótese; sem permissão sensível os valores ficam mascarados", async () => {
  const { colaboradores } = await import("../financeiro-v2/telasColaboradores.js");
  const alerta = { tipo: "REFERENCIA_INCOMPATIVEL_COM_VALOR", codigo: "900041", nomeColaborador: "Pessoa HE", rubrica: "HORA_EXTRA_50", codigoFornecedor: "060", referenciaOriginal: "31h", valorOriginalCentavos: null, valorRecalculadoCentavos: null, diferencaCentavos: null, memoria: null, hipoteses: [{ codigo: "REFERENCIA_CENTESIMAL", descricao: "referência lida como 31 centésimos de hora" }], reflexosARevisar: ["DSR", "FGTS"] };
  const dados = { folhas: [{ id: "f", origem: "FOLHA_OFICIAL", versaoFolha: 1, estado: "IMPORTADA", colaboradores: 1, totais: null, divergencias: [], documento: { fornecedor: "FORTES_PESSOAL", empresaCnpj: "11111111000191", sha256: "abc" }, totalizadores: { confere: true, checagens: [] }, auditoria: { alertas: [alerta], pendencias: [], conferidos: 2 }, ocorrencias: [] }] };
  const h = colaboradores(dados, { secao: "folha" }, { permissoes: ["financeiro_v2.colaboradores_ver"], competencia: "2026-11" });
  assert.match(h, /Pendente de regularização/);
  assert.match(h, /31 centésimos de hora/);
  assert.match(h, /valor--desconhecido/);
  assert.ok(!h.includes("Importar folha do Fortes"), "sem colaboradores_conferir não aparece importação");
});

test("prévia de eventos: vazio aparece como — e zero como 0h00; totais das linhas; competência para confirmar", async () => {
  const { previaEventos } = await import("../financeiro-v2/telasColaboradores.js");
  const h = previaEventos({ competencia: "2026-11", competenciaDetectada: "2026-11", alertas: [{ tipo: "ABA_FORA_DO_FORMATO", aba: "FOLGAS" }], abas: [{ aba: "UNIDADE", empresa: "EMPRESA", cnpj: "11111111000191", alertas: [{ tipo: "FALTA_NA_OBSERVACAO_SEM_HORAS", nome: "P", nota: "Não presumir desconto." }],
    linhas: [{ nome: "P", nomeNormalizado: "P", horasExtras50: 0, horasExtras70: null, horasExtras100: 13200, adicionalNoturno: null, quebraDeCaixa: 16583, horasFaltas: 0, diasAtestado: null, observacao: "Falta no dia: 04/11/2026", situacao: "SUGERIDA", colaboradorId: "x" }],
    totais: { horasExtras50: { soma: 0 }, horasExtras70: { soma: 0, linhasPreenchidas: 0 }, horasExtras100: { soma: 13200 }, adicionalNoturno: { soma: 0 }, quebraDeCaixa: { soma: 16583, linhasComValor: 1 }, horasFaltas: { soma: 0 }, diasAtestado: { soma: 0, linhasPreenchidas: 0 } } }] });
  assert.match(h, /data-rotulo="HE 50%">0h00</);
  assert.match(h, /data-rotulo="HE 70%">—</);
  assert.match(h, /3h40/);
  assert.match(h, /Não presumir desconto/);
  assert.match(h, /name="competenciaConfirmada"[^>]*value="2026-11"/);
  assert.match(h, /Aba fora do formato/);
});
