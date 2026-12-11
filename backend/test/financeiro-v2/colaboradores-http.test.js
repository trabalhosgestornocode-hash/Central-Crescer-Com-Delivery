// Rotas HTTP de Colaboradores (0040): desligadas por padrão, contexto SEMPRE da sessão, conversões estritas. Núcleo falso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSULTAS_COLABORADORES, ESCRITAS_COLABORADORES, itensDoTexto } from "../../src/modules/fv2-integracao/colaboradoresHttp.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";

const C = { organizacaoId: "o", unidadeId: "u", usuarioId: "p", permissoes: [] };
const espiao = () => { const chamadas = []; return { chamadas, n: new Proxy({}, { get: (_, nome) => async (c, e) => { chamadas.push({ nome, c, e }); return { ok: nome }; } }) }; };
const comChave = async (valor, fn) => { const antes = process.env.FV2_COLABORADORES; if (valor == null) delete process.env.FV2_COLABORADORES; else process.env.FV2_COLABORADORES = valor; try { return await fn(); } finally { if (antes == null) delete process.env.FV2_COLABORADORES; else process.env.FV2_COLABORADORES = antes; } };

test("montadas no mapa geral de consultas e ações", () => {
  for (const k of Object.keys(CONSULTAS_COLABORADORES)) assert.ok(CONSULTAS[k], k);
  for (const k of Object.keys(ESCRITAS_COLABORADORES)) assert.ok(ESCRITAS[k], k);
});

test("desligado: consultas respondem `desligado` sem tocar o núcleo; ações recusam", async () => comChave(null, async () => {
  const { n, chamadas } = espiao();
  for (const fn of Object.values(CONSULTAS_COLABORADORES)) assert.equal((await fn(n, C, { competencia: "2026-11" })).desligado, true);
  assert.equal(chamadas.length, 0);
  await assert.rejects(async () => ESCRITAS_COLABORADORES["/colaboradores/cadastrar"].fazer(n, C, { nome: "x", chave: "k" }), /não ativo/);
}));

test("ligado: id que não é UUID vira inexistente; valor em reais vira centavos; itens colados", async () => comChave("1", async () => {
  const { n, chamadas } = espiao();
  await CONSULTAS_COLABORADORES["/colaboradores/ponto"](n, C, { competencia: "2026-11", colaborador: "../../etc" });
  assert.equal(chamadas[0].e.colaboradorId, "00000000-0000-4000-8000-000000000000");
  await ESCRITAS_COLABORADORES["/colaboradores/contrato"].fazer(n, C, { colaborador: "AAAAAAAA-0000-4000-8000-000000000001", cargo: "x", salarioBase: "2.200,50", vigenciaInicio: "2026-11-01", fonte: "f", justificativa: "j" });
  assert.equal(chamadas[1].e.salarioBaseCentavos, 220050);
  assert.equal(chamadas[1].e.colaboradorId, "aaaaaaaa-0000-4000-8000-000000000001");
  assert.equal(chamadas[1].c, C, "contexto é o da sessão");
  assert.deepEqual(itensDoTexto("a;SALARIO;PROVENTO;10,00\n\n").length, 1);
}));

test("nenhuma ação de Colaboradores paga ou baixa; só a contabilização (chave PRÓPRIA) cria conta a pagar", () => {
  assert.deepEqual(Object.keys(ESCRITAS_COLABORADORES).filter((k) => /pagar|baixa|liquid/.test(k)), []);
  assert.deepEqual(Object.keys(ESCRITAS_COLABORADORES).filter((k) => /contabiliz/.test(k)).sort(), ["/colaboradores/folha/contabilizacao/previa", "/colaboradores/folha/contabilizar"], "a prévia não grava; só a contabilização cria contas");
});

// ── Fase 3 (0041): chaves independentes, arquivos do fechamento e rotina ──────────────────────────────────────────────────
import { folhaNoCalendario } from "../../src/modules/fv2-integracao/colaboradoresHttp.js";
import { gerarArquivoDoFechamento } from "../../src/modules/fv2-integracao/exportadorEventos.js";
import { competenciasDaPassada, executarCicloDaProvisao, lerConfiguracaoDaProvisao } from "../../src/modules/fv2-integracao/agendadorProvisao.js";
import XLSX from "xlsx";

