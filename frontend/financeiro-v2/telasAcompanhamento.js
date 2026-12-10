// Colaboradores 3.0 — Acompanhamento financeiro diário, VR/VT automático, fluxo do fechamento e importação de planilha de escala.
// Nada é calculado aqui: tudo vem do servidor (mesmo motor da Conferência salarial). Valor ausente é "pendente", nunca zero.
import { competencia as nomeCompetencia, esc, moeda } from "./formatar.js";

const h = (seg) => (seg == null ? "—" : `${Math.floor(Math.abs(seg) / 3600)}h${String(Math.floor((Math.abs(seg) % 3600) / 60)).padStart(2, "0")}`);
const rs = (c) => (c == null ? '<span class="ac-pend">pendente</span>' : esc(moeda(c)));
const dBR = (d) => (d ? `${d.slice(8)}/${d.slice(5, 7)}` : "—");
const dCompleta = (d) => (d ? `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "—");
const rotuloDoPeriodo = (p) => `${dCompleta(p.inicio)} a ${dCompleta(p.fim)}`;
const k = (rot, v, nota = "", tom = "") => `<div class="ho-k${tom ? ` ho-k--${tom}` : ""}"><span>${esc(rot)}</span><strong>${v}</strong>${nota ? `<small>${nota}</small>` : ""}</div>`;
const NOME_RUBRICA = { HORA_EXTRA_50: "Horas extras 50%", HORA_EXTRA_100: "Horas extras 100%", ADICIONAL_NOTURNO: "Adicional noturno", DSR: "DSR (estimado)", ATRASOS: "Atrasos (desconto)", INTERVALO_SUPRIMIDO: "Intervalo suprimido" };
const SELO = { CONFERIVEL: ["Conferível", "ok"], ESTIMATIVA: ["Estimativa", "alerta"], BLOQUEADO: ["Bloqueado", "erro"] };

/** Memória de cálculo de uma verba: regra, fórmula e os DIAS que a originaram. */
function memoriaDaVerba(l, r) {
  const sel = SELO[r.situacao] ?? [r.situacao, "neutro"];
  const regras = (r.regras ?? []).map((x) => esc(x.referencia ?? x.id)).join(" · ");
  const parcelas = (r.parcelas ?? []).map((p) => `<tr><td>${esc(dBR(p.dia ?? p.ref))}</td><td>${p.seg != null ? esc(h(p.seg)) : "—"}</td><td>${esc(p.mult ?? "")}</td><td>${rs(p.valorCentavos ?? null)}</td><td>${esc(p.descricao ?? "")}</td></tr>`).join("");
  return `<div class="ac-mem"><p><strong>${esc(NOME_RUBRICA[r.rubrica] ?? r.rubrica)}</strong> <span class="ho-sel ho-sel--${sel[1]}">${esc(sel[0])}</span> · ${esc(h(r.quantidadeSeg))} · ${rs(r.valorCentavos)}</p>
${l.salarioBaseCentavos != null && l.divisor ? `<p class="ac-nota">Base: salário ${esc(moeda(l.salarioBaseCentavos))} ÷ divisor ${esc(String(l.divisor))} h${l.regime ? ` · regime ${esc(l.regime)}` : ""}${regras ? ` · regra: ${regras}` : ""}</p>` : '<p class="ac-nota">Sem salário e/ou divisor no cadastro: o valor fica pendente (não é zero).</p>'}
${(r.motivos ?? []).filter((m) => m !== "REGRAS_NAO_HOMOLOGADAS").length ? `<p class="ac-nota">Depende de: ${(r.motivos ?? []).filter((m) => m !== "REGRAS_NAO_HOMOLOGADAS").map(esc).join(", ")}</p>` : ""}
${parcelas ? `<table class="ac-par"><thead><tr><th>Dia</th><th>Horas</th><th>Adicional</th><th>Valor</th><th>Como foi calculado</th></tr></thead><tbody>${parcelas}</tbody></table>` : '<p class="ac-nota">Nenhum dia originou esta verba na competência.</p>'}</div>`;
}

function detalheDaLinha(l) {
  const verbas = (l.rubricas ?? []).filter((r) => r.quantidadeSeg || r.valorCentavos);
  const ben = (l.detalheBeneficios ?? []).filter((d) => d.vr || d.vt);
  return `<div class="ac-det"><div class="ac-det-bot">${verbas.map((r) => `<button type="button" class="cx-ir" data-ac-verba="${esc(l.colaboradorId)}|${esc(r.rubrica)}">${esc(NOME_RUBRICA[r.rubrica] ?? r.rubrica)}: ${esc(h(r.quantidadeSeg))}</button>`).join("")}${ben.length ? `<button type="button" class="cx-ir" data-ac-verba="${esc(l.colaboradorId)}|BENEFICIOS">VR/VT: ${ben.length} dia(s)</button>` : ""}<button type="button" class="cx-ir" data-ac-verba="${esc(l.colaboradorId)}|JORNADAS">Jornadas do mês</button></div>
<div class="ac-mem-alvo" data-ac-alvo="${esc(l.colaboradorId)}"><p class="ac-nota">Clique numa verba para ver a memória de cálculo e os dias que a originaram.</p></div>
<template data-ac-tpl="${esc(l.colaboradorId)}">${verbas.map((r) => `<div data-k="${esc(r.rubrica)}">${memoriaDaVerba(l, r)}</div>`).join("")}
<div data-k="BENEFICIOS"><table class="ac-par"><thead><tr><th>Dia</th><th>VR</th><th>VT</th><th>Motivo</th></tr></thead><tbody>${ben.map((d) => `<tr><td>${esc(dBR(d.data))}</td><td>${rs(d.vr)}</td><td>${rs(d.vt)}</td><td>${esc(d.motivo)}</td></tr>`).join("")}</tbody></table></div>
<div data-k="JORNADAS"><table class="ac-par"><thead><tr><th>Dia</th><th>Marcações</th><th>Trabalhado</th><th>HE 50%</th><th>Feriado</th><th>Noturno red.</th><th>Atraso</th><th>Sinais</th></tr></thead><tbody>${(l.memoriaJornadas ?? []).map((j) => `<tr><td>${esc(dBR(j.dia))}</td><td>${esc((j.marcacoes ?? []).join(" · "))}</td><td>${esc(h(j.trabalhadoSeg))}</td><td>${esc(h(j.he50Seg))}</td><td>${esc(h(j.feriadoSeg))}</td><td>${esc(h(j.reduzidoNoturnoSeg))}</td><td>${esc(h(j.atrasoSeg))}</td><td>${esc((j.sinais ?? []).join(", "))}</td></tr>`).join("")}</tbody></table></div></template></div>`;
}

/** Visão geral: acompanhamento financeiro da competência (estimativa do motor trabalhista, sem depender da folha oficial). */
export function acompanhamentoFinanceiro(d, { erro = null, semPermissao = false } = {}) {
  if (semPermissao) return `<section class="ac"><h3>Acompanhamento financeiro</h3><p class="cx-vazio">Valores por pessoa exigem acesso a dados sensíveis. Horas, escalas e situação do dia continuam disponíveis.</p></section>`;
  if (erro || !d?.totais) return `<section class="ac"><h3>Acompanhamento financeiro</h3><p class="cx-vazio">${esc(erro ?? "Não foi possível carregar o acompanhamento agora.")}</p></section>`;
  const t = d.totais; const linhas = d.linhas;
  const cards = `<div class="ho-kpis">${k("Salários-base", rs(t.salariosBaseCentavos), `${t.comSalario} de ${t.colaboradores} com salário${t.semSalario ? ` · ${t.semSalario} pendente(s)` : ""}`, t.semSalario ? "alerta" : "")}${k("Horas trabalhadas", esc(h(t.trabalhadasSeg)), `até ${esc(dBR(d.ateODia))}`)}${k("HE 50%", `${esc(h(t.he50Seg))}`, `${rs(t.he50Centavos)}`)}${k("HE 100%", `${esc(h(t.he100Seg))}`, `${rs(t.he100Centavos)}`)}${k("Adicional noturno", `${esc(h(t.noturnasSeg))}`, `${rs(t.adicionalNoturnoCentavos)}`)}${k("DSR estimado", rs(t.dsrCentavos))}${k("Atrasos", esc(h(t.atrasoSeg)), "desconto só pelo motor")}${k("Faltas confirmadas", esc(String(t.faltasConfirmadas)), t.escaladoSemMarcacao ? `${t.escaladoSemMarcacao} dia(s) escalado(s) sem marcação a conferir` : "", t.escaladoSemMarcacao ? "alerta" : "")}${k("VR acumulado", rs(t.vrAcumuladoCentavos), `mês previsto ${rs(t.vrMesCentavos)}`)}${k("VT acumulado", rs(t.vtAcumuladoCentavos), `mês previsto ${rs(t.vtMesCentavos)}`)}${k("Remuneração bruta estimada", rs(t.remuneracaoBrutaEstimadaCentavos))}${k("Custo de pessoal acumulado", rs(t.custoAcumuladoCentavos), "proporcional + adicionais + VR/VT")}${k("Projeção do mês", rs(t.projecaoMensalCentavos), "salário + adicionais projetados + VR/VT")}${k("Pagamentos", '<span class="ac-pend">sem comprovante</span>', "só aparecem quando comprovados")}</div>`;
  const corpo = linhas.map((l) => `<tr class="ac-lin"><th scope="row"><button type="button" class="ac-exp" data-ac-exp="${esc(l.colaboradorId)}" aria-expanded="false" aria-label="Detalhes de ${esc(l.nome)}">▸</button> ${esc(l.nome)}${l.situacaoColaborador === "DESLIGADO" ? ' <small>(desligado)</small>' : ""}</th><td class="num">${rs(l.salarioBaseCentavos)}</td><td class="num">${esc(h(l.horas.trabalhadasSeg))}</td><td class="num">${esc(h(l.horas.he50Seg))}<small>${rs(l.valores.he50Centavos)}</small></td><td class="num">${esc(h(l.horas.he100Seg))}<small>${rs(l.valores.he100Centavos)}</small></td><td class="num">${esc(h(l.horas.noturnasReduzidasSeg))}<small>${rs(l.valores.adicionalNoturnoCentavos)}</small></td><td class="num">${rs(l.valores.dsrCentavos)}</td><td class="num">${esc(h(l.horas.atrasoSeg))}</td><td class="num">${l.faltas.confirmadas}${l.faltas.escaladoSemMarcacaoAteHoje ? `<small>+${l.faltas.escaladoSemMarcacaoAteHoje} a conferir</small>` : ""}</td><td class="num">${rs(l.beneficios.vrAcumuladoCentavos)}</td><td class="num">${rs(l.beneficios.vtAcumuladoCentavos)}</td><td class="num">${rs(l.remuneracaoBrutaEstimadaCentavos)}</td><td class="num">${rs(l.custoAcumuladoCentavos)}</td><td class="num">${rs(l.projecaoMensalCentavos)}</td></tr>
<tr class="ac-det-lin" data-ac-det="${esc(l.colaboradorId)}" hidden><td colspan="13">${detalheDaLinha(l)}</td></tr>`).join("");
  return `<section class="ac" aria-label="Acompanhamento financeiro da competência"><div class="ho-topo"><h3>Acompanhamento financeiro <small>${esc(nomeCompetencia(d.competencia))} · até ${esc(dBR(d.ateODia))}</small></h3><span class="selo selo--alerta">Estimativa</span></div>
<p class="ho-aviso">${esc(d.aviso)} ${d.valoresBeneficio?.vrCentavos != null ? `VR/VT por dia (configuração da unidade): ${esc(moeda(d.valoresBeneficio.vrCentavos))} e ${esc(moeda(d.valoresBeneficio.vtCentavos))}.` : "VR/VT ainda não configurados nesta unidade: valores pendentes (Benefícios › VR/VT automático)."}</p>
${cards}
<div class="ea-rolagem ac-rol"><table class="ho-tab ac-tab"><caption class="ea-cap">Consolidado por colaborador</caption><thead><tr><th scope="col">Colaborador</th><th scope="col">Salário-base</th><th scope="col">Horas</th><th scope="col">HE 50%</th><th scope="col">HE 100%</th><th scope="col">Ad. noturno</th><th scope="col">DSR</th><th scope="col">Atrasos</th><th scope="col">Faltas</th><th scope="col">VR</th><th scope="col">VT</th><th scope="col">Bruto estimado</th><th scope="col">Custo acumulado</th><th scope="col">Projeção</th></tr></thead><tbody>${corpo || '<tr><td colspan="14">Nenhum colaborador na competência.</td></tr>'}</tbody></table></div></section>`;
}

// ── Benefícios: VR/VT automático ─────────────────────────────────────────────────────────────────────────────
export function beneficiosDiarios(d, f = {}, { erro = null, permissoes = [], config = null, obrigacoes = null, erroObrigacoes = null, manuais = null } = {}) {
  if (erro || !d?.linhas) return `<section class="ac"><h3>VR/VT automático</h3><p class="cx-vazio">${esc(erro ?? "Não foi possível calcular agora.")}</p></section>`;
  const podeGerir = permissoes.includes("financeiro_v2.colaboradores_gerir"); const p = d.periodo; const t = d.totais;
  const sel = f.tipo ?? p.tipo;
  const form = `<form class="ea-painel" data-ben-form data-comp="${esc(d.competencia)}" onsubmit="return false"><div class="ea-campos"><label>Período<select name="tipo">${[["SEMANAL", "Semanal"], ["QUINZENAL", "Quinzenal"], ["MENSAL", "Mensal"], ["PERSONALIZADO", "Personalizado"]].map(([v, r]) => `<option value="${v}"${v === sel ? " selected" : ""}>${r}</option>`).join("")}</select></label>
<label>Referência (semanal)<input type="date" name="referencia" value="${esc(f.referencia ?? p.inicio)}"></label><label>Quinzena<select name="quinzena"><option value="1"${String(f.quinzena ?? p.codigo) === "1" ? " selected" : ""}>1ª (1 a 15)</option><option value="2"${String(f.quinzena) === "2" ? " selected" : ""}>2ª (16 ao fim)</option></select></label>
<label>Início<input type="date" name="inicio" value="${esc(f.inicio ?? p.inicio)}"></label><label>Fim<input type="date" name="fim" value="${esc(f.fim ?? p.fim)}"></label><button type="button" class="botao" data-ben-cmd="calcular">Calcular</button></div></form>`;
  const linhas = d.linhas.map((l) => `<tr class="ac-lin"><th scope="row"><button type="button" class="ac-exp" data-ac-exp="${esc(l.colaboradorId)}" aria-expanded="false" aria-label="Dias de ${esc(l.nome)}">▸</button> ${esc(l.nome)}${l.revisoes.length ? ` <span class="ho-sel ho-sel--alerta">${l.revisoes.length} revisão(ões)</span>` : ""}</th><td class="num">${l.diasContemplados}</td><td class="num">${rs(l.vrCentavos)}</td><td class="num">${rs(l.vtCentavos)}</td><td class="num"><strong>${rs(l.totalCentavos)}</strong></td><td class="num">${rs(l.registradoNoPeriodoCentavos + l.registradoForaDoPeriodoCentavos)}</td><td class="num">${rs(l.aGerarVrCentavos + l.aGerarVtCentavos)}</td></tr>
<tr class="ac-det-lin" data-ac-det="${esc(l.colaboradorId)}" hidden><td colspan="7"><div class="ac-det">${l.revisoes.map((r) => `<p class="ho-aviso">⚠ ${r.data ? esc(dBR(r.data)) + ": " : ""}${esc(r.motivo)}</p>`).join("")}<table class="ac-par"><thead><tr><th>Dia</th><th>Situação</th><th>VR</th><th>VT</th><th>Motivo</th>${podeGerir ? "<th>Ajuste</th>" : ""}</tr></thead><tbody>${l.detalhe.map((x) => `<tr><td>${esc(dBR(x.data))}</td><td>${esc(x.tipo)}</td><td>${rs(x.vr)}</td><td>${rs(x.vt)}</td><td>${esc(x.motivo)}</td>${podeGerir ? `<td>${x.tipo === "TRABALHO" ? `<button type="button" class="cx-ir" data-ben-ajuste="${esc(l.colaboradorId)}|${esc(x.data)}|${x.vr || x.vt ? "0" : "1"}">${x.vr || x.vt ? "Não conceder" : "Conceder"}</button>` : ""}</td>` : ""}</tr>`).join("")}</tbody></table></div></td></tr>`).join("");
  return `<section class="ac"><div class="ho-topo"><h3>VR/VT automático <small>${esc(rotuloDoPeriodo(p))}</small></h3><span class="selo selo--alerta">Proposta para revisão</span></div>
<p class="ho-aviso">${esc(d.regraInicial)} ${d.aviso ? esc(d.aviso) : ""} ${d.configurado ? `Valores diários configurados para a unidade: VR ${esc(moeda(d.valores.vrCentavos))} · VT ${esc(moeda(d.valores.vtCentavos))}.` : "Valores de VR e VT ainda não configurados para esta unidade."}</p>
${form}
<div class="ho-kpis">${k("Pessoas", String(t.pessoas), t.pessoasComRevisao ? `${t.pessoasComRevisao} com revisão` : "", t.pessoasComRevisao ? "alerta" : "")}${k("VR do período", rs(t.vrCentavos))}${k("VT do período", rs(t.vtCentavos))}${k("Total da unidade", rs(t.totalCentavos))}${k("Já registrado", rs(t.registradoNoPeriodoCentavos), "neste período")}${k("A gerar", rs(t.aGerarCentavos), "sem duplicar o que já existe", "alerta")}</div>
<div class="ea-rolagem ac-rol"><table class="ho-tab ac-tab"><thead><tr><th scope="col">Colaborador</th><th scope="col">Dias contemplados</th><th scope="col">VR</th><th scope="col">VT</th><th scope="col">Total</th><th scope="col">Registrado</th><th scope="col">A gerar</th></tr></thead><tbody>${linhas || '<tr><td colspan="7">Sem colaboradores.</td></tr>'}</tbody></table></div>
${configuracaoDeBeneficios(config, { podeGerir, sugestao: d.valores?.sugestao, configurado: d.configurado, competencia: d.competencia, pessoas: d.linhas })}
${podeGerir ? `<form class="ea-painel" data-ben-aprovar onsubmit="return false"><div class="ea-campos"><label>Justificativa da aprovação<input name="justificativa" maxlength="200" placeholder="ex.: conferido pela gestão em ${esc(dBR(p.fim))}"></label><button type="button" class="botao botao--primario" data-ben-cmd="aprovar"${t.aGerarCentavos ? "" : " disabled"}>Aprovar e registrar benefícios</button></div><p class="ho-aviso">Registra VR/VT no módulo sem duplicar o que já existe. <strong>Aprovar não gera conta a pagar</strong>: as contas são geradas na etapa seguinte (abaixo), por ação expressa.</p><p class="resultado-acao" data-ben-resultado role="status" aria-live="polite"></p></form>` : ""}
${manuaisJaLancados(manuais, { permissoes, competencia: d.competencia })}${obrigacoesDeBeneficios(obrigacoes, { erro: erroObrigacoes, permissoes, competencia: d.competencia })}</section>`;
}

const ROT_CFG = { UNIDADE: "Unidade", COLABORADOR: "Individual" };
/** Configuração de VR/VT vinculada ao ID da unidade (vigência e histórico) e individual. */
function configuracaoDeBeneficios(cfg, { podeGerir, sugestao, configurado, competencia, pessoas = [] }) {
  if (!cfg) return `<section class="ea-painel"><h4>Valores de VR e VT</h4><p class="cx-vazio">Configuração indisponível agora.</p></section>`;
  const linhas = (cfg.configuracoes ?? []).map((x) => `<tr><td>${esc(ROT_CFG[x.escopo])}${x.nome ? ` — ${esc(x.nome)}` : ""}</td><td>${esc(x.tipo)}</td><td>${x.elegivel === false ? "<em>sem direito</em>" : rs(x.valorCentavos)}${x.deslocamentosPorDia > 1 ? ` × ${x.deslocamentosPorDia}` : ""}${x.aplicaATodos ? " · vale para todos" : ""}</td><td>${esc(x.vigenciaInicio.split("-").reverse().join("/"))}${x.vigenciaFim ? ` a ${esc(x.vigenciaFim.split("-").reverse().join("/"))}` : " em diante"}</td></tr>`).join("");
  const sug = sugestao ? `Valores informados pela gestão para esta unidade: VR ${esc(moeda(sugestao.vrCentavos))} e VT ${esc(moeda(sugestao.vtCentavos))} (${esc(sugestao.referencia ?? "")}) — salvos abaixo, ficam vinculados ao ID da unidade.` : "";
  const form = podeGerir ? `<form class="ea-campos" data-cfg-form onsubmit="return false"><label>Escopo<select name="escopo"><option value="UNIDADE">Unidade</option><option value="COLABORADOR">Colaborador</option></select></label>
<label>Colaborador (se individual)<select name="colaboradorId"><option value="">—</option>${pessoas.map((p) => `<option value="${esc(p.colaboradorId)}">${esc(p.nome)}</option>`).join("")}</select></label><label>Benefício<select name="tipo"><option>VR</option><option>VT</option></select></label>
<label>Valor diário (R$)<input name="valor" inputmode="decimal" placeholder="${sugestao ? esc((sugestao.vrCentavos / 100).toFixed(2).replace(".", ",")) : "15,00"}"></label><label>Deslocamentos/dia<input name="deslocamentos" type="number" min="1" max="6" value="1"></label>
<label>Vigência desde<input type="date" name="vigenciaInicio" value="${esc(competencia ?? "")}-01"></label><label class="caixa-marcar"><input type="checkbox" name="aplicaATodos"> VT vale para todos da unidade</label><label class="caixa-marcar"><input type="checkbox" name="semDireito"> Sem direito (individual)</label>
<label>Justificativa<input name="justificativa" maxlength="300" placeholder="ex.: valor confirmado pela gestão"></label><button type="button" class="botao" data-cfg-salvar>Salvar vigência</button><p class="resultado-acao" data-cfg-resultado role="status" aria-live="polite"></p></form>` : "";
  return `<section class="ea-painel"><h4>Valores de VR e VT ${configurado ? "" : '<span class="selo selo--alerta">não configurado</span>'}</h4><p class="ho-aviso">${sug} VT só é calculado para quem tem elegibilidade: configure a unidade (marcando "vale para todos") ou cada pessoa. Alterações criam nova vigência e preservam o histórico.</p>
${linhas ? `<table class="ac-par"><thead><tr><th>Escopo</th><th>Tipo</th><th>Valor diário</th><th>Vigência</th></tr></thead><tbody>${linhas}</tbody></table>` : '<p class="cx-vazio">Nenhuma configuração ainda.</p>'}${form}</section>`;
}

const ACAO_OBR = { CRIAR: ["Será criada", "info"], JA_GERADA: ["Já gerada", "ok"] };
/** Prévia das obrigações (Contas a Pagar), geração por ação expressa e acompanhamento do pagamento/conciliação. */
const ESTADO_MANUAL = { REGISTRADO_EM_ABERTO: "Em aberto (não pago)", PARCIALMENTE_PAGO: "Parcialmente pago", QUITADO: "Quitado", CANCELADO: "Cancelado" };
const VINCULO_MANUAL = { CONFIRMADO_POR_NOME: "Nome conferido", CONFIRMADO_PELA_GESTAO: "Confirmado pela gestão", PROVAVEL: "Provável (só um nome)", AMBIGUO: "Ambíguo", SEM_CORRESPONDENCIA: "Sem correspondência" };
/** VR/VT já lançados à mão no Contas a Pagar: prévia de vinculação. Nada é recriado, alterado ou pago; a gestão só confirma o vínculo. */
function manuaisJaLancados(m, { permissoes, competencia }) {
  if (!m?.itens?.length) return "";
  const pode = permissoes.includes("financeiro_v2.colaboradores_gerir") && permissoes.includes("financeiro_v2.colaboradores_sensivel");
  const dias = (i) => (i.dias?.length ? i.dias.map((d) => d.slice(8, 10)).join(", ") : "dias não identificados");
  const linhas = m.itens.map((i) => {
    const v = i.vinculo ?? {}; const cand = v.colaboradorId ? [{ id: v.colaboradorId, nome: v.nome }] : v.candidatos ?? v.sugestoes ?? [];
    const confirmavel = pode && i.estado !== "CANCELADO" && v.situacao !== "CONFIRMADO_PELA_GESTAO" && cand.length > 0;
    const sel = confirmavel ? `<select data-man-pessoa>${cand.map((c) => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join("")}</select>${String(i.diasStatus).startsWith("EXATOS") ? "" : `<input data-man-dias placeholder="dias (ex.: 15,16,18)" size="14">`} <button type="button" data-man-confirmar="${esc(i.obrigacaoId)}">Confirmar vínculo</button>` : "";
    return `<tr><td>${esc(i.nomeNaDescricao ?? v.nome ?? "")}</td><td>${esc(i.tipo)}</td><td>${esc(dias(i))}</td><td>${esc(ESTADO_MANUAL[i.estado] ?? i.estado)}</td><td>${esc(VINCULO_MANUAL[v.situacao] ?? v.situacao ?? "")}</td><td>${sel}</td></tr>`;
  }).join("");
  const res = m.resumo ?? {};
  return `<section class="ea-painel" data-manuais data-comp="${esc(competencia)}"><h4>Já lançados à mão no Contas a Pagar</h4><p class="ho-aviso">${esc(m.aviso ?? "Estes lançamentos já existem e são a origem: nada é recriado, alterado ou pago aqui. Vínculo provável ou ambíguo bloqueia a geração dos dias afetados até a gestão confirmar.")}</p>
<div class="tabela-rolavel"><table class="ea-tab"><thead><tr><th>Lançamento</th><th>Tipo</th><th>Dias reconhecidos</th><th>Situação</th><th>Vínculo</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>
${pode ? `<label>Justificativa<input data-man-just placeholder="Ex.: conferido com o lançamento original"></label>` : ""}<p class="cx-vazio" data-man-resultado></p>${res.pendentes ? `<p class="ho-aviso">${esc(String(res.pendentes))} lançamento(s) aguardam conferência.</p>` : ""}</section>`;
}

function obrigacoesDeBeneficios(o, { erro, permissoes, competencia }) {
  if (erro || !o?.itens) return `<section class="ea-painel"><h4>Contas a Pagar</h4><p class="cx-vazio">${esc(erro ?? "A prévia das obrigações aparece depois da aprovação do período.")}</p></section>`;
  const podeGerar = permissoes.includes("financeiro_v2.colaboradores_gerir") && permissoes.includes("financeiro_v2.registrar");
  const t = o.totais;
  const linhas = o.itens.map((i) => { const [rot, tom] = ACAO_OBR[i.acao] ?? [i.acao, "neutro"]; return `<tr><td>${esc(i.nome)}</td><td>${esc(i.tipo)}</td><td class="num">${rs(i.valorCentavos)}</td><td><span class="ho-sel ho-sel--${tom}">${esc(rot)}</span></td><td>${i.acao === "CRIAR" ? esc(i.descricao) : `${esc(i.situacao ?? "—")}${i.saldoCentavos != null ? ` · saldo ${esc(moeda(i.saldoCentavos))}` : ""}${i.vencimento ? ` · venc. ${esc(i.vencimento.split("-").reverse().join("/"))}` : ""}`}</td></tr>`; }).join("");
  const pend = o.pendencias.map((p) => `<li class="ea-v ea-v--erro"><strong>${esc(p.nome)} (${esc(p.tipo)})</strong> ${esc(p.motivo)}</li>`).join("");
  return `<section class="ea-painel" data-obr><h4>Contas a Pagar <small>${esc(rotuloDoPeriodo(o.periodo))}</small></h4><p class="ho-aviso">${esc(o.aviso)}</p>
<div class="ho-kpis">${k("A gerar", rs(t.aGerarCentavos), `${t.obrigacoesAGerar} conta(s)`)}${k("Já geradas", String(t.jaGeradas))}${k("Pendências", String(t.pendencias), "", t.pendencias ? "erro" : "")}</div>
${pend ? `<ul class="ea-vl">${pend}</ul>` : ""}${linhas ? `<div class="ea-rolagem ac-rol"><table class="ho-tab ac-tab"><thead><tr><th>Colaborador</th><th>Tipo</th><th>Valor</th><th>Situação</th><th>Descrição / pagamento</th></tr></thead><tbody>${linhas}</tbody></table></div>` : '<p class="cx-vazio">Aprove o período para gerar a prévia das obrigações.</p>'}
${podeGerar ? `<form class="ea-campos" data-obr-form data-comp="${esc(competencia)}" onsubmit="return false"><label>Vencimento<input type="date" name="vencimento"></label><label>Justificativa<input name="justificativa" maxlength="300" placeholder="ex.: autorizado pela gestão"></label><label class="caixa-marcar"><input type="checkbox" name="confirmo"> Confirmo gerar as contas a pagar (não paga nem baixa)</label><button type="button" class="botao botao--primario" data-obr-gerar${t.obrigacoesAGerar && !t.pendencias ? "" : " disabled"}>Gerar contas a pagar</button><p class="resultado-acao" data-obr-resultado role="status" aria-live="polite"></p></form>` : '<p class="ho-aviso">Gerar contas exige permissão financeira de registro.</p>'}</section>`;
}

// ── Fechamento mensal: fluxo ─────────────────────────────────────────────────────────────────────────────────
const ESTADO_ETAPA = { CONCLUIDA: ["Concluída", "ok"], EM_ANDAMENTO: ["Em andamento", "info"], PENDENTE: ["Pendente", "alerta"], SEM_DADOS: ["Sem dados", "neutro"], BLOQUEADA: ["Bloqueada", "neutro"], PRONTA_PARA_EXPORTAR: ["Pronta", "info"], AGUARDANDO_RETORNO: ["Aguardando", "alerta"], AGUARDANDO_EXPORTACAO: ["Aguardando", "neutro"], AGUARDANDO_FOLHA: ["Aguardando a folha", "neutro"], EM_CONFERENCIA: ["Em conferência", "info"], A_CONFERIR: ["A conferir", "alerta"] };
export function fluxoDoFechamento(d, { erro = null } = {}) {
  if (erro || !d?.etapas) return `<section class="ac"><h3>Fluxo do fechamento</h3><p class="cx-vazio">${esc(erro ?? "Não foi possível carregar o fluxo agora.")}</p></section>`;
  const passos = d.etapas.map((e, i) => { const [t, tom] = ESTADO_ETAPA[e.estado] ?? [e.estado, "neutro"]; return `<li class="fx-et fx-et--${tom}${e.id === d.etapaAtual ? " fx-et--atual" : ""}"><span class="fx-n">${i + 1}</span><div><strong>${esc(e.titulo)}</strong> <span class="ho-sel ho-sel--${tom}">${esc(t)}</span><p>${esc(e.detalhe)}</p></div></li>`; }).join("");
  return `<section class="ac"><div class="ho-topo"><h3>Fluxo do fechamento <small>${esc(nomeCompetencia(d.competencia))}</small></h3><span class="selo selo--ok">Independe da folha oficial</span></div><ol class="fx">${passos}</ol><p class="ho-aviso">${esc(d.aviso)}</p></section>`;
}

// ── Interações ─────────────────────────────────────────────────────────────────────────────────────────────────
/** Liga expansão de linhas, memória de cálculo e os formulários de VR/VT. `api` = { enviar, mudarFiltro, recarregar }. */
export function ligarAcompanhamento(raiz, api) {
  if (!raiz || raiz.dataset.acLigado === "1") return;
  raiz.dataset.acLigado = "1";
  const ajustes = new Map(); // "colab|data" → { colaboradorId, data, tipo, elegivel, motivo }
  raiz.addEventListener("click", (e) => {
    const exp = e.target.closest("[data-ac-exp]");
    if (exp) { const alvo = raiz.querySelector(`[data-ac-det="${CSS.escape(exp.dataset.acExp)}"]`); if (alvo) { alvo.hidden = !alvo.hidden; exp.setAttribute("aria-expanded", String(!alvo.hidden)); exp.textContent = alvo.hidden ? "▸" : "▾"; } return; }
    const verba = e.target.closest("[data-ac-verba]");
    if (verba) {
      const [col, kk] = verba.dataset.acVerba.split("|"); const tpl = raiz.querySelector(`template[data-ac-tpl="${CSS.escape(col)}"]`); const alvo = raiz.querySelector(`[data-ac-alvo="${CSS.escape(col)}"]`);
      const frag = tpl?.content.querySelector(`[data-k="${CSS.escape(kk)}"]`); if (alvo && frag) alvo.innerHTML = frag.innerHTML; return;
    }
    const aj = e.target.closest("[data-ben-ajuste]");
    if (aj) { const [col, data, elegivel] = aj.dataset.benAjuste.split("|"); ajustes.set(`${col}|${data}`, { colaboradorId: col, data, tipo: "AMBOS", elegivel: elegivel === "1", motivo: "Ajuste da gestão na revisão" }); recalcular(); return; }
    const cmd = e.target.closest("[data-ben-cmd]")?.dataset.benCmd; if (!cmd) return;
    if (cmd === "calcular") { recalcular(); return; }
    if (cmd === "aprovar") aprovar();
  });
  raiz.addEventListener("click", async (e) => {
    const mc = e.target.closest("[data-man-confirmar]");
    if (mc) {
      const sec = mc.closest("[data-manuais]"); const lin = mc.closest("tr"); const out = sec.querySelector("[data-man-resultado]"); const just = sec.querySelector("[data-man-just]")?.value.trim();
      if (!just) { out.textContent = "Informe a justificativa."; return; }
      const dias = (lin.querySelector("[data-man-dias]")?.value ?? "").split(/[ ,;]+/).filter(Boolean).map((d) => (/^\d{1,2}$/.test(d) ? `${sec.dataset.comp}-${d.padStart(2, "0")}` : d));
      const item = { obrigacaoId: mc.dataset.manConfirmar, colaboradorId: lin.querySelector("[data-man-pessoa]").value, ...(dias.length ? { dias } : {}) };
      out.textContent = "Registrando vínculo…"; const r = await api.enviar("/api/fv2/acoes/colaboradores/beneficios-manuais/confirmar", { competencia: sec.dataset.comp, justificativa: just, itens: [item] });
      if (!r.ok) { out.textContent = r.mensagem ?? r.erro?.mensagem ?? "Não foi possível confirmar. Nada foi gravado."; return; }
      api.recarregar(); return;
    }
    const sv = e.target.closest("[data-cfg-salvar]"); const gr = e.target.closest("[data-obr-gerar]");
    if (sv) {
      const f = sv.closest("[data-cfg-form]"); const g = (n) => f.querySelector(`[name="${n}"]`); const out = f.querySelector("[data-cfg-resultado]");
      const valor = Math.round(Number(String(g("valor").value).replace(/\./g, "").replace(",", ".")) * 100);
      const corpo = { escopo: g("escopo").value, tipo: g("tipo").value, valorCentavos: Number.isFinite(valor) && valor > 0 ? valor : null, deslocamentosPorDia: g("deslocamentos").value, vigenciaInicio: g("vigenciaInicio").value, aplicaATodos: g("aplicaATodos").checked, elegivel: !g("semDireito").checked, justificativa: g("justificativa").value.trim(), ...(g("escopo").value === "COLABORADOR" ? { colaboradorId: g("colaboradorId").value.trim() } : {}) };
      if (!corpo.justificativa) { out.textContent = "Informe a justificativa."; out.dataset.estado = "erro"; return; }
      out.textContent = "Salvando…"; const r = await api.enviar("/api/fv2/acoes/colaboradores/config-beneficios/salvar", corpo);
      if (!r.ok) { out.textContent = r.mensagem ?? r.erro?.mensagem ?? "Não foi possível salvar."; out.dataset.estado = "erro"; return; }
      api.recarregar(); return;
    }
    if (gr) {
      const f = gr.closest("[data-obr-form]"); const out = f.querySelector("[data-obr-resultado]"); const just = f.querySelector('[name="justificativa"]').value.trim();
      if (!f.querySelector('[name="confirmo"]').checked || !just) { out.textContent = "Marque a confirmação e informe a justificativa."; out.dataset.estado = "erro"; return; }
      const p = (n) => raiz.querySelector(`[data-ben-form] [name="${n}"]`)?.value ?? ""; out.textContent = "Gerando…";
      const r = await api.enviar("/api/fv2/acoes/colaboradores/beneficios-diarios/obrigacoes/gerar", { competencia: f.dataset.comp, tipo: p("tipo"), referencia: p("referencia"), quinzena: p("quinzena"), inicio: p("inicio"), fim: p("fim"), vencimento: f.querySelector('[name="vencimento"]').value || "", justificativa: just });
      if (!r.ok) { out.textContent = r.mensagem ?? r.erro?.mensagem ?? "Não foi possível gerar. Nada foi gravado."; out.dataset.estado = "erro"; return; }
      out.textContent = `${r.dados.criadas.length} conta(s) a pagar gerada(s). Nenhum pagamento foi feito.`; out.dataset.estado = "ok"; api.recarregar();
    }
  });
  const valor = (n) => raiz.querySelector(`[data-ben-form] [name="${n}"]`)?.value ?? "";
  const params = () => ({ tipo: valor("tipo"), referencia: valor("referencia"), quinzena: valor("quinzena"), inicio: valor("inicio"), fim: valor("fim") });
  const recalcular = () => { const p = params(); api.filtrar("vrvt", { ...p, ajustes: ajustes.size ? JSON.stringify([...ajustes.values()]) : "" }); };
  const aprovar = async () => {
    const out = raiz.querySelector("[data-ben-resultado]"); const just = raiz.querySelector('[data-ben-aprovar] [name="justificativa"]')?.value?.trim();
    if (!just) { if (out) { out.textContent = "Informe a justificativa."; out.dataset.estado = "erro"; } return; }
    if (out) out.textContent = "Enviando…";
    const r = await api.enviar("/api/fv2/acoes/colaboradores/beneficios-diarios/aprovar", { ...params(), competencia: raiz.querySelector("[data-ben-form]")?.dataset.comp ?? "", ajustes: [...ajustes.values()], justificativa: just });
    if (!r.ok) { if (out) { out.textContent = r.mensagem ?? r.erro?.mensagem ?? "Não foi possível aprovar. Nada foi registrado."; out.dataset.estado = "erro"; } return; }
    if (out) { out.textContent = `${r.dados.criados.length} benefício(s) registrado(s), total ${moeda(r.dados.totalCentavos)}. Nenhuma conta a pagar foi gerada.`; out.dataset.estado = "ok"; }
    ajustes.clear(); api.recarregar();
  };
}
