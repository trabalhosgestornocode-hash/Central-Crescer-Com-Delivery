// Produtos / CMV — gestão comercial do cardápio: disponibilidade (menu ⋮ e lote), histórico, importação de preços de
// balcão, buffet por kg e revisão comercial. Só apresentação: regras e gravação ficam no backend.
import { acoesRapidas } from "./produtosCmv3Painel.js";
import { el, escapeHtml, toast, fmtDataHora } from "./utils.js";
import { pode } from "./sessao.js";
import { registrarResetDeContexto, geracaoContexto, contextoMudou } from "./contextoEscopo.js";
import * as api from "./api.js";
import { moeda, numero, pct } from "./produtosCmv2Modelo.js";

const E = escapeHtml;
export const DISPONIBILIDADE = { ativo: "Ativo", pausado: "Pausado", inativo: "Inativo" };
const FILTROS = [["todos", "Todos"], ["ativo", "Ativos"], ["pausado", "Pausados"], ["inativo", "Inativos"]];

const estado = { filtro: "todos", selecionando: false, selecao: new Set(), visiveis: [], filtrados: [], imp: null };
registrarResetDeContexto(() => { Object.assign(estado, { filtro: "todos", selecionando: false, selecao: new Set(), visiveis: [], filtrados: [], imp: null }); fecharFlutuantes(); });

// ------------------------------------------------------------------ catálogo
/** Itens da lista de produtos finais: o diagnóstico não traz inativos; eles entram pelo catálogo. */
export function comInativos(pendProdutos, cat) {
  const base = pendProdutos.filter((p) => p.tipo !== "submontagem");
  const ja = new Set(base.map((p) => p.id));
  const extra = (cat?.todos ?? []).filter((i) => i.disponibilidade === "inativo" && i.vendavel && i.tipo !== "submontagem" && !ja.has(i.id))
    .map((i) => ({ id: i.id, nome: i.nome, tipo: i.tipo, vendavel: true, situacao: i.situacao, pendencias: [] }));
  return [...base, ...extra];
}

const dispDe = (mapa, id) => mapa?.get(id)?.disponibilidade ?? "ativo";
export const filtrarPorDisponibilidade = (itens, mapa) => (estado.filtro === "todos" ? itens : itens.filter((p) => dispDe(mapa, p.id) === estado.filtro));

export function htmlFiltroDisponibilidade(todos, mapa) {
  if (!mapa) return "";
  const n = { todos: todos.length, ativo: 0, pausado: 0, inativo: 0 };
  for (const p of todos) n[dispDe(mapa, p.id)]++;
  return `<div class="c2-disp-barra"><div class="c2-disp-filtros" role="group" aria-label="Disponibilidade no cardápio">${FILTROS.map(([k, r]) => `<button type="button" class="c2-disp-f c2-disp-f-${k}" data-disp-filtro="${k}" aria-pressed="${estado.filtro === k}">${r} <small>${n[k]}</small></button>`).join("")}</div>
    <span class="c2-disp-acoes">${pode("produtos.editar") ? `<button type="button" class="c2-link" data-com="selecionar">${estado.selecionando ? "Cancelar seleção" : "Selecionar vários"}</button><button type="button" class="c2-link" data-area-ir="importar">Importar preços</button>` : ""}<button type="button" class="c2-link" data-area-ir="revisao">Revisão comercial</button>${pode("configuracoes.gerenciar") ? `<button type="button" class="c2-link" data-acao="homologacao">Homologar fichas</button>` : ""}</span></div>`;
}

export function htmlLote(filtrados, visiveis) {
  estado.filtrados = filtrados.map((p) => p.id); estado.visiveis = visiveis.map((p) => p.id);
  if (!estado.selecionando) return "";
  const n = estado.selecao.size;
  return `<div class="c2-lote" role="region" aria-label="Alteração em lote"><strong aria-live="polite">${n} selecionado${n === 1 ? "" : "s"}</strong>
    <button type="button" class="c2-link" data-com="todos">Selecionar os ${filtrados.length} filtrados</button>
    <button type="button" class="c2-link" data-com="limpar">Limpar</button>
    <span class="c2-lote-acoes">${Object.entries(DISPONIBILIDADE).map(([k, r]) => `<button type="button" class="c2-btn c2-btn-sec c2-btn-p" data-com="lote" data-status="${k}" ${n ? "" : "disabled"}><span class="c2-disp-ponto c2-disp-${k}"></span>${k === "ativo" ? "Ativar" : k === "pausado" ? "Pausar" : "Inativar"}</button>`).join("")}${pode("configuracoes.gerenciar") ? `<button type="button" class="c2-btn c2-btn-p" data-com="lote-homologar" ${n ? "" : "disabled"}>Homologar</button>` : ""}</span></div>`;
}

/** Controles sobrepostos ao card/linha: indicação discreta, caixa de seleção e menu de três pontos. */
export function htmlControles(p, mapa) {
  const ci = mapa?.get(p.id);
  if (!ci || ci.tipo === "submontagem" || !ci.vendavel) return "";
  const d = ci.disponibilidade ?? "ativo";
  return `${estado.selecionando ? `<label class="c2-disp-check"><input type="checkbox" data-sel="${E(p.id)}" ${estado.selecao.has(p.id) ? "checked" : ""} /><span class="c2-sr">Selecionar ${E(p.nome)}</span></label>` : ""}
    <span class="c2-disp-selo c2-disp-selo-${d}"><span class="c2-disp-ponto c2-disp-${d}"></span><span class="${d === "ativo" ? "c2-sr" : ""}">${DISPONIBILIDADE[d]}</span></span>
    <button type="button" class="c2-menu-btn" data-com="menu" data-id="${E(p.id)}" data-nome="${E(p.nome)}" data-status="${d}" data-homolog="${E(ci.homologacao ?? "nao_aplicavel")}" data-homologavel="${ci.homologavel ? "1" : ""}" aria-haspopup="menu" aria-label="Ações de ${E(p.nome)}"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="3" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="8" cy="13" r="1.5"/></svg></button>`;
}

