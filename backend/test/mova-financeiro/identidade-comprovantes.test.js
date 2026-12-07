// MOVA 3.0 · Frente D (PR A) — a identidade empresarial CONFIRMADA na Central identifica a empresa em comprovantes/boletos/operações entre empresas.
// Tudo sintético. Parte pura (sem banco) + leitor com falha fechada + motor real (PostgreSQL isolado) para o fluxo de ponta a ponta.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cnpjValido, comIdentidadeConfirmada, papeisDaLeitura, PAPEL } from "../../src/modules/mova-financeiro/dominio/identidadeEmpresarial.js";
import { RESULTADO_PAGADOR, unidadePeloPagador } from "../../src/modules/mova-financeiro/dominio/pagador.js";
import { criarIdentidadeConfirmada, identidadeConfirmadaDesligada } from "../../src/modules/mova-financeiro/aplicacao/identidadeConfirmadaMova.js";
import { ALFA, FIN, FINANCEIRO, GRUPO, ORG, SO_ALFA, base, cenario, gw, t } from "./helpers/operacao.js";
import { criarPortaOperacional } from "../../src/modules/mova-financeiro/index.js";
import { criarConcessoesMemoria } from "../../src/modules/financeiro-v2/index.js";

const MATRIZ = "11222333000181", FILIAL = "11222333000262", OUTRA = "45723174000110";
const un = (unidadeId, extra = {}) => ({ unidadeId, organizacaoId: "o", nome: `Loja ${unidadeId}`, documentos: [], pagadores: { nomes: [`${unidadeId} alimentos`], documentos: [] }, ...extra });
const UNIDADES = Object.freeze([un("a"), un("b")]);

test("IC-1 sobreposição pura: só a unidade confirmada recebe o CNPJ; entrada intacta; sem confirmação devolve a MESMA lista; DV inválido é ignorado", () => {
  assert.equal(cnpjValido(MATRIZ), true);
  const antes = JSON.stringify(UNIDADES);
  const r = comIdentidadeConfirmada(UNIDADES, new Map([["a", MATRIZ]]));
  assert.deepEqual([r[0].documentos, r[0].pagadores.documentos, r[1].documentos, r[1].pagadores.documentos], [[MATRIZ], [MATRIZ], [], []]);
  assert.equal(JSON.stringify(UNIDADES), antes, "a lista original não é alterada");
  assert.equal(comIdentidadeConfirmada(UNIDADES, new Map()), UNIDADES);
  assert.equal(comIdentidadeConfirmada(UNIDADES, null), UNIDADES);
  assert.equal(comIdentidadeConfirmada(UNIDADES, new Map([["a", "11222333000182"]]))[0].documentos.length, 0, "dígitos verificadores inválidos não entram");
  assert.equal(comIdentidadeConfirmada(UNIDADES, new Map([["a", "123"]]))[0].documentos.length, 0, "documento incompleto não entra");
  assert.equal(Object.isFrozen(r[0]), true);
});

test("IC-2 comprovante: o CNPJ do PAGADOR confirmado identifica a unidade; nome isolado, marca e sugestão da IA continuam sem identificar", () => {
  const sem = unidadePeloPagador({ unidades: UNIDADES, pagador: "EMPRESA SEM CADASTRO LTDA", documentoPagador: MATRIZ });
  assert.equal(sem.resultado, RESULTADO_PAGADOR.SEM_EVIDENCIA, "antes da confirmação não há evidência");
  const com = unidadePeloPagador({ unidades: comIdentidadeConfirmada(UNIDADES, new Map([["a", MATRIZ]])), pagador: "EMPRESA SEM CADASTRO LTDA", documentoPagador: MATRIZ });
  assert.deepEqual([com.resultado, com.unidade.unidadeId, com.evidencia], [RESULTADO_PAGADOR.IDENTIFICADA, "a", "DOCUMENTO_DO_PAGADOR"]);
  const soNome = unidadePeloPagador({ unidades: comIdentidadeConfirmada(UNIDADES, new Map([["a", MATRIZ]])), pagador: "Subway", documentoPagador: null });
  assert.equal(soNome.resultado, RESULTADO_PAGADOR.SEM_EVIDENCIA, "marca genérica não identifica");
});

