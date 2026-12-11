// SAÚDE DO MOVA no painel administrativo (só leitura): estado geral, cada unidade, fila, último evento/processamento, problemas de
// configuração e histórico de incidentes do processo. Usa a rota autenticada /api/fv2/corporativo/mova/saude (nunca o /health público).
import { esc } from "./formatar.js";

const ROTULO = { OPERACIONAL: "Operacional", DEGRADADO: "Degradado", INDISPONIVEL: "Indisponível", DESLIGADO: "Desligado de propósito" };
const hora = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");
const ESTADO_UNIDADE = { OPERACIONAL: "Operacional", BLOQUEADA: "Bloqueada" };
const MOTIVO = { UNIDADE_ATIVA_FORA_DA_LISTA: "Ativa no banco, mas fora da lista autorizada do serviço (MOVA_OPERACAO_UNIDADES)." };
const PROBLEMA = { ATIVA_FORA_DA_LISTA: "ativa fora da lista autorizada", NA_LISTA_SEM_CADASTRO_ATIVO: "na lista, sem cadastro ativo", SEM_POLITICA_DE_AUTONOMIA: "sem política de autonomia" };

/** Texto (HTML escapado) da fotografia de saúde. Pura: testável sem navegador. */
export function htmlDaSaude(s) {
  const bloqueadas = s.unidades?.filter((u) => u.estado === "BLOQUEADA") ?? [];
  const probs = s.diagnosticoDetalhe?.problemas ?? [];
  return `<p><strong>Estado: ${esc(ROTULO[s.estadoGeral] ?? s.estadoGeral)}</strong> · verificado em ${esc(hora(s.verificadoEm))} · iniciado em ${esc(hora(s.iniciadoEm))}</p>
<ul class="mini">
  <li>WhatsApp (gateway): <strong>${s.gateway === "DESCONHECIDO" ? "não verificável por este serviço" : esc(s.gateway)}</strong></li>
  <li>Unidades operacionais: <strong>${esc(s.unidadesOperacionais ?? "—")}</strong> de ${esc(s.unidadesConfiguradas ?? "—")} configuradas${bloqueadas.length ? ` · <strong>${bloqueadas.length} bloqueada(s)</strong>` : ""}</li>
  <li>Último evento recebido: ${esc(hora(s.ultimoEventoEm))} · último envio bem-sucedido: ${esc(hora(s.ultimoProcessamentoOkEm))}</li>
  <li>Fila de respostas pendente: <strong>${esc(s.filaPendente ?? "—")}</strong> · mensagens aguardando: <strong>${esc(s.mensagensPendentes ?? "—")}</strong></li>
</ul>
${s.unidades?.length ? `<h3>Unidades</h3><ul class="mini">${s.unidades.map((u) => `<li>${esc(u.nome ?? "Unidade fora do escopo")} — <strong>${esc(ESTADO_UNIDADE[u.estado] ?? u.estado)}</strong>${u.motivo ? ` · ${esc(MOTIVO[u.motivo] ?? u.motivo)}` : ""}</li>`).join("")}</ul>` : ""}
${probs.length ? `<h3>Problemas de configuração</h3><ul class="mini">${probs.map((p) => `<li>${esc(PROBLEMA[p.problema] ?? p.problema)}</li>`).join("")}</ul>` : ""}
${s.ultimaFalha ? `<p>Última falha de inicialização: <code>${esc(s.ultimaFalha)}</code></p>` : ""}
<h3>Histórico de incidentes (deste processo)</h3>
${s.historico?.length ? `<ul class="mini">${s.historico.map((h) => `<li>${esc(hora(h.em))}: ${esc(h.de)} → <strong>${esc(h.para)}</strong>${h.codigo ? ` (${esc(h.codigo)})` : ""}</li>`).join("")}</ul>` : "<p>Nenhuma mudança de estado neste processo.</p>"}`;
}

export function iniciarSaudeMova({ criarConsultor, mensagem }) {
  const caixa = document.querySelector("#saude-mova");
  const botao = document.querySelector("#atualizar-saude");
  if (!caixa || !botao || botao.dataset.pronto) return;
  botao.dataset.pronto = "1";
  const atualizar = async () => {
    caixa.textContent = "Consultando…";
    const r = await criarConsultor().consultar("/api/fv2/corporativo/mova/saude");
    if (!r) return;
    caixa.innerHTML = r.ok ? htmlDaSaude(r.dados) : esc(mensagem(r));
  };
  botao.addEventListener("click", atualizar);
  atualizar();
}