const comChaves = async (chaves, fn) => {
  const antes = Object.fromEntries(Object.keys(chaves).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(chaves)) if (v == null) delete process.env[k]; else process.env[k] = v;
  try { return await fn(); } finally { for (const [k, v] of Object.entries(antes)) if (v == null) delete process.env[k]; else process.env[k] = v; }
};

test("fase 3: provisão e contabilização têm chaves INDEPENDENTES; o calendário só recebe a folha com a provisão ligada", async () => {
  const { n, chamadas } = espiao();
  await comChaves({ FV2_COLABORADORES: "1", FV2_COLABORADORES_PROVISAO: null, FV2_COLABORADORES_CONTABILIZACAO: null }, async () => {
    assert.equal((await CONSULTAS_COLABORADORES["/colaboradores/gestao"](n, C, { competencia: "2026-11" })).desligado, true);
    await assert.rejects(async () => ESCRITAS_COLABORADORES["/colaboradores/provisao/gerar"].fazer(n, C, { competencia: "2026-11" }), /não ativa/);
    await assert.rejects(async () => ESCRITAS_COLABORADORES["/colaboradores/folha/contabilizar"].fazer(n, C, { folha: "x" }), /desligado/);
    assert.equal(await folhaNoCalendario(n, C, "2026-12"), null);
    assert.equal(chamadas.length, 0);
  });
  await comChaves({ FV2_COLABORADORES: "1", FV2_COLABORADORES_PROVISAO: "1", FV2_COLABORADORES_CONTABILIZACAO: null }, async () => {
    await ESCRITAS_COLABORADORES["/colaboradores/provisao/gerar"].fazer(n, C, { competencia: "2026-11" });
    await assert.rejects(async () => ESCRITAS_COLABORADORES["/colaboradores/folha/contabilizar"].fazer(n, C, { folha: "x" }), /desligado/, "provisão ligada não libera o lançamento definitivo");
    await ESCRITAS_COLABORADORES["/colaboradores/evento"].fazer(n, C, { colaborador: "x", tipo: "ATRASO", horas: "0:30", valor: "12,50", chave: "k" });
    assert.deepEqual([chamadas.at(-1).e.segundos, chamadas.at(-1).e.valorCentavos, chamadas.at(-1).e.colaboradorId], [1800, 1250, "00000000-0000-4000-8000-000000000000"]);
  });
  await comChaves({ FV2_COLABORADORES: "1", FV2_COLABORADORES_PROVISAO: null, FV2_COLABORADORES_CONTABILIZACAO: "1" }, async () => {
    await ESCRITAS_COLABORADORES["/colaboradores/folha/contabilizar"].fazer(n, C, { folha: "AAAAAAAA-0000-4000-8000-000000000001", historicoConciliado: "on" });
    assert.deepEqual([chamadas.at(-1).nome, chamadas.at(-1).e.historicoConciliado, chamadas.at(-1).e.folhaId], ["contabilizarFolha", true, "aaaaaaaa-0000-4000-8000-000000000001"]);
  });
});

const fechamento = {
  competencia: "2026-11", escopo: "UNIDADE", lotacao: null, cnpj: null,
  campos: [{ campo: "nome", rotulo: "Nome" }, { campo: "salarioContratual", rotulo: "Salário contratual" }, { campo: "horasExtras50", rotulo: "Horas extras 50%" }, { campo: "observacoes", rotulo: "Observações" }],
  linhas: [{ nome: "PESSOA SINTÉTICA ÇÃO (teste)", salarioContratual: 167500, horasExtras50: 111600, observacoes: "Férias 2026-11-03 a 2026-12-02; vírgula, ponto;" }],
  pendencias: [{ nome: "PESSOA SINTÉTICA", motivo: "EMPRESA_EMPREGADORA_PENDENTE" }], modelos: [{ id: "m1", nome: "Contab", colunas: [{ campo: "nome", rotulo: "Funcionário" }], separadorCsv: "," }],
};