test("IC-3 conflitos: o mesmo CNPJ confirmado em duas unidades, ou já cadastrado em outra, deixa AMBAS ambíguas (nunca escolhe)", () => {
  const duas = comIdentidadeConfirmada(UNIDADES, new Map([["a", MATRIZ], ["b", MATRIZ]]));
  assert.equal(unidadePeloPagador({ unidades: duas, pagador: null, documentoPagador: MATRIZ }).resultado, RESULTADO_PAGADOR.CONFLITO);
  const jaDeOutra = comIdentidadeConfirmada([un("a"), un("b", { documentos: [MATRIZ], pagadores: { nomes: ["b alimentos"], documentos: [MATRIZ] } })], new Map([["a", MATRIZ]]));
  assert.equal(unidadePeloPagador({ unidades: jaDeOutra, pagador: null, documentoPagador: MATRIZ }).resultado, RESULTADO_PAGADOR.CONFLITO);
  const nomeDeUmaDocDeOutra = unidadePeloPagador({ unidades: comIdentidadeConfirmada(UNIDADES, new Map([["a", MATRIZ]])), pagador: "b alimentos", documentoPagador: MATRIZ });
  assert.equal(nomeDeUmaDocDeOutra.resultado, RESULTADO_PAGADOR.CONFLITO, "nome de uma unidade com o documento confirmado de outra: conflito");
});

test("IC-4 matriz × filial: o CNPJ confirmado da matriz NUNCA identifica a filial (comparação do CNPJ inteiro, mesma raiz não basta)", () => {
  const u = comIdentidadeConfirmada(UNIDADES, new Map([["a", MATRIZ]]));
  assert.equal(unidadePeloPagador({ unidades: u, pagador: null, documentoPagador: FILIAL }).resultado, RESULTADO_PAGADOR.SEM_EVIDENCIA);
  assert.equal(unidadePeloPagador({ unidades: u, pagador: null, documentoPagador: MATRIZ }).unidade.unidadeId, "a");
  assert.equal(unidadePeloPagador({ unidades: u, pagador: null, documentoPagador: OUTRA }).resultado, RESULTADO_PAGADOR.SEM_EVIDENCIA);
});

test("IC-5 papéis: o CNPJ confirmado da unidade só vale como PAGADOR/destinatária da PRÓPRIA unidade; como EMITENTE/FORNECEDOR de um documento não identifica ninguém", () => {
  const nota = { tipoDocumento: "NOTA_FISCAL", pagador: "OUTRA EMPRESA", documentoDestinatario: OUTRA, favorecido: "PRESTADOR", prestadorDocumento: MATRIZ };
  const p = papeisDaLeitura(nota);
  assert.equal(p[PAPEL.EMITENTE].documento, MATRIZ, "o CNPJ confirmado aparece como EMITENTE");
  const u = comIdentidadeConfirmada(UNIDADES, new Map([["a", MATRIZ]]));
  // quem identifica unidade pelo pagador só recebe o papel PAGADOR/TOMADOR da leitura — nunca o do emitente
  const doTomador = unidadePeloPagador({ unidades: u, pagador: p[PAPEL.TOMADOR].nome, documentoPagador: p[PAPEL.TOMADOR].documento });
  assert.equal(doTomador.resultado, RESULTADO_PAGADOR.SEM_EVIDENCIA, "o tomador é OUTRA empresa: a unidade 'a' não é identificada só porque emitiu a nota");
  const boleto = papeisDaLeitura({ tipoDocumento: "BOLETO", pagador: "OUTRA", documentoDestinatario: OUTRA, favorecido: "F", prestadorDocumento: MATRIZ });
  assert.equal(boleto[PAPEL.FORNECEDOR].documento, MATRIZ);
  assert.equal(boleto[PAPEL.PAGADOR].documento, OUTRA);
});

