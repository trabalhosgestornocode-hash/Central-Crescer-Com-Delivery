// 07/12 — tela Colaboradores (funções puras). Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AREAS_COLABORADORES, areaDaSecao, ENDPOINT_COLABORADORES, VISOES_COLABORADORES, colaboradores, colaboradoresComErro, consultaPrincipalDeColaboradores, consultasComplementaresDeColaboradores, normalizarSecao, blocoApuracaoDoFornecedor } from "../financeiro-v2/telasColaboradores.js";

const VER = ["financeiro_v2.ver", "financeiro_v2.colaboradores_ver"];
const TUDO = [...VER, "financeiro_v2.colaboradores_sensivel", "financeiro_v2.colaboradores_gerir", "financeiro_v2.colaboradores_conferir", "financeiro_v2.colaboradores_aprovar_folha"];
const lista = { competencia: "2026-11", colaboradores: [{ id: "c1", nome: "Pessoa <Sintética>", nomeNormalizado: "PESSOA", situacao: "ATIVO", documentoMascarado: "***.456.789-**", cargo: "Atendente", lotacao: { unidadeLotacaoId: "u2", unidadeLotacaoNome: "Loja 2", centroCusto: "CC2" }, outrasLotacoes: [{ unidadeLotacaoId: "u1", unidadeLotacaoNome: "Loja 1" }], identificadores: [{ tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "ext-1" }] }],
  resumo: { ativos: 1, afastados: 0, desligados: 0, semLotacao: 0, semVinculoPonto: 0, comInconsistencias: 0, folha: { id: "f", estado: "DIVERGENTE", versao: 2, divergencias: 3, pendentes: 1 } } };

test("COL-F1 (2.0): sete áreas (3.0), visões por área, um endpoint por visão; seções antigas continuam abrindo (links salvos)", () => {
  assert.deepEqual(AREAS_COLABORADORES.map(([, t]) => t), ["Visão geral", "Equipe", "Escalas", "Ponto e jornada", "Benefícios", "Fechamento mensal", "Integrações"]);
  for (const [k] of AREAS_COLABORADORES) for (const [v] of VISOES_COLABORADORES[k]) assert.ok(ENDPOINT_COLABORADORES[v], v);
  assert.equal(ENDPOINT_COLABORADORES.perfil, "colaboradores/perfil");
  assert.equal(normalizarSecao("gestao"), "acompanhamento");
  assert.equal(normalizarSecao("cadastro"), "equipe");
  assert.equal(normalizarSecao("painel"), "visao");
  assert.equal(normalizarSecao("qualquer"), "visao");
  assert.equal(consultaPrincipalDeColaboradores({ secao: "escalas", escala: "e1" })[0], "colaboradores/escalas");
  assert.deepEqual(consultaPrincipalDeColaboradores({ secao: "escalas", escala: "e1" })[1], { escala: "e1" });
  // perfil/calendário sem pessoa: a consulta principal vira a lista (nunca "Colaborador não encontrado" prendendo a tela)
  assert.equal(consultaPrincipalDeColaboradores({ secao: "calendario" })[0], "colaboradores");
  assert.equal(consultaPrincipalDeColaboradores({ secao: "perfil", colaborador: "c1" })[0], "colaboradores/perfil");
  assert.deepEqual(Object.keys(consultasComplementaresDeColaboradores({ secao: "visao" }, "2026-11")).sort(), ["conferencia", "externas", "financeiro", "gestao", "hoje", "integracoes", "resumo"]);
});

test("COL-F1b: falha da consulta principal mantém áreas e visões na tela (navegação nunca some)", () => {
  const html = colaboradoresComErro({ secao: "calendario" }, { permissoes: VER }, "<p>Falhou</p>");
  assert.match(html, /cx-areas/); assert.match(html, /cx-visoes/); assert.match(html, /Falhou/);
});

test("COL-F2: sem colaboradores_ver não mostra dados; desligado explica", () => {
  assert.match(colaboradores(lista, {}, { permissoes: ["financeiro_v2.ver"] }), /não tem acesso a Colaboradores/);
  assert.doesNotMatch(colaboradores(lista, {}, { permissoes: ["financeiro_v2.ver"] }), /Sintética/);
  assert.match(colaboradores({ desligado: true, motivo: "Módulo desligado" }, {}, { permissoes: VER }), /Módulo desligado/);
});

