// Central de Pendências → "Quantidades a conferir": preparação usada em quantidade que parece estar em kg/l.
// Só apresentação: a regra, o impacto e a gravação são do backend.
import { el, escapeHtml, toast, fmtDataHora } from "./utils.js";
import { pode } from "./sessao.js";
import { geracaoContexto, contextoMudou } from "./contextoEscopo.js";
import * as api from "./api.js";
import { moeda, numero } from "./produtosCmv2Modelo.js";
import { confirmar } from "./produtosCmv2Comercial.js";

const E = escapeHtml;
const custo = (v) => (v == null ? "—" : moeda(v));
let dados = null;

function htmlItem(i, editar) {
  return `<li class="c2-qtd" data-linha="${E(i.linha_id)}">
    <div class="c2-qtd-cab">${editar && i.evidencia === "documento" ? `<input type="checkbox" name="lote" value="${E(i.linha_id)}" aria-label="Incluir ${E(i.ficha)} na correção em lote" />` : ""}
      <button type="button" class="c2-link" data-acao="abrir-ficha" data-id="${E(i.ficha_id)}">${E(i.ficha)}</button>
      <span class="c2-tag ${i.evidencia === "documento" ? "c2-tag-ok" : "c2-tag-zero"}">${i.evidencia === "documento" ? "com documento" : "precisa de pesagem"}</span>${i.adiada ? '<span class="c2-tag">revisar depois</span>' : ""}</div>
    <p class="c2-qtd-valores">Hoje: <strong>${numero(i.quantidade, 5)} ${E(i.unidade)}</strong>${i.sugestao != null ? ` · Sugerido: <strong>${numero(i.sugestao, 3)} ${E(i.unidade)}</strong>` : ""} · Custo da ficha: ${custo(i.custo_atual)}${i.custo_sugerido != null ? ` → <strong>${custo(i.custo_sugerido)}</strong>` : ""}</p>
    <p class="c2-dado-sec">${E(i.motivo)}${i.dependentes.length ? ` Também afeta: ${E(i.dependentes.slice(0, 4).join(", "))}${i.dependentes.length > 4 ? ` e mais ${i.dependentes.length - 4}` : ""}.` : ""}</p>
    ${editar ? `<div class="c2-qtd-acoes"><label class="c2-campo"><span>Quantidade certa (${E(i.unidade)})</span><input name="nova" inputmode="decimal" value="${i.sugestao != null ? E(String(i.sugestao).replace(".", ",")) : ""}" placeholder="pese e informe" /></label>
      <label class="c2-campo c2-campo-larga"><span>Justificativa</span><input name="just" maxlength="500" placeholder="ex.: planilha original / pesado em 12/12" /></label>
      <button type="button" class="c2-btn" data-qtd="corrigir">Corrigir</button><button type="button" class="c2-btn c2-btn-sec" data-qtd="confirmar">O valor atual está certo</button><button type="button" class="c2-link" data-qtd="adiar">Revisar depois</button></div>` : ""}</li>`;
}

export async function telaQuantidades() {
  dados = await api.cmv2Quantidades();
  const editar = pode("produtos.editar");
  const grupos = new Map();
  for (const i of dados.itens) grupos.set(i.preparacao, [...(grupos.get(i.preparacao) ?? []), i]);
  const comDoc = dados.itens.filter((i) => i.evidencia === "documento").length;
  return `<header class="c2-topo"><div><h1 class="c2-h1">Quantidades a conferir</h1>
    <p class="c2-dado-sec">Enquanto não forem resolvidas, a ficha e as que dependem dela não podem ser homologadas.</p></div>
    <button type="button" class="c2-btn c2-btn-sec" data-area-ir="pendencias">Voltar às pendências</button></header>
  <p class="c2-dado">${dados.itens.length} quantidade(s) · ${comDoc} com documento · ${dados.itens.length - comDoc} precisam de pesagem</p>
  ${editar && comDoc ? `<div class="c2-lote"><label class="c2-opcao-inline"><input type="checkbox" id="c2-qtd-todas" /> Selecionar as ${comDoc} com documento</label><span class="c2-lote-acoes"><button type="button" class="c2-btn" data-qtd="lote">Ver prévia da correção em lote</button></span></div>` : ""}
  <form id="c2-qtd" onsubmit="return false">${[...grupos].map(([prep, itens]) => `<h2 class="c2-h2">${E(prep)} <small>(${itens.length})</small></h2><ul class="c2-qtds">${itens.map((i) => htmlItem(i, editar)).join("")}</ul>`).join("") || `<p class="c2-ok-msg">Nenhuma quantidade suspeita nesta unidade.</p>`}</form>
  ${dados.lotes.length ? `<h2 class="c2-h2">Correções feitas</h2><ul class="c2-lista">${dados.lotes.map((l) => `<li class="c2-linha c2-linha-estatica"><span class="c2-linha-nome">${l.linhas} quantidade(s) · ${E(fmtDataHora(l.quando))} · ${E(l.usuario ?? "—")}</span><span class="c2-linha-info">${E(l.justificativa ?? "")}</span>${l.revertido ? '<span class="c2-tag">desfeita</span>' : editar ? `<button type="button" class="c2-link" data-qtd="desfazer" data-lote="${E(l.lote_id)}">Desfazer</button>` : ""}</li>`).join("")}</ul>` : ""}`;
}

