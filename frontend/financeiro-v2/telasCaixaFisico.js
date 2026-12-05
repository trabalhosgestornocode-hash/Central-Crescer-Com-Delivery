// Financeiro 3.0 — dois calendários que NÃO se misturam:
//   1. DINHEIRO FÍSICO (Tesouraria): vermelho = à conferir · amarelo = conferido · verde = depositado · neutro = sem envelope.
//   2. COBERTURA DAS IMPORTAÇÕES (centrais iFood, 99Food, SAIPOS, SWF): cinza = sem dados · verde = importado · azul = novo na
//      última importação · amarelo = atualizado retroativamente · vermelho = divergência ou bloqueio.
// Só apresentação: cores, totais e contagens vêm PRONTOS do servidor. Cor nunca é a única pista (ícone + texto em todo estado).
import { competencia as nomeDoMes, dataBR, esc, moeda } from "./formatar.js";

const SEMANA = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];
const valor = (c) => (c === null || c === undefined ? '<span class="valor valor--desconhecido">—</span>' : `<span class="valor${c < 0 ? " valor--negativo" : ""}">${esc(moeda(c))}</span>`);
const diaDaSemana = (data) => (new Date(`${data}T12:00:00Z`).getUTCDay() + 6) % 7; // segunda = 0

export const CORES_CAIXA = Object.freeze({
  VERMELHO: { glifo: "●", rotulo: "À conferir", classe: "erro", texto: "Envelope registrado, ainda sem conferência física da gerência." },
  AMARELO: { glifo: "◐", rotulo: "Conferido", classe: "alerta", texto: "Dinheiro conferido e no cofre; depósito ainda não comprovado (ou usado em pagamentos)." },
  VERDE: { glifo: "✓", rotulo: "Depositado", classe: "ok", texto: "Depósito comprovado de todo o valor destinado ao banco." },
  NEUTRO: { glifo: "○", rotulo: "Sem envelope", classe: "neutro", texto: "Nenhum envelope neste dia." },
});
export const CORES_COBERTURA = Object.freeze({
  CINZA: { glifo: "○", rotulo: "Sem dados importados", classe: "neutro" },
  VERDE: { glifo: "✓", rotulo: "Importado", classe: "ok" },
  AZUL: { glifo: "✚", rotulo: "Novo na última importação", classe: "info" },
  AMARELO: { glifo: "↺", rotulo: "Atualizado retroativamente", classe: "alerta" },
  VERMELHO: { glifo: "⚠", rotulo: "Divergência ou bloqueio", classe: "erro" },
});

const chip = (mapa, cor) => { const x = mapa[cor]; return `<span class="est est--${x.classe}" title="${esc(x.rotulo)}"><span aria-hidden="true">${x.glifo}</span><span class="sr">${esc(x.rotulo)}</span></span>`; };
const selo = (mapa, cor, texto) => { const x = mapa[cor]; return `<span class="selo selo--${x.classe}">${x.glifo === "●" ? "" : `<span aria-hidden="true">${x.glifo}</span> `}${esc(texto ?? x.rotulo)}</span>`; }; // o selo já desenha o ponto
const legenda = (mapa, rotulo) => `<ul class="legenda legenda--cal legenda--estados" aria-label="${esc(rotulo)}">${Object.keys(mapa).map((k) => `<li>${chip(mapa, k)} <span>${esc(mapa[k].rotulo)}</span></li>`).join("")}</ul>`;
const cartao = (titulo, conteudo, nota = "") => `<article class="card card--sec"><div class="card-topo"><h3>${esc(titulo)}</h3></div><p class="valor-grande">${conteudo}</p>${nota ? `<p class="nota">${esc(nota)}</p>` : ""}</article>`;

function grade({ dias, mapa, atributo, selecionado, rotuloDoDia, conteudoDoDia, titulo }) {
  if (!dias.length) return "";
  const alvo = selecionado && dias.some((d) => d.data === selecionado) ? selecionado : dias[0].data;
  return `<div class="calendario" role="grid" aria-label="${esc(titulo)}">
  ${SEMANA.map((s) => `<div class="cal-cab" role="columnheader">${s}</div>`).join("")}
  ${'<div class="cal-vazio" aria-hidden="true"></div>'.repeat(diaDaSemana(dias[0].data))}
  ${dias.map((d) => `<button type="button" role="gridcell" class="cal-dia cal-dia--${esc(mapa[d.cor].classe)}${d.data === selecionado ? " cal-dia--sel" : ""}" ${atributo}="${esc(d.data)}" data-principal="${esc(d.cor)}" aria-pressed="${d.data === selecionado}" aria-label="${esc(rotuloDoDia(d))}" tabindex="${d.data === alvo ? 0 : -1}">
    <span class="cal-num">${Number(d.data.slice(8))}</span><span class="cal-estados">${chip(mapa, d.cor)}</span>${conteudoDoDia(d)}
  </button>`).join("")}
</div>`;
}

// ───────────────────────────────────────────── 1. dinheiro físico ─────────────────────────────────────────────

const podeConferir = (permissoes) => (permissoes ?? []).includes("financeiro_v2.conferir_caixa_fisico");

