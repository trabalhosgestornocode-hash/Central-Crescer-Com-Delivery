// NÚCLEO MENTORADOS — slides da apresentação executiva (HTML puro; vem do SNAPSHOT guardado, nunca recalcula nada
// que não esteja nele). Cada slide responde a UMA pergunta de negócio e tem composição própria; slides sem dado somem
// (ou aparecem como indisponíveis no configurador) — nunca viram slide vazio. Todo número vem do motor de cálculo
// compartilhado com o servidor (nucleoCalc.js); aqui só se compõe, formata e interpreta.

import { escapeHtml as esc } from "./utils.js";
import * as F from "./nucleoFormato.js";
import * as K from "./nucleoCalc.js";
import * as G from "./nucleoGraficosAp.js";
import { interpretar, reducaoRelativa, textoEquivalente } from "./nucleoNarrativa.js";

const ROTULO_FONTE = { importacao: "Planilha", dashboard_ifood: "Dashboard iFood" };
const ROTULO_MODELO = { marketplace: "Marketplace", full_service: "Full Service", misto: "Misto", outro: "Outro modelo" };

/** [id, rótulo no configurador, pergunta de negócio que o slide responde] — ordem padrão da narrativa. */
export const SLIDES = [
  ["capa", "Capa", "Resultados da mentoria"],
  ["jornada", "Jornada da empresa", "Como foi a jornada até aqui?"],
  ["diagnostico", "Diagnóstico anterior", "Onde estávamos antes da mentoria?"],
  ["custos_antes", "Composição dos custos anteriores", "Para onde ia cada R$ 100 vendido?"],
  ["resumo", "Resumo executivo", "O que mudou, em uma página?"],
  ["estrategias", "Ações executadas", "O que foi feito?"],
  ["vendas", "Crescimento das vendas", "Quanto as vendas cresceram?"],
  ["evolucao", "Evolução mensal das vendas", "Como as vendas evoluíram mês a mês?"],
  ["mes_a_mes", "Mês contra mês", "Cada mês superou o mesmo mês do ano anterior?"],
  ["pedidos", "Pedidos", "Quantos pedidos a loja recebeu?"],
  ["ticket", "Ticket médio", "Quanto vale cada pedido?"],
  ["clientes", "Novos clientes", "Quantos clientes novos chegaram?"],
  ["taxas", "Taxas e comissões", "As taxas e comissões pesam menos?"],
  ["servicos", "Serviços e promoções", "Quanto custa cada R$ vendido em promoções?"],
  ["eficiencia", "Eficiência financeira", "Vendemos mais comprometendo menos?"],
  ["logistica", "Logística e mudanças operacionais", "A operação mudou — como ler os números?"],
  ["metas", "Metas e resultados", "Atingimos as metas?"],
  ["oportunidades", "Impacto acumulado e oportunidades", "Qual o impacto acumulado e o que ainda dá para ganhar?"],
  ["plano", "Próximo ciclo", "Para onde vamos no próximo ciclo?"],
];
export const IDS_SLIDES = SLIDES.map(([id]) => id);
/** Indicadores que podem compor o resumo executivo (configurador). */
export const INDICADORES_RESUMO = [
  ["valorVendas", "Vendas no iFood"], ["mediaMensalVendas", "Média mensal de vendas"], ["pctTaxasMaisServicos", "Taxas, comissões, serviços e promoções / vendas"],
  ["pctTaxasComissoes", "Taxas e comissões / vendas"], ["pctServicosPromocoes", "Serviços e promoções / vendas"], ["ticketMedio", "Ticket médio"], ["qtdPedidos", "Pedidos"], ["novosClientes", "Novos clientes"],
];
const RESUMO_PADRAO = ["valorVendas", "pctTaxasMaisServicos", "ticketMedio", "qtdPedidos", "novosClientes", "mediaMensalVendas"];

const tipoDe = (chave) => (K.METRICAS[chave]?.tipo ?? "reais");
const nl2br = (t) => esc(t).replace(/\n/g, "<br>");
const tom = (i) => (i?.leitura === "melhora" ? "bom" : i?.leitura === "piora" ? "ruim" : "neutro");

// ---------------------------------------------------------------------------
// Contexto compartilhado
// ---------------------------------------------------------------------------
/** Resolve período, comparação e séries uma única vez por apresentação. */
export function contextoDosSlides(snap, cfg = {}) {
  const a = snap.analise ?? {}, part = snap.participante ?? {};
  const serie = (snap.serie ?? []).filter((m) => !a.mesCorrente || m.mes < a.mesCorrente);
  const principal = a.comparativos?.[a.comparativoPrincipal]?.ciclo ?? null;
  const padrao = principal ? { atual: { inicio: principal.inicio, fim: principal.fim }, referencia: { inicio: principal.referencia.inicio, fim: principal.referencia.fim } } : null;
  const cp = cfg.periodos;
  const valido = cp?.atual?.inicio && cp?.referencia?.inicio && K.distanciaMeses(cp.atual.inicio, cp.atual.fim) === K.distanciaMeses(cp.referencia.inicio, cp.referencia.fim);
  const periodos = valido ? { atual: cp.atual, referencia: cp.referencia } : padrao;
  const ehPadrao = !!periodos && !!padrao && periodos.atual.inicio === padrao.atual.inicio && periodos.atual.fim === padrao.atual.fim && periodos.referencia.inicio === padrao.referencia.inicio;
  const cmp = periodos ? K.compararIntervalos(serie, periodos.atual, periodos.referencia, a.mudancas ?? []) : null;
  const ind = (k) => cmp?.indicadores.find((i) => i.chave === k) ?? null;
  const refAgg = periodos ? K.agregar(serie, periodos.referencia.inicio, periodos.referencia.fim) : null;
  const atuAgg = periodos ? K.agregar(serie, periodos.atual.inicio, periodos.atual.fim) : null;
  const meses = periodos ? K.listaMeses(periodos.referencia.inicio < periodos.atual.inicio ? periodos.referencia.inicio : periodos.atual.inicio, periodos.atual.fim > periodos.referencia.fim ? periodos.atual.fim : periodos.referencia.fim) : [];
  const porMes = new Map(serie.map((m) => [m.mes, m]));
  const grupoDe = (ym) => (periodos && ym >= periodos.referencia.inicio && ym <= periodos.referencia.fim ? "antes" : periodos && ym >= periodos.atual.inicio && ym <= periodos.atual.fim ? "mentoria" : "fora");
  const pontos = (chave, lista = meses) => lista.map((ym) => ({ mes: ym, valor: K.valorDoMes(porMes.get(ym), chave), grupo: grupoDe(ym) }));
  const marcos = [];
  const entradaYm = part.dataEntrada?.slice(0, 7);
  if (entradaYm && meses.includes(entradaYm) && entradaYm !== meses[0]) marcos.push({ mes: entradaYm, rotulo: "Início da mentoria", tipo: "entrada" });
  for (const m of a.mudancas ?? []) if (meses.includes(m.mes)) marcos.push({ mes: m.mes, rotulo: `${ROTULO_MODELO[m.para] ?? m.para} desde ${F.mesCurto(m.mes)}`, tipo: "mudanca" });
  const rotCiclo = ehPadrao ? principal.rotulo : "Período selecionado";
  const rotRef = ehPadrao ? (principal.referencia.id === "antes" ? "Antes da mentoria" : `Ano anterior`) : "Período de referência";
  return {
    snap, cfg, a, part, serie, periodos, ehPadrao, cmp, ind, refAgg, atuAgg, meses, pontos, marcos, porMes, grupoDe,
    n: cmp?.meses ?? 0, rotCiclo, rotRef,
    ivRef: periodos ? F.intervalo(periodos.referencia.inicio, periodos.referencia.fim) : "", ivAtual: periodos ? F.intervalo(periodos.atual.inicio, periodos.atual.fim) : "",
    compRef: refAgg ? K.composicaoCustos(refAgg) : null, compAtu: atuAgg ? K.composicaoCustos(atuAgg) : null,
    publicos: (snap.registros ?? []).filter((r) => !r.privado),
    parcial: !!principal?.parcial && ehPadrao,
  };
}

