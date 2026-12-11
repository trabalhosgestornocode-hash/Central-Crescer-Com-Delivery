// 04/12/2026 — Fechamento do mês (painel por unidade/empresa). Função PURA: dados → HTML escapado; nada é calculado aqui.
// Cada área mostra o estado, o porquê e leva aos registros. A tela nunca fecha o mês: a decisão segue na Central de Conferências.
import { dataBR, esc, moeda } from "./formatar.js";

const TOM = { COMPLETO: "ok", PARCIAL: "info", PENDENTE: "erro", EM_CONFERENCIA: "alerta", NAO_APLICAVEL: "neutro" };
const ORDEM = ["PENDENTE", "EM_CONFERENCIA", "PARCIAL", "COMPLETO", "NAO_APLICAVEL"];
const ROTULO = { COMPLETO: "Completo", PARCIAL: "Parcial", PENDENTE: "Pendente", EM_CONFERENCIA: "Em conferência", NAO_APLICAVEL: "Não aplicável" };

const destino = (d, competencia) => {
  if (!d?.rota) return "";
  const q = new URLSearchParams({ competencia, ...(d.filtro ?? {}) }).toString();
  return `#/${d.rota}?${q}`;
};
const datasBR = (texto) => String(texto).replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, a, m, d) => `${d}/${m}/${a}`);

function cartao(a, competencia) {
  const href = destino(a.destino, competencia);
  const itens = a.itens ?? [];
  return `<li class="fm-area fm-area--${esc(TOM[a.estado] ?? "neutro")}">
  <div class="fm-area__topo"><h3 class="fm-area__titulo">${esc(a.titulo)}</h3><span class="selo selo--${esc(TOM[a.estado] ?? "neutro")}">${esc(a.rotuloEstado ?? ROTULO[a.estado] ?? a.estado)}</span></div>
  <p class="fm-area__resumo">${esc(datasBR(a.resumo))}</p>
  ${itens.length ? `<details class="fm-area__itens"><summary>Ver ${esc(String(itens.length))} item(ns)</summary><ul class="lista-simples">${itens.map((i) => `<li><span>${i.rota ? `<a class="link-botao" href="${esc(destino(i.rota, competencia))}">${esc(datasBR(i.descricao))}</a>` : i.detalhe ? `<button type="button" class="link-botao" data-detalhe="${esc(i.detalhe)}">${esc(datasBR(i.descricao))}</button>` : esc(datasBR(i.descricao))}</span>${i.valorCentavos !== undefined && i.valorCentavos !== null ? `<span class="valor">${esc(moeda(i.valorCentavos))}</span>` : ""}</li>`).join("")}</ul></details>` : ""}
  ${href ? `<a class="fm-area__ir" href="${esc(href)}">Abrir os registros</a>` : ""}
</li>`;
}

/** Tela do fechamento do mês da unidade selecionada. */
export function fechamentoDoMes(d, { unidadeNome = "" } = {}) {
  const areas = [...(d.areas ?? [])].sort((x, y) => ORDEM.indexOf(x.estado) - ORDEM.indexOf(y.estado));
  const c = d.contagem ?? {};
  const [ano, mes] = String(d.competencia).split("-");
  const resumo = ORDEM.filter((e) => c[e]).map((e) => `<li class="fm-cont fm-cont--${esc(TOM[e])}"><strong>${esc(String(c[e]))}</strong> ${esc(ROTULO[e].toLowerCase())}</li>`).join("");
  return `<header class="cabecalho"><div><h1>Fechamento mensal</h1><p class="subtitulo">${esc(unidadeNome)} · ${esc(`${mes}/${ano}`)} · situação em ${esc(dataBR(d.dataBase))}</p></div></header>
<section class="card fm-veredito fm-veredito--${d.podeDeclararFechado ? "ok" : "alerta"}" aria-labelledby="fm-v">
  <h2 id="fm-v">${d.podeDeclararFechado ? "O mês pode ser fechado" : "O mês ainda não pode ser fechado"}</h2>
  <p>${esc(d.motivo)}</p>
  <ul class="fm-contagem" aria-label="Áreas por situação">${resumo}</ul>
  <p class="nota">Esta tela só mostra a situação. Fechar o mês continua sendo uma decisão registrada na <a href="#/conferencias?competencia=${esc(d.competencia)}&amp;secao=fechamento">Central de Conferências</a>, com justificativa.</p>
</section>
<ul class="fm-areas" aria-label="Áreas do fechamento">${areas.map((a) => cartao(a, d.competencia)).join("")}</ul>`;
}
