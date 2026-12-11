// Ficha técnica OPERACIONAL (Produtos / CMV 2.1): seções Modo de preparo, Rendimento e produção, Apresentação; visão de
// PRODUÇÃO (sem custos; impressão e tablet); calculadora de escalonamento (simulação). Sem cálculo de custo aqui.
import { el, escapeHtml, toast } from "./utils.js";
import { pode } from "./sessao.js";
import * as api from "./api.js";
import { registrarResetDeContexto, doContexto, ehRespostaDeOutroContexto } from "./contextoEscopo.js";

// Leituras presas ao contexto: resposta de outra empresa/unidade nunca vira o estado da ficha aberta.
const cmv2Operacional = doContexto(api.cmv2Operacional), cmv2Producao = doContexto(api.cmv2Producao), cmv2Escalar = doContexto(api.cmv2Escalar);
const { cmv2SalvarOperacional, cmv2EnviarFoto } = api;

const E = escapeHtml;
const DIF = { facil: "Fácil", media: "Média", dificil: "Difícil" };
const num = (v, c = 3) => (v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: c }));
const minTxt = (m) => (m == null ? "—" : m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);
const numBR = (s) => { const t = String(s ?? "").trim(); if (!t) return null; const n = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : NaN; };

/** Estado da ficha aberta (um por vez). */
let F = null;
registrarResetDeContexto(() => { F = null; });

export async function carregarOperacional(produtoId) {
  const d = await cmv2Operacional(produtoId);
  const op = d.operacional ?? {};
  F = { produtoId, d, rascunho: structuredClone({
    etapas: op.etapas ?? [], tempo_preparo_ativo_min: op.tempo_preparo_ativo_min ?? null, tempo_descanso_min: op.tempo_descanso_min ?? null,
    tempo_coccao_min: op.tempo_coccao_min ?? null, dificuldade: op.dificuldade ?? null, equipamentos: op.equipamentos ?? [], parametros: op.parametros ?? [],
    armazenamento: op.armazenamento ?? "", validade_texto: op.validade_texto ?? "", alergenos: op.alergenos ?? [], padrao_montagem: op.padrao_montagem ?? "",
    observacoes: op.observacoes ?? "",
  }), sujo: false, confirmar: { validade: false, alergenos: false } };
  return d;
}

/** Descarta o rascunho aberto (o painel do produto usa o mesmo editor). */
export function descartar() { F = null; }

/** Faixa de completudes (financeira x operacional), sempre separadas. */
/** Dados da parte operacional já carregados (completudes e foto oficial) para o cabeçalho da ficha. */
export const dadosOperacionais = () => F?.d ?? null;

export function faixaCompletudes() {
  const { completude_financeira: fin, completude_operacional: op } = F.d;
  // Sem cmv.ver (cozinha) a API nem envia a completude financeira: só a operacional aparece.
  const custo = fin?.custos_visiveis === false ? "" : `<div class="c2-compl-item ${fin?.custo_confiavel ? "ok" : "pend"}"><span class="c2-compl-r">Custo</span><strong>${fin?.custo_confiavel ? "Completo e confiável" : "Com pendências"}</strong></div>`;
  return `<div class="c2-compl" role="group" aria-label="Completude da ficha">
    ${custo}
    <div class="c2-compl-item ${op.completa ? "ok" : "pend"}"><span class="c2-compl-r">Operação</span><strong>${op.ok} de ${op.total} itens</strong>
      <span class="c2-compl-barra"><span style="width:${op.pct ?? 0}%"></span></span></div>
  </div>`;
}

// Edita a parte OPERACIONAL: quem edita produtos ou quem recebeu a concessão explícita da cozinha (kitchen_editor).
export const podeEditarOp = () => pode("produtos.editar") || pode("ficha_operacional.editar");

