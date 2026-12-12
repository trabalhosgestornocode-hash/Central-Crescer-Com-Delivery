// MOVA (01/12/2026) — DISPONIBILIDADE do envio pelo Gateway: queda de conectividade não gasta tentativas, retomada sem duplicar, alerta técnico
// fora do canal que caiu e AVISO DIÁRIO refeito com consulta nova (nunca valores velhos). Sem banco e sem rede: armazenamento de saída
// simulado com o mesmo contrato do PostgreSQL (tomarParaEnvio/adiar/marcar*), relógio controlado.
import assert from "node:assert/strict";
import test from "node:test";
import { criarEnviadorDeRespostas } from "../../src/modules/mova-financeiro/gateway/worker.js";
import { criarArmazenamentoMemoria } from "../../src/modules/mova-financeiro/infra/memoria.js";
import { criarAvisosDiarios } from "../../src/modules/mova-financeiro/aplicacao/avisosDiarios.js";
import { criarMonitorConectividade, ehFalhaDeConectividade, esperaDeIndisponibilidade } from "../../src/modules/mova-financeiro/dominio/conectividade.js";

const GRUPO = "120363000000000001@g.us";
const relogioFixo = (inicio) => { const r = { t: new Date(inicio) }; r.agora = () => new Date(r.t); r.avancar = (ms) => { r.t = new Date(r.t.getTime() + ms); }; return r; };

/** Saída simulada com o contrato do PostgreSQL (estado, tentativas, liberarEm, validaAte, adiamentos). */
function saidaSimulada(rel) {
  const linhas = [];
  const sai = {
    linhas,
    async enfileirar(r) { linhas.push({ id: `r${linhas.length + 1}`, estado: "PENDENTE", tentativas: 0, adiamentos: 0, liberarEm: null, validaAte: r.validaAte ?? null, categoria: "PROATIVA", prioridade: 1, ...r }); return `r${linhas.length}`; },
    async expirarVencidas(agora) { const e = linhas.filter((l) => l.estado === "PENDENTE" && l.validaAte && Date.parse(l.validaAte) <= agora.getTime()); e.forEach((l) => { l.estado = "EXPIRADA"; }); return e.map((l) => ({ id: l.id, categoria: l.categoria, prioridade: l.prioridade, unidadeId: null })); },
    async usoDeEnvio() { return { dia: 0, porDestino: new Map(), porCategoria: new Map(), porUnidade: new Map(), ultimoMinuto: 0, ultimoMinutoPorDestino: new Map(), respostasHoraPorDestino: new Map() }; },
    async tomarParaEnvio({ limite, agora }) {
      const pron = linhas.filter((l) => l.estado === "PENDENTE" && (!l.liberarEm || Date.parse(l.liberarEm) <= agora.getTime())).slice(0, limite);
      pron.forEach((l) => { l.estado = "ENVIANDO"; l.tentativas += 1; });
      return pron.map((l) => ({ ...l, grupoId: l.grupoId, eventoId: null, respostaA: null }));
    },
    async marcarEnviada(id, provider) { Object.assign(linhas.find((l) => l.id === id), { estado: "ENVIADA", providerMessageId: provider }); },
    async marcarFalhaDeEnvio(id, codigo, { final, liberarEm = null }) { Object.assign(linhas.find((l) => l.id === id), { estado: final ? "FALHOU" : "PENDENTE", ultimoErro: codigo, liberarEm }); },
    async adiar(id, { ate, motivo }) { const l = linhas.find((x) => x.id === id); Object.assign(l, { estado: "PENDENTE", tentativas: Math.max(0, l.tentativas - 1), liberarEm: ate, motivoAdiamento: motivo, adiamentos: l.adiamentos + 1 }); },
  };
  return sai;
}
const enviadorDe = ({ rel, sai, enviar, eventos = [] }) => criarEnviadorDeRespostas({
  armazenamento: { saida: sai, alertasDeEnvio: { registrar: async () => true }, auditoria: { registrar: async () => {} } },
  habilitado: true, naoAntesDe: "2000-01-01T00:00:00Z", destinosPermitidos: [GRUPO], relogio: rel.agora, enviar, registrar: (e) => eventos.push(e),
  politica: { regras: async () => [{ escopo: "GLOBAL", chave: "*", campo: "porMinutoTotal", valor: 600 }, { escopo: "GLOBAL", chave: "*", campo: "porMinutoPorConversa", valor: 600 }, { escopo: "GLOBAL", chave: "*", campo: "circuitoFalhasSeguidas", valor: 100 }], avisarAdministracao: async () => {} },
});