test("fechamento: CSV (BOM, separador do modelo, horas hh:mm, dinheiro com vírgula), XLSX legível e determinístico, PDF válido com acentos", () => {
  const csv = Buffer.from(gerarArquivoDoFechamento(fechamento, { formato: "CSV" }).bytes).toString("utf8");
  assert.ok(csv.startsWith("\uFEFFNome;Salário contratual;Horas extras 50%;Observações"));
  assert.match(csv, /1675,00;31:00;"Férias 2026-11-03 a 2026-12-02; vírgula, ponto;"/);
  assert.equal(Buffer.from(gerarArquivoDoFechamento(fechamento, { formato: "CSV", modeloId: "m1" }).bytes).toString("utf8").split("\r\n")[0], "\uFEFFFuncionário");
  const x1 = gerarArquivoDoFechamento(fechamento, { formato: "XLSX" }).bytes; const x2 = gerarArquivoDoFechamento(fechamento, { formato: "XLSX" }).bytes;
  assert.deepEqual(Buffer.from(x1), Buffer.from(x2), "mesmo conteúdo ⇒ mesmo arquivo ⇒ mesma versão no histórico");
  const ws = XLSX.read(Buffer.from(x1), { type: "buffer", cellNF: true }).Sheets["Eventos 2026-11"];
  assert.equal(ws.B4.v, 1675);
  assert.equal(ws.C4.z, "[h]:mm");
  const pdf = Buffer.from(gerarArquivoDoFechamento(fechamento, { formato: "PDF" }).bytes).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-1.4") && pdf.trimEnd().endsWith("%%EOF"));
  assert.match(pdf, /PESSOA SINT\\311TICA \\307\\303O \\\(teste\\\)/, "acentos em WinAnsi e parênteses escapados");
  const xref = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  assert.equal(pdf.slice(xref, xref + 4), "xref", "tabela de referências no deslocamento declarado");
});

test("rotina da provisão: configuração estrita (falha fechada), competência corrente e anterior, erro de uma unidade não para as outras", async () => {
  const base = { FV2_COLABORADORES_PROVISAO_AGENDADOR: "1", FV2_COLABORADORES: "1", FV2_COLABORADORES_PROVISAO: "1", FV2_HABILITADO: "1", FV2_ESCRITA_HABILITADA: "1", FV2_AUTORIDADE_MODO: "local" };
  const u = "aaaaaaaa-0000-4000-8000-000000000001:aaaaaaaa-0000-4000-8000-0000000000a1:cccccccc-0000-4000-8000-000000000009";
  assert.equal(lerConfiguracaoDaProvisao({}).motivo, "DESLIGADO");
  assert.equal(lerConfiguracaoDaProvisao({ ...base, FV2_COLABORADORES_PROVISAO: "0", FV2_COLABORADORES_PROVISAO_UNIDADES: u }).motivo, "PROVISAO_DESLIGADA");
  assert.equal(lerConfiguracaoDaProvisao({ ...base, FV2_COLABORADORES_PROVISAO_UNIDADES: `${u},lixo` }).motivo, "UNIDADES_INVALIDAS");
  const cfg = lerConfiguracaoDaProvisao({ ...base, FV2_COLABORADORES_PROVISAO_UNIDADES: u });
  assert.equal(cfg.habilitado, true);
  assert.deepEqual(competenciasDaPassada(new Date("2027-01-01T02:00:00Z")), ["2026-11", "2026-12"], "ainda é 31/12 em Fortaleza");
  const vistas = [];
  const r = await executarCicloDaProvisao({ unidades: [...cfg.unidades, { ...cfg.unidades[0], unidadeId: "x" }], agora: () => new Date("2026-12-08T12:00:00Z"), unidadeLiberada: async (x) => x.unidadeId !== "x", comAutomacao: (fn) => fn(),
    criarNucleo: () => ({ gerarProvisoes: async (c, e) => { vistas.push([c.permissoes.length, e.competencia]); if (e.competencia === "2026-11") throw Object.assign(new Error("x"), { codigo: "FALHOU" }); return { criadas: 1, atualizadas: 0, parciais: 0, semSalario: 0 }; } }) });
  assert.deepEqual(vistas.map((v) => v[1]), ["2026-11", "2026-12"]);
  assert.deepEqual(r.map((x) => x.erro ?? x.ignorada ?? x.criadas), ["FALHOU", 1, "ESCRITA_DA_UNIDADE_DESLIGADA"]);
});