// ------------------------------------------------------------------ seções
export function secaoPreparo() {
  const r = F.rascunho; const ed = podeEditarOp();
  const fotos = F.d.fotos?.etapas ?? {};
  return `<section class="c2-op" aria-labelledby="op-preparo"><h2 id="op-preparo" class="c2-h2">Modo de preparo</h2>
    <p class="c2-dado-sec">${r.etapas.length ? `${r.etapas.length} etapa(s) na ordem em que a equipe executa.` : "Nenhuma etapa ainda. Escreva como a equipe faz hoje, um passo por vez, com quantidades e o ponto certo."}</p>
    <ol class="c2-etapas-op">${r.etapas.map((e, i) => `<li class="c2-etapa-op" data-i="${i}">
      <div class="c2-etapa-op-n" aria-hidden="true">${i + 1}</div>
      <div class="c2-etapa-op-corpo">
        ${ed ? `<label class="c2-sr" for="op-et-${i}">Etapa ${i + 1}</label><textarea id="op-et-${i}" class="c2-op-texto" data-campo-etapa="texto" data-i="${i}" rows="2">${E(e.texto)}</textarea>` : `<p>${E(e.texto)}</p>`}
        <div class="c2-etapa-op-meta">
          ${ed ? `<label class="c2-op-mini"><span>Tempo</span><input inputmode="numeric" data-campo-etapa="tempo_min" data-i="${i}" value="${e.tempo_min ?? ""}" placeholder="min" aria-label="Tempo da etapa ${i + 1} em minutos" /></label>` : e.tempo_min != null ? `<span class="c2-tag">${minTxt(e.tempo_min)}</span>` : ""}
          ${fotos[e.id] ? `<img class="c2-etapa-foto" src="${E(fotos[e.id])}" alt="Foto da etapa ${i + 1}" loading="lazy" />` : ""}
          ${ed && e.id && !F.sujo ? `<label class="c2-btn c2-btn-sec c2-btn-p c2-foto-btn">${fotos[e.id] ? "Trocar foto" : "Adicionar foto"}<input type="file" accept="image/jpeg,image/png,image/webp" data-foto-etapa="${E(e.id)}" hidden /></label>` : ed && !e.id ? `<span class="c2-dado-sec">Salve para adicionar foto</span>` : ""}
        </div>
      </div>
      ${ed ? `<div class="c2-etapa-op-acoes"><button type="button" class="c2-icone" data-op="subir" data-i="${i}" aria-label="Mover etapa ${i + 1} para cima" ${i === 0 ? "disabled" : ""}>↑</button><button type="button" class="c2-icone" data-op="descer" data-i="${i}" aria-label="Mover etapa ${i + 1} para baixo" ${i === r.etapas.length - 1 ? "disabled" : ""}>↓</button><button type="button" class="c2-icone c2-icone-bad" data-op="remover" data-i="${i}" aria-label="Remover etapa ${i + 1}">×</button></div>` : ""}
    </li>`).join("")}</ol>
    ${ed ? `<button type="button" class="c2-adicionar" data-op="adicionar-etapa">Adicionar etapa</button>` : ""}
  </section>`;
}

