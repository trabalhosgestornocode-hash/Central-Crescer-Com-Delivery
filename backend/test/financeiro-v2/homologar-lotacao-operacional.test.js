// SERVIDOR DE HOMOLOGAÇÃO LOCAL — Lotação operacional (10/12/2026). NÃO é um teste automático: só roda com HOMOLOGAR_LOTACAO=1.
// Sobe, em 127.0.0.1, as ROTAS REAIS do Financeiro v2 sobre PostgreSQL REAL e ISOLADO (leitura por lotação, concessões e RLS de verdade),
// com o frontend do worktree e dados 100% SINTÉTICOS da estrutura das três unidades (Açaí cadastral, Matriz de lotação, North). Nada toca produção.
//   HOMOLOGAR_LOTACAO=1 FV2_REPOSITORIO=postgres FV2_PG_DIR=... FV2_PG_PORTA=... node --test --test-timeout=7200000 test/financeiro-v2/homologar-lotacao-operacional.test.js
// Entrar: http://127.0.0.1:<porta>/hom?u=b&p=gestor   (u: a=Açaí, b=Matriz, c=North; p: gestor | leitor).  Parar: criar o arquivo indicado no log.
import { test } from "node:test";
import express from "express";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ACAO, alterarLiberacaoPostgres, criarAdaptadorDaPlataforma, criarLiberacoesPostgres, criarNucleoFinanceiro, criarRepositorioPostgres, verificadorHs256 } from "../../src/modules/financeiro-v2/index.js";
import { criarRotasFinanceiroV2 } from "../../src/modules/fv2-integracao/rotas.js";
import { criarConcessoesDaSessao } from "../../src/modules/fv2-integracao/portasPlataforma.js";
import { criarMfaPeloProvedor } from "../../src/modules/fv2-integracao/mfaPeloProvedor.js";
import { criarAutoridadeCoLocalizada } from "../../src/modules/fv2-integracao/autoridadeCoLocalizada.js";
import { ORG_A, UNI_A, ORG_B, UNI_B } from "./helpers/cenario.js";
import { abrirPool, criarAutoridadeDeTeste, criarBancoDeTeste } from "./helpers/postgres.js";
import { SEGREDO_SINTETICO, tokenSintetico } from "./helpers/tokens.js";