function formulario({ url, titulo, campos, rotulo, aviso, arquivo = false }) {
  return `<form class="acao acao--embutida" data-acao="${esc(url)}" data-recarregar="lista"${arquivo ? " data-envio-evidencia" : ""} aria-label="${esc(titulo)}">${campos}
<label class="caixa-marcar"><input type="checkbox" name="confirmar" required> ${esc(aviso)}</label>
<button type="submit" class="botao">${esc(rotulo)}</button><p class="resultado-acao" role="status" aria-live="polite"></p></form>`;
}
const chaveNova = (prefixo) => `${prefixo}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const ORIGEM_ENVELOPE = { MOVA_PRINT: "imagens do grupo (MOVA)", MANUAL: "fechamento digitado" };
const ORIGEM_SANGRIA = { MOVA_PRINT: "imagem do fechamento", FECHAMENTO_MANUAL: "fechamento digitado", RELATORIO_PDV: "relatório do PDV", MANUAL: "registro manual" };
const SITUACAO_DINHEIRO = { SOBRA: "Sobra", FALTA: "Falta", CONFERE: "Confere", BATE: "Confere" };
const TIPO_MOVIMENTO = { DEPOSITO: "Depósito", PAGAMENTO_EM_ESPECIE: "Pagamento em espécie" };
const SITUACAO_MOVIMENTO = { EM_TRANSITO: "Em trânsito (sem comprovante)", COMPROVADO: "Comprovado", ESTORNADO: "Estornado" };
const DESTINOS = [
  ["COFRE", "Transferência ao cofre", ""], ["ENVELOPE", "Guardada no envelope do dia", "envelope"],
  ["PAGAMENTO_DE_OBRIGACAO_EXISTENTE", "Pagamento de conta já existente (baixa)", "liquidacao"], ["PAGAMENTO_DE_DESPESA", "Despesa realizada em dinheiro (lançamento existente)", "lancamento"],
  ["RETIRADA_PATRIMONIAL", "Retirada patrimonial (exige justificativa)", ""], ["AJUSTE", "Outra movimentação válida (exige justificativa)", ""],
  ["SANGRIA_DESTINO_NAO_IDENTIFICADO", "Voltar a pendente (exige justificativa)", ""],
];
const verDocumentos = (ids) => (ids ?? []).map((d, i) => `<button type="button" class="link" data-documento-ver="${esc(d)}">Ver comprovante${ids.length > 1 ? ` ${i + 1}` : ""}</button>`).join(" ");
const campoArquivo = '<label>Arquivo (PDF ou imagem, até 10 MiB) <input type="file" name="arquivo" accept="application/pdf,image/png,image/jpeg" required></label>';

/** Uma sangria do dia: destino (pendente ≠ despesa), origem, vínculos, comprovantes e — com permissão — classificar/anexar/cancelar. */
function sangriaDoDia(x, pode) {
  const pendente = x.destino === "SANGRIA_DESTINO_NAO_IDENTIFICADO";
  const cancelada = x.destino === "CANCELADA";
  const cor = cancelada ? "NEUTRO" : pendente ? "VERMELHO" : "VERDE";
  const acoes = !pode || cancelada ? "" : `<details class="acoes-sangria"><summary>${pendente ? "Classificar o destino" : "Reclassificar ou anexar"}</summary>
