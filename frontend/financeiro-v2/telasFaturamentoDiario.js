// 04/12/2026 — Faturamento diário na Visão Geral: o bruto do dia por canal (pedidos, ticket, participação) e o calendário do
// mês. Só desenha o que a consulta /faturamento-diario devolve: nenhum valor é calculado, repartido ou presumido aqui.
// Dia sem dado aparece como "sem dados" (nunca R$ 0); dia parcial diz qual canal falta.
import { dataBR, esc, moeda, percentual } from "./formatar.js";

const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const DIAS_SEMANA_LONGO = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const COBERTURA = Object.freeze({
  COMPLETO: ["Dia completo", "ok"], PARCIAL: ["Dia parcial", "alerta"], SEM_DADOS: ["Sem dados", "neutro"], SEM_OPERACAO: ["Sem operação", "info"],
  FUTURO: ["Ainda não aconteceu", "neutro"], ANTES_DO_CONTROLE: ["Antes do controle", "neutro"],
});
const SITUACAO_CANAL = Object.freeze({
  SEM_DADOS: "Sem relatório deste dia", PERIODO: "Só total do período (não repartido por dia)", ANTES_DO_CONTROLE: "Antes do início do controle", FUTURO: "—", SEM_OPERACAO: "Sem operação",
});
const classeCanal = (c) => String(c ?? "").toLowerCase().replace(/_/g, "-");
const pct = (fracao) => (fracao === null || fracao === undefined ? "—" : percentual(Math.round(fracao * 10000)));
const selo = (cob, extra = "") => { const [t, c] = COBERTURA[cob] ?? [cob, "neutro"]; return `<span class="selo selo--${c}${extra}" data-cobertura="${esc(cob)}">${esc(t)}</span>`; };
/** Valor curto para a célula do calendário: "842" ou "8,6 mil" (o valor exato fica no rótulo e no detalhe do dia). */
const curto = (c) => { const r = c / 100; return r >= 1000 ? `${(r / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : Math.round(r).toLocaleString("pt-BR"); };
const diaDaSemana = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const somarDias = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Dia que a tela abre: ontem (se o mês é o corrente), senão o último dia com valor, senão o último dia do mês. */
export function diaInicial(fd) {
  const dias = fd?.dias ?? [];
  if (!dias.length) return null;
  const ontem = fd.hoje ? somarDias(fd.hoje, -1) : null;
  if (ontem && dias.some((d) => d.data === ontem)) return ontem;
  const comValor = dias.filter((d) => d.brutoCentavos !== null && d.cobertura !== "FUTURO");
  return (comValor.at(-1) ?? dias.at(-1)).data;
}

// 04/12: iFood por loja (id oficial do estabelecimento). Só aparece com mais de uma loja; a soma das lojas é o iFood consolidado.
// Participação na coluna = parte da loja no faturamento TOTAL do dia; a nota mostra a parte dentro do iFood.
function lojasDoCanal(c, d) {
  const lojas = c.situacao === "DIARIO" ? c.lojas ?? [] : [];
  if (lojas.length < 2) return "";
  return lojas.map((l) => `<tr class="fd-loja"><th scope="row"><span class="fd-loja__nome">${esc(l.nome)}</span>${l.nomeDefinido ? "" : ' <span class="selo selo--neutro">sem nome</span>'}</th>
      <td data-rotulo="Bruto" class="num">${esc(moeda(l.brutoCentavos))}</td>
      <td data-rotulo="Pedidos" class="num">${esc(String(l.pedidos))}</td>
      <td data-rotulo="Ticket médio" class="num">${l.ticketCentavos !== null ? esc(moeda(l.ticketCentavos)) : "—"}</td>
      <td data-rotulo="Participação" class="num">${d.brutoCentavos > 0 ? esc(pct(l.brutoCentavos / d.brutoCentavos)) : "—"}</td>
      <td data-rotulo="Fonte" class="fd-fonte">${c.brutoCentavos > 0 ? `${esc(pct(l.brutoCentavos / c.brutoCentavos))} do iFood` : ""}</td></tr>`).join("");
}

/** Bloco do DIA: controles, indicadores, canais, distribuição e cobertura. */
export function blocoDoDia(fd, data, { carregando = false } = {}) {
  const d = (fd?.dias ?? []).find((x) => x.data === data);
  const mes = fd?.mes ?? "";
  const nav = `<div class="fd-nav" role="group" aria-label="Escolher o dia">
    <button type="button" class="botao botao--pequeno botao--icone" data-fd-dia="${esc(somarDias(data, -1))}" aria-label="Dia anterior">‹</button>
    <label class="fd-data"><span class="sr">Dia</span><input type="date" value="${esc(data)}" data-fd-escolher max="${esc(fd?.hoje ?? "")}"></label>
    <button type="button" class="botao botao--pequeno botao--icone" data-fd-dia="${esc(somarDias(data, 1))}" aria-label="Próximo dia"${fd?.hoje && data >= fd.hoje ? " disabled" : ""}>›</button>
    ${fd?.hoje ? `<button type="button" class="botao botao--pequeno" data-fd-dia="${esc(somarDias(fd.hoje, -1))}">Ontem</button><button type="button" class="botao botao--pequeno" data-fd-dia="${esc(fd.hoje)}">Hoje</button>` : ""}
  </div>`;
  const cab = `<div class="card-topo"><h2 id="t-fd">Faturamento do dia</h2>${nav}</div>`;
  if (!d) return `${cab}<p class="nota">${carregando ? "Carregando o dia…" : `O dia ${esc(dataBR(data))} não está no mês carregado${mes ? ` (${esc(mes)})` : ""}.`}</p>`;
  const canais = d.canais.filter((c) => c.situacao !== "FUTURO" || d.cobertura === "FUTURO");
  const comValor = canais.filter((c) => c.situacao === "DIARIO" && c.brutoCentavos > 0);
  const titulo = `${DIAS_SEMANA_LONGO[diaDaSemana(d.data)]}, ${dataBR(d.data)}`;
  const total = d.brutoCentavos === null
    ? `<p class="fd-total valor valor--desconhecido">Sem dados</p><p class="nota">Nenhum canal tem relatório deste dia. Isso não é faturamento zero.</p>`
    : `<p class="fd-total valor" data-fd-total>${esc(moeda(d.brutoCentavos))}</p>`;
  const falta = d.faltando.length && d.brutoCentavos !== null && d.cobertura !== "FUTURO"
    ? `<p class="fd-aviso" role="note"><strong>${d.emAndamento ? "Dia em andamento." : "Faturamento incompleto."}</strong> ${d.faltando.map((f) => `${esc(f.rotulo)}: ${esc(SITUACAO_CANAL[f.situacao] ?? f.situacao)}`).join(" · ")}. O total soma só os canais com valor do dia.</p>` : "";
  const barra = comValor.length ? `<div class="barra barra--canais fd-barra" role="img" aria-label="Participação no dia: ${esc(comValor.map((c) => `${c.rotulo} ${pct(c.participacao)}`).join(", "))}">${comValor.map((c) => `<span class="segmento segmento--canal-${esc(classeCanal(c.canal))}" data-peso="${Math.round(c.participacao * 10000)}" title="${esc(`${c.rotulo}: ${pct(c.participacao)}`)}"></span>`).join("")}</div>` : "";
  const linhas = canais.map((c) => {
    const tem = c.situacao === "DIARIO" || c.situacao === "SEM_OPERACAO";
    return `<tr${tem ? "" : ' class="linha--sem"'}><th scope="row"><span class="ponto segmento--canal-${esc(classeCanal(c.canal))}" aria-hidden="true"></span>${esc((c.lojas ?? []).length > 1 && c.situacao === "DIARIO" ? `${c.rotulo} consolidado` : c.rotulo)}${c.provisorio ? ' <span class="selo selo--alerta">Provisório</span>' : ""}</th>
      <td data-rotulo="Bruto" class="num">${tem ? esc(moeda(c.brutoCentavos)) : `<span class="valor--desconhecido">${esc(SITUACAO_CANAL[c.situacao] ?? "Sem dados")}</span>`}</td>
      <td data-rotulo="Pedidos" class="num">${tem ? esc(String(c.pedidos)) : "—"}</td>
      <td data-rotulo="Ticket médio" class="num">${c.ticketCentavos !== null ? esc(moeda(c.ticketCentavos)) : "—"}</td>
      <td data-rotulo="Participação" class="num">${c.situacao === "DIARIO" ? esc(pct(c.participacao)) : "—"}</td>
      <td data-rotulo="Fonte" class="fd-fonte">${esc(c.fonte ?? "")}</td></tr>${lojasDoCanal(c, d)}`;
  }).join("");
  return `${cab}
  <div class="fd-dia">
    <div class="fd-resumo">
      <p class="fd-quando">${esc(titulo)} ${selo(d.cobertura)}</p>
      ${total}
      <dl class="fd-indicadores">
        <div><dt>Pedidos</dt><dd>${d.pedidos !== null ? esc(String(d.pedidos)) : "—"}</dd></div>
        <div><dt>Ticket médio</dt><dd>${d.ticketCentavos !== null ? esc(moeda(d.ticketCentavos)) : "—"}</dd></div>
        <div><dt>Canais com valor</dt><dd>${canais.filter((c) => c.situacao === "DIARIO").length} de ${canais.length}</dd></div>
      </dl>
      ${barra}
      ${falta}
    </div>
    ${d.brutoCentavos === null ? `<ul class="fd-sem" aria-label="Situação de cada canal">${canais.map((c) => `<li><span class="ponto segmento--canal-${esc(classeCanal(c.canal))}" aria-hidden="true"></span>${esc(c.rotulo)}: <span>${esc(SITUACAO_CANAL[c.situacao] ?? "Sem dados")}</span></li>`).join("")}</ul>` : `<div class="tabela-rolavel"><table class="tabela tabela--cartoes fd-tabela"><caption class="sr">Faturamento bruto do dia por canal</caption>
      <thead><tr><th scope="col">Canal</th><th scope="col" class="num">Bruto</th><th scope="col" class="num">Pedidos</th><th scope="col" class="num">Ticket médio</th><th scope="col" class="num">Participação</th><th scope="col">Fonte</th></tr></thead>
      <tbody>${linhas}</tbody>
      ${d.brutoCentavos !== null ? `<tfoot><tr><th scope="row">Total do dia</th><td class="num">${esc(moeda(d.brutoCentavos))}</td><td class="num">${esc(String(d.pedidos ?? 0))}</td><td class="num">${d.ticketCentavos !== null ? esc(moeda(d.ticketCentavos)) : "—"}</td><td class="num">${comValor.length ? "100,00%" : "—"}</td><td></td></tr></tfoot>` : ""}
    </table></div>`}
  </div>`;
}

/** Calendário do mês: cada dia com o bruto e a cobertura; resumo do mês e comparação com o anterior. */
export function calendarioDoMes(fd, selecionado) {
  if (!fd?.dias?.length) return "";
  const r = fd.resumo;
  const vazios = diaDaSemana(fd.dias[0].data);
  const maiorDia = Math.max(1, ...fd.dias.map((d) => d.brutoCentavos ?? 0));
  const celulas = [...Array.from({ length: vazios }, () => '<li class="fd-cal-vazio" aria-hidden="true"></li>'), ...fd.dias.map((d) => {
    const n = Number(d.data.slice(8));
    const altura = d.brutoCentavos ? Math.max(6, Math.round((d.brutoCentavos / maiorDia) * 100)) : 0;
    const rotulo = `${dataBR(d.data)}: ${COBERTURA[d.cobertura]?.[0] ?? d.cobertura}${d.brutoCentavos !== null ? `, ${moeda(d.brutoCentavos)}` : ""}`;
    return `<li><button type="button" class="fd-cal-dia fd-cal-dia--${esc(d.cobertura.toLowerCase().replace(/_/g, "-"))}${d.data === selecionado ? " fd-cal-dia--sel" : ""}" data-fd-dia="${esc(d.data)}" aria-label="${esc(rotulo)}"${d.data === selecionado ? ' aria-pressed="true"' : ' aria-pressed="false"'}>
      <span class="fd-cal-n">${n}</span>
      <span class="fd-cal-v">${d.cobertura === "FUTURO" || d.brutoCentavos === null ? "" : esc(curto(d.brutoCentavos))}</span>
      ${altura ? `<span class="fd-cal-medida" style="--h:${altura}%" aria-hidden="true"></span>` : ""}
    </button></li>`;
  })].join("");
  const ant = fd.anterior;
  const variacao = ant && ant.acumuladoCentavos > 0 && !r.acumuladoIncompleto && !ant.acumuladoIncompleto ? (r.acumuladoCentavos - ant.acumuladoCentavos) / ant.acumuladoCentavos : null;
  return `<div class="card-topo"><h2 id="t-fd-cal">Faturamento no mês</h2><p class="nota">Clique num dia para ver o detalhe. Dia sem dados não é dia sem venda.</p></div>
  <div class="fd-mes">
    <div><ol class="fd-cal" aria-label="Dias do mês">${DIAS_SEMANA.map((s) => `<li class="fd-cal-cab" aria-hidden="true">${s}</li>`).join("")}${celulas}</ol>
    <ul class="fd-legenda" aria-label="Legenda"><li><i class="l-completo"></i>Completo</li><li><i class="l-parcial"></i>Parcial</li><li><i class="l-sem-dados"></i>Sem dados</li><li><i class="l-sem-operacao"></i>Sem operação</li></ul></div>
    <dl class="fd-mes-resumo">
      <div><dt>Acumulado${r.acumuladoIncompleto ? " (mês incompleto)" : ""}</dt><dd>${esc(moeda(r.acumuladoCentavos))}</dd></div>
      <div><dt>Pedidos</dt><dd>${esc(String(r.pedidos))}</dd></div>
      <div><dt>Ticket médio</dt><dd>${r.ticketCentavos !== null ? esc(moeda(r.ticketCentavos)) : "—"}</dd></div>
      <div><dt>Média por dia completo</dt><dd>${r.mediaDiaCompletoCentavos !== null ? esc(moeda(r.mediaDiaCompletoCentavos)) : "—"}</dd></div>
      <div><dt>Melhor dia</dt><dd>${r.melhorDia ? `${esc(dataBR(r.melhorDia.data))} · ${esc(moeda(r.melhorDia.brutoCentavos))}${r.melhorDia.cobertura === "PARCIAL" ? " (parcial)" : ""}` : "—"}</dd></div>
      <div><dt>Pior dia completo</dt><dd>${r.piorDiaCompleto ? `${esc(dataBR(r.piorDiaCompleto.data))} · ${esc(moeda(r.piorDiaCompleto.brutoCentavos))}` : "—"}</dd></div>
      <div><dt>Dias</dt><dd>${r.dias.completos} completos · ${r.dias.parciais} parciais · ${r.dias.semDados} sem dados${r.dias.semOperacao ? ` · ${r.dias.semOperacao} sem operação` : ""}</dd></div>
      <div><dt>Mês anterior</dt><dd>${!ant || ant.acumuladoCentavos === 0 ? "Sem dados" : `${esc(moeda(ant.acumuladoCentavos))}${variacao !== null ? ` (${variacao >= 0 ? "+" : "−"}${esc(pct(Math.abs(variacao)))})` : " (incompleto: sem comparação)"}`}</dd></div>
    </dl>
    ${r.porCanal.length ? `<ul class="fd-mes-canais" aria-label="Acumulado por canal">${r.porCanal.map((c) => `<li><span class="ponto segmento--canal-${esc(classeCanal(c.canal))}" aria-hidden="true"></span>${esc(c.rotulo)} <strong>${esc(moeda(c.brutoCentavos))}</strong> <span class="nota">${c.pedidos} pedidos · ${esc(pct(c.participacao))} · ${c.dias} dias com relatório</span></li>`).join("")}</ul>` : ""}
    ${lojasDoMes(r.lojasIfood ?? [])}
  </div>`;
}

/** iFood por loja no mês, e o formulário para dar nome a uma loja pelo id oficial (só exibição; nenhum valor muda). */
function lojasDoMes(lojas) {
  if (lojas.length < 2) return "";
  return `<div class="fd-lojas"><h3 class="fd-lojas__t">iFood por loja</h3>
    <ul class="fd-mes-canais" aria-label="iFood por loja no mês">${lojas.map((l) => `<li>${esc(l.nome)} <strong>${esc(moeda(l.brutoCentavos))}</strong> <span class="nota">${l.pedidos} pedidos · ticket ${l.ticketCentavos !== null ? esc(moeda(l.ticketCentavos)) : "—"} · ${esc(pct(l.participacaoNoIfood))} do iFood · ${l.dias} dias</span></li>`).join("")}</ul>
    <details class="fd-lojas__nomear"><summary>Nomear as lojas do iFood</summary>
      <form class="acao acao--embutida" data-acao="/api/fv2/acoes/importacao/ifood-conciliacao/nomear-loja" data-recarregar="lista">
        <label>Loja (id oficial do iFood) <select name="loja" required>${lojas.map((l) => `<option value="${esc(l.loja)}">${esc(l.nome)} · ${esc(l.loja.slice(0, 13))}…</option>`).join("")}</select></label>
        <label>Nome de exibição <input name="nome" required maxlength="60" placeholder="Ex.: Sanduíches"></label>
        <label>Justificativa <input name="justificativa" required maxlength="500" value="Identificação da loja no iFood"></label>
        <label class="caixa-marcar"><input type="checkbox" name="confirmar" required> Confirmo: o nome só muda a exibição; nenhum valor é alterado.</label>
        <button type="submit" class="botao botao--primario">Salvar nome</button><p class="resultado-acao" role="status" aria-live="polite"></p>
      </form></details></div>`;
}

/** Fontes e observações dos canais (o que vale como faturamento de cada canal nesta unidade). */
export function fontesDosCanais(fd) {
  const obs = (fd?.canais ?? []).flatMap((c) => (c.observacoes ?? []).map((o) => `${c.rotulo}: ${o}`));
  return obs.length ? `<details class="fd-fontes"><summary>De onde vêm os valores</summary><ul>${obs.map((o) => `<li>${esc(o)}</li>`).join("")}</ul></details>` : "";
}