// ------------------------------------------------------------------ menu, confirmação e histórico
function fecharFlutuantes() { for (const x of document.querySelectorAll(".c2-menu, .c2-dialogo")) x.remove(); }

function abrirMenu(btn) {
  const aberto = document.querySelector(".c2-menu");
  const mesmo = aberto?.dataset.id === btn.dataset.id;
  fecharFlutuantes();
  if (mesmo) return;
  const m = document.createElement("div");
  m.className = "c2-menu"; m.dataset.id = btn.dataset.id; m.setAttribute("role", "menu");
  const editar = pode("produtos.editar");
  const homologa = pode("configuracoes.gerenciar");
  const h = btn.dataset.homolog;
  const item = (com, rot, extra = "") => `<button type="button" role="menuitem" data-com="${com}" data-id="${E(btn.dataset.id)}" data-nome="${E(btn.dataset.nome)}" ${extra}>${rot}</button>`;
  const rapidas = acoesRapidas();
  m.innerHTML = `${editar ? Object.entries(DISPONIBILIDADE).map(([k, r]) => item("status", `<span class="c2-disp-ponto c2-disp-${k}"></span>${r}${btn.dataset.status === k ? '<span class="c2-menu-atual" aria-label="situação atual">✓</span>' : ""}`, `data-status="${k}" ${btn.dataset.status === k ? "disabled" : ""}`)).join("") + "<hr />" : ""}
    ${rapidas.map(([aba, rot]) => `<button type="button" role="menuitem" data-acao="editar-produto" data-aba="${aba}" data-id="${E(btn.dataset.id)}">${rot}</button>`).join("")}
    ${item("ficha", "Visualizar ficha")}${editar && !rapidas.some(([a]) => a === "precos") ? item("preco", "Editar preço de balcão") : ""}
    ${homologa && h === "pendente" && btn.dataset.homologavel ? item("homologar", "Homologar ficha") : ""}${homologa && h === "homologada" ? item("reabrir", "Revisar homologação") : ""}
    ${item("historico", "Consultar histórico")}${item("imprimir", "Imprimir ficha")}`;
  (el("#c2") ?? document.body).appendChild(m);
  const r = btn.getBoundingClientRect();
  const alt = m.offsetHeight; const abaixo = r.bottom + 4 + alt <= window.innerHeight;
  m.style.top = `${Math.max(8, abaixo ? r.bottom + 4 : r.top - alt - 4)}px`;
  m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 8))}px`;
  m.querySelector("button:not([disabled])")?.focus();
}

function dialogo(html) {
  fecharFlutuantes();
  const d = document.createElement("dialog");
  d.className = "c2-dialogo"; d.innerHTML = html;
  (el("#c2") ?? document.body).appendChild(d);
  d.addEventListener("close", () => d.remove());
  d.showModal();
  return d;
}

export const confirmar = (titulo, texto, rotulo) => new Promise((ok) => {
  const d = dialogo(`<h2 class="c2-h2">${E(titulo)}</h2><p class="c2-dado-sec">${E(texto)}</p><form method="dialog" class="c2-dialogo-rodape"><button class="c2-btn c2-btn-sec" value="nao">Cancelar</button><button class="c2-btn" value="sim">${E(rotulo)}</button></form>`);
  d.addEventListener("close", () => ok(d.returnValue === "sim"));
});

const CONSEQUENCIA = {
  ativo: "Volta a ser comercializado normalmente.",
  pausado: "Fica temporariamente indisponível. Ficha, preços, custos e homologação são preservados.",
  inativo: "Sai do cardápio ativo e dos indicadores. Nada é excluído e você pode reativar quando quiser.",
};

async function mudarStatus(ids, status, rotulo, ctx) {
  const lote = ids.length > 1;
  if (lote || status === "inativo") {
    const ok = await confirmar(`${DISPONIBILIDADE[status]}: ${lote ? `${ids.length} produtos` : rotulo}`, CONSEQUENCIA[status], "Confirmar");
    if (!ok) return;
  }
  const g = geracaoContexto();
  const r = await api.cmv2Disponibilidade(ids, status);
  if (contextoMudou(g)) return;
  toast(r.alterados ? `${r.alterados} produto(s) agora ${DISPONIBILIDADE[status].toLowerCase()}(s).` : "Nada mudou.");
  estado.selecao.clear(); estado.selecionando = false;
  await ctx.recarregar();
}

async function historico(id, nome) {
  const resp = await api.obterHistoricoProduto(id);
  const alt = (resp?.data ?? resp)?.alteracoes ?? [];
  const valor = (m, v) => (m.campo === "disponibilidade" ? DISPONIBILIDADE[v] ?? v : m.campo === "preco" && v != null ? moeda(Number(v)) : v) ?? "—";
  dialogo(`<h2 class="c2-h2">Histórico — ${E(nome)}</h2>
    ${alt.length ? `<ol class="c2-hist">${alt.map((a) => `<li><small>${E(fmtDataHora(a.created_at))}${a.usuario_nome ? ` · ${E(a.usuario_nome)}` : ""}</small>${a.mudancas.map((m) => `<p><strong>${E(m.rotulo)}</strong>: ${E(String(valor(m, m.valor_anterior)))} → ${E(String(valor(m, m.valor_novo)))}</p>`).join("")}</li>`).join("")}</ol>` : `<p class="c2-dado-sec">Nenhuma alteração registrada.</p>`}
    <form method="dialog" class="c2-dialogo-rodape"><button class="c2-btn c2-btn-sec">Fechar</button></form>`);
}

// ------------------------------------------------------------------ importação de preços de balcão
const QUALIDADE = { exata: "Exata", vinculo: "Confirmada antes", sugestao: "Sugestão", ambigua: "Ambígua", sem_correspondencia: "Sem correspondência" };
const SITUACAO_IMP = { novo: "Preço novo", atualizar: "Atualiza o preço", sem_alteracao: "Sem alteração", revisar: "Revisar", ambigua: "Ambígua", nao_encontrado: "Não encontrado", buffet: "Buffet", sem_preco_utilizavel: "Sem preço utilizável" };

export async function telaImportar() {
  if (!pode("produtos.editar")) return `<p class="c2-aviso">Você não tem permissão para importar preços.</p>`;
  estado.imp ??= { empresas: null, arquivo: null, previa: null };
  estado.imp.empresas ??= (await api.cmv2PrecoEmpresas()).empresas.map((x) => ({ ...x, marcada: x.atual }));
  return htmlImportar();
}

function htmlImportar() {
  const i = estado.imp; const p = i.previa;
  return `<header class="c2-topo"><div><h1 class="c2-h1">Importar preços de balcão</h1>
    <p class="c2-dado-sec">Só a coluna de balcão é lida; preços de iFood são ignorados. Nada é gravado antes da sua confirmação.</p></div></header>
  <section class="c2-secao"><h2 class="c2-h2">1. Empresa e unidade</h2>
    <div class="c2-imp-empresas">${i.empresas.map((x) => `<label class="c2-opcao-inline"><input type="checkbox" data-imp-empresa="${E(x.id)}" ${x.marcada ? "checked" : ""} /> ${E(x.nome)}</label>`).join("")}</div>
    ${i.empresas.length > 1 ? `<p class="c2-nota">Lojas da mesma marca que precisam ficar iguais: marque todas e aplique de uma vez.</p>` : ""}</section>
  <section class="c2-secao"><h2 class="c2-h2">2. Planilha</h2>
    <div class="c2-filtros"><label class="c2-campo c2-campo-larga"><span>Arquivo .xlsx</span><input type="file" id="c2-imp-arquivo" accept=".xlsx" /></label>
    ${i.arquivo?.abas ? `<label class="c2-campo"><span>Aba</span><select id="c2-imp-aba"><option value="">Escolha…</option>${i.arquivo.abas.map((a) => `<option value="${E(a)}" ${i.arquivo.aba === a ? "selected" : ""}>${E(a)}</option>`).join("")}</select></label>` : ""}</div>
    ${i.arquivo ? `<p class="c2-dado-sec">${E(i.arquivo.nome)}</p>` : ""}
    ${p ? `<p class="c2-dado">Colunas identificadas: produto em <strong>${E(p.coluna_nome)}</strong>, preço em <strong>${E(p.coluna_preco)}</strong>. Canal: <strong>Balcão</strong>.</p>` : ""}</section>
  ${p ? `${p.empresas.map(htmlPrevia).join("")}
  <div class="c2-imp-rodape"><span class="c2-dado" aria-live="polite">${resumoSelecao(p)}</span><button type="button" class="c2-btn" data-com="imp-aplicar" ${totalSelecionado(p) ? "" : "disabled"}>Revisar e aplicar</button></div>` : ""}`;
}

const totalSelecionado = (p) => p.empresas.reduce((s, e) => s + e.itens.filter((x) => x.marcado).length + e.peso.filter((x) => x.marcado).length, 0);
const resumoSelecao = (p) => p.empresas.map((e) => `${e.nome}: ${e.itens.filter((x) => x.marcado).length} preço(s)${e.peso.length ? `, ${e.peso.filter((x) => x.marcado).length} faixa(s) de buffet` : ""}`).join(" · ");

function htmlPrevia(emp) {
  const r = emp.resumo;
  const nomes = new Map(emp.produtos.map((x) => [x.id, x]));
  const opcao = (x, sel) => `<option value="${E(x.id)}" ${x.id === sel ? "selected" : ""}>${E(x.nome)}${x.disponibilidade !== "ativo" ? ` (${DISPONIBILIDADE[x.disponibilidade]})` : ""}</option>`;
  const linha = (it) => {
    const sugeridos = it.candidatos.map((id) => nomes.get(id)).filter(Boolean);
    const escolha = it.permitido ? `<select data-imp-produto data-emp="${E(emp.id)}" data-linha="${it.linha}" aria-label="Produto do sistema para ${E(it.nome)}"><option value="">— não importar —</option>
      ${sugeridos.length ? `<optgroup label="Sugestões">${sugeridos.map((x) => opcao(x, it.produto_id)).join("")}</optgroup>` : ""}<optgroup label="Todo o catálogo">${emp.produtos.filter((x) => !it.candidatos.includes(x.id)).map((x) => opcao(x, it.produto_id)).join("")}</optgroup></select>`
      : `<span class="c2-dado-sec">${E(nomes.get(it.produto_id)?.nome ?? "—")}</span>`;
    return `<tr class="c2-imp-${it.situacao}"><td data-rotulo="Aplicar"><input type="checkbox" data-imp-marcar data-emp="${E(emp.id)}" data-linha="${it.linha}" ${it.marcado ? "checked" : ""} ${it.permitido && it.produto_id ? "" : "disabled"} aria-label="Aplicar ${E(it.nome)}" /></td>
      <th scope="row">${E(it.nome)}<small>${E(it.categoria)}${it.tipo !== "produto" ? ` · ${E({ variacao: "variação", complemento: "complemento", base_combo: "base de combo" }[it.tipo])}` : ""}</small></th>
      <td data-rotulo="Produto no sistema">${escolha}</td>
      <td data-rotulo="Atual" class="c2-num">${it.preco_atual != null ? moeda(it.preco_atual) : "—"}</td>
      <td data-rotulo="Novo (balcão)" class="c2-num">${it.preco != null ? moeda(it.preco) : "—"}</td>
      <td data-rotulo="Correspondência">${QUALIDADE[it.qualidade]}</td>
      <td data-rotulo="Situação">${SITUACAO_IMP[it.situacao]}${it.motivo ? `<small>${E(it.motivo)}</small>` : ""}</td></tr>`;
  };
  return `<section class="c2-secao"><h2 class="c2-h2">${E(emp.nome)}</h2>
    <p class="c2-dado">${r.linhas} linhas · ${r.com_preco_positivo} com preço · ${r.exatas} exatas · ${r.sugestoes} sugestões · ${r.ambiguas} ambíguas · ${r.sem_correspondencia} não encontradas · ${r.zero} zeradas · ${r.vazio} vazias · ${r.buffet} de buffet</p>
    <p class="c2-dado-sec">${r.sistema_fora_da_planilha} produto(s) do sistema não aparecem na planilha (nada é desativado por isso).${emp.duplicidades.length ? ` Nomes repetidos no catálogo: ${E(emp.duplicidades.map((d) => d.nome).join("; "))}.` : ""}</p>
    ${emp.peso.length ? `<h3 class="c2-h3">Buffet — preço por quilo</h3><ul class="c2-lista">${emp.peso.map((f) => `<li class="c2-linha c2-linha-estatica"><label class="c2-opcao-inline"><input type="checkbox" data-imp-peso="${E(f.codigo)}" data-emp="${E(emp.id)}" ${f.marcado ? "checked" : ""} ${f.preco_atual === f.preco_kg ? "disabled" : ""} /> ${E(f.rotulo)}</label><span class="c2-linha-info">atual ${f.preco_atual != null ? `${moeda(f.preco_atual)}/kg` : "—"} → novo <strong>${moeda(f.preco_kg)}/kg</strong></span></li>`).join("")}</ul>` : ""}
    <div class="c2-tabela-envolve"><table class="c2-tabela c2-tabela-imp"><thead><tr><th scope="col">Aplicar</th><th scope="col">Nome na planilha</th><th scope="col">Produto no sistema</th><th scope="col" class="c2-num">Atual</th><th scope="col" class="c2-num">Novo</th><th scope="col">Correspondência</th><th scope="col">Situação</th></tr></thead><tbody>${emp.itens.map(linha).join("")}</tbody></table></div></section>`;
}

/** Repete uma escolha nas outras empresas selecionadas quando há exatamente um produto com o mesmo nome. */
export function espelhar(empresas, origemId, linha, produtoId) {
  const origem = empresas.find((e) => e.id === origemId);
  const nome = origem?.produtos.find((p) => p.id === produtoId)?.nome ?? null;
  for (const e of empresas) {
    const it = e.itens.find((x) => x.linha === linha); if (!it) continue;
    let alvo = produtoId || null;
    if (e.id !== origemId && produtoId) {
      const iguais = e.produtos.filter((p) => p.nome === nome);
      const mesmos = origem.produtos.filter((p) => p.nome === nome);
      if (iguais.length === 1 && mesmos.length === 1) alvo = iguais[0].id; else continue; // nome repetido: escolha manual em cada loja
    }
    it.produto_id = alvo;
    const p = e.produtos.find((x) => x.id === alvo);
    it.preco_atual = p?.preco_balcao ?? null;
    it.situacao = !alvo ? "revisar" : it.preco_atual === it.preco ? "sem_alteracao" : it.preco_atual == null ? "novo" : "atualizar";
    it.motivo = alvo ? null : "Não será importada.";
    it.marcado = !!alvo && it.preco_atual !== it.preco;
  }
}

function repintarImportacao() {
  const c = el("#c2-conteudo"); if (!c || !estado.imp) return;
  const y = window.scrollY; c.innerHTML = htmlImportar(); window.scrollTo(0, y);
}

const base64De = (arquivo) => new Promise((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => erro(new Error("Não foi possível ler o arquivo.")); r.readAsDataURL(arquivo); });

async function gerarPrevia() {
  const i = estado.imp;
  const empresas = i.empresas.filter((x) => x.marcada).map((x) => x.id);
  i.previa = null;
  if (!i.arquivo?.aba) { repintarImportacao(); return; }
  if (!empresas.length) { toast("Marque ao menos uma empresa."); repintarImportacao(); return; }
  const g = geracaoContexto();
  const r = await api.cmv2PrecoPrevia({ arquivo_base64: i.arquivo.base64, aba: i.arquivo.aba, empresas });
  if (contextoMudou(g)) return;
  i.previa = r; repintarImportacao();
}

async function aplicarImportacao(ctx) {
  const i = estado.imp; const p = i.previa;
  const corpo = { arquivo_base64: i.arquivo.base64, nome_arquivo: i.arquivo.nome, aba: i.arquivo.aba, empresas: p.empresas.map((e) => ({
    id: e.id,
    itens: e.itens.filter((x) => x.marcado && x.produto_id).map((x) => ({ linha: x.linha, produto_id: x.produto_id, preco_esperado: x.preco_atual })),
    peso: e.peso.filter((x) => x.marcado).map((x) => ({ codigo: x.codigo, preco_esperado: x.preco_atual })),
  })) };
  if (!await confirmar("Aplicar preços de balcão", `${resumoSelecao(p)}. Fichas e composições não mudam; o histórico é registrado.`, "Aplicar")) return;
  const g = geracaoContexto();
  const r = await api.cmv2PrecoAplicar(corpo);
  if (contextoMudou(g)) return;
  i.previa = null;
  toast(r.repetida ? "Esta importação já tinha sido aplicada; nada foi duplicado." : `${r.precos} preço(s) e ${r.faixas_peso} faixa(s) de buffet gravados em ${r.empresas} empresa(s).`);
  await ctx.recarregar({ manterArea: true });
  await gerarPrevia(); // resultado: a nova prévia mostra o que ficou igual à planilha
}

// ------------------------------------------------------------------ buffet por kg
export async function htmlBuffet() {
  if (!pode("cmv.ver")) return "";
  const b = await api.cmv2Buffet().catch(() => null);
  if (!b?.faixas?.length) return "";
  estado.buffet = b;
  return `<section class="c2-secao" id="c2-buffet"><h2 class="c2-h2">Buffet por quilo</h2>
    <p class="c2-dado-sec">Custo de cada preparação por kg contra a tabela escolhida. Não é o CMV do buffet: a composição média dos pratos não é conhecida.</p>
    <ul class="c2-buffet-faixas">${b.faixas.map((f) => `<li><small>${E(f.rotulo)}</small><strong>${moeda(f.preco_kg)}/kg</strong></li>`).join("")}</ul>
    <div class="c2-filtros"><label class="c2-campo"><span>Tabela</span><select id="c2-bf-faixa">${b.faixas.map((f) => `<option value="${E(f.codigo)}">${E(f.rotulo)}</option>`).join("")}</select></label>
      <label class="c2-campo"><span>Peso servido (g)</span><input id="c2-bf-g" inputmode="decimal" value="500" /></label></div>
    <div id="c2-bf-res">${tabelaBuffet(b, b.faixas[0], 500)}</div></section>`;
}

function tabelaBuffet(b, faixa, gramas) {
  if (!b.itens.length) return `<p class="c2-aviso">Indisponível: nenhuma ficha tem custo confiável com rendimento em peso.</p>`;
  const g = gramas > 0 ? gramas : null;
  return `<div class="c2-tabela-envolve"><table class="c2-tabela"><thead><tr><th scope="col">Preparação</th><th scope="col" class="c2-num">Custo/kg</th><th scope="col" class="c2-num">Custo/g</th><th scope="col" class="c2-num">CMV</th><th scope="col" class="c2-num">Margem bruta/kg</th>${g ? `<th scope="col" class="c2-num">Custo de ${numero(g)} g</th><th scope="col" class="c2-num">Venda de ${numero(g)} g</th>` : ""}</tr></thead>
    <tbody>${b.itens.map((i) => `<tr><th scope="row">${E(i.nome)}</th><td class="c2-num">${moeda(i.custo_kg)}</td><td class="c2-num">${numero(i.custo_kg / 1000, 4)}</td><td class="c2-num">${pct((i.custo_kg / faixa.preco_kg) * 100, 1)}</td><td class="c2-num">${moeda(faixa.preco_kg - i.custo_kg)}</td>${g ? `<td class="c2-num">${moeda((i.custo_kg * g) / 1000)}</td><td class="c2-num">${moeda((faixa.preco_kg * g) / 1000)}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
}

// ------------------------------------------------------------------ revisão comercial
export async function telaRevisao() {
  const r = await api.cmv2Revisao(); const c = r.contagens;
  const cel = (rot, v) => `<div><dt>${rot}</dt><dd>${v}</dd></div>`;
  const lista = (titulo, itens) => (itens.length ? `<h2 class="c2-h2">${titulo} (${itens.length})</h2><ul class="c2-lista">${itens.slice(0, 200).map((p) => `<li class="c2-linha c2-linha-estatica"><span class="c2-linha-nome">${E(p.nome)}</span><button type="button" class="c2-link" data-acao="abrir-ficha" data-id="${E(p.id)}">Ver ficha</button></li>`).join("")}</ul>` : "");
  return `<header class="c2-topo"><div><h1 class="c2-h1">Revisão comercial do cardápio</h1>
    <p class="c2-dado-sec">Confere o que está à venda e o que tem preço de balcão. Não homologa fichas nem desativa produtos.</p></div>
    ${pode("produtos.editar") ? `<button type="button" class="c2-btn c2-btn-sec" data-area-ir="importar">Comparar com a planilha</button>` : ""}</header>
  <dl class="c2-kpis">${cel("Ativos", c.ativos)}${cel("Pausados", c.pausados)}${cel("Inativos", c.inativos)}${cel("Ativos com preço", c.ativos_com_preco)}${cel("Ativos sem preço", c.ativos_sem_preco)}${cel("Fichas homologadas", c.homologados)}${cel("Nomes repetidos", c.duplicidades)}</dl>
  ${r.ultima_validacao ? `<p class="c2-dado">Última validação: ${E(fmtDataHora(r.ultima_validacao.created_at))} por ${E(r.ultima_validacao.validado_por ?? "—")}.</p>` : `<p class="c2-dado-sec">A composição do cardápio ainda não foi validada.</p>`}
  ${pode("produtos.editar") ? `<p><button type="button" class="c2-btn" data-com="validar">Validar composição do cardápio</button></p>` : ""}
  ${lista("Ativos sem preço de balcão", r.ativos_sem_preco)}${lista("Nomes repetidos", r.duplicados)}`;
}

// ------------------------------------------------------------------ versões homologadas (aba "Versões e histórico")
const rotuloVersao = (n) => (n === "atual" ? "Ficha atual" : `Versão ${n}`);
const qtd = (v, u) => (v == null ? "—" : `${numero(v, 3)} ${u ?? ""}`.trim());
const valorOu = (v, fmt, vazio = "—") => (v == null ? vazio : fmt(v));
const sinal = (v, fmt) => (v == null ? "—" : `${v > 0 ? "+" : ""}${fmt(v)}`);

function htmlRetrato(r) {
  const p = r.preparo;
  return `<table class="c2-tabela c2-tabela-comp"><thead><tr><th scope="col">Componente</th><th scope="col">Quantidade</th><th scope="col">Bruto → líquido</th><th scope="col" class="c2-num">Custo no lote</th></tr></thead>
    <tbody>${r.componentes.map((c) => `<tr><td>${E(c.nome)}${c.tipo === "preparacao" ? ` <span class="c2-tag c2-tag-prep">preparação${(r.preparacoes_versoes ?? []).find((x) => x.produto_id === c.ref_id)?.numero ? ` v${r.preparacoes_versoes.find((x) => x.produto_id === c.ref_id).numero}` : ""}</span>` : ""}${c.embalagem ? ' <span class="c2-tag">embalagem</span>' : ""}</td>
      <td data-rotulo="Quantidade">${E(qtd(c.quantidade, c.unidade))}</td><td data-rotulo="Bruto → líquido">${c.peso_bruto ? `${numero(c.peso_bruto)} → ${numero(c.peso_liquido)} g` : "—"}</td><td data-rotulo="Custo no lote" class="c2-num">${valorOu(c.custo, moeda)}</td></tr>`).join("")}</tbody></table>
    <p class="c2-dado">Rendimento: ${E(qtd(r.rendimento, r.unidade_rendimento))} · Custo por unidade: ${valorOu(r.custos?.unitario, moeda)}${r.mao_de_obra?.length ? ` · Mão de obra: ${E(r.mao_de_obra.map((m) => `${m.funcao} ${numero(m.minutos)} min`).join(", "))}` : ""}</p>
    ${p ? `<h3 class="c2-h3">Modo de preparo</h3><ol>${(p.etapas ?? []).map((e) => `<li>${E(e.texto)}</li>`).join("")}</ol>` : `<p class="c2-nota">Sem modo de preparo nesta versão: aprovação da composição, não da operação.</p>`}`;
}

function htmlDiferencas(d) {
  if (d.sem_mudanca_tecnica) return `<p class="c2-ok-msg">Mesma receita, rendimento, mão de obra e preparo.</p>`;
  const item = (c) => (c.mudanca === "alterado" ? `<strong>${E(c.nome)}</strong>: ${E(qtd(c.de, c.unidade))} → ${E(qtd(c.para, c.unidade))}${c.de === c.para ? ` (mudou ${E(c.campos.join(", ").replaceAll("_", " "))})` : ""}` : `<strong>${E(c.nome)}</strong>: ${c.mudanca} (${E(qtd(c.de ?? c.para, c.unidade))})`);
  return `<ul class="c2-hist">${d.componentes.map((c) => `<li>${item(c)}</li>`).join("")}
    ${d.rendimento ? `<li><strong>Rendimento</strong>: ${E(qtd(d.rendimento.de, d.rendimento.unidade_de))} → ${E(qtd(d.rendimento.para, d.rendimento.unidade_para))}</li>` : ""}
    ${d.preparo ? `<li><strong>Modo de preparo</strong>: ${!d.preparo.tinha ? "preenchido depois" : !d.preparo.tem ? "removido" : "alterado"}<br><small>${E(d.preparo.antes.join(" → ") || "sem etapas")} ⟶ ${E(d.preparo.depois.join(" → ") || "sem etapas")}</small></li>` : ""}
    ${d.mao_de_obra ? `<li><strong>Mão de obra</strong> alterada</li>` : ""}</ul>`;
}

function htmlFinanceiro(f) {
  const cel = (r, v) => `<div><dt>${r}</dt><dd>${v}</dd></div>`;
  return `<dl class="c2-vers-fin">${cel("Custo na homologação", valorOu(f.custo_homologado, moeda))}${cel("Custo atual", valorOu(f.custo_atual, moeda, "Desconhecido"))}
    ${cel("Variação", sinal(f.variacao, moeda))}${cel("Variação %", sinal(f.variacao_pct, (v) => pct(v, 1)))}${cel("CMV atual", valorOu(f.cmv_pct, (v) => pct(v, 1)))}${cel("Margem bruta atual", valorOu(f.margem_bruta, moeda))}</dl>
    ${f.pendencia_financeira ? `<p class="c2-aviso">Pendência financeira: há item sem custo. A rentabilidade não é calculada.</p>` : f.preco_balcao == null ? `<p class="c2-nota">Sem preço de balcão: CMV e margem indisponíveis.</p>` : ""}`;
}

/** Preenche o espaço de versões da ficha (só para quem vê custos). */
export async function carregarVersoes(id) {
  const alvo = el("#c2-versoes"); if (!alvo) return;
  const g = geracaoContexto();
  let r;
  try { r = await api.cmv2Versoes(id); } catch (e) { alvo.innerHTML = `<p class="c2-aviso">${E(e.message ?? "Não foi possível carregar as versões.")}</p>`; return; }
  if (contextoMudou(g) || el("#c2-versoes") !== alvo) return;
  if (!r?.atual || !Array.isArray(r.versoes)) { alvo.innerHTML = ""; return; } // resposta fora do formato não derruba o histórico
  estado.versoes = { id, ...r };
  const a = r.atual; const vs = r.versoes;
  const opcoes = (sel) => ["atual", ...vs.map((v) => v.numero)].map((n) => `<option value="${n}" ${String(n) === String(sel) ? "selected" : ""}>${rotuloVersao(n)}</option>`).join("");
  alvo.innerHTML = `<section class="c2-secao"><h2 class="c2-h2">Versões homologadas</h2>
    <p class="c2-dado-sec">Cada homologação guarda a ficha inteira como foi aprovada. Editar a ficha não altera versões anteriores.</p>
    <article class="c2-vers c2-vers-atual"><div class="c2-vers-topo"><strong>Versão atual</strong><span class="c2-tag ${a.homologacao === "homologada" ? "c2-tag-ok" : ""}">${a.homologacao === "homologada" ? "homologada" : "em revisão"}</span>${a.sem_preparo ? '<span class="c2-tag">sem modo de preparo</span>' : ""}<button type="button" class="c2-link" data-com="ver-versao" data-numero="atual">Ver ficha</button></div>
      <p class="c2-dado">Custo atual: <strong>${valorOu(a.custos.unitario, moeda, "desconhecido")}</strong></p></article>
    ${vs.length ? vs.map((v, i) => `<article class="c2-vers"><div class="c2-vers-topo"><strong>Versão ${v.numero}</strong>${i === 0 ? '<span class="c2-tag">última homologada</span>' : ""}${v.sem_preparo ? '<span class="c2-tag">sem modo de preparo</span>' : ""}<button type="button" class="c2-link" data-com="ver-versao" data-numero="${v.numero}">Ver ficha</button>${pode("produtos.editar") && !v.diferencas.sem_mudanca_tecnica ? `<button type="button" class="c2-link" data-com="restaurar" data-numero="${v.numero}">Recuperar como nova revisão</button>` : ""}</div>
      <p class="c2-dado-sec">${E(fmtDataHora(v.homologado_em))}${v.homologado_por ? ` · ${E(v.homologado_por)}` : ""}${v.observacao ? ` · ${E(v.observacao)}` : ""}</p>${htmlFinanceiro(v.financeiro)}</article>`).join("") : `<p class="c2-dado-sec">Esta ficha ainda não foi homologada.</p>`}
    ${vs.length ? `<h3 class="c2-h3">Comparar</h3><div class="c2-filtros"><label class="c2-campo"><span>De</span><select id="c2-cmp-de">${opcoes(vs[0].numero)}</select></label><label class="c2-campo"><span>Para</span><select id="c2-cmp-para">${opcoes("atual")}</select></label><button type="button" class="c2-btn c2-btn-sec" data-com="comparar">Comparar</button></div><div id="c2-cmp-res">${htmlDiferencas(vs[0].diferencas)}</div>` : ""}</section>`;
}

// ------------------------------------------------------------------ eventos (delegados pela tela)
/** Trata cliques desta área. Devolve true quando o clique era dela. */
export async function aoClicarComercial(ev, ctx) {
  const f = ev.target.closest("[data-disp-filtro]");
  if (f) { estado.filtro = f.dataset.dispFiltro; estado.selecao.clear(); ctx.repintar(); return true; }
  const b = ev.target.closest("[data-com]");
  // Clique fora fecha só o MENU: o diálogo se fecha sozinho pelo próprio formulário (removê-lo aqui cancelaria a resposta).
  if (!b) { if (!ev.target.closest(".c2-menu, .c2-dialogo")) fecharFlutuantes(); return false; }
  const { com, id, nome, status } = b.dataset;
  if (com === "menu") { abrirMenu(b); return true; }
  if (!["imp-aplicar", "lote", "lote-homologar"].includes(com)) fecharFlutuantes();
  switch (com) {
    case "status": await mudarStatus([id], status, nome, ctx); break;
    case "ficha": ctx.abrirFicha(id); break;
    case "preco": await ctx.abrirFicha(id); { const d = el(".c2-preco-det"); if (d) { d.open = true; d.querySelector('[name="preco"]')?.focus(); d.scrollIntoView({ block: "center" }); } } break;
    case "historico": await historico(id, nome); break;
    case "imprimir": await ctx.imprimir(id); break;
    case "homologar": case "reabrir": {
      const reabrir = com === "reabrir";
      const ok = await confirmar(reabrir ? `Revisar homologação: ${nome}` : `Homologar: ${nome}`,
        reabrir ? "A ficha volta para revisão (assim como os produtos que a usam, quando a receita mudar). O histórico é mantido." : "O custo passa a ser o oficial desta ficha. Ela continua editável: mudar a receita devolve para revisão.",
        reabrir ? "Reabrir para revisão" : "Homologar");
      if (!ok) break;
      const g = geracaoContexto();
      await api.definirHomologacaoFicha(id, reabrir ? "reabrir" : "homologar");
      if (contextoMudou(g)) break;
      toast(reabrir ? "Ficha devolvida para revisão." : "Ficha homologada.");
      await ctx.recarregar();
      break;
    }
    case "lote-homologar": {
      const ids = [...estado.selecao];
      if (!ids.length || !await confirmar(`Homologar ${ids.length} ficha(s) selecionada(s)`, "Ao confirmar, você declara que conferiu as receitas selecionadas. Só entram as sem pendência técnica; as demais voltam com o motivo.", "Homologar")) break;
      const g = geracaoContexto();
      const r = await api.cmv2HomologarLote(ids);
      if (contextoMudou(g)) break;
      toast(`${r.homologadas.length} homologada(s); ${r.recusadas.length} recusada(s).`);
      estado.selecao.clear(); estado.selecionando = false; await ctx.recarregar();
      break;
    }
    case "selecionar": estado.selecionando = !estado.selecionando; estado.selecao.clear(); ctx.repintar(); break;
    case "todos": estado.selecao = new Set(estado.filtrados); ctx.repintar(); break;
    case "limpar": estado.selecao.clear(); ctx.repintar(); break;
    case "lote": if (estado.selecao.size) await mudarStatus([...estado.selecao], status, "", ctx); break;
    case "imp-aplicar": await aplicarImportacao(ctx); break;
    case "ver-versao": {
      const n = b.dataset.numero; const v = estado.versoes;
      const r = n === "atual" ? v.atual : v.versoes.find((x) => String(x.numero) === n)?.retrato;
      if (r) dialogo(`<h2 class="c2-h2">${rotuloVersao(n)} — ${E(r.produto.nome)}</h2>${htmlRetrato(r)}<form method="dialog" class="c2-dialogo-rodape"><button class="c2-btn c2-btn-sec">Fechar</button></form>`);
      break;
    }
    case "comparar": {
      const d = await api.cmv2CompararVersoes(estado.versoes.id, el("#c2-cmp-de").value, el("#c2-cmp-para").value);
      el("#c2-cmp-res").innerHTML = `${htmlDiferencas(d)}<p class="c2-dado-sec">Custo: ${valorOu(d.custo.custo_homologado, moeda, "desconhecido")} → ${valorOu(d.custo.custo_atual, moeda, "desconhecido")} (${sinal(d.custo.variacao, moeda)})</p>`;
      break;
    }
    case "restaurar": {
      const n = b.dataset.numero; const alvo = estado.versoes.id;
      if (!await confirmar(`Recuperar a versão ${n}`, "A receita, o rendimento, a mão de obra e o preparo daquela versão voltam como uma NOVA revisão. As versões gravadas não mudam. Custos e preços continuam os atuais.", "Recuperar")) break;
      const g = geracaoContexto();
      await api.cmv2RestaurarVersao(alvo, n);
      if (contextoMudou(g)) break;
      toast("Receita recuperada. A ficha está em revisão.");
      await ctx.recarregar({ manterArea: true }); await ctx.abrirFicha(alvo, "historico");
      break;
    }
    case "validar": await api.cmv2ValidarCardapio(); toast("Composição do cardápio validada."); ctx.repintar(); break;
    default: break;
  }
  return true;
}

export async function aoMudarComercial(ev, ctx) {
  const t = ev.target;
  if (t.dataset.sel) { t.checked ? estado.selecao.add(t.dataset.sel) : estado.selecao.delete(t.dataset.sel); ctx.repintar(); return true; }
  if (t.id === "c2-bf-faixa" || t.id === "c2-bf-g") {
    const b = estado.buffet; const faixa = b?.faixas.find((x) => x.codigo === el("#c2-bf-faixa").value);
    if (faixa) el("#c2-bf-res").innerHTML = tabelaBuffet(b, faixa, Number(String(el("#c2-bf-g").value).replace(",", ".")));
    return true;
  }
  const i = estado.imp; if (!i) return false;
  if (t.dataset.impEmpresa) { i.empresas.find((x) => x.id === t.dataset.impEmpresa).marcada = t.checked; await gerarPrevia(); return true; }
  if (t.id === "c2-imp-arquivo") {
    const a = t.files?.[0]; if (!a) return true;
    if (a.size > 3 * 1024 * 1024) { toast("Planilha grande demais (máximo 3 MB)."); return true; }
    const base64 = await base64De(a);
    const r = await api.cmv2PrecoPrevia({ arquivo_base64: base64 });
    i.arquivo = { nome: a.name, base64, abas: r.abas, aba: null }; i.previa = null; repintarImportacao(); return true;
  }
  if (t.id === "c2-imp-aba") { i.arquivo.aba = t.value || null; await gerarPrevia(); return true; }
  if (t.dataset.impProduto !== undefined) { espelhar(i.previa.empresas, t.dataset.emp, Number(t.dataset.linha), t.value); repintarImportacao(); return true; }
  if (t.dataset.impMarcar !== undefined) {
    const linha = Number(t.dataset.linha);
    for (const e of i.previa.empresas) { const it = e.itens.find((x) => x.linha === linha); if (it?.produto_id && it.permitido) it.marcado = t.checked; }
    repintarImportacao(); return true;
  }
  if (t.dataset.impPeso) {
    for (const e of i.previa.empresas) { const fx = e.peso.find((x) => x.codigo === t.dataset.impPeso); if (fx && fx.preco_atual !== fx.preco_kg) fx.marcado = t.checked; }
    repintarImportacao(); return true;
  }
  return false;
}

document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") document.querySelector(".c2-menu")?.remove(); });
window.addEventListener("scroll", () => document.querySelector(".c2-menu")?.remove(), { passive: true });