// ---------------------------------------------------------------------------
// Peças de composição
// ---------------------------------------------------------------------------
const cab = ({ eyebrow, titulo, resposta = "" }) => `<header class="ap-cab"><p class="ap-sobre">${eyebrow}</p><h2 class="ap-h2">${esc(titulo)}</h2>${resposta ? `<p class="ap-resposta">${resposta}</p>` : ""}</header>`;
const num = (v, t = "l", extra = "") => `<span class="ap-num ap-num--${t} ${extra}">${v ?? F.NA}</span>`;
const chip = (t, tm = "neutro") => `<span class="ap-chip ap-chip--${tm}">${t}</span>`;
const fonteSlide = (texto) => `<details class="ap-fonte"><summary>Fontes e fórmulas</summary><p>${texto}</p></details>`;
const alerta = (t) => `<p class="ap-aviso">${t}</p>`;

function fonteBase(c) {
  const s = c.snap;
  const planilhas = (s.fontes?.importacoes ?? []).map((i) => `Planilha “${esc(i.arquivo)}” (${F.intervalo(i.inicio, i.fim)}, SHA-256 ${esc(i.sha256.slice(0, 12))}…)`).join("; ") || "Sem planilha importada";
  return `${planilhas}; Dashboard iFood: ${s.fontes?.dashboardIfood?.meses ?? 0} mês(es), snapshot mensal oficial. Fonte preferencial: ${esc(ROTULO_FONTE[s.fontes?.preferencial] ?? "—")}. Retrato gerado em ${F.dataBr(s.geradoEm)}.`;
}
function origemPeriodo(c, chave) {
  const i = c.ind(chave); if (!i) return "";
  const t = (f) => `${f.importacao} planilha · ${f.dashboard_ifood} Dashboard iFood${f.semDado ? ` · ${f.semDado} sem dado` : ""}`;
  return ` Meses por origem — referência: ${t(i.fontes.referencia)}; período atual: ${t(i.fontes.atual)}.`;
}
const formulaDe = (c, ...chaves) => chaves.map((k) => c.ind(k)?.formula).filter(Boolean).join(" ");

/** Variação formatada de um indicador comparado (valores: R$ e %; percentuais: p.p.). */
function deltaTxt(i) {
  if (!i?.comparavel) return null;
  if (i.tipo === "percentual") return F.pp(i.pontosPercentuais);
  return `${F.diferencaIndicador(i.tipo, i.variacaoAbsoluta)} · ${F.pctSinal(i.variacaoPercentual)}`;
}
const ppAbs = (v) => (v == null ? null : `${Math.abs(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} p.p.`);
const periodoLinha = (c) => `${esc(c.rotCiclo)} · ${c.ivRef} × ${c.ivAtual}`;

// ---------------------------------------------------------------------------
// Slides
// ---------------------------------------------------------------------------
/**
 * @returns {Array<{id: string, titulo: string, pergunta: string, html: string, notas: string, disponivel: boolean}>}
 */