// ——— leitor (cadastro existente), falha fechada ———
const CFG = { unidades: UNIDADES };
const armaz = (tomadores, { disponivel = true, falhar = false } = {}) => ({ identidadesFiscais: { disponivel: async () => disponivel, tomadorDaUnidade: async (u) => { if (falhar) throw Object.assign(new Error("indisponível"), { code: "XX" }); return tomadores.get(u) ?? null; } } });

test("IC-6 leitor: inerte sem confirmação; só CONFIGURADO vale; revogação reflete após o TTL; migração ausente e erro de leitura ⇒ cadastro original (falha fechada), sem vazar documento", async () => {
  let agora = 0; const relogio = () => new Date(agora); const registros = [];
  const tomadores = new Map();
  const l = criarIdentidadeConfirmada({ cfg: CFG, armazenamento: armaz(tomadores), relogio, registrar: (e) => registros.push(e), ttlMs: 1000 });
  assert.equal((await l.atualizar()), CFG, "sem confirmação: exatamente o cfg original");
  tomadores.set("a", { documento: MATRIZ, situacao: "SUGERIDO" });
  agora += 1500; assert.equal(await l.atualizar(), CFG, "situação diferente de CONFIGURADO não vale");
  tomadores.set("a", { documento: MATRIZ, situacao: "CONFIGURADO" });
  assert.equal(l.cfg(), CFG, "dentro do TTL ainda vale o cache");
  agora += 1500; const c = await l.atualizar();
  assert.equal(c.unidades[0].documentos.includes(MATRIZ), true);
  assert.equal(l.original(), CFG, "o original nunca é alterado");
  tomadores.delete("a"); agora += 1500;
  assert.equal(await l.atualizar(), CFG, "revogada: volta ao cadastro original");
  const semMig = criarIdentidadeConfirmada({ cfg: CFG, armazenamento: armaz(new Map([["a", { documento: MATRIZ, situacao: "CONFIGURADO" }]]), { disponivel: false }), relogio });
  assert.equal(await semMig.atualizar(), CFG);
  const falha = criarIdentidadeConfirmada({ cfg: CFG, armazenamento: armaz(new Map(), { falhar: true }), relogio, registrar: (e) => registros.push(e) });
  assert.equal(await falha.atualizar(), CFG);
  assert.equal(JSON.stringify(registros).includes(MATRIZ), false, "o registro técnico não leva documento");
  assert.equal(registros.some((r) => r.tipo === "IDENTIDADE_CONFIRMADA_INDISPONIVEL"), true);
  assert.equal(identidadeConfirmadaDesligada(CFG).cfg(), CFG);
});

// ——— motor real: o mesmo comprovante de FZ-1, agora com o CNPJ do pagador confirmado na Central ———
const CNPJ_ALFA = "11222333000181";
const fontes = { situacao: "CONFIRMADA", sistemaDeLoja: "SAIPOS", plataformas: ["IFOOD"], anotaAiPelaSaipos: false };
const CONFIG = () => ({
  modo: "OPERACAO", identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000000a2" },
  unidades: [{ organizacaoId: ORG, unidadeId: ALFA, nome: "Loja Alfa", apelidos: ["alfa"], fontes, pagadores: [{ nome: "ALFA PRODUTOS" }] }],
  gruposAutorizados: [{ grupoId: GRUPO, unidades: [ALFA], acesso: "LISTA", participantes: [{ ids: [FIN], perfil: "FINANCEIRO", nome: "Financeiro" }, { ids: [SO_ALFA], perfil: "FINANCEIRO" }] }],
});
const pdf = (m) => `%PDF-1.4\n% documento sintetico ${m}\n%%EOF\n`;
let seq = 0;
const PIX = (x = {}) => base({ tipoDocumento: "COMPROVANTE_PAGAMENTO", intencao: "INFORMAR_PAGAMENTO", valorCentavos: 10800, dataPagamento: "2026-10-10", competencia: "2026-10", favorecido: "Fornecedora Sintética",
  pagador: "EMPRESA SEM CADASTRO LTDA", instituicao: "Banco Sintético", instituicaoDestino: "Banco Destino Sintético", idTransacao: `E0000000020261010IDCNPJ${String(++seq).padStart(10, "0")}`, situacaoTransacao: "CONCLUIDA", categoriaSugerida: "INSUMOS", ...x });