test("COL-F3: escapa nomes, mascara salário sem a permissão sensível e não mostra formulários sem permissão", () => {
  const html = colaboradores(lista, { secao: "equipe" }, { permissoes: VER, unidadeNome: "Empresa A", competencia: "2026-11" });
  assert.match(html, /Pessoa &lt;Sintética&gt;/);
  assert.doesNotMatch(html, /<Sintética>/);
  assert.match(html, /•••/);
  assert.match(html, /mascarados para o seu perfil/);
  assert.doesNotMatch(html, /data-acao=/);
  assert.match(html, /Loja 2/);
  const comPermissao = colaboradores(lista, { secao: "equipe" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(comPermissao, /\/colaboradores\/cadastrar/);
  assert.doesNotMatch(comPermissao, /mascarados para o seu perfil/);
});

test("COL-F4 (2.0): equipe com busca e filtros instantâneos por unidade, função, situação e jornada; desligados ficam com histórico", () => {
  const html = colaboradores({ ...lista, colaboradores: [...lista.colaboradores, { id: "c2", nome: "Pessoa Saiu", situacao: "DESLIGADO", identificadores: [] }] }, { secao: "equipe" }, { permissoes: VER, competencia: "2026-11" });
  for (const f of ["busca", "unidade", "cargo", "situacao", "carga"]) assert.match(html, new RegExp(`data-colab-filtro="${f}"`));
  assert.match(html, /<option value="Loja 2">Loja 2<\/option>/);
  assert.match(html, /Pessoa Saiu/); assert.match(html, /Desligado/);
  assert.match(html, /data-colab-vista="cards"/);
  assert.match(html, /data-secao-colab="perfil" data-colaborador="c1"/);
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
  assert.match(html, /Gerar só a prévia \(nada é gravado\)/);
  assert.match(html, /Encargos patronais \(custo da empresa\)/);
  assert.equal((html.match(/folha\/aprovar/g) ?? []).length, 1, "só a versão CONFERIDA oferece aprovação");
  // 08/12: toda ação vai para a rota de AÇÕES da plataforma (/api/fv2/acoes → /api/v1/financeiro-v2/acoes); "/colaboradores/..." solto dava 404.
  const acoes = [...html.matchAll(/data-acao="([^"]+)"/g)].map((x) => x[1]);
  assert.ok(acoes.length >= 3);
  for (const a of acoes) assert.match(a, /^\/api\/fv2\/acoes\/colaboradores\//, a);
});

test("COL-F6: integrações mostram conexão desligada e nunca credencial", () => {
  const html = colaboradores({ versaoContrato: "ponto-v1", conector: { habilitado: false, fornecedor: null }, sincronizacoes: [], identificadoresDoPonto: 0 }, { secao: "integracoes" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Integração desligada/);
  assert.match(html, /Nenhuma conexão nesta unidade/);
  assert.match(html, /credencial fica no servidor e nunca aparece aqui/);
  assert.doesNotMatch(html, /token|senha|Bearer/i);
});

test("COL-F7 (fase 4): conexão por unidade com indicadores, CNPJ como informação da fonte, correspondências sem vínculo automático e logs", () => {
  const cx = {
    id: "cx1", fornecedor: "AVANTEONE", ambiente: "loja-ficticia", baseUrl: "https://loja-ficticia.avanteone.com", situacao: "ATIVA", fonte: "AVANTEONE:LOJA-FICTICIA",
    empresa: { nome: "Empresa <Fictícia>", cnpj: "00.000.000/0001-91", fuso: "America/Fortaleza", unidades: [{ idExterno: "1", nome: "Unidade Fictícia" }] },
    ultimoTeste: { ok: true, em: "2026-11-20T12:00:00.000Z" }, ultimaConsulta: { em: "2026-11-20T12:00:00.000Z", recurso: "MARCACOES" },
    ultimaSincronizacaoCompleta: { MARCACOES: { em: "2026-11-20T12:00:00.000Z", inicio: "2026-11-01", fim: "2026-11-19" } },
    indicadores: { colaboradoresLocalizados: 3, colaboradoresVinculados: 1, marcacoesImportadas: 40, marcacoesAlteradas: 2, escalasImportadas: 30, pendencias: 1, errosUltimaExecucao: 0 },
    divergenciasDeCnpj: [{ colaboradorId: "c1" }],
    correspondencias: { em: "2026-11-20T12:00:00.000Z", contagem: { PROVAVEL: 1, NOVO: 1, CONFIRMADA: 1 }, naoLocalizados: [{ colaboradorId: "c9", nome: "Pessoa Ausente" }], itens: [
      { externo: { idExterno: "7", nome: "Pessoa <Um>", matricula: "1007", setor: "Geral" }, classe: "PROVAVEL", motivo: "NOME_IDENTICO", candidatos: [{ colaboradorId: "c1", nome: "Pessoa Um" }], alertas: ["VINCULO_PENDENTE"], vinculadoA: null },
      { externo: { idExterno: "8", nome: "Pessoa Dois" }, classe: "CONFIRMADA", motivo: "IDENTIFICADOR_CONFIRMADO", candidatos: [{ colaboradorId: "c2", nome: "Pessoa Dois" }], alertas: [], vinculadoA: "c2" },
      { externo: { idExterno: "9", nome: "Quiosque" }, classe: "NOVO", motivo: "SEM_CORRESPONDENTE_INTERNO", candidatos: [], alertas: ["POSSIVEL_CONTA_TECNICA_OU_COMPARTILHADA"], vinculadoA: null },
    ] },
    ultimasExecucoes: [{ em: "2026-11-20T12:00:00.000Z", recurso: "MARCACOES", inicio: "2026-11-01", fim: "2026-11-19", situacao: "CONCLUIDA_COM_ERROS", resumo: { marcacoes: { novas: 40, alteradas: 2, iguais: 0 } }, erros: 1 }],
  };
  const dados = { versaoContrato: "ponto-v1", conector: { habilitado: true, fornecedor: "AVANTEONE", ambientes: [{ ambiente: "loja-ficticia", baseUrl: cx.baseUrl, comCredencial: true }, { ambiente: "outra-ficticia", baseUrl: "https://outra-ficticia.avanteone.com", comCredencial: false }] }, conexoes: [cx], sincronizacoes: [], identificadoresDoPonto: 1 };
  const html = colaboradores(dados, { secao: "integracoes" }, { permissoes: TUDO, competencia: "2026-11" });
  for (const t of [/Ambiente loja-ficticia · somente leitura/, /Conectada/, /Empresa &lt;Fictícia&gt;/, /00\.000\.000\/0001-91/, /informado pela fonte/, /1 vínculo\(s\) com CNPJ diferente/, /funcionários encontrados/, /alteradas na origem/,
    /Testar conexão/, /Sincronizar colaboradores/, /Sincronizar ponto/, /Sincronizar escalas/, /Importar período histórico/, /Correspondências/, /Histórico de sincronizações/, /Cobertura histórica/, /data-colab-gaveta="con-cx1"/, /Concluída com pendências/, /Pessoa Ausente/, /não significa desligamento/,
    /possível conta técnica/, /não basta para vincular/, /Pessoa &lt;Um&gt;/, /data-acao="\/api\/fv2\/acoes\/colaboradores\/integracoes\/confirmar"/, /outra-ficticia.*sem credencial/]) assert.match(html, t);
  assert.equal((html.match(/integracoes\/confirmar/g) ?? []).length, 1, "vincular só para item com candidato, não vinculado e não conflitante");
  assert.doesNotMatch(html, /token|senha|Bearer/i);
  const leitor = colaboradores(dados, { secao: "integracoes" }, { permissoes: VER, competencia: "2026-11" });
  assert.doesNotMatch(leitor, /data-acao/, "sem gerir/conferir: nenhuma ação");
  assert.match(leitor, /funcionários encontrados/);
  assert.doesNotMatch(leitor, /avanteone\.com/, "endereço técnico do ambiente não aparece");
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

// ── Fase 3 (0041): acompanhamento salarial, perfil, fechamento, painel e a folha no calendário ────────────────────────────
import { diaDoCalendario, calendario } from "../financeiro-v2/telasTesouraria.js";

const linhaG = (extra = {}) => ({ colaboradorId: "c1", nome: "Pessoa <Sintética>", situacao: "ATIVO", cargo: "Atendente", unidade: { id: "u1", nome: "Loja 1" },
  empresa: { situacao: "PENDENTE_CONFIRMACAO", cnpj: null, divergente: true, informados: [{ cnpj: "11111111000191", nome: "EMPRESA A", fontes: ["RELATORIO_EVENTOS"] }, { cnpj: "22222222000100", nome: "EMPRESA B", fontes: ["FOLHA_FORTES"] }] },
  salarioContratualCentavos: 180000, cargaMensalHoras: 220, horasTrabalhadasSeg: null, horasExtrasPorPercentual: null, noturnoRelogioSeg: null, noturnoReduzidoSeg: null,
  adicionaisEstimadosCentavos: 0, beneficiosCentavos: 0, descontosEAdiantamentosCentavos: 0, brutoPrevistoCentavos: 180000, liquidoPrevistoCentavos: 180000, acumuladoAteHojeCentavos: 90000,
  folhaOficialCentavos: null, folhaOficialEstado: null, proximoVencimento: "2026-12-05", dataOperacional: "2026-12-04", statusFinanceiro: "PREVISTO", situacaoProvisao: "PARCIAL", desconhecidos: ["HORAS_VARIAVEIS"], liquidoParcial: true, valoresRestritos: false, ...extra });
const gestaoDados = { competencia: "2026-11", sensivelDisponivel: true, colaboradores: [linhaG()], totais: { colaboradores: 1, brutoPrevistoCentavos: 180000, liquidoPrevistoCentavos: 180000, acumuladoAteHojeCentavos: 90000, parciais: 1, semSalario: 0, empresaPendente: 1, empresaDivergente: 1 },
  provisao: { gravadas: 1, ultimaAtualizacao: "2026-11-15T12:00:00Z" }, vencimentoDaCompetencia: { vencimentoLegal: "2026-12-05", memoria: "5º dia útil de 2026-12, sábado conta", regra: { padraoDeLei: true } } };

test("COL-F3a: acompanhamento salarial abre por padrão; tabela com as 18 colunas; nome abre o perfil; pendente nunca vira zero; empresa divergente visível", () => {
  const html = colaboradores(gestaoDados, { secao: "acompanhamento" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Acompanhamento salarial — novembro/i);
  for (const c of ["Pessoa", "Salário", "Trabalhadas", "Horas extras", "Noturno", "Adicionais", "Benefícios", "Descontos", "Bruto previsto", "Líquido previsto", "Folha oficial", "Vencimento", "Situação"]) assert.ok(new RegExp(`<th( class="num")?>${c}</th>`).test(html), c);
  assert.match(html, /data-secao-colab="perfil" data-colaborador="c1">/);
  assert.match(html, /Pessoa &lt;Sintética&gt;/);
  assert.match(html, /empresa divergente/);
  assert.match(html, /pagar 04\/12\/2026/);
  assert.ok(!/<td class="num" data-rotulo="Trabalhadas">0h00/.test(html), "sem ponto: pendente, não 0h00");
  assert.match(html, /data-rotulo="Trabalhadas"><span class="cx-nd">pendente/);
  // sem salário cadastrado: bruto/líquido previstos ficam PENDENTES (o cálculo devolve 0 por falta de base)
  const sem = colaboradores({ ...gestaoDados, colaboradores: [linhaG({ salarioContratualCentavos: null, brutoPrevistoCentavos: 0, liquidoPrevistoCentavos: 0 })] }, { secao: "acompanhamento" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.ok(!/data-rotulo="Bruto previsto">[^<]*R\$\s?0,00/.test(sem), "sem salário: nunca R$ 0,00");
  assert.match(html, /colaboradores\/provisao\/gerar/);
  assert.match(html, /colaboradores\/vinculo\/confirmar/);
});

test("COL-F3b: sem a ação sensível a tabela mostra ••• (não 'pendente') nos valores e não oferece formulários de gestão", () => {
  const dados = { ...gestaoDados, sensivelDisponivel: false, colaboradores: [linhaG({ salarioContratualCentavos: null, brutoPrevistoCentavos: null, liquidoPrevistoCentavos: null, adicionaisEstimadosCentavos: null, beneficiosCentavos: null, descontosEAdiantamentosCentavos: null, valoresRestritos: true })], totais: { ...gestaoDados.totais, brutoPrevistoCentavos: null, liquidoPrevistoCentavos: null, acumuladoAteHojeCentavos: null } };
  const html = colaboradores(dados, { secao: "gestao" }, { permissoes: VER, competencia: "2026-11" }); // seção antiga ainda abre (acompanhamento)
  assert.ok(!html.includes("1.800,00"));
  assert.match(html, /valor--desconhecido/);
  assert.ok(!/provisao\/gerar|vinculo\/confirmar/.test(html));
});

test("COL-F3c: perfil com composição (memória e situação), calendário individual, evolução, divergência EM REVISÃO e fontes da empresa", () => {
  const perfil = { competencia: "2026-11", sensivelDisponivel: true, cadastro: { nome: "Pessoa Sintética", situacao: "ATIVO", admissao: "2026-01-10", identificadores: [{ tipo: "MATRICULA_DP", valor: "900041" }] },
    empresa: { situacao: "CONFIRMADO", cnpj: "22222222000100", nome: "EMPRESA B", divergente: true, informados: [] },
    vinculosInformados: [{ cnpj: "11111111000191", nome: "EMPRESA A", fonte: "RELATORIO_EVENTOS", situacao: "INFORMADO" }],
    provisao: { situacao: "PARCIAL", componentes: [{ codigo: "HORA_EXTRA_50", natureza: "PROVENTO", valorCentavos: 43271, status: "ESTIMADO", memoria: "salário ÷ 180h × 31h00min × (1 + 5000/10000)" }, { codigo: "INSS_IRRF_EMPREGADO", natureza: "DESCONTO", valorCentavos: null, status: "DESCONHECIDO", motivo: "DESCONTOS_LEGAIS_CALCULADOS_PELO_DP" }], brutoPrevistoCentavos: 210771, liquidoPrevistoCentavos: 210771, acumuladoAteHojeCentavos: 100000, vencimento: { vencimentoLegal: "2026-12-05", memoria: "5º dia útil" } },
    evolucao: [{ dia: "2026-11-05", acumuladoCentavos: 30000 }, { dia: "2026-11-10", acumuladoCentavos: 60000 }],
    calendario: [{ dia: "2026-11-02", marcacoes: 2, eventos: ["FALTA"], trabalhadosSeg: 28800, extrasSeg: 3600 }],
    contratos: [{ cargo: "Atendente", salarioBaseCentavos: 167500, cargaMensalHoras: 180, vigenciaInicio: "2026-01-10", vigenciaFim: null, fonte: "Contrato" }], lotacoes: [], jornadas: [], ponto: { marcacoes: 2, ajustes: 0, consolidados: [] },
    historicoMensal: [{ competencia: "2026-11", estado: "PREVISTA", brutoPrevistoCentavos: 210771, liquidoPrevistoCentavos: 210771, oficialLiquidoCentavos: null }], folhas: [], beneficios: [], eventos: [], pagamentos: [], obrigacoes: [],
    divergencias: [{ competencia: "2026-11", rubrica: "HORA_EXTRA_50", origem: "AUDITORIA_DO_DOCUMENTO", diferencaCentavos: 42839, diferencaMinutos: null, emRevisao: true }], regularizacoes: [] };
  const html = colaboradores(perfil, { secao: "perfil", colaborador: "c1" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Hora extra 50%/);
  assert.match(html, /salário ÷ 180h/);
  assert.match(html, /INSS e IRRF do empregado[\s\S]*Pendente/);
  assert.match(html, /Em revisão \(sem correção automática\)/);
  assert.match(html, /Evolução no mês/);
  assert.match(html, /EMPRESA A<small>11\.111\.111\/0001-91 · relatório de eventos/);
  for (const aba of ["Resumo", "Contrato", "Acompanhamento salarial", "Ponto e escala", "Benefícios", "Folhas e pagamentos", "Histórico"]) assert.match(html, new RegExp(`data-colab-aba="[a-z]+"[^>]*>${aba}<`), aba);
  assert.match(html, /eq-termo--menos[\s\S]*pendente/, "desconto sem valor = pendente na equação, nunca zero");
  assert.match(html, /Pago<\/p><p class="pf-valor-num"><span class="cx-nd">—/, "sem pagamento identificado: traço, não zero");
  // sem pessoa escolhida: lista para escolher (nunca erro prendendo a navegação)
  assert.match(colaboradores({ colaboradores: [{ id: "c1", nome: "P", situacao: "ATIVO" }] }, { secao: "perfil" }, { permissoes: TUDO, competencia: "2026-11" }), /Escolha um colaborador/);
  assert.ok(!/data-filtro-local/.test(html), "o perfil não repete a barra de filtros");
});

test("COL-F3d: fechamento mostra pendências antes do envio, exporta XLSX/CSV/PDF com modelo e lista o histórico versionado", () => {
  const f = { competencia: "2026-11", escopo: "UNIDADE", lotacao: null, cnpj: null, campos: [{ campo: "nome", rotulo: "Nome" }, { campo: "horasExtras50", rotulo: "Horas extras 50%" }, { campo: "quebraDeCaixa", rotulo: "Quebra de caixa" }],
    linhas: [{ unidade: "Loja 1", nome: "Pessoa", horasExtras50: 111600, quebraDeCaixa: 8000 }], pendencias: [{ nome: "Pessoa", motivo: "SEM_PONTO_IMPORTADO" }],
    exportacoes: [{ versao: 2, formato: "CSV", escopo: "UNIDADE", filtro: {}, sha256: "a".repeat(64), linhas: 1, geradaEm: "2026-12-01T10:00:00Z" }], modelos: [{ id: "m1", nome: "Contabilidade X", colunas: [] }] };
  const html = colaboradores(f, { secao: "fechamento" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /1 pendência\(s\) antes de enviar/);
  assert.match(html, /sem ponto importado/);
  assert.match(html, /31h00/);
  assert.match(html, /R\$\s?80,00/);
  assert.match(html, /data-baixar-resultado/);
  assert.match(html, /<option value="PDF">PDF<\/option>/);
  assert.match(html, /<option value="m1">Contabilidade X<\/option>/);
  assert.match(html, /<code>aaaaaaaaaaaa…<\/code>/);
  assert.match(html, /name="escopo"/, "o filtro do fechamento escolhe unidade ou CNPJ");
});

test("COL-F3e: painel distingue estimado × realizado e mostra divergências pendentes", () => {
  const p = { competencia: "2026-11", sensivelDisponivel: true, indicadores: { folhaContratual: { valorCentavos: 100, natureza: "CADASTRO" }, folhaPrevista: { valorCentavos: 200, natureza: "ESTIMADO", parciais: 1 }, folhaOficial: { valorCentavos: null, natureza: "PENDENTE", motivo: "SEM_FOLHA_OFICIAL" }, horasExtras: { segundos: 36000, natureza: "APURADO" }, custoHorasExtras: { valorCentavos: 12273, natureza: "ESTIMADO" }, adicionalNoturno: { valorCentavos: 0, natureza: "ESTIMADO" }, beneficios: { valorCentavos: 0, natureza: "CADASTRO" }, encargosPatronais: { valorCentavos: 0, natureza: "ESTIMADO" }, custoTotalPessoal: { valorCentavos: 300, natureza: "ESTIMADO" }, custoSobreFaturamento: { pontosBase: 1850, natureza: "ESTIMADO" } },
    evolucao: [{ competencia: "2026-10", previstoCentavos: 100, oficialCentavos: 110, custoEmpresaCentavos: 120, colaboradores: 1 }], rankingHorasExtras: [{ nome: "Pessoa", segundos: 36000, valorCentavos: 12273 }], desembolsoPrevisto: [{ data: "2026-12-05", colaboradores: 1, liquidoPrevistoCentavos: 200, parcial: true }], divergenciasPendentes: { folha: 0, auditoriaDoDocumento: 1, empresaEmpregadora: 1, empresaNaoConfirmada: 1, semSalario: 0 } };
  const html = colaboradores(p, { secao: "painel" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Estimado/); assert.match(html, /Realizado|Pendente/);
  assert.match(html, /18,50%/);
  assert.match(html, /Pessoa[\s\S]*10h00/);
  assert.match(html, /alerta\(s\) da auditoria do documento em revisão/);
  assert.match(html, /empresa empregadora a confirmar/);
});

test("COL-F3f: calendário — marcador e bloco FOLHA DE PAGAMENTO por empresa/unidade; previsão sem 'Dar baixa'; valores ocultos sem permissão", () => {
  const folha = { data: "2026-12-05", titulo: "FOLHA DE PAGAMENTO — COMPETÊNCIA 11/2026", estimativa: true, colaboradores: 1, valoresVisiveis: false,
    grupos: [{ empresa: { situacao: "PENDENTE_CONFIRMACAO", cnpj: null, nome: null }, unidade: { id: "u1", nome: "Loja 1" }, colaboradores: 1, previstoCentavos: null, itens: [{ colaborador: "Pessoa", competencia: "2026-11", vencimento: "2026-12-05", dataOperacional: "2026-12-04", status: "PREVISTO", previstoCentavos: null }] }] };
  const dia = { data: "2026-12-05", titulos: [], pagamentos: [], recorrentes: [], folhaDePagamento: folha };
  const html = diaDoCalendario(dia, {});
  assert.match(html, /FOLHA DE PAGAMENTO — COMPETÊNCIA 11\/2026/);
  assert.match(html, /empresa a confirmar/);
  assert.match(html, /não é conta a pagar/);
  assert.ok(!/Dar baixa/.test(html));
  assert.ok(!/Nada vence nem foi pago/.test(html));
  assert.match(html, /valor--desconhecido/);
  const dias = Array.from({ length: 31 }, (_, i) => ({ data: `2026-12-${String(i + 1).padStart(2, "0")}`, diaDaSemana: (i + 2) % 7, hoje: false, titulos: [], pagamentos: [], recorrentes: [], aVencer: { quantidade: 0, saldoCentavos: 0 }, vencidas: { quantidade: 0 }, pagas: { quantidade: 0 }, recorrentesPrevistas: { quantidade: 0 }, emAbertoCentavos: 0, ...(i === 4 ? { folhaDePagamento: folha } : {}) }));
  const grade = calendario({ mes: "2026-12", dataBase: "2026-11-15", dias, totais: { aVencerCentavos: 0, vencidoCentavos: 0, pagoCentavos: 0, emAbertoCentavos: 0, recorrentePrevistoCentavos: 0, titulos: 0 } });
  assert.match(grade, /cal-chip--folha/);
  assert.match(grade, /folha de pagamento \(colaboradores\)/);
});

test("COL-F3g: folha APROVADA oferece 'Gerar contas a pagar' só com aprovar_folha + registrar; contabilizada explica onde dar baixa", () => {
  const dados = { competencia: "2026-11", folhas: [{ id: "f9", origem: "FOLHA_OFICIAL", versaoFolha: 1, estado: "APROVADA", colaboradores: 1, totais: null, divergencias: [] }], ajustesRetroativos: [] };
  const com = colaboradores(dados, { secao: "folha" }, { permissoes: [...TUDO, "financeiro_v2.registrar"], competencia: "2026-11" });
  assert.match(com, /colaboradores\/folha\/contabilizar/);
  assert.match(com, /name="historicoConciliado"/);
  const sem = colaboradores(dados, { secao: "folha" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.ok(!/folha\/contabilizar/.test(sem), "sem registrar, sem o botão");
  const cont = colaboradores({ ...dados, folhas: [{ ...dados.folhas[0], estado: "CONTABILIZADA" }] }, { secao: "folha" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(cont, /Contas a pagar geradas/);
});

// ── Fase 3, revisão final: contabilização por natureza, auditoria em revisão, privacidade em Contas a Pagar, versões ──────
import { marcaSalarial } from "../financeiro-v2/telasTesouraria.js";
import { previaContabilizacao } from "../financeiro-v2/telasColaboradores.js";

test("COL-F3h: prévia da contabilização mostra custo por natureza, contas, conciliação e pendência objetiva", () => {
  const html = previaContabilizacao({ competencia: "2026-11", custos: [{ classe: "HORA_EXTRA", categoria: "SALARIOS_E_ENCARGOS", rubricas: ["HORA_EXTRA_50"], valorCentavos: 432 }, { classe: "FGTS", categoria: "SALARIOS_E_ENCARGOS", rubricas: ["FGTS"], valorCentavos: 100 }],
    obrigacoes: [{ grupo: "LIQUIDO", colaborador: "Pessoa", valorCentavos: 300, vencimento: "2026-12-05", acao: "CRIAR" }, { grupo: "RECOLHER", codigo: "IRRF", valorCentavos: 10, vencimento: null, acao: "CRIAR" }],
    conciliacao: { proventosCentavos: 432, encargosCentavos: 100, custoNaDreCentavos: 532, obrigacoesCentavos: 410, adiantamentosCentavos: 0, custoBate: true, obrigacoesBatem: true },
    pendencias: [{ motivo: "SEM_REGRA_DE_VENCIMENTO", mensagem: "Conta IRRF (rubricas IRRF): cadastre a regra de vencimento deste código" }] });
  assert.match(html, /Horas extras/); assert.match(html, /FGTS/);
  assert.match(html, /Recolhimento IRRF[\s\S]*sem regra/);
  assert.match(html, /Sem regra de vencimento<\/strong>: Conta IRRF/);
  assert.match(html, /Fecha centavo a centavo/);
});

test("COL-F3i: alerta da auditoria em revisão oferece a confirmação (contabilidade + ponto) e bloqueia as contas", () => {
  const dados = { competencia: "2026-11", folhas: [{ id: "f1", origem: "FOLHA_OFICIAL", versaoFolha: 1, estado: "APROVADA", colaboradores: 1, totais: null, divergencias: [],
    auditoria: { conferidos: 2, pendencias: [], alertas: [{ indice: 0, tipo: "REFERENCIA_INCOMPATIVEL_COM_VALOR", codigo: "900041", nomeColaborador: "Pessoa", rubrica: "HORA_EXTRA_50", codigoFornecedor: "060", referenciaOriginal: "31h", valorOriginalCentavos: 432, valorRecalculadoCentavos: 43271, diferencaCentavos: 42839, hipoteses: [] }] } }], ajustesRetroativos: [] };
  const html = colaboradores(dados, { secao: "folha" }, { permissoes: [...TUDO, "financeiro_v2.registrar"], competencia: "2026-11" });
  assert.match(html, /Em revisão — bloqueia as contas/);
  assert.match(html, /name="confirmacaoContabilidade"/); assert.match(html, /name="confirmacaoPonto"/);
  assert.match(html, /contabilizacao\/previa/);
});

test("COL-F3j: Contas a Pagar/calendário — nome do colaborador só com acesso; sem acesso, total consolidado sem 'Dar baixa'", () => {
  assert.match(marcaSalarial({ colaborador: { id: "c1", nome: "Pessoa Autorizada" } }), /Colaborador: Pessoa Autorizada/);
  assert.match(marcaSalarial({ consolidadoSalarial: 3 }), /Total de 3 colaborador\(es\)/);
  assert.equal(marcaSalarial({}), "");
  const dia = { data: "2026-12-05", titulos: [{ id: "folha-consolidada:2026-11:2026-12-05", fornecedor: "Folha de pagamento", descricao: "FOLHA DE PAGAMENTO — COMPETÊNCIA 11/2026 — líquido consolidado (3 colaborador(es))", saldoCentavos: 300, situacao: "EM_ABERTO", consolidadoSalarial: 3 }], pagamentos: [], recorrentes: [], emAbertoCentavos: 300 };
  const html = diaDoCalendario(dia, {});
  assert.ok(!/Dar baixa/.test(html), "a linha consolidada não tem baixa");
  assert.match(html, /detalhe só com acesso a dados salariais/);
});

test("COL-F3k: fechamento — escopos por unidade, empresa, consolidado e individual; versão exata baixável", () => {
  const f = { competencia: "2026-11", escopo: "COLABORADOR", colaboradorId: "c1", campos: [{ campo: "nome", rotulo: "Nome" }], linhas: [{ nome: "Pessoa" }], pendencias: [], modelos: [],
    exportacoes: [{ id: "e1", versao: 1, formato: "PDF", escopo: "COLABORADOR", filtro: {}, sha256: "b".repeat(64), linhas: 1, geradaEm: "2026-12-01T10:00:00Z", noCofre: true }] };
  const html = colaboradores(f, { secao: "fechamento", escopo: "COLABORADOR" }, { permissoes: TUDO, competencia: "2026-11" });
  for (const t of ["Por unidade operacional", "Por empresa empregadora", "Consolidado", "Individual"]) assert.ok(html.includes(t), t);
  assert.match(html, /Prévia do relatório de novembro de 2026 — individual/);
  assert.match(html, /fechamento\/versao[\s\S]*Baixar esta versão/);
  assert.match(html, /name="colaborador" value="c1"/);
});

// ── Colaboradores 2.0 (09/12): calendário inteligente, month-register, fechamento guiado, gavetas ───────────────────────────
const marc = (dia, h, tipo) => ({ id: `${dia}${h}`, momento: `${dia}T${h}:00.000Z`, tipo, fonte: "SINTETICO", revisao: 1, situacao: "VALIDA" });
const pontoDados = { colaborador: { id: "c1", nome: "Pessoa" }, marcacoesBrutas: [
  marc("2026-11-02", "11:00", "ENTRADA"), marc("2026-11-02", "15:00", "SAIDA"), marc("2026-11-02", "16:00", "ENTRADA"), marc("2026-11-02", "19:20", "SAIDA"), // completa (08:00–16:20 local)
  marc("2026-11-03", "11:00", "ENTRADA"), // ímpar → incompleta
  marc("2026-11-05", "21:00", "ENTRADA"), marc("2026-11-06", "05:00", "SAIDA"), // 18:00 → 02:00 local: atravessa a meia-noite
], consolidado: { detalhe: [] },
  // jornadas reconstruídas PELO SERVIDOR (motor único): a tela só desenha, não reagrupa por data civil
  jornadas: [
    { dia: "2026-11-02", incompleta: false, sinais: [], atravessaMeiaNoite: false, trabalhadoSeg: 28800, intervaloSeg: 3600, marcacoes: [{ hora: "08:00", papel: "ENTRADA", mais1: false }, { hora: "12:00", papel: "SAIDA_INTERVALO", mais1: false }, { hora: "13:00", papel: "RETORNO", mais1: false }, { hora: "16:20", papel: "SAIDA", mais1: false }] },
    { dia: "2026-11-03", incompleta: true, sinais: ["MARCACAO_SEM_PAR"], atravessaMeiaNoite: false, trabalhadoSeg: 0, intervaloSeg: 0, marcacoes: [{ hora: "08:00", papel: "SOLTA", mais1: false }] },
    { dia: "2026-11-05", incompleta: false, sinais: [], atravessaMeiaNoite: true, trabalhadoSeg: 28800, intervaloSeg: 0, marcacoes: [{ hora: "18:00", papel: "ENTRADA", mais1: false }, { hora: "02:00", papel: "SAIDA", mais1: true }] },
  ] };
const jornadaDados = { fuso: "America/Fortaleza", deslocamentoMin: -180, dias: [
  { dia: "2026-11-02", previstoSeg: 26400, realizadoSeg: 26400, excedentePorFaixa: [], inconsistencias: [], sinais: [] },
  { dia: "2026-11-04", previstoSeg: 26400, realizadoSeg: 0, inconsistencias: [], sinais: [] },
  { dia: "2026-11-05", previstoSeg: 26400, realizadoSeg: 28800, excedentePorFaixa: [{ percentualBp: 5000, segundos: 1800 }, { percentualBp: 10000, segundos: 600 }], atrasoSeg: 900, inconsistencias: [], sinais: [] },
] };
const ctxCal = { permissoes: TUDO, competencia: "2026-11", hoje: "2026-11-25", listaBase: [{ id: "c1", nome: "Pessoa" }], extras: { jornada: { dados: jornadaDados }, perfil: { dados: { calendario: [], jornadas: [] } } } };

test("COL-2.0a: calendário — dia sem marcação com jornada prevista é 'Sem registro' (nunca falta); ímpar = incompleta; turno noturno no dia da entrada", () => {
  const html = colaboradores(pontoDados, { secao: "calendario", colaborador: "c1" }, ctxCal);
  assert.match(html, /cm-dia--completa"><button[^>]*data-colab-gaveta="dia-2026-11-02"/);
  assert.match(html, /cm-dia--incompleta"><button[^>]*data-colab-gaveta="dia-2026-11-03"/);
  assert.match(html, /cm-dia--sem-registro"><button[^>]*data-colab-gaveta="dia-2026-11-04"/);
  assert.ok(!/cm-dia--falta/.test(html), "sem evento do DP não existe falta");
  assert.match(html, /Isso <strong>não<\/strong> é falta/);
  assert.match(html, /cm-dia--divergencia"><button[^>]*data-colab-gaveta="dia-2026-11-05"/, "atraso = divergência");
  assert.match(html, /cm-dia--futuro"><button[^>]*data-colab-gaveta="dia-2026-11-25"/, "hoje ainda não acabou: não vira 'sem registro'");
  // painel do dia: as quatro marcações; a saída de 02:00 é do dia seguinte (+1) e fica no dia 5
  const dia5 = html.slice(html.indexOf('id="cg-dia-2026-11-05"'), html.indexOf('id="cg-dia-2026-11-06"'));
  assert.match(dia5, /18:00/); assert.match(dia5, /02:00/);
  assert.match(dia5, /50%: 0h30 · 100%: 0h10/, "50% e 100% separados");
  assert.match(dia5, /Atraso<\/dt><dd>0h15/, "atraso separado, não abatido das extras");
  assert.match(html, /colaboradores\/ajuste-ponto/);
  assert.ok(!colaboradores(pontoDados, { secao: "calendario", colaborador: "c1" }, { ...ctxCal, permissoes: VER }).includes("ajuste-ponto"), "ajuste só com gerir");
});

test("COL-2.0b: relatório mensal do fornecedor — brutos separados; líquido e saldo só como indicadores; não informado nunca vira zero", () => {
  const h = blocoApuracaoDoFornecedor({ nomeNaOrigem: "Pessoa <X>", periodo: { inicio: "2026-11-01", fim: "2026-11-30" }, eventosBrutos: { trabalhadas: "180:00", extras50: "10:00", atrasos: "01:00", faltas: null, noturnas: "05:00" }, indicadoresAuxiliares: { extras50Liquido: "09:00", saldo: "09:00" }, pendenciasDoFornecedor: [] });
  assert.match(h, /Pessoa &lt;X&gt;/);
  assert.match(h, /Extras 50% \(bruto\)<\/dt><dd>10:00/); assert.match(h, /Atrasos<\/dt><dd>01:00/);
  assert.match(h, /Faltas<\/dt><dd><span class="cx-nd">não informado/);
  assert.match(h, /Saldo <small>indicador<\/small>/);
  assert.match(h, /descontariam o atraso duas vezes/);
});

test("COL-2.0c: fechamento guiado — 8 etapas; com divergência da folha a competência NÃO fica pronta; exportação na gaveta", () => {
  const fech = { competencia: "2026-11", escopo: "UNIDADE", campos: [{ campo: "nome", rotulo: "Nome" }], linhas: [], pendencias: [], exportacoes: [], modelos: [] };
  const extras = { gestao: { dados: gestaoDados }, painel: { dados: { sensivelDisponivel: true, indicadores: {}, divergenciasPendentes: { folha: 2, auditoriaDoDocumento: 0 } } }, folha: { dados: { folhas: [] } }, adicionais: { dados: { linhas: [], regrasVigentes: [] } } };
  const html = colaboradores(fech, { secao: "fechamento" }, { permissoes: TUDO, competencia: "2026-11", extras });
  assert.equal((html.match(/class="fg-etapa /g) ?? []).length, 8);
  assert.match(html, /há bloqueios/);
  assert.ok(!/Pronta para fechar/.test(html));
  assert.match(html, /aria-valuemax="8"/);
  assert.match(html, /id="cg-exportar"/);
  assert.match(html, /Nada aqui gera contas, pagamentos ou lançamentos/);
});

test("COL-2.0d: formulários saem da página para a gaveta; sem permissão não há botão nem gaveta", () => {
  const com = colaboradores(lista, { secao: "equipe" }, { permissoes: TUDO, competencia: "2026-11", listaBase: lista.colaboradores });
  assert.match(com, /data-colab-gaveta="equipe"/); assert.match(com, /id="cg-equipe"[^>]*hidden/);
  assert.match(com, /<select name="colaborador" required>[\s\S]*Pessoa &lt;Sintética&gt;/, "escolhe a pessoa numa lista em vez de digitar o id");
  const sem = colaboradores(lista, { secao: "equipe" }, { permissoes: VER, competencia: "2026-11" });
  assert.ok(!/data-colab-gaveta="equipe"|cg-equipe/.test(sem));
});

// 09/12/2026 — a equipe é a da LOTAÇÃO: quem a empresa emprega em outra unidade não aparece, com aviso e acesso à visão da empregadora.
test("COL-2.0f: equipe por lotação — aviso de quem trabalha em outra unidade e link para a visão da empregadora", () => {
  const base = { competencia: "2026-11", colaboradores: [{ id: "c1", nome: "Pessoa Local", situacao: "ATIVO", identificadores: [] }] };
  const html = colaboradores({ ...base, resumo: { lotadosEmOutrasUnidades: 9, visao: "UNIDADE" } }, { secao: "equipe" }, { permissoes: VER, competencia: "2026-11" });
  assert.match(html, /9 pessoa\(s\) empregada\(s\) por esta empresa trabalham em outra unidade/);
  assert.match(html, /lotacao=todas/);
  const emp = colaboradores({ ...base, resumo: { lotadosEmOutrasUnidades: 9, visao: "EMPREGADORA" } }, { secao: "equipe", lotacao: "todas" }, { permissoes: VER, competencia: "2026-11" });
  assert.match(emp, /Visão da empregadora/);
  assert.deepEqual(consultaPrincipalDeColaboradores({ secao: "equipe", lotacao: "todas" })[1], { lotacao: "todas" });
  assert.deepEqual(consultaPrincipalDeColaboradores({ secao: "equipe" })[1], {});
});

// 09/12/2026 (0044) — quem trabalha na unidade e é empregado por OUTRA empresa aparece na Equipe e no Acompanhamento, com a empregadora.
test("COL-2.0g: leitura por lotação — Equipe e Acompanhamento mostram quem vem de outra empresa; perfil abre pela origem", () => {
  const externo = { id: "x1", nome: "Pessoa de Outra Empresa", situacao: "ATIVO", cargo: "Operador", identificadores: [], lotacao: { unidadeLotacaoNome: "Loja B" } };
  const linhaGestao = { colaboradorId: "x1", nome: "Pessoa de Outra Empresa", cargo: "Operador", salarioContratualCentavos: 167500, cargaMensalHoras: 220, empresa: { nome: "AF PRODUTOS", situacao: "CONFIRMADO" }, presenca: { distribuicaoPendente: true, fracaoBp: 0 }, brutoPrevistoCentavos: 0, situacaoProvisao: "COMPLETA" };
  const externas = { dados: { origens: [{ origemUnidadeId: "uni-origem", equipe: { colaboradores: [externo] }, acompanhamento: { colaboradores: [linhaGestao] } }] } };
  const base = { competencia: "2026-11", colaboradores: [{ id: "c1", nome: "Pessoa Local", situacao: "ATIVO", identificadores: [] }], resumo: { lotadosEmOutrasUnidades: 0, visao: "UNIDADE" } };
  const eq = colaboradores(base, { secao: "equipe" }, { permissoes: VER, competencia: "2026-11", extras: { externas } });
  assert.match(eq, /Pessoa de Outra Empresa/);
  assert.match(eq, /Empregada por AF PRODUTOS/);
  assert.match(eq, /data-origem="uni-origem"/);
  assert.match(eq, /Distribuição operacional pendente/);
  const ac = colaboradores({ competencia: "2026-11", sensivelDisponivel: true, colaboradores: [], totais: {} }, { secao: "acompanhamento" }, { permissoes: TUDO, competencia: "2026-11", extras: { externas } });
  assert.match(ac, /Pessoa de Outra Empresa/);
  assert.match(ac, /data-origem="uni-origem"/);
  // a consulta da pessoa de outra empresa leva a origem (o servidor aplica a trava de lotação)
  assert.deepEqual(consultasComplementaresDeColaboradores({ secao: "calendario", colaborador: "x1", origem: "uni-origem" }, "2026-11").perfil[1], { colaborador: "x1", origem: "uni-origem" });
  assert.deepEqual(consultaPrincipalDeColaboradores({ secao: "perfil", colaborador: "x1", origem: "uni-origem" })[1], { colaborador: "x1", origem: "uni-origem" });
  assert.deepEqual(consultaPrincipalDeColaboradores({ secao: "perfil", colaborador: "c1" })[1], { colaborador: "c1" });
});

// 09/12/2026 — sem batida e sem escala conhecida NÃO é folga (nunca se presume folga nem falta).
test("COL-2.0e: calendário — dia sem batida e sem escala é 'sem registro'; folga só com previsto zero", async () => {
  const { diasDoCalendario } = await import("../financeiro-v2/telasColaboradores.js");
  const base = { comp: "2026-11", ponto: { marcacoesBrutas: [] }, perfil: { jornadas: [] }, hoje: "2026-12-09" };
  const semEscala = diasDoCalendario({ ...base, jornada: { dias: [] } });
  assert.ok(semEscala.every((d) => d.estado === "sem-registro"), "sem escala: sem registro");
  const comFolga = diasDoCalendario({ ...base, jornada: { dias: [{ dia: "2026-11-03", previstoSeg: 0 }, { dia: "2026-11-04", previstoSeg: 28800 }] } });
  assert.equal(comFolga.find((d) => d.dia === "2026-11-03").estado, "folga");
  assert.equal(comFolga.find((d) => d.dia === "2026-11-04").estado, "sem-registro");
});

test("COL-2.1: totais operacionais somam os da unidade com os de cada origem; nulo vira pendente; sem origem não muda", async () => {
  const { somarTotaisOperacionais } = await import("../financeiro-v2/telasColaboradores.js");
  const base = { colaboradores: 2, brutoPrevistoCentavos: 300000, liquidoPrevistoCentavos: 250000, acumuladoAteHojeCentavos: 100000, adicionaisEstimadosCentavos: 0, parciais: 1, semSalario: 0, empresaPendente: 2, empresaDivergente: 0, distribuicaoPendente: { colaboradores: 0, brutoPrevistoCentavos: 0 } };
  const origem = { acompanhamento: { totais: { colaboradores: 11, brutoPrevistoCentavos: 1000000, liquidoPrevistoCentavos: 800000, acumuladoAteHojeCentavos: 400000, adicionaisEstimadosCentavos: 5000, parciais: 2, semSalario: 1, empresaPendente: 11, empresaDivergente: 1, distribuicaoPendente: { colaboradores: 2, brutoPrevistoCentavos: 0 } } } };
  assert.equal(somarTotaisOperacionais(base, []), base);
  const t = somarTotaisOperacionais(base, [origem]);
  assert.deepEqual([t.colaboradores, t.brutoPrevistoCentavos, t.liquidoPrevistoCentavos, t.parciais, t.semSalario, t.empresaPendente, t.empresaDivergente], [13, 1300000, 1050000, 3, 1, 13, 1]);
  assert.deepEqual(t.distribuicaoPendente, { colaboradores: 2, brutoPrevistoCentavos: 0 });
  const nulo = somarTotaisOperacionais(base, [{ acompanhamento: { totais: { ...origem.acompanhamento.totais, brutoPrevistoCentavos: null } } }]);
  assert.equal(nulo.brutoPrevistoCentavos, null, "parcela pendente nunca vira zero");
});

test("COL-2.1b: caso real da Maria — jornada 15:03→00:11 aparece COMPLETA no dia 02/11 e o dia 03/11 NÃO ganha uma 'entrada' fantasma", async () => {
  const { diasDoCalendario } = await import("../financeiro-v2/telasColaboradores.js");
  const jornadas = [{ dia: "2026-11-02", incompleta: false, sinais: [], atravessaMeiaNoite: true, trabalhadoSeg: 28566, intervaloSeg: 4337,
    marcacoes: [{ hora: "15:03", papel: "ENTRADA", mais1: false }, { hora: "18:00", papel: "SAIDA_INTERVALO", mais1: false }, { hora: "19:12", papel: "RETORNO", mais1: false }, { hora: "00:11", papel: "SAIDA", mais1: true }] }];
  const dias = diasDoCalendario({ comp: "2026-11", ponto: { jornadas, consolidado: { detalhe: [{ dia: "2026-11-02", trabalhadosMin: 476 }] } }, jornada: { dias: [{ dia: "2026-11-02", realizadoSeg: 28566, inconsistencias: [], sinais: [] }] }, perfil: {}, hoje: "2026-12-09" });
  const d2 = dias.find((d) => d.dia === "2026-11-02"); const d3 = dias.find((d) => d.dia === "2026-11-03");
  assert.equal(d2.estado, "completa"); assert.equal(d2.marcas, 4);
  assert.deepEqual(d2.jornadas[0].marcas.map((x) => [x.hora, x.papel, x.mais1]), [["15:03", "ENTRADA", false], ["18:00", "SAIDA_INTERVALO", false], ["19:12", "RETORNO", false], ["00:11", "SAIDA", true]]);
  assert.equal(d3.marcas, 0); assert.notEqual(d3.estado, "incompleta");
  assert.equal(dias.filter((d) => d.estado === "incompleta").length, 0);
});

// ── Conferência salarial (Folha e benefícios) ────────────────────────────────────────────────────────────
const rubricaCs = (rubrica, quantidadeSeg, valorCentavos, situacao = "ESTIMATIVA", parcelas = []) => ({ rubrica, natureza: "PROVENTO", quantidadeSeg, valorCentavos, situacao, motivos: ["REGRAS_NAO_HOMOLOGADAS"], parcelas, regras: [{ id: "HE-02", referencia: "CCT sintética cl. 9ª", situacaoFonte: "CONFERIDA_NA_FONTE" }] });
const linhaCs = (extra = {}) => ({
  colaboradorId: "c1", nome: "Pessoa Fictícia", situacao: "COM_PENDENCIAS", situacaoColaborador: "ATIVO", lotacao: { unidadeLotacaoNome: "Loja A" }, empregador: { nome: "Empresa Fictícia" },
  contrato: { salarioBaseCentavos: 167500, divisor: 220, origemDivisor: "CADASTRO", horaNormalCentavos: 761, regime: "44H", regimeInferido: false }, pacote: { versao: "teresina-x", atribuicao: "PELO_NOME_DA_UNIDADE_A_CONFIRMAR" },
  calculo: { horas: { trabalhadasSeg: 28800, normaisSeg: 0, he50Seg: 0, he100Seg: 28800, noturnasRelogioSeg: 0, noturnasReduzidasSeg: 0, atrasoSeg: 0, jornadasCompletas: 1, jornadasIncompletas: 0, jornadasAConferir: 0 },
    rubricas: [rubricaCs("HORA_EXTRA_50", 0, 0), rubricaCs("HORA_EXTRA_100", 28800, 12182, "ESTIMATIVA", [{ ref: "2026-11-20", seg: 28800, valorCentavos: 12182, descricao: "Feriado: 8h × valor-hora × 2" }]), rubricaCs("ADICIONAL_NOTURNO", 0, 0), rubricaCs("DSR", null, 1000)],
    totalAdicionaisCentavos: 13182, dsr: { diasUteisMes: 23, diasDeDsrNoVinculo: ["2026-11-02"] }, memoria: { jornadas: [{ dia: "2026-11-20", marcacoes: ["10:00", "18:00"], trabalhadoSeg: 28800, intervaloSeg: 0, relogioNoturnoSeg: 0, reduzidoNoturnoSeg: 0, feriadoNome: "Consciência Negra", sinais: [] }], semanas: [] }, pendencias: [{ codigo: "SEM_MARCACOES_NA_COMPETENCIA", texto: "x" }] },
  comparacao: { linhas: [{ rubrica: "HORA_EXTRA_100", originalCentavos: 10000, recalculadoCentavos: 12182, diferencaCentavos: 2182 }], totalOriginalCentavos: 10000, diferencaTotalCentavos: 3182 },
  cenarios: [{ id: "BASE", nome: "Critério da folha original", totalAdicionaisCentavos: 13182 }], jornadasIncompletas: [], complemento: { observacao: "Diferença bruta." }, ...extra,
});
const confCs = (o = {}) => ({ competencia: "2026-11", valoresVisiveis: true, avisos: ["Aviso A"], folhaOriginal: { versao: 1, estado: "IMPORTADA" }, totais: { colaboradores: 2, originalCentavos: 10000, recalculadoCentavos: 13182, diferencaCentavos: 3182, porClasse: { CONFERIVEL: 0, ESTIMATIVA: 13182, BLOQUEADO: 0 }, semValor: 1, porSituacao: { COM_PENDENCIAS: 1, SEM_PONTO_NA_COMPETENCIA: 1 } },
  linhas: [linhaCs(), linhaCs({ colaboradorId: "c2", nome: "Sem Salário Fictícia", situacao: "BLOQUEADO_SEM_SALARIO_OU_DIVISOR", contrato: { salarioBaseCentavos: null, divisor: null, horaNormalCentavos: null, regime: null }, calculo: { ...linhaCs().calculo, totalAdicionaisCentavos: null, rubricas: [rubricaCs("HORA_EXTRA_100", 28800, null, "BLOQUEADO")] }, comparacao: { linhas: [], totalOriginalCentavos: null, diferencaTotalCentavos: null } })], ...o });

test("COL-CS-1: a Conferência salarial é uma visão de Fechamento mensal (não um módulo novo) e usa a rota própria", () => {
  assert.ok(VISOES_COLABORADORES.fechamento.some(([k, t]) => k === "conferencia" && /Conferência salarial/.test(t)));
  assert.equal(areaDaSecao("conferencia"), "fechamento"); assert.equal(normalizarSecao("conferencia"), "conferencia");
  assert.equal(consultaPrincipalDeColaboradores({ secao: "conferencia" })[0], "colaboradores/conferencia-salarial");
});

test("COL-CS-2: tela mostra original × recalculado × diferença por pessoa, memória expansível e valor desconhecido como Pendente (nunca R$ 0,00)", () => {
  const html = colaboradores(confCs(), { secao: "conferencia" }, { permissoes: ["financeiro_v2.colaboradores_ver", "financeiro_v2.colaboradores_sensivel"], extras: {} });
  assert.ok(html.includes("Memória de cálculo de Pessoa Fictícia") && html.includes("Feriado: 8h × valor-hora × 2") && html.includes("CCT sintética cl. 9ª"));
  assert.ok(html.includes("R$ 121,82") && html.includes("R$ 100,00") && html.includes("R$ 131,82"));
  const sem = html.split("Sem Salário Fictícia")[1].split("</tr>")[0];
  assert.ok(sem.includes("Pendente") && !sem.includes("R$ 0,00"), "sem salário: pendente, nunca zero");
  assert.ok(html.includes("data-exportar-conferencia=\"XLSX\"") && html.includes("data-exportar-conferencia=\"PDF\"") && html.includes("data-escopo=\"COLABORADOR\""));
  assert.ok(html.includes("Pagamentos comprovados") && html.includes("Pendente de validação"));
});

test("COL-CS-3: sem a permissão sensível, nenhum valor em reais aparece e a tela explica", () => {
  const html = colaboradores(confCs({ valoresVisiveis: false, totais: { colaboradores: 2, porSituacao: {} }, linhas: [linhaCs({ contrato: { salarioBaseCentavos: null, divisor: 220, horaNormalCentavos: null, regime: "44H" }, calculo: { ...linhaCs().calculo, totalAdicionaisCentavos: null, rubricas: linhaCs().calculo.rubricas.map((r) => ({ ...r, valorCentavos: null, parcelas: r.parcelas.map((p) => ({ ...p, valorCentavos: null })) })) }, comparacao: { linhas: [], totalOriginalCentavos: null, diferencaTotalCentavos: null }, cenarios: [{ id: "BASE", nome: "Base", totalAdicionaisCentavos: null }] })] }), { secao: "conferencia" }, { permissoes: ["financeiro_v2.colaboradores_ver"], extras: {} });
  assert.ok(html.includes("permissão de dados sensíveis")); assert.ok(!/R\$\s?\d/.test(html), "nenhum R$ com número");
});

test("COL-CS-4: a Visão geral usa os MESMOS totais da Conferência salarial (conferível/estimativa/sem valor) e nunca mostra R$ 0,00 para o desconhecido", () => {
  assert.ok(consultasComplementaresDeColaboradores({ secao: "visao" }, "2026-11").conferencia[0] === "colaboradores/conferencia-salarial");
  const conf = { ...confCs(), totais: { colaboradores: 3, comValor: 2, semValor: 1, originalCentavos: 100000, recalculadoCentavos: 90000, diferencaCentavos: -10000, porClasse: { CONFERIVEL: 30000, ESTIMATIVA: 60000, BLOQUEADO: 0 }, porSituacao: {} } };
  const painel = { indicadores: { folhaPrevista: { valorCentavos: null, natureza: "ESTIMADO" }, folhaContratual: { valorCentavos: null }, custoTotalPessoal: { valorCentavos: null, natureza: "ESTIMADO" } }, evolucao: [], desembolsoPrevisto: [], reconciliacao: {} };
  const html = colaboradores({ competencia: "2026-11", colaboradores: [] }, { secao: "visao" }, { permissoes: ["financeiro_v2.colaboradores_ver", "financeiro_v2.colaboradores_sensivel"], extras: { painel: { dados: painel }, conferencia: { dados: conf } } });
  assert.ok(html.includes("Adicionais recalculados pelo sistema") && html.includes("R$ 300,00") && html.includes("R$ 600,00") && html.includes("R$ 900,00") && html.includes("R$ 1.000,00"));
  assert.ok(html.includes("Sem valor calculável") && html.includes("Abrir a Conferência salarial"));
  const custo = html.split("Custo total de pessoal")[1].split("</article>")[0];
  assert.ok(custo.includes("Pendente") && !custo.includes("R$ 0,00"));
});

test("COL-CS-5: Central de resolução — pergunta expansível com evidências e formulários de ajuste; painéis de eventos, perguntas à contabilidade e sem apuração; sem a permissão sensível nenhum valor", () => {
  const q = { id: "c1:2026-11-04", colaboradorId: "c1", nome: "Pessoa Fictícia", unidade: "Loja Fictícia", dia: "2026-11-04", tipo: "BATIDA_FALTANTE", motivos: ["CLUSTER_COM_BATIDA_FALTANTE_OU_SOBRANDO"],
    marcacoes: [{ id: "m1", momento: "2026-11-04T13:00:00.000Z", dia: "2026-11-04", hora: "10:00", mais1: false }, { id: "m2", momento: "2026-11-04T17:00:00.000Z", dia: "2026-11-04", hora: "14:00", mais1: false }, { id: "m3", momento: "2026-11-04T22:00:00.000Z", dia: "2026-11-04", hora: "19:00", mais1: false }],
    escala: { tipo: "work", previstoSeg: 28800 }, evidencias: ["Marcações: 10:00 · 14:00 · 19:00", "Escala: escala de trabalho de 8h00"], valorDoDiaCentavos: 1500, rubricasDoDia: [{ rubrica: "HORA_EXTRA_50", valorCentavos: 1500 }], valorBloqueadoPorEsta: [{ rubrica: "HORA_EXTRA_50", valorCentavos: 5000 }],
    pergunta: "Pessoa Fictícia, dia 2026-11-04: temos 3 marcações. Qual foi o horário efetivo do retorno do intervalo?", informacaoNecessaria: "Horário real do retorno do intervalo.",
    acoes: [{ acao: "INCLUIR", rotulo: "Informar o retorno do intervalo", tipoMarcacao: "ENTRADA", sugestaoHora: "15:00", dia: "2026-11-04" }, { acao: "DESCONSIDERAR", rotulo: "Desconsiderar a marcação de 19:00", marcacaoId: "m3", horaAtual: "19:00" }, { acao: "CONFIRMAR", rotulo: "Confirmar as marcações como estão", marcacaoId: "m1", momento: "2026-11-04T13:00:00.000Z" }] };
  const base = confCs();
  const conf = { ...base, resumoResolucao: { pendenciasDeGestao: 1, totaisPorClasse: { CONFERIVEL: 4000, ESTIMATIVA: 9000, BLOQUEADO: 0 },
    criterios: [{ codigo: "CRITERIO_DE_FERIADO_A_VALIDAR", categoria: "CONTABILIDADE", titulo: "Feriados", pergunta: "Feriado trabalhado: pagar em dobro?", valorCentavos: 9000, pessoas: [{ colaboradorId: "c1", nome: "Pessoa Fictícia", valorCentavos: 9000, rubricas: [{ rubrica: "HORA_EXTRA_100", valorCentavos: 9000 }] }] }],
    semApuracao: [{ colaboradorId: "c2", nome: "Sem Marcação Fictícia", texto: "Há 20 dia(s) de trabalho na escala e nenhuma marcação.", evidencias: ["Admissão em 01/10/2026"], documentosFaltantes: ["Confirmação da gestão"] }],
    eventos: { CONFERIVEL: [{ nome: "Pessoa Fictícia", rubrica: "HORA_EXTRA_50", valorCentavos: 4000, originalCentavos: 3800, motivos: [] }], ESTIMATIVA: [{ nome: "Pessoa Fictícia", rubrica: "HORA_EXTRA_100", valorCentavos: 9000, originalCentavos: 8000, motivos: ["CRITERIO_DE_FERIADO_A_VALIDAR"] }], BLOQUEADO: [], SEM_DADOS: [{ nome: "Sem Marcação Fictícia", rubrica: "HORA_EXTRA_50", motivos: [] }] } },
    linhas: base.linhas.map((l, i) => (i === 0 ? { ...l, colaboradorId: "c1", resolucao: { questoes: [q], inferidasPorHabitualidade: [{ dia: "2026-11-06", criterio: "HABITUALIDADE", inferencia: true, entrada: "12:00", saida: "01:10", duracao: "12h10", referencias: 5, toleranciaMin: 45, marcacoes: [{ id: "m9", momento: "2026-11-06T15:00:00.000Z", hora: "12:00", mais1: false }, { id: "m10", momento: "2026-11-07T04:10:00.000Z", hora: "01:10", mais1: true }] }], historico: [] } } : l)) };
  const html = colaboradores(conf, { secao: "conferencia" }, { permissoes: ["financeiro_v2.colaboradores_ver", "financeiro_v2.colaboradores_sensivel", "financeiro_v2.colaboradores_gerir"], extras: {} });
  assert.ok(html.includes("Central de resolução") && html.includes("1 pendência(s) de jornada aguardam a gestão"));
  assert.ok(html.includes("Qual foi o horário efetivo do retorno do intervalo?") && html.includes("Marcações: 10:00 · 14:00 · 19:00"));
  assert.ok(html.includes('data-acao="/api/fv2/acoes/colaboradores/ajuste-ponto"') && html.includes('name="horario"') && html.includes('value="15:00"') && html.includes('name="tipo" value="DESCONSIDERAR"') && html.includes('name="tipo" value="ALTERAR_HORARIO"'));
  assert.ok(html.includes("inferida(s) pelo padrão da pessoa") && html.includes("NÃO são marcações comprovadas") && html.includes("Confirmar esta jornada"));
  assert.ok(html.includes("Eventos conferíveis") && html.includes("Eventos estimados") && html.includes("Perguntas à contabilidade") && html.includes("Colaboradores sem apuração") && html.includes("Confirmação da gestão"));
  const semPerm = colaboradores(conf, { secao: "conferencia" }, { permissoes: ["financeiro_v2.colaboradores_ver"], extras: {} });
  assert.ok(!semPerm.includes("ajuste-ponto"), "sem gerir: não registra");
  const restr = colaboradores({ ...conf, valoresVisiveis: false }, { secao: "conferencia" }, { permissoes: ["financeiro_v2.colaboradores_ver"], extras: {} });
  assert.ok(!/R\$\s?\d/.test(restr.split("<caption>")[0]), "Central, eventos e perguntas: nenhum R$ com número sem a permissão sensível");
});

test("COL-3.0: editor de escalas desenha a grade, bloqueia edição fora do rascunho; hoje na operação mostra totais e não inventa", async () => {
  const { escalasDaGestao, hojeNaOperacao } = await import("../financeiro-v2/telasEscalas.js");
  const dias = ["2026-12-01", "2026-12-02"];
  const base = { competencia: "2026-12", dias, versoes: [{ id: "e1", numero: 1, estado: "APROVADA" }], aprovadaId: "e1", cobertura: dias.map((data) => ({ data, trabalhando: 1, folga: 0, ferias: 0, afastamento: 0, semEscala: 1, turnos: { MANHA: 1, TARDE: 0, NOITE: 0 } })), resumoPessoas: [], comparacaoComPonto: null, temEscalaDoPonto: false };
  const lista = { lista: { dados: { colaboradores: [{ id: "p1", nome: "Pessoa <b>Fictícia</b>", cargo: "Atendente", situacao: "ATIVO" }] } } };
  const ctx = { permissoes: ["financeiro_v2.colaboradores_ver", "financeiro_v2.colaboradores_gerir"], extras: lista };
  const aprovada = escalasDaGestao({ ...base, atual: { id: "e1", numero: 1, nome: "Dez", estado: "APROVADA", origem: "EDITOR", linhas: [{ colaboradorId: "p1", dias: { "2026-12-01": { tipo: "TRABALHO", entrada: "11:00", saida: "20:00" } } }] } }, {}, ctx).corpo;
  assert.match(aprovada, /data-editavel="0"/); assert.match(aprovada, /11–20/); assert.ok(!aprovada.includes("<b>Fictícia"), "nome escapado"); assert.match(aprovada, /Sem escala/);
  const rasc = escalasDaGestao({ ...base, atual: { id: "e2", numero: 2, nome: "Rasc", estado: "RASCUNHO", origem: "EDITOR", linhas: [] } }, {}, ctx).corpo;
  assert.match(rasc, /data-editavel="1"/); assert.match(rasc, /data-escala-aprovar/);
  const semPermissao = escalasDaGestao({ ...base, atual: { id: "e2", numero: 2, nome: "Rasc", estado: "RASCUNHO", origem: "EDITOR", linhas: [] } }, {}, { ...ctx, permissoes: ["financeiro_v2.colaboradores_ver"] }).corpo;
  assert.match(semPermissao, /data-editavel="0"/); assert.ok(!semPermissao.includes("data-escala-aprovar"));
  const hoje = hojeNaOperacao({ dia: "2026-12-09", totais: { ativos: 3, escalados: 2, presentes: 1, emServico: 1, noIntervalo: 0, folgas: 0, ferias: 0, afastamentos: 0, atrasos: 0, semEntrada: 0, marcacaoFaltante: 1, semEscala: 1, marcouSemEscala: 0, trabalhadoMin: 330 }, regras: { toleranciaOperacionalMin: 0 }, ultimaSincronizacao: { ultimaConsultaEm: "2026-12-09T15:00:00Z" }, linhas: [{ colaboradorId: "a", nome: "A", situacao: "MARCACAO_FALTANTE", marcacoes: 0, trabalhadoMin: 0, entrada: "11:00", saida: "20:00", escalaFonte: "GESTAO" }], aviso: null });
  assert.match(hoje, /5h30/); assert.match(hoje, /Marcação faltante/); assert.match(hoje, /Última sincronização do AvanteOne/); assert.match(hoje, /sem tolerância fixa/); assert.match(hoje, /pessoa\(s\) sem escala hoje/);
  assert.match(hojeNaOperacao(null, { erro: "falhou" }), /falhou/);
});

test("COL-3.0: acompanhamento financeiro, VR/VT e fluxo do fechamento — pendente nunca vira zero, memória de cálculo com dias, aprovação sem conta a pagar", async () => {
  const { acompanhamentoFinanceiro, beneficiosDiarios, fluxoDoFechamento } = await import("../financeiro-v2/telasAcompanhamento.js");
  const linha = { colaboradorId: "c1", nome: "Pessoa Fictícia", salarioBaseCentavos: 200000, divisor: 220, horas: { trabalhadasSeg: 36000, he50Seg: 3600, he100Seg: 0, noturnasReduzidasSeg: 0, atrasoSeg: 0 }, valores: { he50Centavos: 1364, he100Centavos: null, adicionalNoturnoCentavos: null, dsrCentavos: null }, faltas: { confirmadas: 0, escaladoSemMarcacaoAteHoje: 1 }, beneficios: { vrAcumuladoCentavos: 1500, vtAcumuladoCentavos: 800 }, remuneracaoBrutaEstimadaCentavos: null, custoAcumuladoCentavos: null, projecaoMensalCentavos: null, rubricas: [{ rubrica: "HORA_EXTRA_50", quantidadeSeg: 3600, valorCentavos: 1364, situacao: "ESTIMATIVA", parcelas: [{ dia: "2026-12-03", seg: 3600, mult: "× 1,5", valorCentavos: 1364, descricao: "1h acima da jornada" }] }], memoriaJornadas: [], detalheBeneficios: [{ data: "2026-12-03", vr: 1500, vt: 800, motivo: "Trabalhou" }] };
  const d = { competencia: "2026-12", ateODia: "2026-12-09", aviso: "Estimativa do motor trabalhista.", valoresBeneficio: { vrCentavos: 1500, vtCentavos: 800, atribuicao: "CONFIGURADO_POR_UNIDADE" }, totais: { colaboradores: 1, comSalario: 1, semSalario: 0, salariosBaseCentavos: 200000, trabalhadasSeg: 36000, he50Seg: 3600, he50Centavos: 1364, he100Seg: 0, he100Centavos: null, noturnasSeg: 0, adicionalNoturnoCentavos: null, dsrCentavos: null, atrasoSeg: 0, faltasConfirmadas: 0, escaladoSemMarcacao: 1, vrAcumuladoCentavos: 1500, vtAcumuladoCentavos: 800, vrMesCentavos: 6000, vtMesCentavos: 3200, remuneracaoBrutaEstimadaCentavos: null, custoAcumuladoCentavos: null, projecaoMensalCentavos: null }, linhas: [linha] };
  const html = acompanhamentoFinanceiro(d);
  assert.match(html, /Consolidado por colaborador/); assert.match(html, /data-ac-verba="c1\|HORA_EXTRA_50"/); assert.match(html, /03\/12/); assert.match(html, /pendente/); assert.doesNotMatch(html, /R\$ 0,00/);
  assert.match(acompanhamentoFinanceiro(null, { semPermissao: true }), /dados sensíveis/);
  const b = { competencia: "2026-12", periodo: { tipo: "SEMANAL", rotulo: "Semana", inicio: "2026-12-07", fim: "2026-12-13", codigo: 1 }, regraInicial: "VT por dia trabalhado.", valores: { vrCentavos: 1500, vtCentavos: 800, atribuicao: "PELO_NOME_DA_UNIDADE_A_CONFIRMAR" }, totais: { pessoas: 1, pessoasComRevisao: 0, vrCentavos: 1500, vtCentavos: 800, totalCentavos: 2300, registradoNoPeriodoCentavos: 0, aGerarCentavos: 2300 }, linhas: [{ colaboradorId: "c1", nome: "Pessoa Fictícia", diasContemplados: 1, vrCentavos: 1500, vtCentavos: 800, totalCentavos: 2300, registradoNoPeriodoCentavos: 0, registradoForaDoPeriodoCentavos: 0, aGerarVrCentavos: 1500, aGerarVtCentavos: 800, revisoes: [], detalhe: [{ data: "2026-12-08", tipo: "TRABALHO", vr: 1500, vt: 800, motivo: "Escala aprovada" }] }] };
  const hb = beneficiosDiarios({ ...b, configurado: true }, {}, { permissoes: ["financeiro_v2.colaboradores_gerir"], config: { configuracoes: [] } });
  assert.match(hb, /Semanal/); assert.match(hb, /Aprovar não gera conta a pagar/); assert.match(hb, /Valores de VR e VT/); assert.match(hb, /data-cfg-salvar/);
  const ob = beneficiosDiarios(b, {}, { permissoes: ["financeiro_v2.colaboradores_gerir", "financeiro_v2.registrar"], config: { configuracoes: [] }, obrigacoes: { periodo: b.periodo, aviso: "Prévia: nada foi lançado.", totais: { aGerarCentavos: 2300, obrigacoesAGerar: 2, jaGeradas: 0, pendencias: 0 }, pendencias: [], itens: [{ acao: "CRIAR", nome: "Pessoa Fictícia", tipo: "VR", valorCentavos: 1500, descricao: "VR - Pessoa Fictícia | Período: 07/12 a 13/12/2026 | Dias contemplados: 08" }] } });
  assert.match(ob, /Será criada/); assert.match(ob, /data-obr-gerar/); assert.match(ob, /não paga nem baixa/);
  assert.doesNotMatch(beneficiosDiarios(b, {}, { permissoes: ["financeiro_v2.colaboradores_gerir"], obrigacoes: { periodo: b.periodo, aviso: "x", totais: { aGerarCentavos: 0, obrigacoesAGerar: 0, jaGeradas: 0, pendencias: 0 }, pendencias: [], itens: [] } }), /data-obr-gerar/); // sem permissão financeira não há botão de gerar assert.match(hb, /data-ben-ajuste/); assert.doesNotMatch(beneficiosDiarios(b, {}, { permissoes: [] }), /Aprovar e registrar/);
  const fx = fluxoDoFechamento({ competencia: "2026-12", etapaAtual: "PENDENCIAS", independenteDaFolhaOficial: true, aviso: "Nada é executado sozinho.", etapas: ["APURACAO", "PENDENCIAS", "CONFERENCIA", "EXPORTACAO", "CONTABILIDADE", "FOLHA_OFICIAL", "PAGAMENTO"].map((id, i) => ({ id, titulo: id, estado: i === 0 ? "CONCLUIDA" : "AGUARDANDO_FOLHA", detalhe: "x" })) });
  assert.match(fx, /Independe da folha oficial/); assert.equal((fx.match(/class="fx-et /g) ?? []).length, 7);
  assert.equal(consultaPrincipalDeColaboradores({ secao: "vrvt", tipo: "QUINZENAL", quinzena: "1" })[0], "colaboradores/beneficios-diarios");
  assert.deepEqual(consultaPrincipalDeColaboradores({ secao: "vrvt", tipo: "QUINZENAL", quinzena: "1" })[1], { tipo: "QUINZENAL", quinzena: "1" });
  assert.equal(consultaPrincipalDeColaboradores({ secao: "fluxo" })[0], "colaboradores/fluxo-fechamento");
});

test("COL-3.0: perfil respeita a competência em todas as abas, preserva o histórico contratual e documentos têm origem real", async () => {
  const { perfilDaCompetencia } = await import("../financeiro-v2/telasColaboradores.js");
  const r = { contratos: [{ cargo: "Antigo" }], vinculosInformados: [{ id: 1 }], lotacoes: [{ unidadeLotacaoId: "u" }],
    beneficios: [{ competencia: "2026-11", tipo: "VR" }, { competencia: "2026-12", tipo: "VR" }], folhas: [{ competencia: "2026-11" }], pagamentos: [{ competencia: "2026-12" }],
    eventos: [{ tipo: "FERIAS", inicio: "2026-11-20", fim: "2026-12-05" }, { tipo: "FALTA", inicio: "2026-11-02" }], divergencias: [{ competencia: "2026-11" }],
    documentos: [{ competencia: "2026-12", origem: "FOLHA_OFICIAL" }, { competencia: "2026-11", origem: "COMPROVANTE" }], obrigacoes: [{ competencia: "2026-12" }], historicoMensal: [{ competencia: "2026-10" }, { competencia: "2027-01" }] };
  const d = perfilDaCompetencia(r, "2026-12");
  assert.deepEqual([d.beneficios.length, d.folhas.length, d.pagamentos.length, d.eventos.length, d.divergencias.length, d.documentos.length, d.obrigacoes.length, d.historicoMensal.length], [1, 0, 1, 1, 0, 1, 1, 1]); // férias que atravessam o mês aparecem; falta de novembro não
  assert.equal(d.contratos.length, 1); assert.equal(d.vinculosInformados.length, 1); assert.equal(d.lotacoes.length, 1); // histórico contratual intacto
  assert.equal(perfilDaCompetencia(r, "").beneficios.length, 2);
});
