// 01/12 — integração #269 (nota substitutiva) × #279 (recuperação após falha técnica): uma substitutiva que falha por causa do cofre
// NÃO pode ser descartada em silêncio pelo reprocessamento só porque a semana já não está "aguardando nota". Dados 100% sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarEntregadoresMova } from "../../src/modules/mova-financeiro/aplicacao/entregadoresMova.js";
import { criarArmazenamentoMemoria } from "../../src/modules/mova-financeiro/infra/memoria.js";
import { base } from "./helpers/operacao.js";

const ORG = "eeeeeeee-0000-4000-8000-0000000000f1";
const ALFA = "eeeeeeee-0000-4000-8000-0000000000a1";
const GRUPO_ALFA = "120363000000000001@g.us";
const PRIV = "5585999990011@s.whatsapp.net";
const ENT = { organizacaoId: ORG, unidadeId: ALFA, chave: "ent-sint-1", telefoneE164: "+5585999990011", privado: PRIV, nome: "Entregador Sintético Um", ativo: true, ids: [] };
const CFG = Object.freeze({
  identidadeServico: { usuarioId: "eeeeeeee-0000-4000-8000-0000000000aa" },
  unidades: [{ organizacaoId: ORG, unidadeId: ALFA, nome: "Loja Alfa Sintética", empresa: "Empresa Alfa Sintética", documentos: ["11222333000181"] }],
  gruposAutorizados: [
    { grupoId: GRUPO_ALFA, unidades: [ALFA], privada: false, politicaResposta: "GRUPO_FINANCEIRO", participantes: [{ telefones: ["+5585999990001"] }] },
    { grupoId: PRIV, unidades: [ALFA], privada: true, entregador: { chave: ENT.chave, unidadeId: ALFA, nome: ENT.nome }, participantes: [] },
  ],
  entregadores: [ENT],
});
const F = { semanaInicio: "2026-11-16", semanaFim: "2026-11-22", prazoDaNota: "2026-11-24", vencimento: "2026-11-25", entregas: 30, valorCentavos: 45000,
  ajustesCentavos: 0, situacaoDocumental: "NF_APROVADA", situacaoPagamento: "A_VENCER", duplicidade: null, entregador: { chave: ENT.chave, nome: ENT.nome } };
const NOTA = (x = {}) => base({ tipoDocumento: "NOTA_FISCAL", intencao: "OUTRA", valorCentavos: 45000, competencia: "2026-11", dataEmissao: "2026-11-23", favorecido: ENT.nome,
  pagador: "Empresa Alfa Sintética", documentoDestinatario: "11.222.333/0001-81", identificadorDocumento: "123", confianca: "ALTA", ...x });
const evento = (sha) => ({ eventoId: `ev-${sha}`, texto: "nota", tipo: "documento", midia: { mime: "application/pdf", referencia: "mova/evidencias/sint", sha256: sha.repeat(64) } });
const grupo = CFG.gruposAutorizados[1];
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

function montar() {
  const relogio = () => new Date("2026-11-23T13:00:00Z");
  const a = criarArmazenamentoMemoria({ relogio });
  const fechamentos = [{ ...F }];
  const porta = { async ler(nome, escopo, args) {
    if (nome === "detalharFechamentoDoEntregador") return fechamentos.find((x) => x.semanaInicio === args.inicio);
    if (nome === "consultarEntregador" || nome === "consultarEntregadoresProprios") return { fechamentos };
    throw new Error(`leitura inesperada ${nome}`);
  } };
  const estado = { falha: Object.assign(new Error("FV2_COFRE_INDISPONIVEL"), { codigo: "FV2_COFRE_INDISPONIVEL", codigoHttp: 503 }) };
  const anexos = [];
  const operacional = { identidade: "svc", async pode() { return true; }, async chamar(acao, esc, args) {
    if (estado.falha) throw estado.falha;
    anexos.push({ acao, args }); fechamentos[0].situacaoDocumental = "NF_RECEBIDA"; return { documento: { id: `doc-${anexos.length}` }, situacaoDocumental: "NF_RECEBIDA" };
  } };
  const e = criarEntregadoresMova({ cfg: CFG, porta, armazenamento: a, extrator: { async extrair() { return NOTA(); } }, operacional, obterEvidencia: async () => PDF, relogio });
  return { e, a, fechamentos, anexos, estado };
}
const notas = (s) => s.a.notasEntregador.listar({ organizacaoId: ORG, unidadeId: ALFA });

async function semearNotaDeOutubro(s) {
  const { nota } = await s.a.notasEntregador.registrar({ organizacaoId: ORG, unidadeId: ALFA, entregador: ENT.chave, semanaInicio: F.semanaInicio, sha256: "9".repeat(64), eventoId: "ev-antigo" });
  await s.a.notasEntregador.registrarLeitura(nota.id, { leitura: { competencia: "2026-10", motivos: ["PERIODO_DIFERENTE"] }, conferencia: "DIVERGENTE" });
  await s.a.notasEntregador.concluir(nota.id, { estado: "ANEXADA", situacaoDocumental: "NF_APROVADA" });
}

test("IS1 substitutiva com cofre fora do ar: fica guardada e, recuperada, é anexada e substitui a antiga (não é descartada)", async () => {
  const s = montar();
  await semearNotaDeOutubro(s);
  const r = await s.e.atender(evento("a"), grupo);
  assert.equal(r.motivo, "NOTA_EM_RECUPERACAO");
  assert.equal((await notas(s)).find((n) => n.sha256 === "a".repeat(64)).estado, "FALHA_TECNICA_TEMPORARIA");
  s.estado.falha = null; // cofre voltou
  const resumo = await s.e.reprocessarNotas({ forcar: true });
  assert.equal(resumo.notasRecuperadas, 1);
  assert.equal(s.anexos.length, 1, "anexada pelo fluxo oficial");
  const lista = await notas(s);
  assert.equal(lista.find((n) => n.sha256 === "a".repeat(64)).estado, "ANEXADA");
  const antiga = lista.find((n) => n.sha256 === "9".repeat(64));
  assert.equal(antiga.estado, "RECUSADA");
  assert.ok(antiga.motivo.startsWith("SUBSTITUIDA_POR:"), "uma só nota vigente por obrigação");
});

test("IS2 se a semana foi liberada enquanto a substitutiva esperava, ela é dispensada (nunca anexa sobre pagamento liberado)", async () => {
  const s = montar();
  await semearNotaDeOutubro(s);
  await s.e.atender(evento("a"), grupo);
  s.estado.falha = null;
  s.fechamentos[0].situacaoDocumental = "LIBERADO_PAGAMENTO";
  await s.e.reprocessarNotas({ forcar: true });
  assert.equal(s.anexos.length, 0);
  assert.equal((await notas(s)).find((n) => n.sha256 === "a".repeat(64)).estado, "RECUSADA");
});