export function slides(snap, cfg = {}) {
  const c = contextoDosSlides(snap, cfg);
  const lista = [];
  const notas = cfg.notas ?? {};
  const mentor = (id) => (cfg.explicacoes?.[id] ? `<aside class="ap-mentor"><span>Contexto do mentor</span><p>${nl2br(cfg.explicacoes[id])}</p></aside>` : "");
  const add = (id, html, disponivel = true) => {
    const [, rotulo, pergunta] = SLIDES.find(([s]) => s === id);
    lista.push({ id, titulo: rotulo, pergunta, html: `${html}${mentor(id)}`, notas: notas[id] ?? "", disponivel });
  };
  const { a, part, cmp, ind } = c;
  const v = ind("valorVendas");

  // ---- 1. Capa -------------------------------------------------------------------------------------------------
  {
    const partes = String(snap.empresa?.nome ?? "").split(" - ");
    const titulo = partes[0], sub = partes.slice(1).join(" · ");
    const efi = ind("pctTaxasMaisServicos");
    const pontos = c.periodos ? c.pontos("valorVendas") : [];
    add("capa", `<div class="ap-capa">
      <div class="ap-capa__texto">
        <p class="ap-marca"><span></span>Crescer com Delivery</p>
        <p class="ap-sobre">Resultados da mentoria</p>
        <h1 class="ap-h1">${esc(titulo)}</h1>
        ${sub ? `<p class="ap-lead">${esc(sub)}</p>` : ""}
        <ul class="ap-capa__meta">
          ${part.cidade ? `<li><span>Cidade</span><strong>${esc(part.cidade)}${part.uf ? `/${esc(part.uf)}` : ""}</strong></li>` : ""}
          <li><span>Na mentoria desde</span><strong>${F.maiuscula(F.mesLongo(part.dataEntrada))}</strong></li>
          ${part.mentor ? `<li><span>Mentor</span><strong>${esc(part.mentor)}</strong></li>` : ""}
          ${c.periodos ? `<li><span>Período analisado</span><strong>${c.ivRef} × ${c.ivAtual}</strong></li>` : ""}
        </ul>
      </div>
      <div class="ap-capa__painel" aria-label="Resumo dos resultados">
        ${pontos.length > 2 ? `<div class="ap-capa__spark">${G.sparkline(pontos)}</div>` : ""}
        ${v?.comparavel ? `<p class="ap-rot">Vendas no iFood · ${esc(c.rotCiclo)}</p>${num(F.pctSinal(v.variacaoPercentual), "xl", tom(v) === "bom" ? "is-bom" : "")}<p class="ap-sub">${F.reaisSinal(v.variacaoAbsoluta)} em ${F.mesesTxt(c.n)}</p>` : ""}
        ${efi?.comparavel ? `<div class="ap-capa__par"><span>Custos do iFood sobre as vendas</span><strong>${F.pct(efi.referencia)} → ${F.pct(efi.atual)}</strong><em class="${tom(efi) === "bom" ? "is-bom" : ""}">${F.pp(efi.pontosPercentuais)}</em></div>` : ""}
      </div></div>`);
  }

  // ---- 2. Jornada ----------------------------------------------------------------------------------------------
  {
    const cfgAcoes = (cfg.acoes ?? []).map((x) => ({ data: x.data, titulo: x.titulo, descricao: x.descricao, tipo: "acao" }));
    const eventos = [];
    if (part.dataEntrada) eventos.push({ data: part.dataEntrada, titulo: "Início da mentoria", tipo: "entrada" });
    for (const r of c.publicos.filter((x) => ["diagnostico", "estrategia", "mudanca_operacional", "evidencia"].includes(x.tipo))) eventos.push({ data: r.data, titulo: r.titulo, descricao: r.descricao, tipo: r.tipo === "mudanca_operacional" ? "mudanca" : r.tipo });
    eventos.push(...cfgAcoes.filter((x) => x.data && x.titulo));
    const ini = c.periodos ? c.periodos.referencia.inicio : null, fim = c.periodos ? c.periodos.atual.fim : null;
    const total = ini ? K.distanciaMeses(ini, fim) : 0;
    const pos = (iso) => { const ym = iso.slice(0, 7); const i = K.distanciaMeses(ini, ym) - 1; return Math.max(0, Math.min(1, (i + (Number(iso.slice(8, 10)) - 1) / 31) / total)); };
    const dentro = total ? eventos.filter((e) => e.data && e.data.slice(0, 7) >= ini && e.data.slice(0, 7) <= fim).sort((x, y) => x.data.localeCompare(y.data)).slice(0, 9) : [];
    // Posiciona cada marco em (lado, nível) sem sobrepor cartões nem atravessar um cartão com o pino de outro.
    const LARG = 17.5, colocados = [];
    const livre = (lado, nivel, esq, x) => colocados.every((o) => {
      if (o.lado !== lado) return true;
      const sobrepoe = esq < o.esq + LARG + 1 && esq + LARG + 1 > o.esq;
      const pinoDeOutroNoMeu = o.nivel > nivel && o.x > esq - 0.5 && o.x < esq + LARG + 0.5;
      const meuPinoNoDele = nivel > o.nivel && x > o.esq - 0.5 && x < o.esq + LARG + 0.5;
      return !sobrepoe && !pinoDeOutroNoMeu && !meuPinoNoDele;
    });
    const cartoes = dentro.map((e, i) => {
      const x = pos(e.data) * 100, lim = (v) => Math.max(0, Math.min(100 - LARG, v));
      const ladoA = e.tipo === "entrada" ? "cima" : i % 2 ? "baixo" : "cima", ladoB = ladoA === "cima" ? "baixo" : "cima";
      const opcoes = [];
      for (const d of [9, 1, 16.5, 5, 12]) for (const [l, n] of [[ladoA, 1], [ladoB, 1], [ladoA, 2], [ladoB, 2]]) opcoes.push([l, n, lim(x - d)]);
      const [lado, nivel, esq] = opcoes.find(([l, n, q]) => livre(l, n, q, x)) ?? [ladoA, 2, lim(x - 9)];
      colocados.push({ lado, nivel, esq, x });
      return `<li class="ap-evento ap-evento--${e.tipo} ap-evento--${lado} ap-evento--n${nivel}" style="--x:${x}%;--c:${esq}%"><i class="ap-evento__pino"></i><div class="ap-evento__cartao"><span class="ap-evento__data">${F.dataBr(e.data)}</span><strong>${esc(e.titulo)}</strong>${e.descricao && e.tipo !== "entrada" ? `<p>${esc(e.descricao)}</p>` : ""}</div></li>`;
    }).join("");
    const antesW = c.periodos ? (K.distanciaMeses(c.periodos.referencia.inicio, c.periodos.referencia.fim) / total) * 100 : 0;
    const pontos = c.periodos ? c.pontos("valorVendas") : [];
    add("jornada", `${cab({ eyebrow: `${esc(snap.empresa?.nome ?? "")}`, titulo: "Como foi a jornada até aqui?", resposta: `${c.periodos ? `De ${F.mesLongo(c.periodos.referencia.inicio)} a ${F.mesLongo(c.periodos.atual.fim)}: ${F.mesesTxt(total)} de história, com ${dentro.length ? `${dentro.length} marcos registrados` : "marcos ainda não registrados"}.` : ""}` })}
      <div class="ap-corpo ap-jornada">
        <div class="ap-jornada__linha">
          <ul class="ap-jornada__eventos">${cartoes}</ul>
          <div class="ap-jornada__eixo"><span class="ap-jornada__antes" style="width:${antesW}%"><b>${esc(c.rotRef)}</b> ${c.ivRef}</span><span class="ap-jornada__depois"><b>${esc(c.rotCiclo)}</b> ${c.ivAtual}</span></div>
        </div>
        <div class="ap-jornada__vendas"><p class="ap-rot">Vendas mensais no iFood — mesma escala de tempo</p>${G.sparkline(pontos, { classe: "mentoria", largura: 1400, altura: 150 })}</div>
      </div>
      ${fonteSlide(`${fonteBase(c)} Marcos = registros públicos da mentoria (diagnóstico, estratégias, evidências, mudanças operacionais) e ações informadas na montagem da apresentação.`)}`, !!c.periodos);
  }

  // ---- 3. Diagnóstico (Ponto de partida) -----------------------------------------------------------------------
  {
    const ref = c.refAgg, cr = c.compRef;
    const diag = c.publicos.filter((r) => r.tipo === "diagnostico");
    const ok = !!ref && ref.totais.valorVendas.total != null && !!cr;
    let html = "";
    if (ok) {
      const resto = 100 - cr.pctTotal;
      html = `${cab({ eyebrow: `Antes da mentoria · ${c.ivRef}`, titulo: "Onde estávamos antes da mentoria?", resposta: `Vendíamos <strong>${F.reais(ref.totais.valorVendas.total)}</strong> por ano no iFood — e <strong>${F.pct(cr.pctTotal)}</strong> disso já tinha destino certo antes de pagar a operação.` })}
      <div class="ap-corpo ap-diag">
        <section class="ap-diag__vendas">
          <p class="ap-rot">Vendas no iFood · ${F.mesesTxt(ref.totais.valorVendas.mesesComDado)}</p>
          ${num(F.reais(ref.totais.valorVendas.total), "xl")}
          <p class="ap-sub">média de <strong>${F.reais(ref.mediaMensalVendas)}</strong> por mês</p>
          ${G.barrasMensais({ pontos: c.pontos("valorVendas", K.listaMeses(c.periodos.referencia.inicio, c.periodos.referencia.fim)), titulo: "Vendas mensais antes da mentoria", altura: 400, largura: 700, medias: false, rotuloTodas: false })}
          ${diag.length ? `<div class="ap-diag__nota"><span>Diagnóstico do mentor</span><ul>${diag.slice(0, 2).map((r) => `<li><strong>${esc(r.titulo)}</strong>${r.descricao ? ` — ${esc(r.descricao)}` : ""}</li>`).join("")}</ul></div>` : ""}
        </section>
        <section class="ap-diag__custos">
          <p class="ap-rot">Do que foi vendido, quanto já tinha destino</p>
          ${G.empilhada([{ valor: cr.pctTaxas, classe: "taxas", rotulo: "Taxas e comissões" }, { valor: cr.pctServicos, classe: "servicos", rotulo: "Serviços e promoções" }, { valor: resto, classe: "resto", rotulo: "Demais custos e resultado", texto: "Demais custos e resultado" }], { alta: true })}
          <div class="ap-custo-linha"><i class="wf-taxas"></i><span>Taxas e comissões</span><strong>${F.reais(cr.taxas)}</strong><em>${F.pct(cr.pctTaxas)}</em></div>
          <div class="ap-custo-linha"><i class="wf-servicos"></i><span>Serviços e promoções</span><strong>${F.reais(cr.servicos)}</strong><em>${F.pct(cr.pctServicos)}</em></div>
          <div class="ap-total-custo"><span>Total desses custos</span><strong>${F.reais(cr.total)}</strong><em>${F.pct(cr.pctTotal)} das vendas</em></div>
          <p class="ap-leitura">A cada R$ 100 vendidos no iFood, aproximadamente <strong>R$ ${cr.por100.total.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong> eram destinados a taxas, comissões, serviços e promoções — antes dos demais custos da operação.</p>
          <p class="ap-ressalva">O saldo remanescente (${F.pct(resto)}) <strong>não é lucro</strong>: ainda precisa pagar insumos, equipe, aluguel, impostos e os demais custos.${!cr.completo ? ` Calculado sobre ${cr.meses} de ${cr.mesesEsperados} meses com dados completos.` : ""}</p>
        </section>
      </div>
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, "pctTaxasMaisServicos")}${origemPeriodo(c, "valorVendas")}`)}`;
    }
    add("diagnostico", html, ok);
  }

  // ---- 4. Composição dos custos anteriores (R$ 100) ------------------------------------------------------------
  {
    const cr = c.compRef;
    let html = "";
    if (cr) {
      const meses = K.listaMeses(c.periodos.referencia.inicio, c.periodos.referencia.fim);
      const pctMes = c.pontos("pctTaxasMaisServicos", meses);
      const rk = K.rankingMeses(c.serie, c.periodos.referencia.inicio, c.periodos.referencia.fim, "pctTaxasMaisServicos");
      html = `${cab({ eyebrow: `Antes da mentoria · ${c.ivRef}`, titulo: "Para onde ia cada R$ 100 vendido?", resposta: `Em média, <strong>R$ ${cr.por100.total.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong> de cada R$ 100 já saíam em taxas, comissões, serviços e promoções.` })}
      <div class="ap-corpo ap-r100">
        <section class="ap-r100__waffle">
          ${G.waffle([{ valor: cr.por100.taxas, classe: "taxas", rotulo: "taxas e comissões" }, { valor: cr.por100.servicos, classe: "servicos", rotulo: "serviços e promoções" }, { valor: 100 - cr.por100.total, classe: "resto", rotulo: "demais custos e resultado" }])}
          <ul class="ap-legenda ap-legenda--v">
            <li><i class="wf-taxas"></i><span>Taxas e comissões</span><strong>R$ ${cr.por100.taxas.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong></li>
            <li><i class="wf-servicos"></i><span>Serviços e promoções</span><strong>R$ ${cr.por100.servicos.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong></li>
            <li><i class="wf-resto"></i><span>Demais custos e resultado</span><strong>R$ ${(100 - cr.por100.total).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong></li>
          </ul>
        </section>
        <section class="ap-r100__mes">
          <p class="ap-rot">Peso mensal de taxas + serviços sobre as vendas</p>
          ${G.linhaMensal({ meses, series: [{ classe: "antes", pontos: pctMes }], titulo: "Taxas e serviços sobre as vendas, mês a mês, antes da mentoria", fmt: G.fmtPct, altura: 330, largura: 860, meta: cr.pctTotal, metaRotulo: `média ponderada ${F.pct(cr.pctTotal)}` })}
          <div class="ap-estat">
            ${rk.pior ? `<div><span>Mês mais pesado</span><strong>${F.mesCurto(rk.pior.mes)}</strong><em>${F.pct(rk.pior.valor)} das vendas</em></div>` : ""}
            ${rk.melhor ? `<div><span>Mês mais leve</span><strong>${F.mesCurto(rk.melhor.mes)}</strong><em>${F.pct(rk.melhor.valor)} das vendas</em></div>` : ""}
            <div><span>Total do período</span><strong>${F.reais(cr.total)}</strong><em>${F.pct(cr.pctTotal)} de ${F.reais(cr.vendas)}</em></div>
          </div>
        </section>
      </div>
      <p class="ap-ressalva ap-ressalva--base">Cada quadradinho é R$ 1 de cada R$ 100 vendidos (arredondado). O que sobra após taxas e serviços <strong>não é lucro</strong>.</p>
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, "pctTaxasMaisServicos")}`)}`;
    }
    add("custos_antes", html, !!cr);
  }

  // ---- 5. Resumo executivo -------------------------------------------------------------------------------------
  {
    const escolhidos = (cfg.indicadoresResumo?.length ? cfg.indicadoresResumo : RESUMO_PADRAO).map(ind).filter((i) => i && (i.comparavel || (cfg.ocultarIndisponiveis === false && i.atual != null))).slice(0, 5);
    const efi = ind("pctTaxasMaisServicos");
    const tile = (i, hero) => {
      const big = i.comparavel ? (i.tipo === "percentual" ? F.pp(i.pontosPercentuais) : F.pctSinal(i.variacaoPercentual)) : F.valorIndicador(i.tipo, i.atual);
      return `<article class="ap-tile${hero ? " ap-tile--hero" : ""} ap-tile--${tom(i)}">
        <p class="ap-rot">${esc(i.rotulo)}</p>${num(big, hero ? "xl" : "l")}
        <p class="ap-tile__de">${i.comparavel ? `${F.valorIndicador(i.tipo, i.referencia)} <i>→</i> <strong>${F.valorIndicador(i.tipo, i.atual)}</strong>` : `<em>${esc(i.motivo ?? "sem comparação")}</em>`}</p>
        ${i.comparavel && i.tipo !== "percentual" ? `<p class="ap-tile__d">${F.diferencaIndicador(i.tipo, i.variacaoAbsoluta)}${i.mediaMensal && i.diferencaMedia != null && i.tipo !== "quantidade" ? ` · ${F.diferencaIndicador(i.tipo, i.diferencaMedia)}/mês` : ""}</p>` : ""}
        ${i.comparavel && i.tipo === "percentual" && i.efeitoProporcionalCentavos != null ? `<p class="ap-tile__d">equivale a ${F.reais(Math.abs(i.efeitoProporcionalCentavos))} sobre as vendas do período<small> (simulação)</small></p>` : ""}
      </article>`;
    };
    const resumoAuto = v?.comparavel && efi?.comparavel ? `Entre ${c.ivRef} e ${c.ivAtual}, as vendas no iFood ${v.variacaoAbsoluta >= 0 ? "cresceram" : "caíram"} <strong>${F.pctSinal(v.variacaoPercentual)}</strong> e o peso de taxas, comissões, serviços e promoções sobre elas foi de <strong>${F.pct(efi.referencia)}</strong> para <strong>${F.pct(efi.atual)}</strong> (${F.pp(efi.pontosPercentuais)}). Os números mostram o que mudou; as ações que o sustentam estão nos próximos slides.` : "";
    add("resumo", `${cab({ eyebrow: periodoLinha(c), titulo: "O que mudou, em uma página?", resposta: "" })}
      <div class="ap-corpo ap-resumo">${escolhidos.length ? `<div class="ap-resumo__grade ap-resumo__grade--${Math.min(escolhidos.length, 5)}">${escolhidos.map((i, k) => tile(i, k === 0)).join("")}</div>` : ""}
      <p class="ap-resumo__leitura">${cfg.observacoes ? nl2br(cfg.observacoes) : resumoAuto}</p></div>
      ${fonteSlide(`${fonteBase(c)} Percentuais = Σ componente ÷ Σ vendas (ponderado); variação em p.p. para percentuais e % para valores.`)}`, escolhidos.length > 0);
  }

  // ---- 6. Ações executadas -------------------------------------------------------------------------------------
  {
    const regs = c.publicos.filter((r) => ["estrategia", "evidencia", "mudanca_operacional"].includes(r.tipo)).map((r) => ({ data: r.data, titulo: r.titulo, descricao: r.descricao, tag: r.tipo === "evidencia" ? "Evidência" : r.tipo === "mudanca_operacional" ? `Mudança · ${ROTULO_MODELO[r.modeloAnterior] ?? "—"} → ${ROTULO_MODELO[r.modeloNovo] ?? ""}` : "Estratégia" }));
    const acoes = (cfg.acoes ?? []).filter((x) => x.titulo).map((x) => ({ data: x.data, titulo: x.titulo, descricao: x.descricao, tag: "Ação executada" }));
    const todas = [...regs, ...acoes].sort((x, y) => String(x.data ?? "").localeCompare(String(y.data ?? "")));
    const mostrar = todas.slice(0, 8);
    add("estrategias", `${cab({ eyebrow: "O que foi feito", titulo: "O que foi feito?", resposta: `${todas.length} ${todas.length === 1 ? "ação registrada" : "ações registradas"} ao longo da mentoria.` })}
      <div class="ap-corpo ap-acoes ap-acoes--${Math.min(mostrar.length, 8)}">${mostrar.map((x, i) => `<article class="ap-acao"><span class="ap-acao__n">${String(i + 1).padStart(2, "0")}</span><p class="ap-acao__meta">${x.data ? F.dataBr(x.data) : ""} · ${esc(x.tag)}</p><h3>${esc(x.titulo)}</h3>${x.descricao ? `<p>${esc(x.descricao)}</p>` : ""}</article>`).join("")}</div>
      ${todas.length > 8 ? `<p class="ap-ressalva ap-ressalva--base">+ ${todas.length - 8} registros na aba Evolução da mentoria.</p>` : ""}
      <p class="ap-ressalva ap-ressalva--base">As ações aparecem ao lado dos resultados para dar contexto; os números mostram o que mudou, sem afirmar que uma única ação foi a causa.</p>`, todas.length > 0);
  }

  // ---- 7. Vendas -----------------------------------------------------------------------------------------------
  {
    const mm = ind("mediaMensalVendas");
    let html = "";
    if (v?.comparavel) {
      html = `${cab({ eyebrow: periodoLinha(c), titulo: "Quanto as vendas cresceram?", resposta: `${esc(interpretar(v, { meses: c.n }).texto)}` })}
      <div class="ap-corpo ap-vendas">
        <section class="ap-vendas__heroi">
          ${num(F.pctSinal(v.variacaoPercentual), "xxl", tom(v) === "bom" ? "is-bom" : "")}
          <p class="ap-sub">de crescimento nas vendas no iFood</p>
          <dl class="ap-dl">
            <div><dt>Diferença no período</dt><dd>${F.reaisSinal(v.variacaoAbsoluta)}</dd></div>
            ${mm?.comparavel ? `<div><dt>Diferença na média mensal</dt><dd>${F.reaisSinal(mm.variacaoAbsoluta)}</dd></div>` : ""}
            <div><dt>Meses comparados</dt><dd>${c.n}${c.parcial ? " (ciclo parcial)" : ""}</dd></div>
          </dl>
        </section>
        <section class="ap-vendas__graf"><p class="ap-rot">Total do período</p>${G.barrasPar({ titulo: "Vendas totais: antes e durante a mentoria", itens: [{ rotulo: "Antes", sub: c.ivRef, valor: v.referencia, grupo: "antes", rotuloValor: F.reaisCompacto(v.referencia) }, { rotulo: "Durante", sub: c.ivAtual, valor: v.atual, grupo: "mentoria", rotuloValor: F.reaisCompacto(v.atual) }], altura: 500, largura: 460, larguraBarra: 150 })}</section>
        <section class="ap-vendas__graf"><p class="ap-rot">Média por mês</p>${mm?.comparavel ? G.barrasPar({ titulo: "Média mensal de vendas", itens: [{ rotulo: "Antes", valor: mm.referencia, grupo: "antes", rotuloValor: F.reaisCompacto(mm.referencia) }, { rotulo: "Durante", valor: mm.atual, grupo: "mentoria", rotuloValor: F.reaisCompacto(mm.atual) }], altura: 500, largura: 460, larguraBarra: 150 }) : ""}</section>
      </div>
      <p class="ap-ressalva ap-ressalva--base">Valor das vendas no extrato do iFood — <strong>não é o faturamento total</strong> da empresa. A comparação mostra o que mudou entre os períodos; as ações que contribuíram estão no slide de ações.${c.parcial ? " Ciclo em curso, comparado aos mesmos meses do ano anterior." : ""}</p>
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, "valorVendas", "mediaMensalVendas")} Crescimento = (Σ período atual − Σ referência) ÷ Σ referência.${origemPeriodo(c, "valorVendas")}`)}`;
    }
    add("vendas", html, !!v?.comparavel);
  }

  // ---- 8. Evolução mensal --------------------------------------------------------------------------------------
  {
    const pts = c.periodos ? c.pontos("valorVendas") : [];
    const tem = pts.some((p) => p.valor != null);
    let html = "";
    if (tem) {
      const rkA = K.rankingMeses(c.serie, c.periodos.atual.inicio, c.periodos.atual.fim, "valorVendas");
      const rkR = K.rankingMeses(c.serie, c.periodos.referencia.inicio, c.periodos.referencia.fim, "valorVendas");
      const mm = ind("mediaMensalVendas");
      html = `${cab({ eyebrow: "Mês a mês", titulo: "Como as vendas evoluíram mês a mês?", resposta: mm?.comparavel ? `A média mensal passou de <strong>${F.reais(mm.referencia)}</strong> para <strong>${F.reais(mm.atual)}</strong> (${F.pctSinal(mm.variacaoPercentual)}).` : "" })}
      <div class="ap-corpo ap-evolucao">
        <div class="ap-estat ap-estat--topo">
          ${mm?.comparavel ? `<div><span>Média mensal</span><strong>${F.reais(mm.referencia)} → ${F.reais(mm.atual)}</strong><em class="is-bom">${F.reaisSinal(mm.variacaoAbsoluta)} por mês</em></div>` : ""}
          ${rkA.melhor ? `<div><span>Melhor mês do período</span><strong>${F.mesCurto(rkA.melhor.mes)} · ${F.reais(rkA.melhor.valor)}</strong></div>` : ""}
          ${rkR.melhor ? `<div><span>Melhor mês antes</span><strong>${F.mesCurto(rkR.melhor.mes)} · ${F.reais(rkR.melhor.valor)}</strong></div>` : ""}
          ${rkA.pior ? `<div><span>Menor mês do período</span><strong>${F.mesCurto(rkA.pior.mes)} · ${F.reais(rkA.pior.valor)}</strong></div>` : ""}
        </div>
        <ul class="ap-legenda"><li><i class="wf-antes"></i>${esc(c.rotRef)}</li><li><i class="wf-mentoria"></i>${esc(c.rotCiclo)}</li><li><i class="wf-vazio"></i>Não informado</li></ul>
        ${G.barrasMensais({ pontos: pts, titulo: "Vendas mensais no iFood, antes e durante a mentoria", marcos: c.marcos, altura: 470 })}
        <div class="nm-dica" role="status" aria-live="polite" hidden></div>
      </div>
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, "valorVendas")} Linhas tracejadas = média dos meses com vendas informadas em cada período.`)}`;
    }
    add("evolucao", html, tem);
  }

  // ---- 9. Mês contra mês ---------------------------------------------------------------------------------------
  {
    const s = v?.serieAlinhada ?? [];
    const validos = s.filter((x) => x.atual != null && x.referencia);
    let html = "";
    if (validos.length >= 2) {
      const deltas = validos.map((x) => ({ ...x, d: ((x.atual - x.referencia) / Math.abs(x.referencia)) * 100 }));
      const acima = deltas.filter((x) => x.d > 0).length;
      const maior = deltas.reduce((m, x) => (x.d > m.d ? x : m)), menor = deltas.reduce((m, x) => (x.d < m.d ? x : m));
      html = `${cab({ eyebrow: `Cada mês contra o mesmo mês do ano anterior · ${c.ivAtual} × ${c.ivRef}`, titulo: "Cada mês superou o mesmo mês do ano anterior?", resposta: `<strong>${acima} de ${validos.length} meses</strong> ficaram acima do mesmo mês do ano anterior.` })}
      <div class="ap-corpo ap-mm">
        <div class="ap-estat ap-estat--topo">
          <div><span>Maior alta</span><strong>${F.mesCurto(maior.mesAtual)} · ${F.pctSinal(maior.d, 1)}</strong></div>
          <div><span>${menor.d >= 0 ? "Menor alta" : "Maior queda"}</span><strong>${F.mesCurto(menor.mesAtual)} · ${F.pctSinal(menor.d, 1)}</strong></div>
          <div><span>Meses acima</span><strong>${acima} de ${validos.length}</strong></div>
        </div>
        <ul class="ap-legenda"><li><i class="wf-antes"></i>Mesmo mês, um ano antes</li><li><i class="wf-mentoria"></i>Mês do período atual</li></ul>
        ${G.colunasAlinhadas({ pontos: s, titulo: "Vendas de cada mês contra o mesmo mês do ano anterior", rotuloRef: "Ano anterior", rotuloAtual: "Período atual", altura: 470 })}
        <div class="nm-dica" role="status" aria-live="polite" hidden></div>
      </div>
      ${fonteSlide(`${fonteBase(c)} Variação do mês = (vendas do mês − vendas do mesmo mês do ano anterior) ÷ vendas do mesmo mês do ano anterior. Meses sem dado em um dos lados ficam sem variação.`)}`;
    }
    add("mes_a_mes", html, validos.length >= 2);
  }

  // ---- 10–12. Desempenho (pedidos, ticket, novos clientes) -----------------------------------------------------
  const desempenho = ({ id, chave, titulo, rotuloHeroi, graf, fmt, eyebrow }) => {
    const i = ind(chave);
    const mesesAtual = c.periodos ? K.listaMeses(c.periodos.atual.inicio, c.periodos.atual.fim) : [];
    const pts = c.periodos ? c.pontos(chave, mesesAtual) : [];
    const comDado = pts.filter((p) => p.valor != null);
    let html = "";
    if (comDado.length) {
      const interp = interpretar(i, { meses: c.n });
      const total = chave === "ticketMedio" ? i?.atual : comDado.reduce((s, p) => s + p.valor, 0);
      const heroi = i?.comparavel ? F.pctSinal(i.variacaoPercentual) : null;
      html = `${cab({ eyebrow: eyebrow ?? periodoLinha(c), titulo, resposta: esc(interp.texto) })}
      <div class="ap-corpo ap-desemp">
        <section class="ap-desemp__heroi">
          <p class="ap-rot">${esc(rotuloHeroi)}</p>${num(chave === "ticketMedio" ? F.reais(total) : F.num(total), "xl")}
          <p class="ap-sub">${F.mesesTxt(comDado.length)} com dado${comDado.length < mesesAtual.length ? ` de ${mesesAtual.length}` : ""}</p>
          ${i?.comparavel ? `<div class="ap-comp-mini"><span>Antes</span><strong>${fmt(i.referencia)}</strong><span>Variação</span><strong class="${tom(i) === "bom" ? "is-bom" : tom(i) === "ruim" ? "is-ruim" : ""}">${heroi}</strong></div>` : alerta(`Sem comparação com o período anterior: ${esc(i?.motivo ?? "dados insuficientes")}`)}
        </section>
        <section class="ap-desemp__graf"><p class="ap-rot">${esc(rotuloHeroi)} por mês</p>${graf(pts, i)}<div class="nm-dica" role="status" aria-live="polite" hidden></div></section>
      </div>
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, chave)} Origem: aba Desempenho do iFood (planilha ou Dashboard iFood, conforme o mês).${origemPeriodo(c, chave)}`)}`;
    }
    add(id, html, comDado.length > 0);
  };
  desempenho({ id: "pedidos", chave: "qtdPedidos", titulo: "Quantos pedidos a loja recebeu?", rotuloHeroi: "Pedidos no iFood", fmt: F.num, graf: (pts) => G.barrasMensais({ pontos: pts, titulo: "Pedidos por mês", fmt: G.fmtNum, medias: false, altura: 520, largura: 900, rotuloTodas: pts.length <= 8 }) });
  desempenho({ id: "ticket", chave: "ticketMedio", titulo: "Quanto vale cada pedido?", rotuloHeroi: "Ticket médio do período", fmt: F.reais, graf: (pts) => {
    const ref = snap.metas?.referencia?.ticketMedio;
    return G.linhaMensal({ meses: pts.map((p) => p.mes), series: [{ classe: "mentoria", pontos: pts }], titulo: "Ticket médio por mês", fmt: (x) => F.reais(x), altura: 520, largura: 900, faixa: ref ? { min: ref.minimo * 100, max: ref.ideal * 100, rotulo: `referência: ${F.reais(ref.minimo * 100)} a ${F.reais(ref.ideal * 100)}` } : null, destacar: false });
  } });
  desempenho({ id: "clientes", chave: "novosClientes", titulo: "Quantos clientes novos chegaram?", rotuloHeroi: "Novos clientes", fmt: F.num, graf: (pts) => G.barrasMensais({ pontos: pts, titulo: "Novos clientes por mês", fmt: G.fmtNum, medias: false, altura: 520, largura: 900, rotuloTodas: pts.length <= 8 }) });

  // ---- 13. Taxas e comissões -----------------------------------------------------------------------------------
  {
    const t = ind("taxasComissoes"), tp = ind("pctTaxasComissoes");
    let html = "";
    if (t?.comparavel && tp?.comparavel) {
      const interp = interpretar(t);
      const meses = c.periodos ? K.listaMeses(c.periodos.atual.inicio, c.periodos.atual.fim) : [];
      html = `${cab({ eyebrow: periodoLinha(c), titulo: "As taxas e comissões pesam menos?", resposta: esc(interp.texto) })}
      <div class="ap-corpo ap-abs">
        <section class="ap-abs__reais"><p class="ap-rot">Em reais</p>
          ${G.barrasPar({ titulo: "Taxas e comissões em reais", itens: [{ rotulo: "Antes", valor: t.referencia, grupo: "antes", rotuloValor: F.reaisCompacto(t.referencia) }, { rotulo: "Durante", valor: t.atual, grupo: "mentoria", rotuloValor: F.reaisCompacto(t.atual) }], altura: 330 })}
          <p class="ap-delta ap-delta--neutro">${F.reaisSinal(t.variacaoAbsoluta)} · ${F.pctSinal(t.variacaoPercentual)}</p></section>
        <section class="ap-abs__prop"><p class="ap-rot">Sobre as vendas</p>
          <div class="ap-duo-pct"><div><span>Antes</span>${num(F.pct(tp.referencia), "l")}</div><i>→</i><div><span>Durante</span>${num(F.pct(tp.atual), "l", tom(tp) === "bom" ? "is-bom" : "")}</div></div>
          <p class="ap-delta ap-delta--${tom(tp)}">${F.pp(tp.pontosPercentuais)}</p>
          ${G.linhaMensal({ meses, series: [{ classe: "antes", pontos: tp.serieAlinhada.map((x) => ({ mes: x.mesAtual, valor: x.referencia })) }, { classe: "mentoria", pontos: tp.serieAlinhada.map((x) => ({ mes: x.mesAtual, valor: x.atual })) }], titulo: "Taxas e comissões sobre as vendas, mês a mês", fmt: G.fmtPct, altura: 250, largura: 760, destacar: false })}
          <ul class="ap-legenda"><li><i class="wf-antes"></i>Mesmo mês, um ano antes</li><li><i class="wf-mentoria"></i>Período atual</li></ul>
        </section>
      </div>
      <p class="ap-leitura ap-leitura--base">${t.variacaoAbsoluta > 0 && tp.pontosPercentuais < 0 ? "<strong>Crescer em reais não é piorar:</strong> as comissões acompanham as vendas. O que importa para a margem é o peso proporcional." : "Crescimento absoluto e peso proporcional contam histórias diferentes — leia os dois."}</p>
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, "taxasComissoes", "pctTaxasComissoes")}${origemPeriodo(c, "taxasComissoes")}`)}`;
    }
    add("taxas", html, !!(t?.comparavel && tp?.comparavel));
  }

  // ---- 14. Serviços e promoções --------------------------------------------------------------------------------
  {
    const s = ind("servicosPromocoes"), sp = ind("pctServicosPromocoes");
    let html = "";
    if (s?.comparavel && sp?.comparavel) {
      const meta = snap.metas?.maximos?.servicosPromocoes ?? null;
      const meses = K.listaMeses(c.periodos.atual.inicio, c.periodos.atual.fim);
      const ratio = (p) => (p ? Math.round((100 / p) * 100) / 100 : null);
      const rRef = ratio(sp.referencia), rAtu = ratio(sp.atual);
      const acima = meta != null ? sp.serieAlinhada.filter((x) => x.atual != null && x.atual > meta) : [];
      html = `${cab({ eyebrow: periodoLinha(c), titulo: "Quanto custa cada R$ vendido em promoções?", resposta: esc(interpretar(s).texto) })}
      <div class="ap-corpo ap-serv">
        <section class="ap-serv__heroi">
          <p class="ap-rot">R$ vendidos para cada R$ 1 em serviços e promoções</p>
          <div class="ap-serv__ratio"><div><span>Antes</span>${num(`R$ ${rRef.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`, "l")}</div><i>→</i><div><span>Durante</span>${num(`R$ ${rAtu.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`, "l", rAtu > rRef ? "is-bom" : "")}</div></div>
          <p class="ap-sub">${rAtu > rRef ? "Cada R$ 1 investido hoje acompanha mais vendas" : "Cada R$ 1 investido acompanha menos vendas"} — relação, não causa.</p>
          <dl class="ap-dl"><div><dt>Em reais</dt><dd>${F.reais(s.referencia)} → ${F.reais(s.atual)}</dd></div><div><dt>Sobre as vendas</dt><dd>${F.pct(sp.referencia)} → ${F.pct(sp.atual)} (${F.pp(sp.pontosPercentuais)})</dd></div></dl>
        </section>
        <section class="ap-serv__graf"><p class="ap-rot">Peso mensal de serviços e promoções sobre as vendas</p>
          ${G.linhaMensal({ meses, series: [{ classe: "antes", pontos: sp.serieAlinhada.map((x) => ({ mes: x.mesAtual, valor: x.referencia })) }, { classe: "mentoria", pontos: sp.serieAlinhada.map((x) => ({ mes: x.mesAtual, valor: x.atual })) }], titulo: "Serviços e promoções sobre as vendas", fmt: G.fmtPct, meta, altura: 520, largura: 900, destacar: false })}
          <ul class="ap-legenda"><li><i class="wf-antes"></i>Mesmo mês, um ano antes</li><li><i class="wf-mentoria"></i>Período atual</li>${meta != null ? `<li><i class="wf-meta"></i>Meta máxima</li>` : ""}</ul>
          ${acima.length ? alerta(`Acima da meta de ${F.pct(meta, 0)} em ${acima.map((x) => `${F.mesCurto(x.mesAtual)} (${F.pct(x.atual)})`).join(", ")}.`) : ""}
          <div class="nm-dica" role="status" aria-live="polite" hidden></div></section>
      </div>
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, "servicosPromocoes", "pctServicosPromocoes")} R$ vendidos por R$ 1 = 100 ÷ (serviços e promoções ÷ vendas × 100).${origemPeriodo(c, "servicosPromocoes")}`)}`;
    }
    add("servicos", html, !!(s?.comparavel && sp?.comparavel));
  }

  // ---- 15. Eficiência financeira -------------------------------------------------------------------------------
  {
    const e = ind("pctTaxasMaisServicos");
    const cr = c.compRef, ca = c.compAtu;
    let html = "";
    if (e?.comparavel && cr && ca) {
      const rel = reducaoRelativa(e.referencia, e.atual);
      const eq = textoEquivalente(e, { vendasAtual: c.atuAgg.totais.valorVendas.total });
      const meses = K.listaMeses(c.periodos.atual.inicio, c.periodos.atual.fim);
      const linha = (rotulo, comp, cls) => `<div class="ap-r100-linha"><span>${rotulo}</span>${G.empilhada([{ valor: comp.pctTaxas, classe: "taxas", rotulo: "Taxas", texto: F.pct(comp.pctTaxas, 1) }, { valor: comp.pctServicos, classe: "servicos", rotulo: "Serviços", texto: F.pct(comp.pctServicos, 1) }, { valor: 100 - comp.pctTotal, classe: "resto", rotulo: "Demais", texto: `Demais · ${F.pct(100 - comp.pctTotal, 1)}` }], { alta: true })}<strong class="${cls}">${F.pct(comp.pctTotal)}</strong></div>`;
      // Saldo após taxas, comissões, serviços e promoções (vendas − esses custos). NÃO é lucro: faltam insumos, equipe, aluguel etc.
      const sv = K.variacao(ca.restante, cr.restante);
      const saldo = `<div class="ap-saldo"><p class="ap-rot">Saldo após taxas, comissões, serviços e promoções</p>
        <div class="ap-saldo__duo"><div><span>Antes</span><strong>${F.reais(cr.restante)}</strong></div><div><span>Durante</span><strong>${F.reais(ca.restante)}</strong></div><div class="is-bom"><span>Diferença</span><strong>${F.reais(sv.absoluta)}</strong><em>${F.pctSinal(sv.percentual)}</em></div></div>
        <p class="ap-saldo__nota"><strong>Não é lucro líquido:</strong> ainda faltam insumos, equipe, aluguel, impostos e demais custos.${!cr.completo || !ca.completo ? ` Calculado só nos meses com vendas, taxas e serviços (${cr.meses}/${cr.mesesEsperados} antes; ${ca.meses}/${ca.mesesEsperados} durante).` : ""}</p></div>`;
      const mud = c.a.mudancas ?? [];
      html = `${cab({ eyebrow: periodoLinha(c), titulo: "Vendemos mais comprometendo menos?", resposta: `${v?.comparavel ? `Vendas <strong>${F.pctSinal(v.variacaoPercentual)}</strong> e, ao mesmo tempo, ` : ""}o peso de taxas, comissões, serviços e promoções caiu <strong>${ppAbs(e.pontosPercentuais)}</strong>.` })}
      <div class="ap-corpo ap-efi">
        <section class="ap-efi__heroi">
          <p class="ap-rot">Taxas + comissões + serviços + promoções ÷ vendas</p>
          <div class="ap-efi__duo"><div><span>Antes</span>${num(F.pct(e.referencia), "xl")}</div><i>→</i><div><span>Durante</span>${num(F.pct(e.atual), "xl", "is-bom")}</div></div>
          <div class="ap-efi__chips">${chip(`${F.pp(e.pontosPercentuais)}`, tom(e))}${rel != null ? chip(`${F.pctSinal(rel)} em termos relativos`, tom(e)) : ""}</div>
        </section>
        <section class="ap-efi__r100"><p class="ap-rot">A cada R$ 100 vendidos</p>${linha("Antes", cr, "")}${linha("Durante", ca, "is-bom")}</section>
        <section class="ap-efi__graf"><p class="ap-rot">Peso mensal (período atual × mesmo mês do ano anterior)</p>${G.linhaMensal({ meses, series: [{ classe: "antes", pontos: e.serieAlinhada.map((x) => ({ mes: x.mesAtual, valor: x.referencia })) }, { classe: "mentoria", pontos: e.serieAlinhada.map((x) => ({ mes: x.mesAtual, valor: x.atual })) }], titulo: "Peso mensal de taxas, comissões, serviços e promoções", fmt: G.fmtPct, altura: 330, largura: 900, meta: snap.metas?.maximos?.taxasMaisServicos ?? null, destacar: false })}<div class="nm-dica" role="status" aria-live="polite" hidden></div></section>
        <section class="ap-efi__eq"><p class="ap-rot">Em reais — simulação e saldo</p>
          ${eq ? `<div class="ap-eq"><div><span>Se o peso fosse ${F.pct(e.referencia)}</span><strong>${F.reais(eq.aMesmaTaxa)}</strong></div><div><span>Peso realizado (${F.pct(e.atual)})</span><strong>${F.reais(eq.realizado)}</strong></div><div class="ap-eq__dif"><span>Diferença proporcional</span><strong>${F.reais(eq.diferenca)}</strong></div></div>` : ""}
          <p class="ap-eq__nota"><strong>Não é economia comprovada:</strong> é a mesma regra de três aplicada às vendas do período.</p>
          ${saldo}</section>
      </div>
      ${mud.length ? `<p class="ap-ressalva ap-ressalva--base"><strong>Contexto operacional:</strong> ${esc(mud.map((m) => m.texto).join("; "))}. Os custos de entregadores não entram neste indicador e não são comparáveis entre os modelos.</p>` : ""}
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, "pctTaxasMaisServicos")} Redução relativa = (atual − referência) ÷ referência. Simulação = (referência % − atual %) × vendas do período atual. Saldo = vendas − taxas e comissões − serviços e promoções, nos meses com os três valores (não é lucro).`)}`;
    }
    add("eficiencia", html, !!(e?.comparavel && cr && ca));
  }

  // ---- 16. Logística e mudanças operacionais -------------------------------------------------------------------
  {
    const muds = a.mudancas ?? [];
    const ent = c.periodos ? c.pontos("taxasEntregadores") : [];
    const temEnt = ent.some((p) => p.valor != null);
    let html = "";
    if (muds.length || temEnt) {
      const pctEnt = c.periodos ? c.pontos("pctTaxasEntregadores") : [];
      const m0 = muds[0];
      html = `${cab({ eyebrow: "Logística", titulo: "A operação mudou — como ler os números?", resposta: m0 ? `${esc(m0.texto)}. A partir daí, os custos de entregadores deixam de ser comparáveis.` : "Custos de entregadores no período." })}
      <div class="ap-corpo ap-log">
        <section class="ap-log__modelo">
          ${m0 ? `<div class="ap-transicao"><div><span>Antes</span><strong>${esc(ROTULO_MODELO[m0.de] ?? "Modelo anterior")}</strong></div><i>→</i><div><span>${esc(F.mesLongo(m0.mes))}</span><strong>${esc(ROTULO_MODELO[m0.para] ?? m0.para)}</strong></div></div>` : ""}
          <ul class="ap-regras">
            <li><b>Comparável</b> Vendas, pedidos, ticket, taxas e comissões, serviços e promoções.</li>
            <li><b>Não comparável</b> Taxas dos entregadores e o total que as inclui: a loja deixou de pagá-las, e isso <em>não é economia</em>.</li>
          </ul>
        </section>
        <section class="ap-log__graf"><p class="ap-rot">Taxas de entregadores sobre as vendas, mês a mês</p>
          ${temEnt ? G.barrasMensais({ pontos: pctEnt, titulo: "Entregadores sobre as vendas por mês", fmt: G.fmtPct, medias: false, marcos: c.marcos.filter((m) => m.tipo === "mudanca"), altura: 380, largura: 900, rotuloTodas: false }) : `<p class="ap-vazio">Sem taxas de entregadores informadas no período.</p>`}
          <div class="nm-dica" role="status" aria-live="polite" hidden></div></section>
      </div>
      ${fonteSlide(`${fonteBase(c)} ${formulaDe(c, "pctTaxasEntregadores")} A mudança de modelo vem do registro “mudança operacional” da mentoria; meses sem taxa de entregadores aparecem tracejados (ausência ≠ zero).`)}`;
    }
    add("logistica", html, !!(muds.length || temEnt));
  }

  // ---- 17. Metas -----------------------------------------------------------------------------------------------
  {
    const metas = a.metas ?? [];
    const topo = Math.max(0, ...metas.map((m) => Math.max(m.meta ?? 0, m.realizado ?? 0)));
    add("metas", `${cab({ eyebrow: "Ciclo em destaque", titulo: "Atingimos as metas?", resposta: metas.length ? `${metas.filter((m) => m.dentro === true && !m.contexto).length} de ${metas.filter((m) => !m.contexto && m.dentro != null).length} metas avaliáveis dentro do limite.` : "" })}
      <div class="ap-corpo ap-metas">${metas.map((m) => `<article class="ap-meta2 ${m.contexto || m.dentro == null ? "" : m.dentro ? "ap-meta2--ok" : "ap-meta2--fora"}">
        <div class="ap-meta2__tit"><h3>${esc(m.rotulo)}</h3>${m.contexto ? chip("Não avaliável", "neutro") : m.dentro == null ? chip("Sem dado", "neutro") : m.dentro ? chip("Dentro da meta", "bom") : chip(`${F.pp(m.diferencaPp)} acima`, "ruim")}</div>
        <div class="ap-meta2__nums"><div><span>Realizado</span>${num(F.pct(m.realizado), "m")}</div><div><span>Meta (máximo)</span>${num(F.pct(m.meta, 0), "m")}</div></div>
        ${G.trilhaMeta({ meta: m.meta, realizado: m.realizado, dentro: m.contexto ? null : m.dentro, max: topo })}
        ${m.contexto ? `<p class="ap-meta2__ctx">${esc(m.contexto)}</p>` : ""}</article>`).join("")}</div>
      ${fonteSlide(`${fonteBase(c)} Metas da planilha (rótulos “Até X%”) e metas registradas pelo mentor (estas prevalecem). Realizado = percentual ponderado do ciclo em destaque.`)}`, metas.length > 0);
  }

  // ---- 18. Impacto acumulado e oportunidades -------------------------------------------------------------------
  {
    const ult3 = c.serie.filter((m) => m.valorVendas != null).slice(-3);
    const fatos = [];
    const mx = snap.metas?.maximos ?? {};
    if (ult3.length && mx.servicosPromocoes != null) {
      const acima = ult3.filter((m) => m.servicosPromocoes != null && (m.servicosPromocoes / m.valorVendas) * 100 > mx.servicosPromocoes);
      if (acima.length) fatos.push(`Serviços e promoções acima de ${F.pct(mx.servicosPromocoes, 0)} das vendas em ${acima.map((m) => `${F.mesCurto(m.mes)} (${F.pct((m.servicosPromocoes / m.valorVendas) * 100)})`).join(", ")}.`);
    }
    if (ult3.length && mx.taxasComissoes != null) {
      const acima = ult3.filter((m) => m.taxasComissoes != null && (m.taxasComissoes / m.valorVendas) * 100 > mx.taxasComissoes);
      if (acima.length) fatos.push(`Taxas e comissões acima de ${F.pct(mx.taxasComissoes, 0)} em ${acima.map((m) => `${F.mesCurto(m.mes)} (${F.pct((m.taxasComissoes / m.valorVendas) * 100)})`).join(", ")}.`);
    }
    // Acumulado da diferença de vendas contra o mesmo mês do ano anterior (fato medido, não atribuição).
    const acum = []; let soma = 0;
    for (const x of v?.serieAlinhada ?? []) { if (x.atual != null && x.referencia != null) { soma += x.atual - x.referencia; acum.push({ mes: x.mesAtual, valor: soma }); } }
    const e = ind("pctTaxasMaisServicos");
    const eq = e?.comparavel ? textoEquivalente(e, { vendasAtual: c.atuAgg.totais.valorVendas.total }) : null;
    const temAcum = acum.length >= 2;
    add("oportunidades", `${cab({ eyebrow: "Impacto acumulado", titulo: "Qual o impacto acumulado e o que ainda dá para ganhar?", resposta: temAcum ? `Vendas acumuladas <strong>${F.reaisSinal(soma)}</strong> acima do mesmo período do ano anterior.` : "" })}
      <div class="ap-corpo ap-opor">
        <section class="ap-opor__acum">
          ${temAcum ? `<p class="ap-rot">Diferença acumulada de vendas contra o mesmo mês do ano anterior</p>${G.areaAcumulada({ pontos: acum, titulo: "Diferença acumulada de vendas no iFood", altura: 330, largura: 880 })}<div class="nm-dica" role="status" aria-live="polite" hidden></div>` : ""}
          <div class="ap-estat">
            ${temAcum ? `<div><span>Vendas acumuladas a mais</span><strong>${F.reaisSinal(soma)}</strong><em>fato medido, sem atribuir causa</em></div>` : ""}
            ${eq ? `<div><span>Diferença proporcional em custos</span><strong>${F.reais(Math.abs(eq.diferenca))}</strong><em>simulação, não é economia comprovada</em></div>` : ""}
          </div>
        </section>
        <section class="ap-opor__prox">
          ${fatos.length ? `<h3 class="ap-h3">Nos números (últimos 3 meses fechados)</h3><ul class="ap-itens">${fatos.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
          ${cfg.oportunidades ? `<h3 class="ap-h3">Recomendação do mentor</h3><div class="ap-texto">${nl2br(cfg.oportunidades)}</div>` : ""}
        </section>
      </div>
      <p class="ap-ressalva ap-ressalva--base">Comparação entre períodos: mostra o que mudou, sem afirmar que a mentoria foi a única causa.</p>
      ${fonteSlide(`${fonteBase(c)} Acumulado = Σ (vendas do mês − vendas do mesmo mês do ano anterior), só meses com dado nos dois lados.`)}`, temAcum || fatos.length > 0 || !!cfg.oportunidades);
  }

  // ---- 19. Próximo ciclo ---------------------------------------------------------------------------------------
  {
    const metasFuturas = c.publicos.filter((r) => r.tipo === "meta");
    const passos = String(cfg.plano ?? "").split(/\n+/).map((l) => l.replace(/^\s*\d+[.)-]\s*/, "").trim()).filter(Boolean);
    const conclusao = cfg.observacoes && !cfg.plano ? cfg.observacoes : "";
    add("plano", `${cab({ eyebrow: "Próximo ciclo", titulo: "Para onde vamos no próximo ciclo?", resposta: passos.length ? `${passos.length} frentes para os próximos meses.` : "" })}
      <div class="ap-corpo ap-plano">
        <section class="ap-plano__passos">${passos.map((p, i) => `<article class="ap-passo"><span class="ap-passo__n">${i + 1}</span><p>${esc(p)}</p></article>`).join("")}${conclusao ? `<div class="ap-texto">${nl2br(conclusao)}</div>` : ""}</section>
        ${metasFuturas.length ? `<aside class="ap-plano__metas"><h3 class="ap-h3">Metas</h3><ul>${metasFuturas.map((r) => `<li><strong>${esc(r.titulo)}</strong>${r.metaValor != null ? `<span>${r.metaUnidade === "percentual" ? F.pct(Number(r.metaValor)) : r.metaUnidade === "reais" ? F.reais(Math.round(Number(r.metaValor) * 100)) : F.num(Number(r.metaValor))}</span>` : ""}</li>`).join("")}</ul></aside>` : ""}
      </div>`, passos.length > 0 || metasFuturas.length > 0 || !!conclusao);
  }

  // ---- Ordem, ocultação e indisponíveis ------------------------------------------------------------------------
  const ocultos = new Set(cfg.slidesOcultos ?? []);
  const ordem = Array.isArray(cfg.ordem) && cfg.ordem.length ? cfg.ordem : IDS_SLIDES;
  const posicao = new Map(ordem.map((id, i) => [id, i]));
  const filtrados = lista.filter((s) => !ocultos.has(s.id) && (s.disponivel || cfg.ocultarIndisponiveis === false));
  return filtrados.sort((x, y) => (posicao.get(x.id) ?? 999) - (posicao.get(y.id) ?? 999));
}

/** Configurador: todos os slides com disponibilidade, sem filtros (para listar e reordenar). */
export function catalogoDisponivel(snap, cfg = {}) {
  return slides(snap, { ...cfg, slidesOcultos: [], ordem: IDS_SLIDES, ocultarIndisponiveis: false });
}