// ── Fase 4 (0042): ponto AvanteOne — credencial só no servidor, ambiente e endereço conferidos ────────────────────────────
const PONTO = { FV2_COLABORADORES: "1", FV2_PONTO_HABILITADO: "1", FV2_AVANTEONE_AMBIENTES: "loja-ficticia=https://loja-ficticia.avanteone.com", FV2_AVANTEONE_TOKEN_LOJA_FICTICIA: "tk-ficticio-http" };
const CX = "aaaaaaaa-0000-4000-8000-0000000000c1";

test("fase 4: com o ponto desligado as ações de integração recusam sem tocar o núcleo; a tela recebe a situação sem token", async () => {
  const { n, chamadas } = espiao();
  await comChaves({ ...PONTO, FV2_PONTO_HABILITADO: null }, async () => {
    for (const r of ["testar", "colaboradores", "ponto", "escalas", "historico", "conexao"]) {
      await assert.rejects(async () => ESCRITAS_COLABORADORES[`/colaboradores/integracoes/${r}`].fazer(n, C, { conexao: CX, ambiente: "loja-ficticia", inicio: "2026-11-01", fim: "2026-11-30", chave: "k" }), /desligada/, r);
    }
    assert.equal(chamadas.length, 0);
  });
  await comChaves(PONTO, async () => {
    await CONSULTAS_COLABORADORES["/colaboradores/integracoes"](n, C, {});
    const conector = chamadas.at(-1).e.conector;
    assert.deepEqual(conector.ambientes, [{ ambiente: "loja-ficticia", baseUrl: "https://loja-ficticia.avanteone.com", comCredencial: true }]);
    assert.equal(JSON.stringify(conector).includes("tk-ficticio-http"), false, "o token nunca vai à tela");
  });
});

test("fase 4: conexão só para ambiente autorizado no servidor e com o MESMO endereço; o cliente usado é o do servidor", async () => comChaves(PONTO, async () => {
  const { n, chamadas } = espiao();
  await assert.rejects(async () => ESCRITAS_COLABORADORES["/colaboradores/integracoes/conexao"].fazer(n, C, { ambiente: "outra-loja" }), /não autorizado/);
  await assert.rejects(async () => ESCRITAS_COLABORADORES["/colaboradores/integracoes/conexao"].fazer(n, C, { ambiente: "loja-ficticia", baseUrl: "https://coletor.exemplo.com" }), /não autorizado/);
  assert.equal(chamadas.length, 0);
  await ESCRITAS_COLABORADORES["/colaboradores/integracoes/conexao"].fazer(n, C, { ambiente: "loja-ficticia", baseUrl: "" });
  assert.deepEqual([chamadas[0].nome, chamadas[0].e.baseUrl], ["configurarConexaoDoPonto", "https://loja-ficticia.avanteone.com"], "endereço vem do servidor");
  await ESCRITAS_COLABORADORES["/colaboradores/integracoes/ponto"].fazer(n, C, { conexao: CX.toUpperCase(), inicio: "2026-11-01", fim: "2026-11-30", chave: "k1" });
  const e = chamadas[1].e;
  assert.deepEqual([chamadas[1].nome, e.conexaoId, typeof e.cliente, chamadas[1].c], ["sincronizarMarcacoesDoPonto", CX, "function", C]);
  assert.throws(() => e.cliente({ ambiente: "loja-ficticia", baseUrl: "https://outra.avanteone.com" }), (x) => x.motivo === "ENDERECO_DIVERGENTE", "endereço do banco divergente: credencial não é enviada");
  assert.ok(e.cliente({ ambiente: "loja-ficticia", baseUrl: "https://loja-ficticia.avanteone.com" }).buscar);
}));