test("DG-1 conectividade: códigos, espera progressiva com teto de 5 min e monitor (1 alerta por queda, 1 evento de recuperação com a duração)", () => {
  assert.equal(ehFalhaDeConectividade("GATEWAY_INALCANCAVEL"), true);
  assert.equal(ehFalhaDeConectividade("WHATSAPP_GATEWAY_NOT_CONNECTED"), true);
  assert.equal(ehFalhaDeConectividade("ENVIO_INCERTO"), false, "resposta incerta NUNCA é tratada como não enviada");
  assert.deepEqual([1, 2, 3, 4, 5, 6, 40].map(esperaDeIndisponibilidade), [15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
  const rel = relogioFixo("2026-12-01T00:16:00Z"); const ev = [];
  const m = criarMonitorConectividade({ relogio: rel.agora, registrar: (e) => ev.push(e), limiar: 3 });
  m.falha("GATEWAY_INALCANCAVEL"); m.falha("GATEWAY_INALCANCAVEL");
  assert.equal(ev.length, 0, "abaixo do limiar não alerta");
  m.falha("GATEWAY_INALCANCAVEL"); m.falha("GATEWAY_INALCANCAVEL");
  assert.deepEqual(ev.map((e) => e.tipo), ["MOVA_GATEWAY_INDISPONIVEL"], "um alerta por queda, não por falha");
  rel.avancar(14 * 3600_000 + 10 * 60_000);
  m.sucesso();
  assert.deepEqual(ev.map((e) => e.tipo), ["MOVA_GATEWAY_INDISPONIVEL", "MOVA_GATEWAY_RECUPERADO"]);
  assert.equal(ev[1].duracaoMs, 14 * 3600_000 + 10 * 60_000);
  assert.equal(m.estado().situacao, "OK"); assert.equal(m.estado().quedas, 1);
  m.sucesso(); assert.equal(ev.length, 2, "sucesso sem queda não gera evento");
  assert.ok(!JSON.stringify(ev).includes("@"), "nenhum identificador nos eventos");
});

test("DG-2 recuperação: Gateway fora por horas NÃO esgota as tentativas; ao voltar, cada mensagem sai UMA vez e em ordem (sem duplicar)", async () => {
  const rel = relogioFixo("2026-12-01T00:16:00Z"); const sai = saidaSimulada(rel); const eventos = []; const enviadas = [];
  let gatewayNoAr = false;
  const enviar = async ({ texto, idempotencia }) => {
    if (!gatewayNoAr) throw Object.assign(new Error("gateway inalcançável"), { codigo: "GATEWAY_INALCANCAVEL" });
    enviadas.push({ texto, idempotencia }); return { providerMessageId: `P${enviadas.length}` };
  };
  await sai.enfileirar({ grupoId: GRUPO, texto: "pagamento do entregador (crítica)", categoria: "TRANSACIONAL", prioridade: 0 });
  await sai.enfileirar({ grupoId: GRUPO, texto: "aviso comum" });
  const env = enviadorDe({ rel, sai, enviar, eventos });
  // 14 horas de queda, uma rodada a cada 5 minutos
  for (let i = 0; i < 14 * 12; i++) { await env.enviarPendentes({ limite: 10 }); rel.avancar(5 * 60_000); }
  assert.deepEqual(sai.linhas.map((l) => l.estado), ["PENDENTE", "PENDENTE"], "nada virou FALHOU: a falha de conectividade não gasta tentativa");
  assert.ok(sai.linhas.every((l) => l.tentativas <= 1), "tentativas não acumulam");
  assert.ok(sai.linhas.every((l) => l.adiamentos >= 5), "ficou em espera progressiva");
  assert.equal(eventos.filter((e) => e.tipo === "MOVA_GATEWAY_INDISPONIVEL").length, 1, "um alerta técnico por queda");
  assert.equal(env.conectividade().situacao, "INDISPONIVEL");
  // Gateway volta: a próxima rodada elegível envia tudo uma vez
  gatewayNoAr = true;
  rel.avancar(6 * 60_000);
  await env.enviarPendentes({ limite: 10 });
  assert.deepEqual(enviadas.map((x) => x.texto), ["pagamento do entregador (crítica)", "aviso comum"], "ordem de prioridade preservada");
  assert.deepEqual(sai.linhas.map((l) => l.estado), ["ENVIADA", "ENVIADA"]);
  assert.equal(new Set(enviadas.map((x) => x.idempotencia)).size, 2, "chave de idempotência distinta por mensagem");
  assert.equal(env.conectividade().situacao, "OK");
  assert.equal(eventos.filter((e) => e.tipo === "MOVA_GATEWAY_RECUPERADO").length, 1);
  // nova rodada, nova queda: o que já saiu NUNCA sai de novo
  gatewayNoAr = false; rel.avancar(10 * 60_000);
  await env.enviarPendentes({ limite: 10 }); await env.enviarPendentes({ limite: 10 });
  assert.equal(enviadas.length, 2, "nenhuma reenvio de mensagem já enviada");
});

test("DG-3 notificação duplicada: duas rodadas simultâneas não enviam a mesma mensagem duas vezes; resposta incerta é FINAL (sem reenvio automático)", async () => {
  const rel = relogioFixo("2026-12-01T14:00:00Z"); const sai = saidaSimulada(rel); const enviadas = [];
  const enviar = async ({ texto }) => { await new Promise((r) => setTimeout(r, 5)); enviadas.push(texto); return { providerMessageId: `P${enviadas.length}` }; };
  await sai.enfileirar({ grupoId: GRUPO, texto: "pagamento R$ 100 — Entregador X", categoria: "TRANSACIONAL", prioridade: 0 });
  const env = enviadorDe({ rel, sai, enviar });
  await Promise.all([env.enviarPendentes({ limite: 10 }), env.enviarPendentes({ limite: 10 }), env.enviarPendentes({ limite: 10 })]);
  assert.deepEqual(enviadas, ["pagamento R$ 100 — Entregador X"], "reservada uma vez (lease): as outras rodadas não a recebem");
  // resposta incerta do Gateway (tempo esgotado): pode ter saído ⇒ não repete
  const sai2 = saidaSimulada(rel);
  await sai2.enfileirar({ grupoId: GRUPO, texto: "outra", categoria: "TRANSACIONAL", prioridade: 0 });
  const env2 = enviadorDe({ rel, sai: sai2, enviar: async () => { throw Object.assign(new Error("incerta"), { codigo: "ENVIO_INCERTO" }); } });
  await env2.enviarPendentes({ limite: 10 }); rel.avancar(3600_000); await env2.enviarPendentes({ limite: 10 });
  assert.equal(sai2.linhas[0].estado, "FALHOU", "incerto é final: vai para revisão humana, nunca reenvia sozinho");
  assert.equal(sai2.linhas[0].tentativas, 1, "uma única tentativa");
  // chave única da notificação de pagamento: a mesma baixa registrada duas vezes gera UM evento
  const mem = criarArmazenamentoMemoria();
  const base = { chave: "UNID|ENT|PAGAMENTO|liq-1|2026-12-01", organizacaoId: "o", unidadeId: "u", entregador: "ent", destino: "ENTREGADOR", tipo: "PAGAMENTO", dados: { valorCentavos: 10000 }, itens: [{ liquidacaoId: "liq-1", fato: "BAIXA" }] };
  const a = await mem.pagamentos.registrar(base); const b = await mem.pagamentos.registrar(base);
  assert.equal(a.novo, true); assert.equal(b.novo, false, "segunda gravação da mesma baixa não cria outra notificação");
});

// ---- AVISO DIÁRIO refeito ----
const U = "00000000-0000-4000-8000-0000000000a1"; const O = "00000000-0000-4000-8000-0000000000b1";
function cenaAviso() {
  const rel = relogioFixo("2026-12-01T13:00:00Z"); // 10:00 em Fortaleza
  const a = criarArmazenamentoMemoria({ relogio: rel.agora });
  const contas = { lista: [{ saldoCentavos: 5000, vencimento: "2026-12-01", fornecedor: { nome: "Forn A" }, descricao: "luz" }, { saldoCentavos: 7000, vencimento: "2026-12-01", fornecedor: { nome: "Forn B" }, descricao: "água" }] };
  const cfg = { identidadeServico: { usuarioId: "svc" }, unidades: [{ unidadeId: U, organizacaoId: O, nome: "Loja Teste" }],
    gruposAutorizados: [{ grupoId: GRUPO, unidades: [U], acesso: "LISTA", politicaResposta: "PRIVADO_RESTRITO", participantes: [] }] };
  const porta = { contasAPagarAbertas: async () => contas.lista, ler: async () => ({ itens: [] }), ehErroDeRegra: () => false };
  const eventos = [];
  const avisos = criarAvisosDiarios({ cfg, porta, armazenamento: a, relogio: rel.agora, registrar: (e) => eventos.push(e), avisos: { grupos: [GRUPO] } });
  return { rel, a, contas, avisos, eventos };
}

test("DG-4 aviso diário: mensagem que não saiu (expirou na queda) é REFEITA com consulta NOVA — nunca reenvia os valores de 10h", async () => {
  const { rel, a, contas, avisos, eventos } = cenaAviso();
  await avisos.passo(); // 10h: 2 contas
  let saida = await a.saida.listar();
  assert.equal(saida.length, 1); assert.match(saida[0].texto, /2 contas vencem hoje/);
  assert.ok(saida[0].validaAte, "o aviso é gravado com validade");
  // Gateway fora: nada saiu; 11h26 = reconexão; uma conta foi paga nesse meio tempo
  contas.lista = contas.lista.slice(0, 1);
  rel.avancar(86 * 60_000);
  await avisos.passo();
  saida = await a.saida.listar();
  assert.equal(saida.length, 2, "uma nova mensagem, com os números de agora");
  assert.match(saida[1].texto, /Atualizado às 11:26/);
  assert.match(saida[1].texto, /1 conta vence hoje/);
  assert.doesNotMatch(saida[1].texto, /2 contas vencem/, "valores velhos nunca voltam");
  assert.ok(eventos.some((e) => e.tipo === "MOVA_AVISO_DIARIO_NAO_ENTREGUE") && eventos.some((e) => e.tipo === "MOVA_AVISO_DIARIO_REFEITO"));
  // idempotente: novo passo não cria terceiro aviso
  await avisos.passo(); await avisos.passo();
  assert.equal((await a.saida.listar()).length, 2);
});

test("DG-5 aviso diário: entregue a tempo não é refeito; a janela seguinte assume (sem refazer a anterior) e conta falhada não vira 'janela anterior'", async () => {
  const { rel, a, contas, avisos } = cenaAviso();
  await avisos.passo();
  const [primeira] = await a.saida.listar();
  await a.saida.marcarEnviada(primeira.id, "P1"); // saiu dentro da validade
  rel.avancar(60 * 60_000); await avisos.passo();
  assert.equal((await a.saida.listar()).length, 1, "entregue ⇒ não refaz");
  // outro grupo de cena: não saiu até as 15h; a janela das 15h assume, com texto completo (a de 10h não conta como anterior)
  const c2 = cenaAviso();
  await c2.avisos.passo();
  c2.rel.avancar(5 * 3600_000); // 15:00
  c2.contas.lista = c2.contas.lista.slice(0, 1);
  await c2.avisos.passo();
  const s2 = await c2.a.saida.listar();
  const ultimo = s2[s2.length - 1].texto;
  assert.match(ultimo, /Contas a pagar — hoje/, "15h sai como aviso completo, não como 'ainda em aberto'");
  assert.doesNotMatch(s2.slice(1).map((x) => x.texto).join("\n"), /2 contas vencem/);
});