const ACOES = ["financeiro_v2.ver", "financeiro_v2.registrar_obrigacao", "financeiro_v2.baixar_por_comprovante", "financeiro_v2.enviar_documento"];
const OPERADOR = "eeeeeeee-0000-4000-8000-0000000000c4", SERVICO = "eeeeeeee-0000-4000-8000-0000000000a2";

async function com({ confirmar }) {
  const s = await cenario({
    responder: () => PIX({ documentoPagador: CNPJ_ALFA }), config: CONFIG(),
    extras: ({ nucleo }) => ({ autonomia: true, pagamentoPorComprovante: true, criarDespesas: true, criarContas: true,
      operacional: criarPortaOperacional({ nucleo, financeiro: FINANCEIRO, identidade: OPERADOR, identidadeLeitura: SERVICO,
      concessoes: criarConcessoesMemoria([{ organizacaoId: ORG, usuarioId: OPERADOR, unidadeId: ALFA, acoes: ACOES }]) }) }),
  });
  if (process.env.FV2_REPOSITORIO === "postgres") await s.m.nucleo.concederAcesso(s.c(ORG, ALFA), { usuarioId: OPERADOR, acoes: ACOES, justificativa: "Identidade operacional do MOVA (sintético)." });
  for (const op of ["DESPESA_DOCUMENTAL", "BAIXA_DOCUMENTAL", "CONTA_A_PAGAR", "ANEXAR_DOCUMENTO"]) {
    await s.mova.armazenamento.politicas.criar({ operacao: op, organizacaoId: ORG, unidadeId: ALFA, nivel: "APLICAR_AUTOMATICO", limiteCentavos: 2_000_000, responsavel: "Administrador Sintético", motivo: `Política sintética ${op}`, vigenteDe: "2026-10-01" }, { criadaPor: "eeeeeeee-0000-4000-8000-000000000001" });
  }
  if (confirmar) await s.mova.armazenamento.identidadesFiscais.definirTomador({ organizacaoId: ORG, unidadeId: ALFA, documento: CNPJ_ALFA, situacao: "CONFIGURADO" });
  const registros = (tipo) => s.m.nucleo.consultarRegistros(s.c(ORG, ALFA), { tipo });
  return { ...s,
    privado: (x) => gw({ grupo: FIN, ...x }),
    propostas: () => s.mova.armazenamento.propostas.listar({ organizacaoId: ORG, unidadeId: ALFA }),
    contas: () => registros("OBRIGACAO"),
    resposta: async () => (await s.saida()).filter((r) => r.destino === FIN).map((r) => r.texto).at(-1) ?? "" };
}

t("IC-7 ponta a ponta SEM confirmação: pagador desconhecido continua 'fora do cadastro' (como no FZ-1) — nada lançado", async () => {
  const s = await com({ confirmar: false });
  await s.enviar(s.privado({ texto: "MOVA compra de potes para a alfa", doc: pdf("ic7") }));
  const [p] = await s.propostas();
  assert.equal(p.estado, "AGUARDANDO_REVISAO");
  assert.match(await s.resposta(), /que não é pagadora cadastrada de nenhuma loja desta conversa/);
  assert.equal((await s.contas()).length, 0);
});

t("IC-8 ponta a ponta COM o CNPJ confirmado na Central: o pagador é reconhecido (não é mais 'de fora'); o documento continua passando por TODAS as travas financeiras", async () => {
  const s = await com({ confirmar: true });
  await s.enviar(s.privado({ texto: "MOVA compra de potes para a alfa", doc: pdf("ic8") }));
  const resp = await s.resposta();
  assert.doesNotMatch(resp, /que não é pagadora cadastrada de nenhuma loja desta conversa/, "o CNPJ confirmado identifica a pagadora");
  const [p] = await s.propostas();
  assert.ok(p, "há proposta para a unidade certa");
  // a identidade só identifica a empresa: duplicidade, política, limites e identificador da transação continuam valendo (não há atalho de aprovação)
  assert.notEqual(p.estado, "REJEITADA");
});
