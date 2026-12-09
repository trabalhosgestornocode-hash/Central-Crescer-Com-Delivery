// 07/12 — tela Colaboradores (funções puras). Dados SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ENDPOINT_COLABORADORES, SECOES_COLABORADORES, colaboradores } from "../financeiro-v2/telasColaboradores.js";

const VER = ["financeiro_v2.ver", "financeiro_v2.colaboradores_ver"];
const TUDO = [...VER, "financeiro_v2.colaboradores_sensivel", "financeiro_v2.colaboradores_gerir", "financeiro_v2.colaboradores_conferir", "financeiro_v2.colaboradores_aprovar_folha"];
const lista = { competencia: "2026-11", colaboradores: [{ id: "c1", nome: "Pessoa <Sintética>", nomeNormalizado: "PESSOA", situacao: "ATIVO", documentoMascarado: "***.456.789-**", cargo: "Atendente", lotacao: { unidadeLotacaoId: "u2", unidadeLotacaoNome: "Loja 2", centroCusto: "CC2" }, outrasLotacoes: [{ unidadeLotacaoId: "u1", unidadeLotacaoNome: "Loja 1" }], identificadores: [{ tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: "ext-1" }] }],
  resumo: { ativos: 1, afastados: 0, desligados: 0, semLotacao: 0, semVinculoPonto: 0, comInconsistencias: 0, folha: { id: "f", estado: "DIVERGENTE", versao: 2, divergencias: 3, pendentes: 1 } } };

test("COL-F1: acompanhamento salarial primeiro (fase 3), dez seções no menu e um endpoint por seção (perfil abre pela tabela)", () => {
  assert.deepEqual(SECOES_COLABORADORES.map(([, t]) => t), ["Acompanhamento salarial", "Painel gerencial", "Fechamento mensal", "Visão Geral", "Cadastro de Colaboradores", "Ponto Eletrônico", "Adicionais e Horas Extras", "Folha de Pagamento", "Benefícios", "Integrações"]);
  assert.equal(ENDPOINT_COLABORADORES.perfil, "colaboradores/perfil");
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
  const html = colaboradores(lista, { secao: "visao-geral" }, { permissoes: VER, competencia: "2026-11" });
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
  assert.match(html, /nenhuma credencial fica no navegador/);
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
  for (const t of [/AvanteOne · loja-ficticia/, /Conectada/, /Empresa &lt;Fictícia&gt;/, /00\.000\.000\/0001-91/, /informação da fonte/, /1 vínculo\(s\) com CNPJ diferente/, /colaboradores localizados/, /marcações alteradas na origem/,
    /Testar conexão/, /Sincronizar colaboradores/, /Sincronizar ponto/, /Sincronizar escalas/, /Importar período histórico/, /Conferir correspondências/, /Visualizar logs/, /Concluída com pendências/, /Pessoa Ausente/, /não significa desligamento/,
    /possível conta técnica/, /não basta para vincular/, /Pessoa &lt;Um&gt;/, /data-acao="\/api\/fv2\/acoes\/colaboradores\/integracoes\/confirmar"/, /outra-ficticia.*sem credencial/]) assert.match(html, t);
  assert.equal((html.match(/integracoes\/confirmar/g) ?? []).length, 1, "vincular só para item com candidato, não vinculado e não conflitante");
  assert.doesNotMatch(html, /token|senha|Bearer/i);
  const leitor = colaboradores(dados, { secao: "integracoes" }, { permissoes: VER, competencia: "2026-11" });
  assert.doesNotMatch(leitor, /data-acao/, "sem gerir/conferir: nenhuma ação");
  assert.match(leitor, /colaboradores localizados/);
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
  const html = colaboradores(gestaoDados, {}, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Acompanhamento salarial — novembro/i);
  for (const c of ["Unidade", "Empresa empregadora", "Salário contratual", "Carga mensal", "Horas trabalhadas", "Horas extras", "Adicional noturno", "Benefícios", "Descontos e adiantamentos", "Bruto previsto", "Líquido previsto", "Folha oficial", "Próximo vencimento", "Status financeiro"]) assert.ok(html.includes(`<th>${c}</th>`), c);
  assert.match(html, /data-secao-colab="perfil" data-colaborador="c1">Pessoa &lt;Sintética&gt;/);
  assert.match(html, /Divergente — confirmar/);
  assert.match(html, /EMPRESA A.*relatório de eventos/s);
  assert.match(html, /pagar em 04\/12\/2026/);
  assert.ok(!/<td data-rotulo="Horas trabalhadas">0h00/.test(html), "sem ponto: pendente, não 0h00");
  assert.match(html, /colaboradores\/provisao\/gerar/);
  assert.match(html, /colaboradores\/vinculo\/confirmar/);
});

test("COL-F3b: sem a ação sensível a tabela mostra ••• (não 'pendente') nos valores e não oferece formulários de gestão", () => {
  const dados = { ...gestaoDados, sensivelDisponivel: false, colaboradores: [linhaG({ salarioContratualCentavos: null, brutoPrevistoCentavos: null, liquidoPrevistoCentavos: null, adicionaisEstimadosCentavos: null, beneficiosCentavos: null, descontosEAdiantamentosCentavos: null, valoresRestritos: true })], totais: { ...gestaoDados.totais, brutoPrevistoCentavos: null, liquidoPrevistoCentavos: null, acumuladoAteHojeCentavos: null } };
  const html = colaboradores(dados, { secao: "gestao" }, { permissoes: VER, competencia: "2026-11" });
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
  const html = colaboradores(perfil, { secao: "perfil" }, { permissoes: TUDO, competencia: "2026-11" });
  assert.match(html, /Hora extra 50%/);
  assert.match(html, /salário ÷ 180h/);
  assert.match(html, /INSS e IRRF do empregado[\s\S]*Pendente/);
  assert.match(html, /Em revisão \(sem correção automática\)/);
  assert.match(html, /\+1h00/);
  assert.match(html, /Evolução da remuneração no mês/);
  assert.match(html, /EMPRESA A · 11\.111\.111\/0001-91 · relatório de eventos/);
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
  assert.match(html, /1\. Pessoa · 10h00/);
  assert.match(html, /Auditoria do documento \(referência × valor\): 1 em revisão/);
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