const numBR = (s) => Number(String(s ?? "").trim().replace(/\./g, "").replace(",", "."));

function dialogoPrevia(p) {
  return new Promise((ok) => {
    const d = document.createElement("dialog");
    d.className = "c2-dialogo";
    d.innerHTML = `<h2 class="c2-h2">Prévia da correção</h2>
      <table class="c2-tabela"><thead><tr><th>Ficha</th><th>Preparação</th><th class="c2-num">De</th><th class="c2-num">Para</th></tr></thead><tbody>${p.linhas.map((l) => `<tr><td>${E(l.ficha)}</td><td>${E(l.preparacao)}</td><td class="c2-num">${numero(l.de, 5)} ${E(l.unidade)}</td><td class="c2-num">${numero(l.para, 3)} ${E(l.unidade)}</td></tr>`).join("")}</tbody></table>
      <h3 class="c2-h3">Custo das fichas afetadas (${p.fichas.length})</h3>
      <table class="c2-tabela"><tbody>${p.fichas.map((f) => `<tr><td>${E(f.nome)}</td><td class="c2-num">${custo(f.custo_antes)} → <strong>${custo(f.custo_depois)}</strong></td></tr>`).join("")}</tbody></table>
      <label class="c2-campo c2-campo-larga"><span>Justificativa (obrigatória)</span><input id="c2-qtd-just" maxlength="500" value="Planilha original: o rendimento está em kg/l e a quantidade usada também" /></label>
      <form method="dialog" class="c2-dialogo-rodape"><button class="c2-btn c2-btn-sec" value="nao">Cancelar</button><button class="c2-btn" value="sim">Aprovar e corrigir</button></form>`;
    (el("#c2") ?? document.body).appendChild(d);
    d.addEventListener("close", () => { const j = d.querySelector("#c2-qtd-just").value; d.remove(); ok(d.returnValue === "sim" ? j : null); });
    d.showModal();
  });
}

/** Trata os cliques desta tela. Devolve true quando era dela. */
export async function aoClicarQuantidades(ev, ctx) {
  if (ev.target.id === "c2-qtd-todas") { for (const c of document.querySelectorAll('#c2-qtd [name="lote"]')) c.checked = ev.target.checked; return true; }
  const b = ev.target.closest("[data-qtd]"); if (!b) return false;
  const acao = b.dataset.qtd;
  const li = b.closest("[data-linha]");
  const item = li && dados.itens.find((i) => i.linha_id === li.dataset.linha);
  const g = geracaoContexto();
  const feito = async (msg) => { if (contextoMudou(g)) return; toast(msg); await ctx.recarregar(); };
  if (acao === "corrigir") {
    const nova = numBR(li.querySelector('[name="nova"]').value); const just = li.querySelector('[name="just"]').value.trim();
    if (!(nova > 0)) { toast("Informe a quantidade certa."); return true; }
    if (!just) { toast("Explique de onde vem a quantidade."); return true; }
    if (!await confirmar(`Corrigir ${item.ficha}`, `${item.preparacao}: ${numero(item.quantidade, 5)} ${item.unidade} → ${numero(nova, 3)} ${item.unidade}. A ficha volta para revisão.`, "Corrigir")) return true;
    await api.cmv2CorrigirQuantidades([{ linha_id: item.linha_id, quantidade_atual: item.quantidade, quantidade_nova: nova }], just);
    await feito("Quantidade corrigida e custos recalculados.");
  } else if (acao === "confirmar" || acao === "adiar") {
    const just = li.querySelector('[name="just"]').value.trim();
    if (acao === "confirmar" && !just) { toast("Explique por que o valor está certo."); return true; }
    await api.cmv2DecidirQuantidade(item.linha_id, acao, just);
    await feito(acao === "confirmar" ? "Valor confirmado." : "Marcada para revisar depois (continua bloqueando a homologação).");
  } else if (acao === "lote") {
    const itens = [...document.querySelectorAll('#c2-qtd [name="lote"]:checked')].map((c) => dados.itens.find((i) => i.linha_id === c.value)).map((i) => ({ linha_id: i.linha_id, quantidade_atual: i.quantidade, quantidade_nova: i.sugestao }));
    if (!itens.length) { toast("Selecione ao menos uma quantidade."); return true; }
    const just = await dialogoPrevia(await api.cmv2PreviaQuantidades(itens));
    if (just == null) return true;
    if (!just.trim()) { toast("A justificativa é obrigatória."); return true; }
    const r = await api.cmv2CorrigirQuantidades(itens, just);
    await feito(`${r.corrigidos} quantidade(s) corrigida(s).`);
  } else if (acao === "desfazer") {
    if (!await confirmar("Desfazer a correção", "As quantidades voltam ao valor anterior, se nada mudou depois. O registro é mantido.", "Desfazer")) return true;
    const r = await api.cmv2DesfazerQuantidades(b.dataset.lote);
    await feito(`${r.revertidos} quantidade(s) restaurada(s).`);
  }
  return true;
}