const ATIVO = process.env.HOMOLOGAR_LOTACAO === "1";
const aqui = dirname(fileURLToPath(import.meta.url));
const FRONT = normalize(join(aqui, "..", "..", "..", "frontend"));
const PARAR = join(process.env.HOMOLOGAR_PASTA ?? aqui, "PARAR-HOMOLOGACAO.txt");
const ORG_C = "cfcfcfcf-0000-4000-8000-000000000003"; const UNI_C = "cfcfcfcf-0000-4000-8000-0000000000c1";
const ESCOPOS = [{ organizacaoId: ORG_A, unidadeId: UNI_A }, { organizacaoId: ORG_B, unidadeId: UNI_B }, { organizacaoId: ORG_C, unidadeId: UNI_C }];
const POR = { a: { org: ORG_A, uni: UNI_A, nome: "Açaí no Grau Saci (sintética)" }, b: { org: ORG_B, uni: UNI_B, nome: "Subway Saci — Matriz (sintética)" }, c: { org: ORG_C, uni: UNI_C, nome: "Subway North Shopping (sintética)" } };
const ADMIN = "dcdcdcdc-0000-4000-8000-0000000000c9"; const AUTOR = "f1f1f1f1-0000-4000-8000-0000000000f1";
const GESTOR = { conta: "dcdcdcdc-0000-4000-8000-0000000000e1", pessoa: "dadadada-0000-4000-8000-0000000000e1" };
const LEITOR = { conta: "dcdcdcdc-0000-4000-8000-0000000000e2", pessoa: "dadadada-0000-4000-8000-0000000000e2" };
const USUARIOS = { gestor: GESTOR, leitor: LEITOR };
const VINCULOS = { [GESTOR.pessoa]: { conta: GESTOR.conta, unidades: { [ORG_A]: [UNI_A], [ORG_B]: [UNI_B], [ORG_C]: [UNI_C] } }, [LEITOR.pessoa]: { conta: LEITOR.conta, unidades: { [ORG_A]: [UNI_A], [ORG_B]: [UNI_B] } } };
const vinculos = {
  contaDoPerfil: async ({ perfilId }) => VINCULOS[perfilId]?.conta ?? null,
  perfisAtivosDaConta: async ({ contaId }) => Object.values(VINCULOS).filter((v) => v.conta === contaId).length,
  unidadesDoPerfil: async ({ perfilId, organizacaoId }) => VINCULOS[perfilId]?.unidades?.[organizacaoId] ?? [],
  empresaDaUnidadeDoPerfil: async ({ perfilId, unidadeId }) => Object.entries(VINCULOS[perfilId]?.unidades ?? {}).find(([, us]) => us.includes(unidadeId))?.[0] ?? null,
};
const provedor = verificadorHs256(SEGREDO_SINTETICO);
const obterUsuario = async (t) => { const p = provedor(t); return p && p.exp * 1000 > Date.now() ? { id: p.sub } : null; };
const sessaoDe = (quem, org, uni, nomeUni) => ({
  user: { id: quem.conta, ativo: true, senhaProvisoria: false, aal: "aal2", nome: quem === GESTOR ? "Gestora Sintética" : "Leitora Sintética" },
  tenant: { organizacaoId: org, unidadeId: uni },
  acesso: { sessionId: `hom-${quem.pessoa.slice(-2)}-${uni.slice(-2)}`, expiraEm: new Date(Date.now() + 3600_000).toISOString(), perfilId: quem.pessoa, papel: "finance", impersonando: false, impersonadoPor: null, empresa: { id: org }, unidade: { id: uni, nome: nomeUni } },
});
const cookies = (req) => Object.fromEntries(String(req.headers.cookie ?? "").split(";").map((x) => x.trim().split("=")).filter((x) => x[0]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t = (d, h) => `2026-12-${d}T${h}:00-03:00`;

async function semear(b, poolApp) {
  const semente = criarRepositorioPostgres({ pool: poolApp, sessoes: criarAutoridadeDeTeste({ urlAutoridade: b.urlAutoridade, urlAdmin: b.urlAdmin, espelharContexto: false }) });
  const n = criarNucleoFinanceiro({ repositorio: semente, escoposAutorizados: ESCOPOS });
  const todas = Object.values(ACAO);
  const c = (k) => ({ organizacaoId: POR[k].org, unidadeId: POR[k].uni, usuarioId: GESTOR.pessoa, permissoes: todas });
  const cfonte = { tipo: "CCT", referencia: "CCT sintética de homologação 2026" };
  for (const k of ["a", "b", "c"]) {
    await n.implantarPlanoDeContas(c(k), { modelo: "ACAITERIA" });
    await n.configurarUnidade(c(k), { nomeExibicao: POR[k].nome, justificativa: "Homologação sintética" }).catch(() => {});
    for (const r of [
      { tipo: "HORA_EXTRA", fonte: cfonte, vigenciaInicio: "2026-01-01", parametros: { faixas: [{ percentualBp: 5000 }], percentualDescansoBp: 10000 } },
      { tipo: "ADICIONAL_NOTURNO", fonte: cfonte, vigenciaInicio: "2026-01-01", parametros: { inicio: "22:00", fim: "05:00", percentualBp: 2000, segundosHoraNoturna: 3150, prorrogacao: false } },
      { tipo: "DIVISOR_HORAS", fonte: { tipo: "DP", referencia: "Ofício sintético" }, vigenciaInicio: "2026-01-01", parametros: { divisor: 220 } },
    ]) await n.registrarRegraTrabalhista(c(k), r).catch(() => {});
  }
  const lot = (k, id, uniLot, nomeLot, extra = {}) => n.registrarLotacao(c(k), { colaboradorId: id, unidadeLotacaoId: uniLot, unidadeLotacaoNome: nomeLot, vigenciaInicio: "2026-12-01", justificativa: "Lotação sintética", ...extra });
  const NOMES_B = ["Alfa Teste Souza", "Beta Teste Lima", "Maria Um Teste Costa", "Maria Dois Teste Alves", "Gama Teste Rocha", "Delta Teste Nunes", "Epsilon Teste Prado", "Zeta Teste Moura", "Eta Teste Reis", "Teta Dupla Teste", "Iota Dupla Teste"];
  const geral = []; // [id, ext]
  // 11 pessoas com cadastro no Açaí (A) e lotação PRINCIPAL na Matriz (B); as 2 últimas mantêm também a lotação secundária em A.
  for (const [i, nome] of NOMES_B.entries()) {
    const p = await n.cadastrarColaborador(c("a"), { nome, admissao: "2026-01-10", chave: `hom-b-${i}` });
    await n.vincularIdentificador(c("a"), { colaboradorId: p.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: `hb${i}` });
    await n.registrarContrato(c("a"), { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: 180000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-10", fonte: "Contrato sintético", justificativa: "Admissão sintética" });
    await lot("a", p.id, UNI_B, POR.b.nome);
    if (i >= 9) await lot("a", p.id, UNI_A, POR.a.nome, { principal: false });
    geral.push([p.id, `hb${i}`]);
  }
  for (const [i, nome] of ["Açaí Só Um Teste", "Açaí Só Dois Teste", "Açaí Só Três Teste"].entries()) {
    const p = await n.cadastrarColaborador(c("a"), { nome, admissao: "2026-01-10", chave: `hom-a-${i}` });
    await n.vincularIdentificador(c("a"), { colaboradorId: p.id, tipo: "PONTO_EXTERNO", fonte: "SINTETICO", valor: `ha${i}` });
    await n.registrarContrato(c("a"), { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: 180000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-10", fonte: "Contrato sintético", justificativa: "Admissão sintética" });
    await lot("a", p.id, UNI_A, POR.a.nome);
  }
  for (const [i, nome] of ["Local Matriz Um Teste", "Local Matriz Dois Teste"].entries()) {
    const p = await n.cadastrarColaborador(c("b"), { nome, admissao: "2026-01-10", chave: `hom-lb-${i}` });
    await n.registrarContrato(c("b"), { colaboradorId: p.id, cargo: "Atendente", salarioBaseCentavos: 190000, cargaMensalHoras: 220, vigenciaInicio: "2026-01-10", fonte: "Contrato sintético", justificativa: "Admissão sintética" });
    await lot("b", p.id, UNI_B, POR.b.nome);
  }
  const pn = await n.cadastrarColaborador(c("c"), { nome: "North Um Teste", admissao: "2026-01-10", chave: "hom-n-0" });
  await lot("c", pn.id, UNI_C, POR.c.nome);
  // Marcações (no cadastro de origem, como o AvanteOne grava): dias 01–09/12. Alfa: noturno 06→07; Beta: marcação isolada; Gama: 3 marcações; demais: 4 batidas.
  const reg = (ext, ts) => n.importarMarcacoes(c("a"), { fonte: "SINTETICO", registros: ts.map((m, i) => ({ idExterno: `${ext}-${i}-${m}`, colaboradorExterno: ext, momento: m, tipo: "INDEFINIDA", revisao: "1" })) });
  const dia4 = (d) => [t(d, "11:00"), t(d, "15:00"), t(d, "16:00"), t(d, "20:00")];
  for (const [i, [, ext]] of geral.entries()) {
    const marcas = [];
    for (const d of ["01", "02", "03", "04", "05"]) marcas.push(...dia4(d));
    if (i === 0) marcas.push(t("06", "22:00"), t("07", "06:00"));
    if (i === 1) marcas.push(t("08", "00:02"));
    if (i === 4) marcas.push(t("08", "11:00"), t("08", "16:00"), t("08", "17:00"));
    await reg(ext, marcas);
  }
  // Escala APROVADA do Açaí contendo os colaboradores lotados na Matriz como FOLGA nos dias 01–05: a escala da origem NÃO pode valer para eles.
  const gradeA = Object.fromEntries(geral.map(([id]) => [id, Object.fromEntries(["01", "02", "03", "04", "05"].map((d) => [`2026-12-${d}`, { tipo: "FOLGA" }]))]));
  const ea = await n.criarEscalaGestao(c("a"), { competencia: "2026-12", grade: gradeA }); await n.aprovarEscalaGestao(c("a"), { escalaId: ea.id, cienciaTrabalhista: "Ciência sintética" });
  // HOMOLOGAR_ESCALA_B=1: a Matriz também já tem escala APROVADA (11–20 em 01–05; plantão noturno da primeira pessoa em 06) para as pessoas lotadas nela.
  if (process.env.HOMOLOGAR_ESCALA_B === "1") {
    const gB = Object.fromEntries(geral.map(([id], i) => [id, { ...Object.fromEntries(["01", "02", "03", "04", "05"].map((d) => [`2026-12-${d}`, { tipo: "TRABALHO", entrada: "11:00", saida: "20:00" }])), ...(i === 0 ? { "2026-12-06": { tipo: "TRABALHO", entrada: "22:00", saida: "06:00" } } : {}) }]));
    const eb = await n.criarEscalaGestao(c("b"), { competencia: "2026-12", grade: gB });
    await n.aprovarEscalaGestao(c("b"), { escalaId: eb.id, cienciaTrabalhista: "Ciência sintética", externas: geral.map(([id], i) => ({ id, nome: NOMES_B[i], situacao: "ATIVO" })), estrito: true });
  }
  // Configuração de VR/VT da Matriz (valores sintéticos) e lançamentos manuais no Contas a Pagar da Matriz.
  await n.configurarBeneficio(c("b"), { escopo: "UNIDADE", tipo: "VR", valorCentavos: 1500, vigenciaInicio: "2026-12-01", justificativa: "Valor sintético" });
  await n.configurarBeneficio(c("b"), { escopo: "UNIDADE", tipo: "VT", valorCentavos: 800, vigenciaInicio: "2026-12-01", aplicaATodos: true, justificativa: "Valor sintético" });
  const lanc = (descricao, valor) => n.registrarObrigacao(c("b"), { contraparteNova: { tipo: "OUTRO", nome: "Funcionários — Vale-refeição (sintético)" }, valorOriginalCentavos: valor, categoria: "VALE_REFEICAO", descricao, competencia: "2026-12", dataEmissao: "2026-12-01", vencimento: "2026-12-15" });
  await lanc("VR - Alfa Teste Souza | Período: 08/12 a 14/12/2026 | Dias pagos: 09/12, 10/12, 11/12, 12/12 e 13/12 | 5 dias x R$ 15,00", 7500);
  await lanc("VR - Beta | Período: 01/12 a 03/12/2026 | Dias trabalhados: 01/12, 02/12 e 03/12 | 3 dias x R$ 15,00", 4500);
  await lanc("VR - Maria | Período: 02/12 a 03/12/2026 | Dias pagos: 02/12 e 03/12 | 2 dias x R$ 15,00", 3000);
  await lanc("VR - Daniel | Período: 02/12 a 03/12/2026 | Dias pagos: 02/12 e 03/12 | 2 dias x R$ 15,00", 3000);
  await lanc("VT - Gama Teste | Período: 15/12 a 21/12/2026 | 4 dias x R$ 8,00", 3200);
}

test("servidor de homologação (só com HOMOLOGAR_LOTACAO=1)", { skip: !ATIVO, timeout: 7_200_000 }, async () => {
  process.env.FV2_COLABORADORES = "1"; process.env.FV2_COLABORADORES_PROVISAO = "1";
  const b = await criarBancoDeTeste(ESCOPOS);
  const poolApp = await abrirPool(b.urlApp, { max: 8 }); const poolAut = await abrirPool(b.urlAutoridade, { max: 3 }); const dono = await abrirPool(b.urlAdmin, { max: 2 });
  const todas = Object.values(ACAO);
  const conceder = (org, uni, usuarioId, acoes) => dono.query(`with nova as (
      insert into fv2_concessao (id, organizacao_id, unidade_id, versao, criado_em, criado_por, atualizado_em, atualizado_por, chave_idempotencia, impressao, extras, usuario_id, acoes, situacao, concedido_por, justificativa)
      values (gen_random_uuid(), $1::uuid, $2::uuid, 1, now(), $4::uuid, now(), $4::uuid, 'concessao:' || $3, null, '{}'::jsonb, $3::uuid, $5::jsonb, 'ATIVA', $4::uuid, 'Fixture sintética de homologação.') returning *)
    insert into fv2_historico (id, organizacao_id, unidade_id, registro_tipo, registro_id, evento, antes, depois, justificativa, usuario_id, em)
    select gen_random_uuid(), organizacao_id, unidade_id, 'CONCESSAO', id, 'CRIACAO', null, jsonb_build_object('versao', 1, 'acoes', acoes, 'situacao', situacao), justificativa, concedido_por, now() from nova`,
  [org, uni, usuarioId, AUTOR, JSON.stringify([...new Set(acoes)].sort())]);
  for (const k of ["a", "b", "c"]) await conceder(POR[k].org, POR[k].uni, GESTOR.pessoa, todas);
  // LEITORA: só consulta (Financeiro ver + Colaboradores ver) nas unidades A e B — sem gerir, sem dados sensíveis, sem registrar.
  const soLer = [ACAO.VER, ACAO.COLABORADORES_VER].filter(Boolean);
  for (const k of ["a", "b"]) await conceder(POR[k].org, POR[k].uni, LEITOR.pessoa, soLer);
  const prova = { ok: true, contaId: ADMIN, segundoFatorEm: Date.now() - 60_000 };
  for (const e of ESCOPOS) {
    for (const unidadeId of [null, e.unidadeId]) await alterarLiberacaoPostgres(poolAut, { organizacaoId: e.organizacaoId, unidadeId, ativa: true, atorContaId: ADMIN, justificativa: "Liberação sintética de homologação.", provaDeSegundoFator: prova });
    await dono.query("update fv2_liberacao set escrita_ativa = true where unidade_id = $1", [e.unidadeId]);
  }
  await semear(b, poolApp);
  const mfa = criarMfaPeloProvedor({ obterUsuario });
  const repositorio = criarRepositorioPostgres({ pool: poolApp, sessoes: criarAutoridadeCoLocalizada({ poolAutoridade: poolAut, obterUsuario, mfa, registrar: () => {} }) });
  const adaptador = criarAdaptadorDaPlataforma({ liberacoes: criarLiberacoesPostgres({ poolApp }), vinculos, concessoes: criarConcessoesDaSessao({ repositorio }), mfa });
  const app = express();
  const escolha = (req) => { const ck = cookies(req); const u = POR[ck.hom_uni] ?? POR.b; const quem = USUARIOS[ck.hom_user] ?? GESTOR; return { u, quem }; };
  app.get("/hom", (req, res) => { const u = POR[String(req.query.u ?? "b")] ? String(req.query.u ?? "b") : "b"; const p = USUARIOS[String(req.query.p ?? "gestor")] ? String(req.query.p ?? "gestor") : "gestor"; res.setHeader("set-cookie", [`hom_uni=${u}; Path=/`, `hom_user=${p}; Path=/`]); res.redirect(`/financeiro-v2/?modo=plataforma#/${req.query.r ?? "colaboradores"}`); });
  app.get("/hom/token", (req, res) => { const { quem } = escolha(req); res.json({ token: tokenSintetico({ agoraMs: Date.now(), conta: quem.conta }) }); });
  app.get("/api/config", (_req, res) => res.json({ supabaseUrl: "http://127.0.0.1/supabase-simulado", supabaseAnonKey: "chave-anon-simulada" }));
  app.use("/api/v1/financeiro-v2", (req, _res, next) => { const { u, quem } = escolha(req); Object.assign(req, sessaoDe(quem, u.org, u.uni, u.nome)); next(); },
    criarRotasFinanceiroV2({ habilitado: true, escritaHabilitada: true, dependencias: () => ({ repositorio, adaptador, vinculos }) }));
  app.use(async (req, res) => {
    let rel = decodeURIComponent(req.path); if (rel.endsWith("/")) rel += "index.html";
    const arq = normalize(join(FRONT, rel)); if (!arq.startsWith(FRONT + sep) || !existsSync(arq)) return res.status(404).type("text").send("não encontrado");
    res.setHeader("cache-control", "no-store");
    if (rel.endsWith("/financeiro-v2/index.html")) {
      const stub = "<script>try{sessionStorage.setItem('cd.contextToken','contexto-simulado')}catch(e){};window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:(await (await fetch('/hom/token')).json()).token}}}),refreshSession:async()=>({data:{session:{access_token:(await (await fetch('/hom/token')).json()).token},error:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}})};</script>";
      return res.type("html").send(readFileSync(arq, "utf8").replace("<head>", `<head>${stub}`));
    }
    return res.sendFile(arq);
  });
  const servidor = await new Promise((r) => { const s = app.listen(Number(process.env.HOMOLOGAR_PORTA ?? 5188), "127.0.0.1", () => r(s)); });
  console.log(`HOMOLOGACAO_PRONTA http://127.0.0.1:${servidor.address().port}/hom?u=b&p=gestor  (banco ${b.banco}) — para encerrar, crie o arquivo ${PARAR}`);
  while (!existsSync(PARAR)) await sleep(1000);
  servidor.close();
});