export function secaoProducao(rendimentoTxt) {
  const r = F.rascunho; const ed = podeEditarOp();
  const tempo = (k, rot, dica) => ed
    ? `<label class="c2-campo"><span>${rot}</span><input inputmode="numeric" data-campo="${k}" value="${r[k] ?? ""}" placeholder="min" /><small>${dica}</small></label>`
    : `<div class="c2-campo"><span>${rot}</span><strong>${minTxt(r[k])}</strong></div>`;
  return `<section class="c2-op" aria-labelledby="op-prod"><h2 id="op-prod" class="c2-h2">Rendimento e produção</h2>
    <p class="c2-dado">${rendimentoTxt}</p>
    <div class="c2-op-grade">
      ${tempo("tempo_preparo_ativo_min", "Preparo ativo", "Mãos na massa, sem espera.")}
      ${tempo("tempo_descanso_min", "Descanso", "Fermentação, geladeira, resfriar.")}
      ${tempo("tempo_coccao_min", "Cocção", "Forno, fogão, fritura.")}
      ${ed ? `<label class="c2-campo"><span>Dificuldade</span><select data-campo="dificuldade"><option value="">Não informada</option>${Object.entries(DIF).map(([k, v]) => `<option value="${k}" ${r.dificuldade === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>` : `<div class="c2-campo"><span>Dificuldade</span><strong>${DIF[r.dificuldade] ?? "—"}</strong></div>`}
    </div>
    <h3 class="c2-h3">Equipamentos e utensílios</h3>
    ${ed ? `<label class="c2-campo c2-campo-larga"><span class="c2-sr">Equipamentos, separados por vírgula</span><input data-campo-lista="equipamentos" value="${E(r.equipamentos.join(", "))}" placeholder="Forno combinado, batedeira planetária, aro 20 cm" /></label>` : `<p>${r.equipamentos.length ? E(r.equipamentos.join(" · ")) : "—"}</p>`}
    <h3 class="c2-h3">Parâmetros de produção</h3>
    <p class="c2-dado-sec">Temperaturas e pontos usados pela loja. Informe só o que a equipe mede e confere.</p>
    <ul class="c2-params">${r.parametros.map((p, i) => `<li>${ed ? `<input data-param="nome" data-i="${i}" value="${E(p.nome ?? "")}" placeholder="Forno" aria-label="Parâmetro" /><input data-param="valor" data-i="${i}" value="${E(p.valor ?? "")}" placeholder="180" aria-label="Valor" /><input data-param="unidade" data-i="${i}" value="${E(p.unidade ?? "")}" placeholder="°C" aria-label="Unidade" /><button type="button" class="c2-icone c2-icone-bad" data-op="remover-param" data-i="${i}" aria-label="Remover parâmetro">×</button>` : `<strong>${E(p.nome)}</strong> ${E(p.valor)} ${E(p.unidade ?? "")}`}</li>`).join("")}</ul>
    ${ed ? `<button type="button" class="c2-adicionar" data-op="adicionar-param">Adicionar parâmetro</button>` : ""}
    <h3 class="c2-h3">Calcular para outro lote</h3>
    <form class="c2-linha-form" id="op-escalar"><label class="c2-campo"><span>Calcular por</span><select name="tipo"><option value="fator">Multiplicar a receita</option><option value="porcoes">Quantidade de porções</option><option value="peso">Peso ou volume final</option></select></label>
      <label class="c2-campo"><span>Valor</span><input name="valor" inputmode="decimal" required placeholder="2" /></label>
      <label class="c2-campo"><span>Unidade (peso)</span><select name="unidade"><option value="">—</option><option>g</option><option>kg</option><option>ml</option><option>l</option></select></label>
      <button class="c2-btn c2-btn-sec">Calcular</button></form>
    <div id="op-escalar-res" aria-live="polite"></div>
  </section>`;
}

export function secaoApresentacao() {
  const r = F.rascunho; const ed = podeEditarOp(); const op = F.d.operacional ?? {};
  const verif = (por, em) => (por ? `<span class="c2-verif ok">Conferido por ${E(por)} em ${new Date(em).toLocaleDateString("pt-BR")}</span>` : `<span class="c2-verif pend">Ainda não conferido</span>`);
  return `<section class="c2-op" aria-labelledby="op-apres"><h2 id="op-apres" class="c2-h2">Apresentação, armazenamento e segurança</h2>
    <div class="c2-duas">
      <div><h3 class="c2-h3">Foto oficial</h3>
        ${F.d.fotos?.oficial ? `<img class="c2-foto-oficial" src="${E(F.d.fotos.oficial)}" alt="Foto oficial de ${E(F.d.produto.nome)}" />` : `<p class="c2-dado-sec">Sem foto. Fotografe o produto montado no padrão, com fundo neutro e boa luz.</p>`}
        ${ed ? `<label class="c2-btn c2-btn-sec c2-btn-p c2-foto-btn">${F.d.fotos?.oficial ? "Trocar foto" : "Enviar foto"}<input type="file" accept="image/jpeg,image/png,image/webp" data-foto-oficial hidden /></label>` : ""}</div>
      <div><h3 class="c2-h3">Padrão de montagem</h3>
        ${ed ? `<textarea class="c2-op-texto" data-campo="padrao_montagem" rows="5" placeholder="Ordem das camadas, porção de cada item, posição no prato ou na embalagem.">${E(r.padrao_montagem)}</textarea>` : `<p>${E(r.padrao_montagem || "—")}</p>`}</div>
    </div>
    <div class="c2-duas">
      <div><h3 class="c2-h3">Armazenamento</h3>
        ${ed ? `<textarea class="c2-op-texto" data-campo="armazenamento" rows="3" placeholder="Ex.: refrigerado de 0 a 5 °C, pote com tampa e etiqueta.">${E(r.armazenamento)}</textarea>` : `<p>${E(r.armazenamento || "—")}</p>`}</div>
      <div><h3 class="c2-h3">Validade</h3>
        ${ed ? `<input class="c2-op-input" data-campo="validade_texto" value="${E(r.validade_texto)}" placeholder="Ex.: 3 dias refrigerado após o preparo" />` : `<p>${E(r.validade_texto || "—")}</p>`}
        ${verif(op.validade_validada_por, op.validade_validada_em)}
        ${ed ? `<label class="c2-opcao-inline"><input type="checkbox" data-confirmar="validade" ${F.confirmar.validade ? "checked" : ""} /> Confirmo que esta é a validade usada pela loja</label>` : ""}</div>
    </div>
    <h3 class="c2-h3">Alérgenos</h3>
    <p class="c2-dado-sec">Confira nos rótulos dos fornecedores. O sistema não deduz alérgenos pelos nomes dos ingredientes.</p>
    ${ed ? `<input class="c2-op-input" data-campo-lista="alergenos" value="${E(r.alergenos.join(", "))}" placeholder="Leite, ovo, trigo (glúten)" />` : `<p>${r.alergenos.length ? E(r.alergenos.join(" · ")) : "Nenhum declarado"}</p>`}
    ${verif(op.alergenos_verificados_por, op.alergenos_verificados_em)}
    ${ed ? `<label class="c2-opcao-inline"><input type="checkbox" data-confirmar="alergenos" ${F.confirmar.alergenos ? "checked" : ""} /> Conferi a lista de alérgenos (vazia = nenhum alérgeno)</label>` : ""}
    <h3 class="c2-h3">Observações operacionais</h3>
    ${ed ? `<textarea class="c2-op-texto" data-campo="observacoes" rows="3">${E(r.observacoes)}</textarea>` : `<p>${E(r.observacoes || "—")}</p>`}
  </section>`;
}

export function barraSalvar() {
  if (!podeEditarOp()) return "";
  return `<div class="c2-salvar" role="status" aria-live="polite"><span class="c2-salvar-estado ${F.sujo ? "sujo" : "ok"}">${F.sujo ? "Alterações não salvas" : `Tudo salvo · versão ${F.d.versao}`}</span>
    <button type="button" class="c2-btn" data-op="salvar" ${F.sujo || F.confirmar.validade || F.confirmar.alergenos ? "" : "disabled"}>Salvar ficha</button></div>`;
}

// ------------------------------------------------------------------ visão de produção (sem custos)
export async function htmlProducao(produtoId, { voltar = "Voltar à ficha", etiqueta = true } = {}) {
  const p = await cmv2Producao(produtoId);
  return `<article class="c2-prod">
    <header class="c2-prod-cab">${p.foto ? `<img src="${E(p.foto)}" alt="" class="c2-prod-foto" />` : ""}<div><p class="c2-ficha-nat">Ficha de produção</p><h1 class="c2-h1">${E(p.nome)}</h1>
      <ul class="c2-prod-meta"><li><span>Rende</span><strong>${num(p.rendimento)} ${E(p.unidade_rendimento ?? (Number(p.rendimento) === 1 ? "porção" : "porções"))}</strong></li>${[["Preparo", p.tempos.preparo_ativo_min], ["Descanso", p.tempos.descanso_min], ["Cocção", p.tempos.coccao_min]].filter(([, v]) => v != null).map(([r, v]) => `<li><span>${r}</span><strong>${minTxt(v)}</strong></li>`).join("")}${p.dificuldade ? `<li><span>Dificuldade</span><strong>${DIF[p.dificuldade]}</strong></li>` : ""}</ul></div>
      <div class="c2-prod-acoes"><button type="button" class="c2-btn c2-btn-sec" data-op="imprimir">Imprimir</button>${etiqueta ? `<button type="button" class="c2-btn c2-btn-sec" data-op="etiqueta" data-ficha="${E(produtoId)}" data-nome="${E(p.nome)}">Etiqueta com QR</button>` : ""}<button type="button" class="c2-btn c2-btn-sec" data-op="fechar-producao">${E(voltar)}</button></div></header>
    <section><h2 class="c2-h2">Ingredientes</h2><table class="c2-tabela c2-prod-tab"><tbody>${p.composicao.map((c) => `<tr><td>${E(c.nome)}</td><td>${num(c.quantidade)} ${E(c.unidade)}${c.peso_liquido ? `<small> (líquido ${num(c.peso_liquido)})</small>` : ""}</td></tr>`).join("")}</tbody></table></section>
    ${p.equipamentos.length || p.parametros.length ? `<section><h2 class="c2-h2">Equipamentos e parâmetros</h2><p>${E(p.equipamentos.join(" · "))}</p>${p.parametros.length ? `<ul class="c2-mini">${p.parametros.map((x) => `<li><strong>${E(x.nome)}</strong> ${E(x.valor)} ${E(x.unidade ?? "")}</li>`).join("")}</ul>` : ""}</section>` : ""}
    <section><h2 class="c2-h2">Modo de preparo</h2>${p.etapas.length ? `<ol class="c2-prod-etapas">${p.etapas.map((e) => `<li><div><p>${E(e.texto)}</p>${e.tempo_min != null ? `<span class="c2-tag">${minTxt(e.tempo_min)}</span>` : ""}</div>${e.foto ? `<img src="${E(e.foto)}" alt="Etapa ${e.ordem}" loading="lazy" />` : ""}</li>`).join("")}</ol>` : `<p class="c2-aviso">Modo de preparo ainda não cadastrado.</p>`}</section>
    <section class="${p.padrao_montagem ? "c2-duas" : ""}">${p.padrao_montagem ? `<div><h2 class="c2-h2">Montagem</h2><p>${E(p.padrao_montagem)}</p></div>` : ""}
      <div><h2 class="c2-h2">Armazenamento e validade</h2><p>${E(p.armazenamento ?? "—")}</p><p>${p.validade ? `${E(p.validade.texto)}${p.validade.conferida ? "" : " <strong>(validade não conferida)</strong>"}` : "Validade não informada"}</p>
      <p><strong>Alérgenos:</strong> ${p.alergenos.conferidos ? (p.alergenos.lista.length ? E(p.alergenos.lista.join(", ")) : "nenhum declarado") : "não conferidos"}</p></div></section>
    ${p.observacoes ? `<section><h2 class="c2-h2">Observações</h2><p>${E(p.observacoes)}</p></section>` : ""}
  </article>`;
}

// ------------------------------------------------------------------ eventos (delegados pela página)
export function aoMudar(t) {
  if (!F) return false;
  const r = F.rascunho;
  if (t.dataset.campo) { r[t.dataset.campo] = t.value; marcar(); return true; }
  if (t.dataset.campoLista) { r[t.dataset.campoLista] = t.value.split(",").map((s) => s.trim()).filter(Boolean); marcar(); return true; }
  if (t.dataset.campoEtapa) { r.etapas[+t.dataset.i][t.dataset.campoEtapa] = t.value; marcar(); return true; }
  if (t.dataset.param) { r.parametros[+t.dataset.i][t.dataset.param] = t.value; marcar(); return true; }
  if (t.dataset.confirmar) { F.confirmar[t.dataset.confirmar] = t.checked; atualizarBarra(); return true; }
  return false;
}
function marcar() { F.sujo = true; atualizarBarra(); }
function atualizarBarra() { const b = document.querySelector(".c2-salvar"); if (b) b.outerHTML = barraSalvar(); }

/** Ações de lista. Devolve true se a seção precisa ser redesenhada. */
export function acao(op, i) {
  const r = F.rascunho;
  if (op === "adicionar-etapa") { r.etapas.push({ texto: "", tempo_min: null }); F.sujo = true; return true; }
  if (op === "remover") { r.etapas.splice(i, 1); F.sujo = true; return true; }
  if (op === "subir" && i > 0) { [r.etapas[i - 1], r.etapas[i]] = [r.etapas[i], r.etapas[i - 1]]; F.sujo = true; return true; }
  if (op === "descer" && i < r.etapas.length - 1) { [r.etapas[i + 1], r.etapas[i]] = [r.etapas[i], r.etapas[i + 1]]; F.sujo = true; return true; }
  if (op === "adicionar-param") { r.parametros.push({ nome: "", valor: "", unidade: "" }); F.sujo = true; return true; }
  if (op === "remover-param") { r.parametros.splice(i, 1); F.sujo = true; return true; }
  return false;
}

export async function salvar() {
  const r = F.rascunho;
  const n = (v) => { const x = numBR(v); return x == null ? null : x; };
  const corpo = { ...r, versao: F.d.versao,
    tempo_preparo_ativo_min: n(r.tempo_preparo_ativo_min), tempo_descanso_min: n(r.tempo_descanso_min), tempo_coccao_min: n(r.tempo_coccao_min),
    etapas: r.etapas.filter((e) => String(e.texto ?? "").trim()).map((e) => ({ id: e.id, texto: e.texto, tempo_min: n(e.tempo_min) })),
    parametros: r.parametros.filter((p) => String(p.nome ?? "").trim() || String(p.valor ?? "").trim()),
    confirmar_validade: F.confirmar.validade, confirmar_alergenos: F.confirmar.alergenos };
  if ([corpo.tempo_preparo_ativo_min, corpo.tempo_descanso_min, corpo.tempo_coccao_min].some((x) => Number.isNaN(x))) { toast("Use minutos inteiros nos tempos."); return false; }
  try {
    const res = await cmv2SalvarOperacional(F.produtoId, corpo);
    toast(`Ficha salva · versão ${res.versao}`);
    await carregarOperacional(F.produtoId);
    return true;
  } catch (e) { if (!ehRespostaDeOutroContexto(e)) toast(e.message); return false; }
}

export async function enviarFoto(input) {
  const arq = input.files?.[0]; if (!arq) return false;
  if (arq.size > 3 * 1024 * 1024) { toast("A foto passa de 3 MB. Reduza a resolução e envie de novo."); return false; }
  const base64 = await new Promise((ok, falha) => { const l = new FileReader(); l.onload = () => ok(String(l.result)); l.onerror = falha; l.readAsDataURL(arq); });
  try {
    await cmv2EnviarFoto(F.produtoId, { mime: arq.type, base64, alvo: input.dataset.fotoEtapa ? "etapa" : "produto", etapa_id: input.dataset.fotoEtapa });
    toast("Foto salva."); await carregarOperacional(F.produtoId); return true;
  } catch (e) { if (!ehRespostaDeOutroContexto(e)) toast(e.message); return false; }
}

export async function escalar(form) {
  const fd = new FormData(form); const valor = numBR(fd.get("valor"));
  const out = el("#op-escalar-res");
  if (!(valor > 0)) { out.innerHTML = `<p class="c2-aviso">Informe um valor maior que zero.</p>`; return; }
  try {
    const r = await cmv2Escalar(F.produtoId, { tipo: fd.get("tipo"), valor, unidade: fd.get("unidade") || undefined });
    out.innerHTML = `<p class="c2-nota">Simulação: a receita original não muda. Fator ${num(r.fator, 4)} → rende ${num(r.rendimento)} ${E(r.unidade_rendimento)}.</p>
      <table class="c2-tabela"><thead><tr><th scope="col">Ingrediente</th><th scope="col">Receita</th><th scope="col">Novo lote</th></tr></thead><tbody>${r.linhas.map((l) => `<tr><td>${E(l.nome)}</td><td data-rotulo="Receita">${num(l.quantidade_original)} ${E(l.unidade)}</td><td data-rotulo="Novo lote">${num(l.quantidade)} ${E(l.unidade)}${l.fracionada ? ' <span class="c2-tag c2-tag-bad">arredondar</span>' : ""}</td></tr>`).join("")}</tbody></table>
      ${r.avisos.map((a) => `<p class="c2-aviso">${E(a)}</p>`).join("")}`;
  } catch (e) { if (!ehRespostaDeOutroContexto(e)) out.innerHTML = `<p class="c2-aviso c2-aviso-bad">${E(e.message)}</p>`; }
}

export const fichaAberta = () => F;
/** Estado da ficha aberta para telas que só usam a parte operacional (página Produção). */
export const rascunhoAberto = () => F?.rascunho ?? null;
export const temAlteracoes = () => !!F?.sujo;