${formulario({
    url: "/api/fv2/acoes/caixa-fisico/sangria/classificar", titulo: "Classificar sangria", rotulo: "Salvar destino",
    aviso: "Classificar só VINCULA a sangria: nenhuma despesa nova é criada (despesa e baixa usam registros que já existem).",
    campos: `<input type="hidden" name="sangria" value="${esc(x.id)}"><label>Destino <select name="destino" required>${DESTINOS.map(([v, r]) => `<option value="${v}"${v === x.destino ? " selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
<label>Baixa da conta existente (id da liquidação) <input name="liquidacao" maxlength="36" placeholder="só para pagamento de conta"></label>
<label>Lançamento da despesa (id) <input name="lancamento" maxlength="36" placeholder="só para despesa em dinheiro"></label>
<label>Envelope (id) <input name="envelope" maxlength="36" placeholder="só para envelope do dia"></label>
<label>Justificativa <input name="justificativa" maxlength="500"></label>`,
  })}
${formulario({ url: "/api/fv2/acoes/caixa-fisico/comprovante", titulo: "Anexar prestação de contas da sangria", rotulo: "Anexar", arquivo: true, aviso: "O arquivo é o comprovante ou a prestação de contas desta retirada.",
    campos: `<input type="hidden" name="sangria" value="${esc(x.id)}">${campoArquivo}<label>Descrição <input name="descricao" maxlength="200"></label>` })}
${formulario({ url: "/api/fv2/acoes/caixa-fisico/sangria/cancelar", titulo: "Cancelar sangria", rotulo: "Cancelar sangria", aviso: "Esta sangria foi registrada por engano (o cancelamento fica na auditoria e é definitivo).",
    campos: `<input type="hidden" name="sangria" value="${esc(x.id)}"><label>Justificativa <input name="justificativa" maxlength="500" required></label>` })}
</details>`;
  return `<li class="sangria">${selo(CORES_CAIXA, cor, x.rotuloDestino ?? x.destino)} <strong>${esc(moeda(x.valorCentavos))}</strong> · frente ${esc(x.caixa === "NAO_IDENTIFICADA" ? "não informada" : x.caixa)} · <span class="nota">${esc(ORIGEM_SANGRIA[x.origem] ?? x.origem)}${x.descricao ? ` — ${esc(x.descricao)}` : ""}</span>
${(x.alertas ?? []).map((a) => `<p class="aviso aviso--alerta">${esc(a)}</p>`).join("")}${verDocumentos(x.documentoIds)}${acoes}</li>`;
}

/** Painel de UM dia: dinheiro da frente de caixa, sangrias, envelopes (detalhe e composição), evidências, responsáveis e ações. */
export function diaDoCaixaFisico(d, { permissoes = [] } = {}) {
  if (!d) return '<p class="nota">Escolha um dia para ver o dinheiro da frente de caixa, os envelopes, as sangrias e as ações.</p>';
  const pode = podeConferir(permissoes);
  const din = d.dinheiro;
  const envelopes = d.envelopes.map((e) => {
    const k = e.composicao;
    const conf = e.conferencia;
    return `<li class="envelope">
  <div class="envelope-topo">${selo(CORES_CAIXA, e.cor, e.rotulo)} ${e.rotuloDetalhe && e.rotuloDetalhe !== e.rotulo ? `<span class="nota">${esc(e.rotuloDetalhe)}</span>` : ""} <strong>Frente ${esc(e.caixa)}</strong> <span class="nota">origem: ${esc(ORIGEM_ENVELOPE[e.origem] ?? e.origem)}</span></div>
  <dl class="ficha ficha--compacta">
    <dt>Envelope calculado (contado − fundo fixo)</dt><dd>${valor(e.declaradoCentavos)}${e.fundoFixo ? ` <span class="nota">fundo fixo ${esc(moeda(e.fundoFixo.valorCentavos))}</span>` : ""}</dd>
    <dt>Conferido pela gerência</dt><dd>${e.conferidoCentavos === null ? '<span class="nota">Ainda não conferido</span>' : `${valor(e.conferidoCentavos)}${conf?.diferencaCentavos ? ` <span class="nota">diferença ${esc(moeda(conf.diferencaCentavos))}${conf.justificativa ? ` — ${esc(conf.justificativa)}` : ""}</span>` : ""}`}</dd>
    ${k && (k.pagoCentavos || k.depositadoCentavos || k.emTransitoCentavos) ? `<dt>Composição</dt><dd>pago em espécie ${esc(moeda(k.pagoCentavos))} · depositado ${esc(moeda(k.depositadoCentavos))}${k.emTransitoCentavos ? ` · em trânsito ${esc(moeda(k.emTransitoCentavos))}` : ""} · no cofre ${esc(moeda(k.disponivelCentavos))}</dd>` : ""}
    <dt>Pendente de depósito</dt><dd>${valor(e.pendenteDeDepositoCentavos ?? e.disponivelCentavos)}</dd>
    ${conf?.porUsuario ? `<dt>Conferido por</dt><dd><span class="nota">${esc(conf.porUsuario)}${conf.em ? ` em ${esc(dataBR(String(conf.em).slice(0, 10)))}` : ""}</span></dd>` : ""}
    ${(e.movimentos ?? []).length ? `<dt>Movimentos</dt><dd>${e.movimentos.map((m) => `${esc(TIPO_MOVIMENTO[m.tipo] ?? m.tipo)} ${esc(moeda(m.valorCentavos))} (${esc(SITUACAO_MOVIMENTO[m.situacao] ?? m.situacao)}) ${verDocumentos(m.documentoIds)}`).join("<br>")}</dd>` : ""}
  </dl>
  ${(e.alertas ?? []).map((a) => `<p class="aviso aviso--alerta">${esc(a)}</p>`).join("")}
  ${pode && e.situacao === "A_CONFERIR" ? formulario({
    url: "/api/fv2/acoes/caixa-fisico/conferir", titulo: `Conferir envelope da frente ${e.caixa}`, rotulo: "Registrar conferência", aviso: "Contei o dinheiro deste envelope pessoalmente.",
    campos: `<input type="hidden" name="envelope" value="${esc(e.id)}"><label>Valor contado <input name="valor" inputmode="decimal" required placeholder="0,00" value="${esc(e.declaradoCentavos === null ? "" : moeda(e.declaradoCentavos).replace(/^R\$\s?/, ""))}"></label>
<label>Justificativa (obrigatória se diferente do declarado) <input name="justificativa" maxlength="500"></label>`,
  }) : ""}
</li>`;
  }).join("");
  const sg = d.sangrias;
  const fechamentos = (d.fechamentos ?? []).map((f) => `<li>Frente ${esc(f.caixa)} · ${esc(f.origem === "MOVA_PRINT" ? `imagens do grupo${f.mensagens ? ` (${f.mensagens} imagens)` : ""}` : "digitado")}${f.situacaoLeitura ? ` · leitura ${esc(f.situacaoLeitura.toLowerCase())}` : ""}${f.registradoPor ? ` · por ${esc(f.registradoPor)}` : ""}</li>`).join("");
  return `<h3>${esc(dataBR(d.data))}</h3>
<div class="grade-2">
<section aria-label="Dinheiro da frente de caixa"><h4>Frente de caixa</h4>
<dl class="ficha ficha--compacta">
  <dt>Vendas em dinheiro</dt><dd>${valor(d.vendasEmDinheiroCentavos)} <span class="nota">entram no faturamento</span></dd>
  <dt>Fundo fixo (abertura)</dt><dd>${valor(din?.aberturaCentavos)}${din?.origemDaAbertura ? ` <span class="nota">${esc(din.origemDaAbertura.toLowerCase().replaceAll("_", " "))}</span>` : ""}</dd>
  <dt>Sangrias (PDV)</dt><dd>${valor(d.sangriasCentavos)}</dd>
  <dt>Reforços</dt><dd>${valor(d.reforcosCentavos)}</dd>
  <dt>Esperado na gaveta</dt><dd>${valor(din?.esperadoCentavos)} <span class="nota">o PDV já desconta as sangrias</span></dd>
  <dt>Informado (contado)</dt><dd>${valor(din?.informadoCentavos)}</dd>
  <dt>Sobra / falta</dt><dd>${din ? `${valor(din.diferencaCentavos)} <span class="nota">${esc(SITUACAO_DINHEIRO[din.situacao] ?? din.situacao ?? "")}</span>` : valor(null)}</dd>
</dl>
${fechamentos ? `<p class="nota">Evidências do fechamento:</p><ul class="lista-simples">${fechamentos}</ul>` : ""}
</section>
<section aria-label="Sangrias do dia"><h4>Sangrias</h4>
${sg ? `<p class="nota">Total ${esc(moeda(sg.totalCentavos))} · pendentes ${esc(moeda(sg.pendentesCentavos))}. Destino a confirmar, nunca despesa presumida: cada sangria é classificada pelo destino.</p>
${sg.possivelDuplicidade ? '<p class="aviso aviso--alerta">A mesma frente tem o total do fechamento e linhas do relatório do PDV: provavelmente é a mesma retirada vista duas vezes. Cancele uma delas.</p>' : ""}
<ul class="lista-sangrias">${sg.itens.map((x) => sangriaDoDia(x, pode)).join("")}</ul>` : '<p class="nota">Nenhuma sangria registrada neste dia. Retirada da frente de caixa: destino a confirmar, nunca despesa presumida.</p>'}
</section>
</div>
${d.aviso ? `<p class="aviso aviso--alerta">${esc(d.aviso)}</p>` : ""}
<h4>Envelopes</h4>
${envelopes ? `<ul class="lista-envelopes">${envelopes}</ul>` : '<p class="nota">Nenhum envelope neste dia.</p>'}`;
}

/** Fundo fixo: vigências (histórico append-only) e o formulário de nova vigência. Sem valor configurado, nada é presumido. */
function fundoFixo(dados, permissoes) {
  const f = dados.fundosFixos ?? { vigentes: [], legadoCentavos: null };
  const linhas = [...f.vigentes].sort((a, b) => b.vigenteDesde.localeCompare(a.vigenteDesde) || String(a.caixa ?? "").localeCompare(String(b.caixa ?? "")))
    .map((x) => `<tr><td>${esc(dataBR(x.vigenteDesde))}</td><td>${esc(x.caixa ?? "Todas as frentes")}</td><td>${valor(x.valorCentavos)}</td><td>${esc(x.registradoPor ?? "—")}</td></tr>`).join("");
  const pode = (permissoes ?? []).includes("financeiro_v2.configurar");
  return `${linhas ? `<table class="tabela"><caption class="sr">Vigências do fundo fixo</caption><thead><tr><th scope="col">Vigente desde</th><th scope="col">Frente</th><th scope="col">Valor</th><th scope="col">Registrado por</th></tr></thead><tbody>${linhas}</tbody></table>`
    : `<p class="aviso aviso--alerta">Fundo fixo não configurado${f.legadoCentavos !== null ? ` (há um valor antigo de ${esc(moeda(f.legadoCentavos))} na configuração, sem vigência)` : ""}: o envelope não é calculado sem ele.</p>`}
${pode ? formulario({
    url: "/api/fv2/acoes/caixa-fisico/fundo-fixo", titulo: "Nova vigência do fundo fixo", rotulo: "Registrar vigência", aviso: "As datas anteriores continuam com o fundo antigo (o histórico não é reescrito).",
    campos: `<label>Valor <input name="valor" inputmode="decimal" required placeholder="0,00"></label><label>Vigente desde <input type="date" name="vigenteDesde" required></label>
<label>Frente de caixa (vazio = todas) <input name="caixa" maxlength="40"></label><label>Justificativa <input name="justificativa" maxlength="500" required></label>`,
  }) : '<p class="nota">Alterar o fundo fixo exige a permissão de configurar.</p>'}`;
}

/** Depósitos e pagamentos do período (e todo depósito ainda em trânsito): comprovantes, confirmação pelo comprovante e estorno auditado. */
function movimentosDoCofre(dados, permissoes) {
  const pode = podeConferir(permissoes);
  const lista = (dados.movimentos ?? []).slice().sort((a, b) => (a.situacao === "EM_TRANSITO" ? -1 : 0) - (b.situacao === "EM_TRANSITO" ? -1 : 0) || b.data.localeCompare(a.data));
  if (!lista.length) return '<p class="nota">Nenhum depósito ou pagamento em espécie neste período.</p>';
  return `<ul class="lista-movimentos">${lista.map((m) => {
    const cor = m.situacao === "ESTORNADO" ? "NEUTRO" : m.situacao === "EM_TRANSITO" ? "AMARELO" : "VERDE";
    const acoes = !pode || m.situacao === "ESTORNADO" ? "" : `<details><summary>${m.situacao === "EM_TRANSITO" ? "Anexar comprovante e confirmar" : "Anexar ou estornar"}</summary>
${formulario({ url: "/api/fv2/acoes/caixa-fisico/comprovante", titulo: "Anexar comprovante", rotulo: m.situacao === "EM_TRANSITO" ? "Anexar e confirmar" : "Anexar", arquivo: true,
      aviso: m.situacao === "EM_TRANSITO" ? "Este é o comprovante do depósito: com ele, o depósito fica confirmado." : "Este arquivo comprova este movimento.",
      campos: `<input type="hidden" name="movimento" value="${esc(m.id)}">${campoArquivo}<label>Descrição <input name="descricao" maxlength="200"></label>` })}
${formulario({ url: "/api/fv2/acoes/caixa-fisico/estornar", titulo: "Estornar movimento", rotulo: "Estornar", aviso: "O movimento não aconteceu como registrado. O estorno fica na auditoria e o valor volta ao envelope.",
      campos: `<input type="hidden" name="movimento" value="${esc(m.id)}"><label>Justificativa <input name="justificativa" maxlength="500" required></label>` })}
</details>`;
    return `<li>${selo(CORES_CAIXA, cor, SITUACAO_MOVIMENTO[m.situacao] ?? m.situacao)} ${esc(TIPO_MOVIMENTO[m.tipo] ?? m.tipo)} · ${esc(dataBR(m.data))} · <strong>${esc(moeda(m.valorCentavos))}</strong> · ${(m.alocacoes ?? []).length} envelope(s)${m.descricao ? ` · ${esc(m.descricao)}` : ""}${m.registradoPor ? ` <span class="nota">por ${esc(m.registradoPor)}</span>` : ""} ${verDocumentos(m.documentoIds)}${acoes}</li>`;
  }).join("")}</ul>`;
}

/** Depósito agrupado/parcial e pagamento em espécie: escolhe envelopes CONFERIDOS com saldo (seleção múltipla). */
function acoesDoCofre(dados, permissoes) {
  if (!podeConferir(permissoes)) return '<p class="nota">Conferir, depositar e pagar em espécie exigem a permissão "Conferir dinheiro físico".</p>';
  const disponiveis = dados.dias.flatMap((d) => d.envelopes.filter((e) => e.disponivelCentavos > 0).map((e) => ({ ...e, data: d.data })));
  if (!disponiveis.length) return '<p class="nota">Nenhum envelope conferido com saldo no cofre neste período.</p>';
  const caixas = disponiveis.map((e) => `<label class="caixa-marcar"><input type="checkbox" name="envelopes" value="${esc(e.id)}" data-multiplo> ${esc(dataBR(e.data))} · frente ${esc(e.caixa)} · disponível ${esc(moeda(e.disponivelCentavos))}</label>`).join("");
  const hoje = new Date().toISOString().slice(0, 10);
  return `<div class="grade-2">
${formulario({
    url: "/api/fv2/acoes/caixa-fisico/deposito", titulo: "Registrar depósito", rotulo: "Registrar depósito", aviso: "O depósito foi feito no banco (sem comprovante, fica em trânsito e o dia não fica verde).",
    campos: `<fieldset><legend>Envelopes (do mais antigo para o mais novo)</legend>${caixas}</fieldset>
<input type="hidden" name="chave" value="${esc(chaveNova("dep"))}"><label>Data <input type="date" name="data" required value="${hoje}"></label>
<label>Valor depositado <input name="valor" inputmode="decimal" required placeholder="0,00"></label>`,
  })}
${formulario({
    url: "/api/fv2/acoes/caixa-fisico/pagamento-especie", titulo: "Pagamento em espécie", rotulo: "Registrar pagamento", aviso: "Paguei com dinheiro do cofre. Conta já existente: dê a baixa pelo motor oficial e informe-a aqui (nenhuma despesa nova é criada).",
    campos: `<fieldset><legend>Envelopes</legend>${caixas}</fieldset>
<input type="hidden" name="chave" value="${esc(chaveNova("pag"))}"><label>Data <input type="date" name="data" required value="${hoje}"></label>
<label>Valor <input name="valor" inputmode="decimal" required placeholder="0,00"></label><label>Descrição <input name="descricao" maxlength="200"></label>`,
  })}
</div>`;
}

/** Tela "Caixa físico" (Caixa e Bancos): KPIs do cofre, calendário do mês (ou lista), painel do dia e ações do cofre. */
export function caixaFisico(dados, { selecionado = null, permissoes = [], visao = "mes" } = {}) {
  if (!dados) return "";
  const c = dados.cofre;
  const rotuloDoDia = (d) => `${dataBR(d.data)}: ${CORES_CAIXA[d.cor].rotulo}${d.envelopes.length ? `, ${d.envelopes.length} envelope(s), declarado ${moeda(d.declaradoCentavos)}` : ""}`;
  const conteudoDoDia = (d) => (d.envelopes.length ? `<span class="cal-valor">${esc(moeda(d.conferidoCentavos ?? d.declaradoCentavos))}</span>` : "");
  const lista = `<table class="tabela"><caption class="sr">Dias do período</caption><thead><tr><th scope="col">Dia</th><th scope="col">Situação</th><th scope="col">Declarado</th><th scope="col">Conferido</th><th scope="col">Pago</th><th scope="col">Depositado</th><th scope="col">No cofre</th></tr></thead><tbody>
${dados.dias.filter((d) => d.envelopes.length || d.aviso).map((d) => `<tr><td><button type="button" class="link" data-cf-dia="${esc(d.data)}">${esc(dataBR(d.data))}</button></td><td>${selo(CORES_CAIXA, d.cor)}</td><td>${valor(d.declaradoCentavos)}</td><td>${valor(d.conferidoCentavos)}</td><td>${valor(d.pagoCentavos)}</td><td>${valor(d.depositadoCentavos)}</td><td>${valor(d.disponivelCentavos)}</td></tr>`).join("") || '<tr><td colspan="7">Nenhum envelope no período.</td></tr>'}
</tbody></table>`;
  const sel = selecionado && dados.dias.find((d) => d.data === selecionado);
  return `<section class="caixa-fisico" aria-label="Caixa físico">
<header class="cabecalho-tela"><h2>Caixa físico</h2><p class="nota">${esc(dados.observacao)}</p></header>
<section class="resumo" aria-label="Posição do dinheiro físico">
${cartao("À conferir", esc(moeda(c.envelopesEmTransitoCentavos)), `${c.envelopesEmTransitoQuantidade} envelope(s) declarados, ainda fora do cofre.`)}
${cartao("Saldo confirmado no cofre", esc(moeda(c.saldoConfirmadoCentavos)), "Só o que a gerência conferiu, menos depósitos e pagamentos.")}
${cartao("Depósitos em trânsito", esc(moeda(c.depositosEmTransitoCentavos)), "Saíram do cofre, aguardando comprovante.")}
${cartao("Depositado (comprovado)", esc(moeda(c.depositadoCentavos)))}
${cartao("Pago em espécie", esc(moeda(c.pagoEmEspecieCentavos)))}
${cartao("Pendente de depósito", esc(moeda(c.pendenteDeDepositoCentavos ?? 0)), "Conferido, ainda não usado em pagamento nem depositado.")}
${dados.sangriasPendentes?.quantidade ? cartao("Sangrias com destino pendente", esc(moeda(dados.sangriasPendentes.totalCentavos)), `${dados.sangriasPendentes.quantidade} sangria(s): não são despesa nem dinheiro confirmado no cofre.`) : ""}
${c.divergenciasConferenciaCentavos ? cartao("Diferenças na conferência", esc(moeda(c.divergenciasConferenciaCentavos)), "Conferido − declarado, com justificativa registrada.") : ""}
</section>
<nav class="abas abas--botoes" aria-label="Visualização"><button type="button" data-cf-visao="mes"${visao !== "lista" ? ' aria-current="page"' : ""}>Mês</button><button type="button" data-cf-visao="lista"${visao === "lista" ? ' aria-current="page"' : ""}>Lista</button></nav>
${legenda(CORES_CAIXA, "Legenda do calendário do dinheiro físico")}
${visao === "lista" ? lista : grade({ dias: dados.dias, mapa: CORES_CAIXA, atributo: "data-cf-dia", selecionado, rotuloDoDia, conteudoDoDia, titulo: `Dinheiro físico — ${nomeDoMes(dados.inicio.slice(0, 7))}` })}
<section id="cf-dia-detalhe" class="card" aria-live="polite" aria-label="Detalhe do dia">${diaDoCaixaFisico(sel, { permissoes })}</section>
<section class="card" aria-label="Depósitos e pagamentos em espécie"><h3>Depósitos e pagamentos em espécie</h3>${acoesDoCofre(dados, permissoes)}
<h4>Movimentos do cofre</h4>${movimentosDoCofre(dados, permissoes)}</section>
<section class="card" aria-label="Fundo fixo"><h3>Fundo fixo</h3>${fundoFixo(dados, permissoes)}</section>
<div id="visualizador" class="visualizador" aria-live="polite"></div>
</section>`;
}

// ─────────────────────────────────────────── 2. cobertura das importações ───────────────────────────────────────────

/** Painel de UM dia da cobertura. */
export function diaDaCobertura(d) {
  if (!d) return '<p class="nota">Escolha um dia para ver o que foi importado, de qual arquivo e quando.</p>';
  return `<h3>${esc(dataBR(d.data))} ${selo(CORES_COBERTURA, d.cor)}</h3>
<dl class="ficha ficha--compacta">
  <dt>Coberto por relatório</dt><dd>${d.coberta ? (d.parcial ? "Sim — dia ainda em andamento quando o relatório foi gerado (pode faltar movimento)" : "Sim, dia inteiro") : "Não"}</dd>
  <dt>Registros</dt><dd>${d.registros.quantidade}${d.coberta && !d.registros.quantidade ? ' <span class="nota">sem movimento no relatório (não é falta de importação)</span>' : ""}</dd>
  <dt>Total dos registros</dt><dd>${valor(d.registros.totalCentavos)}</dd>
  <dt>Última atualização</dt><dd>${d.ultimaAtualizacao ? esc(new Date(d.ultimaAtualizacao).toLocaleString("pt-BR")) : "—"}</dd>
  ${d.pendencias ? `<dt>Pendências</dt><dd>${d.pendencias} bloqueio(s) ou divergência(s) a revisar</dd>` : ""}
</dl>
${d.historico.length ? `<h4>Histórico de importações</h4><ul class="lista-simples">${d.historico.map((h) => `<li>${esc(dataBR(h.periodoInicio))} a ${esc(dataBR(h.periodoFim))} · confirmada em ${esc(h.confirmadoEm ? new Date(h.confirmadoEm).toLocaleString("pt-BR") : "—")}</li>`).join("")}</ul>` : ""}
<p class="nota">Importado não significa conciliado: a conciliação financeira é conferida à parte.</p>`;
}

/** Calendário de cobertura de UMA fonte/relatório (componente compartilhado pelas centrais). */
/** Calendário genérico (mapa de cores próprio): legenda + grade, sem painel de detalhe. */
export function calendarioSimples({ dias, mapa, titulo, atributo = "data-cal-dia", rotuloDoDia, conteudoDoDia = () => "" }) {
  if (!dias?.length) return "";
  return `${legenda(mapa, `Legenda — ${titulo}`)}${grade({ dias, mapa, atributo, selecionado: null, rotuloDoDia, conteudoDoDia, titulo })}`;
}

export function calendarioDeCobertura(cal, { selecionado = null, titulo = "Cobertura das importações", erro = null } = {}) {
  if (erro) return `<section class="card" aria-label="${esc(titulo)}"><h3>${esc(titulo)}</h3><p class="aviso aviso--alerta" role="alert">${esc(erro)}</p></section>`;
  if (!cal) return "";
  const rotuloDoDia = (d) => `${dataBR(d.data)}: ${CORES_COBERTURA[d.cor].rotulo}${d.parcial ? ", parcial" : ""}; ${d.registros.quantidade} registro(s)`;
  const conteudoDoDia = (d) => (d.registros.quantidade ? `<span class="cal-valor">${d.registros.quantidade}</span>` : d.parcial ? '<span class="cal-valor">parcial</span>' : "");
  const sel = selecionado && cal.dias.find((d) => d.data === selecionado);
  const k = cal.contagem;
  return `<section class="card cobertura" aria-label="${esc(titulo)}" data-cobertura="${esc(cal.tipoRelatorio ?? "")}">
<h3>${esc(titulo)}</h3>
<p class="nota">${k.verde + k.azul + k.amarelo} dia(s) cobertos · ${k.azul} novos na última importação · ${k.amarelo} atualizados retroativamente · ${k.vermelho} com pendência · ${k.cinza} sem dados.</p>
${legenda(CORES_COBERTURA, "Legenda da cobertura das importações")}
${grade({ dias: cal.dias, mapa: CORES_COBERTURA, atributo: "data-cob-dia", selecionado, rotuloDoDia, conteudoDoDia, titulo })}
<div class="cob-detalhe" aria-live="polite">${diaDaCobertura(sel)}</div>
<p class="nota">${esc(cal.observacao)}</p>
</section>`;
}

const ROTULO_EFEITO = { PROPOSTA: "Proposta", CONCILIACAO: "Conciliação", DIVERGENCIA: "Divergência decidida", CONFERENCIA: "Conferência" };
/** Dia trocado em bloco que ficou BLOQUEADO: o que o prende e as duas saídas seguras (a tela só explica; nada é feito aqui). */
export function diasBloqueados(lista = []) {
  const bloq = (lista ?? []).filter((d) => d.bloqueada && d.resolucao);
  if (!bloq.length) return "";
  return `<h5>Dias que não serão trocados</h5>${bloq.map((d) => `<details class="dia-bloqueado" open><summary>${esc(dataBR(d.data))} · ${valor(d.saemCentavos)} → ${valor(d.entramCentavos)} ${selo(CORES_COBERTURA, "VERMELHO", "bloqueado")}</summary>
<p class="nota">Preso por: ${esc([...new Set(d.resolucao.efeitos.map((e) => `${ROTULO_EFEITO[e.tipo] ?? e.tipo}${e.estado ? ` (${String(e.estado).toLowerCase()})` : ""}`))].join(", "))}.</p>
<ol class="lista-simples">${d.resolucao.opcoes.map((o) => `<li><strong>${esc(o.rotulo)}.</strong> ${esc(o.descricao)}</li>`).join("")}</ol></details>`).join("")}`;
}

/**
 * Prévia incremental de UMA importação: o que vai acontecer antes de confirmar (datas novas/retroativas, contagens, impacto e
 * registros alterados com antes × depois). `inc` = previa.incremental devolvida pelo servidor.
 */
export function previaIncremental(inc) {
  if (!inc) return "";
  const k = inc.contagens;
  const datas = (titulo, lista) => (lista.length ? `<dt>${esc(titulo)}</dt><dd>${lista.length} — ${esc(lista.slice(0, 31).map((d) => d.slice(8, 10) + "/" + d.slice(5, 7)).join(", "))}${lista.length > 31 ? "…" : ""}</dd>` : "");
  const MOTIVO = { COM_EFEITO_FINANCEIRO: "já gerou venda, baixa ou conciliação", CONFERIDO: "já conferido", ARQUIVO_MAIS_ANTIGO: "arquivo mais antigo que o gravado" };
  const alterados = inc.alterados.map((a) => `<details class="alterado"><summary>${esc(dataBR(a.data))} · ${esc(a.tipoRegistro)}${a.idExterno ? ` ${esc(a.idExterno)}` : ""} · ${valor(a.antesCentavos)} → ${valor(a.depoisCentavos)}${a.motivo ? ` ${selo(CORES_COBERTURA, "VERMELHO", `bloqueado: ${MOTIVO[a.motivo] ?? a.motivo}`)}` : ` ${selo(CORES_COBERTURA, "AMARELO", inc.aplicaModificados ? "será atualizado" : "não será aplicado (fonte sem atualização automática)")}`}</summary>
<table class="tabela tabela--compacta"><thead><tr><th scope="col">Campo</th><th scope="col">Antes</th><th scope="col">Depois</th></tr></thead><tbody>${a.camposAlterados.map((c) => `<tr><td>${esc(c.campo)}</td><td>${esc(String(c.antes ?? "—"))}</td><td>${esc(String(c.depois ?? "—"))}</td></tr>`).join("")}</tbody></table></details>`).join("");
  return `<section class="previa-incremental" aria-label="O que esta importação vai mudar">
<h4>O que esta importação vai mudar</h4>
<p>${selo(CORES_COBERTURA, inc.arquivo.situacao === "SEM_ALTERACOES" ? "VERDE" : inc.arquivo.situacao === "COM_BLOQUEIOS" ? "VERMELHO" : "AZUL", inc.arquivo.situacao === "SEM_ALTERACOES" ? "Nada novo: tudo já está importado" : inc.arquivo.situacao === "COM_BLOQUEIOS" ? "Há registros bloqueados para revisão" : "Pronto para aplicar só as diferenças")}</p>
<section class="resumo resumo--compacto">
${cartao("Novos", k.novos)}${cartao("Inalterados", k.inalterados, "Não serão regravados.")}${cartao("Alterados", k.modificados)}${cartao("Bloqueados", k.bloqueados)}${cartao("Ausentes no arquivo", k.ausentes, "Nunca apagados.")}
</section>
<dl class="ficha ficha--compacta">
${datas("Datas novas", inc.resumoDatas.novas)}${datas("Datas já importadas, sem mudança", inc.resumoDatas.jaImportadas)}${datas("Datas alteradas retroativamente", inc.resumoDatas.alteradasRetroativamente)}${datas("Datas com bloqueio", inc.resumoDatas.comBloqueio)}${datas("Datas cobertas sem registros", inc.resumoDatas.semRegistros)}
<dt>Total do período antes</dt><dd>${valor(inc.impacto.antesCentavos)}</dd><dt>Total do período depois</dt><dd>${valor(inc.impacto.depoisCentavos)}</dd>
<dt>Impacto</dt><dd>${valor(inc.impacto.diferencaCentavos)}${inc.impacto.retroativoCentavos ? ` (dos quais ${esc(moeda(inc.impacto.retroativoCentavos))} em ajustes retroativos)` : ""}</dd>
</dl>
${alterados ? `<h5>Registros alterados</h5>${alterados}` : ""}
${diasBloqueados(inc.substituicoesDeDia)}
${inc.ausentes.length ? `<h5>Registros que não aparecem mais</h5><ul class="lista-simples">${inc.ausentes.map((a) => `<li>${esc(dataBR(a.data))} · ${esc(a.tipoRegistro)}${a.idExterno ? ` ${esc(a.idExterno)}` : ""} · ${valor(a.valorCentavos)}</li>`).join("")}</ul><p class="nota">Podem ser cancelamentos posteriores ou arquivo incompleto: continuam gravados até a revisão.</p>` : ""}
</section>`;
}
