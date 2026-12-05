// Centro de Importações 3.0 — lógica, telas e controlador (servidor FALSO, DOM mínimo). Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ESTADO, destinoDe, nomeDaLoja, rotuloDe, soNoNavegador, aplicarIdentificacao, classificarPrevia, completarPeriodos, novoItem, ordemDeProcessamento, pendenciasDoLote, precisaDePeriodo, restaurar, resumoDoLote, serializar } from "../financeiro-v2/centroUnificadoLogica.js";
import { acoes, casca, centralDePendencias, listaDeArquivos, previaUnificada } from "../financeiro-v2/telasCentroUnificado.js";
import { _limparSessoes, montarCentroUnificado } from "../financeiro-v2/centroUnificado.js";

const arq = (name, size = 2048) => ({ name, size, type: "" });
const ident = (tipoRelatorio, o = {}) => ({ situacao: "IDENTIFICADO", identificado: { fonte: "X", tipoRelatorio, periodoInicio: "2026-11-01", periodoFim: "2026-11-30", origemDoPeriodo: "DOCUMENTO", competencias: ["2026-11"], lojas: [], ...o }, jaRecebido: null, importacoesNoPeriodo: [], motivos: [] });
const previa = (o = {}) => ({ reconhecido: true, totalErros: 0, erros: [], divergencias: [], totalDivergencias: 0, contagens: { novos: 3, jaImportados: 0, conflitos: 0, conflitosTecnicos: 0, duplicadosNoArquivo: 0, substituiriam: 0, modificados: 0 }, ...o });

test("classificação da prévia: seguro só com novos; anotação técnica não é divergência; alteração real pede decisão; erro bloqueia; nada novo = já estava", () => {
  assert.equal(classificarPrevia(previa()).decisao, "SEGURO");
  assert.equal(classificarPrevia(previa({ contagens: { novos: 5, conflitos: 23213, conflitosTecnicos: 23213 } })).decisao, "SEGURO", "23.213 anotações de fuso não viram problema financeiro");
  const d = classificarPrevia(previa({ contagens: { novos: 2, conflitos: 4, conflitosTecnicos: 2 }, divergencias: [{ codigo: "CONFLITO_COM_IMPORTADO", mensagem: "Linha 7: muda dia operacional, competência" }], totalDivergencias: 1 }));
  assert.deepEqual([d.decisao, d.conflitosReais, d.novos], ["DECISAO", 2, 2]);
  assert.equal(classificarPrevia(previa({ totalErros: 1, erros: [{ mensagem: "Valor inválido" }] })).decisao, "ERRO");
  assert.equal(classificarPrevia(previa({ contagens: { novos: 0, jaImportados: 30, conflitos: 0 } })).decisao, "JA_ESTAVA");
  const aviso = classificarPrevia(previa({ divergencias: [{ codigo: "ESTABELECIMENTO_NAO_VERIFICADO", mensagem: "Sem cadastro" }], totalDivergencias: 1 }));
  assert.deepEqual([aviso.decisao, aviso.comAviso], ["SEGURO", true], "aviso sem efeito não bloqueia");
  assert.equal(classificarPrevia(previa({ divergencias: [], totalDivergencias: 3 })).decisao, "DECISAO", "lista truncada nunca é tratada como sem divergência");
});

test("lote de novembro: 76 sem período usa o período dos outros SWF; ordem 45 antes do 76 e iFood grande por último; não reconhecido vira pendência explicada", () => {
  const itens = ["sw.xlsx", "analise.xlsx", "verificar ifood.xlsx", "saladas.xlsx", "foto.jpg"].map((n, i) => novoItem(arq(n, n.includes("verificar") ? 2_900_000 : 5000), i));
  aplicarIdentificacao(itens[0], ident("SWF_CANAIS", { periodoInicio: null, periodoFim: null, origemDoPeriodo: "DESCONHECIDO", competencias: [] }));
  aplicarIdentificacao(itens[1], ident("SWF_ANALISE_FATURAMENTO"));
  aplicarIdentificacao(itens[2], ident("IFOOD_CONCILIACAO", { periodoInicio: "2026-10-31", periodoFim: "2026-12-01", origemDoPeriodo: "LINHAS", lojas: ["65123"] }));
  aplicarIdentificacao(itens[3], ident("IFOOD_CONCILIACAO", { periodoInicio: "2026-10-31", periodoFim: "2026-12-01", origemDoPeriodo: "LINHAS", lojas: ["3827349"] }));
  aplicarIdentificacao(itens[4], { situacao: "NAO_RECONHECIDO", identificado: null, motivos: ["Formato não aceito"] });
  assert.equal(precisaDePeriodo(itens[0]), true);
  completarPeriodos(itens);
  assert.deepEqual([itens[0].periodoInicio, itens[0].periodoFim, itens[0].origemDoPeriodo], ["2026-11-01", "2026-11-30", "DO_LOTE"]);
  assert.deepEqual(ordemDeProcessamento(itens.slice(0, 4)).map((i) => i.nome), ["analise.xlsx", "sw.xlsx", "saladas.xlsx", "verificar ifood.xlsx"]);
  const grupos = pendenciasDoLote(itens);
  assert.equal(grupos.length, 1);
  assert.match(grupos[0].pendencias[0].oQueFazer, /Os demais arquivos seguem/);
  const r = resumoDoLote(itens);
  assert.deepEqual([r.recebidos, r.reconhecidos, r.naoReconhecidos, r.lojas.length], [5, 4, 1, 2]);
  assert.deepEqual(r.fontes.sort(), ["SWF", "iFood"]);
});

test("telas: passo atual, operador não vê código SWF, prévia mostra só contagens, pendência em linguagem simples, sem permissão não há botão", () => {
  const it = novoItem(arq("sw.xlsx"), 1); aplicarIdentificacao(it, ident("SWF_CANAIS"));
  it.estado = ESTADO.ANALISADO; it.previa = previa(); it.decisao = classificarPrevia(it.previa);
  const h = listaDeArquivos([it], { relatorios: [] });
  assert.match(h, /SWF — vendas por canal/); assert.doesNotMatch(h, /\b76\b/); assert.match(h, /Pronto para aplicar/);
  assert.match(previaUnificada([it]), /Registros novos/);
  assert.match(acoes({ itens: [it], executando: false, confirmo: false, justificativa: "" }, { acoes: { importar: true } }), /Aplicar atualizações seguras/);
  assert.match(acoes({ itens: [it] }, { acoes: { importar: false } }), /não tem permissão/);
  const p = novoItem(arq("ifood.xlsx"), 2); aplicarIdentificacao(p, ident("IFOOD_CONCILIACAO"));
  p.estado = ESTADO.PENDENTE; p.previa = previa({ contagens: { novos: 4, conflitos: 1, conflitosTecnicos: 0 }, divergencias: [{ codigo: "CONFLITO_COM_IMPORTADO", mensagem: "Pedido X muda de valor" }], totalDivergencias: 1 }); p.decisao = classificarPrevia(p.previa);
  const c = centralDePendencias([p], { acoes: { importar: true }, justificativa: "conferido" });
  for (const t of [/O que aconteceu/, /O que fazer/, /Os demais registros/, /Importar só os 4 novo/]) assert.match(c, t);
  assert.match(casca({ unidade: { nome: "Unidade Sintética" } }), /Solte aqui os relatórios/);
});

test("retomada: só ids e estados vão para o armazenamento (nunca o arquivo); o que já foi aplicado não volta", () => {
  const a = novoItem(arq("a.xlsx"), 1); Object.assign(a, { importacaoId: "imp-1", tipoRelatorio: "SWF_CANAIS", estado: ESTADO.ANALISANDO, impressaoPrevia: "h1" });
  const b = novoItem(arq("b.xlsx"), 2); Object.assign(b, { importacaoId: "imp-2", estado: ESTADO.APLICADO });
  const t = serializar([a, b]);
  assert.doesNotMatch(t, /arquivo"/);
  const r = restaurar(t);
  assert.deepEqual(r.map((x) => [x.importacaoId, x.estado, x.retomado]), [["imp-1", "ANALISADO", true]]);
  assert.deepEqual(restaurar("lixo"), []);
});

// ---------- controlador com servidor falso
function domMinimo() {
  const nos = new Map();
  const no = () => ({ innerHTML: "", textContent: "", dataset: {}, value: "", disabled: false, addEventListener() {}, classList: { add() {}, remove() {} }, click() {}, querySelectorAll: () => [] });
  const el = { querySelector: (sel) => { if (!nos.has(sel)) nos.set(sel, no()); return nos.get(sel); }, querySelectorAll: () => [], addEventListener() {} };
  return { raiz: { querySelector: (sel) => (sel === "[data-centro-unificado]" ? el : null) }, el, nos };
}
function servidorFalso({ ocupadoUmaVez = false } = {}) {
  const chamadas = [];
  let ocupado = ocupadoUmaVez;
  const respostas = {
    "/api/fv2/acoes/importacao/identificar": (b) => ({ ok: true, dados: b.nomeArquivo.includes("ifood") ? ident("IFOOD_CONCILIACAO", { lojas: ["L1"], origemDoPeriodo: "LINHAS" }) : b.nomeArquivo.includes("foto") ? { situacao: "NAO_RECONHECIDO", identificado: null, motivos: ["Formato não aceito"] } : ident("SWF_ANALISE_FATURAMENTO") }),
    "/api/fv2/acoes/importacao/receber": (b) => ({ ok: true, dados: { importacao: { id: `imp-${b.tipoRelatorio}`, estado: "PRONTO_PARA_IMPORTAR", impressaoPrevia: "h" }, previa: previa() } }),
    "/api/fv2/acoes/importacao/confirmar": () => ({ ok: true, dados: {} }),
    "/api/fv2/acoes/propostas/gerar": () => ({ ok: true, dados: {} }),
    "/api/fv2/acoes/propostas/aprovar-e-aplicar-prontas": () => ({ ok: true, dados: { aplicadas: 3, restantes: 0 } }),
    "/api/fv2/acoes/importacao/ifood-conciliacao/aplicar": () => ({ ok: true, dados: { parcial: true } }),
  };
  return {
    chamadas,
    enviar: async (url, corpo) => {
      chamadas.push([url, corpo]);
      if (ocupado && url.endsWith("/receber")) { ocupado = false; return { ok: false, erro: "SERVIDOR_OCUPADO", mensagem: "ocupado" }; }
      return respostas[url](corpo);
    },
    lerJson: async (url) => {
      chamadas.push([url]);
      if (url.startsWith("/api/fv2/importacao-resultado")) return { ok: true, dados: { pendentes: 0 } };
      if (url.startsWith("/api/fv2/previa-conciliacao-ifood")) return { ok: true, dados: { podeAplicar: true, parcial: true, retidos: [{ descricao: "ADJUSTMENT" }] } };
      return { ok: false };
    },
  };
}
const deps = (srv, extra = {}) => ({
  dados: { acoes: { importar: true }, relatorios: [], historico: [] }, unidade: () => "u-sintetica", cabecalhos: () => ({}), csrf: () => "t", enviar: srv.enviar, lerJson: srv.lerJson,
  urlConsulta: (c, p) => `${c}?${new URLSearchParams(p)}`, arquivoEmBase64: async () => "QUJD", ehSessaoExpirada: () => false, sessaoExpirada() {}, armazenamento: null, esperar: async () => {}, ...extra,
});

test("fluxo de três ações: selecionar → reconhece e analisa sozinho (um por vez, espera a vez se o servidor estiver ocupado) → aplicar só o seguro; iFood aplicado uma vez no fim; não reconhecido não atrapalha", async () => {
  _limparSessoes();
  const srv = servidorFalso({ ocupadoUmaVez: true });
  const { raiz } = domMinimo();
  const c = montarCentroUnificado(raiz, deps(srv));
  c.adicionar([arq("analise faturamento.xlsx"), arq("relatorio ifood a.xlsx"), arq("relatorio ifood b.xlsx"), arq("foto.jpg")]);
  await c.identificar(); // a de adicionar já está rodando: esta é recusada (uma sequência por vez)
  for (let i = 0; i < 50 && c.estado().executando; i += 1) await new Promise((ok) => setImmediate(ok));
  const porNome = Object.fromEntries(c.itens().map((i) => [i.nome, i]));
  assert.equal(porNome["foto.jpg"].estado, ESTADO.NAO_RECONHECIDO);
  assert.ok(["analise faturamento.xlsx", "relatorio ifood a.xlsx", "relatorio ifood b.xlsx"].every((n) => porNome[n].estado === ESTADO.ANALISADO), JSON.stringify(c.itens().map((i) => [i.nome, i.estado, i.mensagem])));
  assert.equal(srv.chamadas.filter(([u]) => u.endsWith("/receber")).length, 4, "3 análises + 1 nova tentativa quando o servidor estava ocupado");
  // sem motivo e sem confirmação, nada é aplicado
  await c.aplicar();
  assert.equal(srv.chamadas.filter(([u]) => u.endsWith("/confirmar")).length, 0);
  Object.assign(c.estado(), { justificativa: "Relatórios oficiais conferidos", confirmo: true });
  await c.aplicar();
  for (let i = 0; i < 50 && c.estado().executando; i += 1) await new Promise((ok) => setImmediate(ok));
  assert.equal(srv.chamadas.filter(([u]) => u.endsWith("/confirmar")).length, 3);
  assert.equal(srv.chamadas.filter(([u]) => u.endsWith("/ifood-conciliacao/aplicar")).length, 1, "a conciliação do iFood (da unidade) é aplicada uma vez só");
  assert.equal(porNome["analise faturamento.xlsx"].estado, ESTADO.APLICADO);
  assert.equal(porNome["relatorio ifood b.xlsx"].estado, ESTADO.APLICADO);
  const pend = pendenciasDoLote(c.itens()).flatMap((g) => g.pendencias).map((p) => p.tipo).sort();
  assert.deepEqual(pend, ["NAO_RECONHECIDO", "RETIDO"], "o retido do iFood e o arquivo não reconhecido ficam na Central de Pendências");
  const confirmar = srv.chamadas.find(([u]) => u.endsWith("/confirmar"))[1];
  assert.equal(confirmar.aceitarPendencias, undefined, "sem divergência, nenhuma pendência é aceita em nome do operador");
});

test("05/12 estados do operador: aguardando envio, enviando, na fila, analisando, pronto, aplicando, aplicado (parcialmente), requer atenção, falha recuperável, cancelado", () => {
  const it = novoItem(arq("a.xlsx"), 1);
  const r = (o) => rotuloDe({ ...it, ...o });
  assert.equal(r({ estado: ESTADO.NA_FILA }), "Aguardando envio");
  assert.equal(r({ estado: ESTADO.IDENTIFICANDO }), "Enviando…");
  assert.equal(r({ estado: ESTADO.IDENTIFICADO }), "Na fila");
  assert.equal(r({ estado: ESTADO.ANALISANDO }), "Analisando…");
  assert.equal(r({ estado: ESTADO.ANALISADO, decisao: { decisao: "SEGURO" } }), "Pronto para aplicar");
  assert.equal(r({ estado: ESTADO.ANALISADO, retomado: true }), "Recebido");
  assert.equal(r({ estado: ESTADO.ANALISADO, decisao: { decisao: "ERRO" } }), "Requer atenção");
  assert.equal(r({ estado: ESTADO.APLICANDO }), "Aplicando…");
  assert.equal(r({ estado: ESTADO.APLICADO }), "Aplicado");
  assert.equal(r({ estado: ESTADO.APLICADO, aplicacao: { parcial: true } }), "Aplicado parcialmente");
  assert.equal(r({ estado: ESTADO.PENDENTE }), "Requer atenção");
  assert.equal(r({ estado: ESTADO.ERRO }), "Falha recuperável");
  assert.equal(r({ estado: ESTADO.CANCELADO }), "Cancelado");
});

test("05/12 nomes comerciais das lojas (configuração da unidade) na lista, na prévia e nas pendências; sem nome, início do id", () => {
  const nomes = { 65123: "Subway Sanduíches", 3827349: "Subway Saladas" };
  assert.equal(nomeDaLoja("65123", nomes), "Subway Sanduíches");
  assert.equal(nomeDaLoja("a1b2c3d4-0000-4000-8000-000000000001", {}), "Loja a1b2c3d4", "id técnico longo: só o início");
  assert.equal(nomeDaLoja("9999 - SUBWAY LOJA SINTETICA", {}), "SUBWAY LOJA SINTETICA", "nome legível do relatório aparece inteiro");
  const it = novoItem(arq("ifood.xlsx"), 1); aplicarIdentificacao(it, ident("IFOOD_CONCILIACAO", { lojas: ["3827349"] }));
  assert.match(listaDeArquivos([it], { relatorios: [], nomesLojas: nomes }), /Subway Saladas/);
  assert.match(previaUnificada([it], nomes), /Subway Saladas/);
  assert.equal(resumoDoLote([it], nomes).lojas[0], "Subway Saladas");
});

test("05/12 retomada honesta: recebido pelo servidor volta (com onde está guardado); o que não foi enviado volta como cancelado pedindo o arquivo de novo — nunca prometido", () => {
  const a = novoItem(arq("a.xlsx"), 1); Object.assign(a, { importacaoId: "imp-1", tipoRelatorio: "SWF_CANAIS", estado: ESTADO.ANALISADO, guarda: { duravel: true, retencaoDias: 7 }, decisao: { decisao: "SEGURO", motivos: [] } });
  const b = novoItem(arq("b.xlsx"), 2); // ainda só no navegador
  assert.equal(soNoNavegador(b), true);
  assert.equal(soNoNavegador(a), false);
  const r = restaurar(serializar([a, b]));
  assert.deepEqual(r.map((x) => [x.nome, x.estado]), [["a.xlsx", "ANALISADO"], ["b.xlsx", "CANCELADO"]]);
  assert.equal(r[0].guarda.duravel, true);
  assert.match(r[1].mensagem, /escolha este arquivo de novo/);
  const h = listaDeArquivos(r, { relatorios: [] });
  assert.match(h, /guardado por 7 dias: pode sair da tela/);
  assert.match(listaDeArquivos([b], { relatorios: [] }), /Só neste navegador/);
});

test("05/12 recuperação após falha: tentar de novo refaz só o passo que falhou; cancelar não aplica nada; aviso antes de sair com arquivo não enviado", async () => {
  _limparSessoes();
  const srv = servidorFalso();
  let falhar = true;
  const enviar = async (url, corpo) => (url.endsWith("/confirmar") && falhar ? (srv.chamadas.push([url, corpo]), { ok: false, mensagem: "Conexão caiu" }) : srv.enviar(url, corpo));
  const ouvintes = {};
  const { raiz } = domMinimo();
  const c = montarCentroUnificado(raiz, deps(srv, { enviar, janela: { addEventListener: (n, f) => { ouvintes[n] = f; } } }));
  assert.equal(typeof ouvintes.beforeunload, "function");
  c.adicionar([arq("analise faturamento.xlsx"), arq("swf canais.xlsx")]);
  const ev = { preventDefault() { this.bloqueou = true; } };
  ouvintes.beforeunload(ev);
  assert.equal(ev.bloqueou, true, "arquivo ainda só no navegador: o navegador pergunta antes de sair");
  for (let i = 0; i < 50 && c.estado().executando; i += 1) await new Promise((ok) => setImmediate(ok));
  Object.assign(c.estado(), { justificativa: "Relatórios conferidos", confirmo: true });
  await c.aplicar();
  for (let i = 0; i < 50 && c.estado().executando; i += 1) await new Promise((ok) => setImmediate(ok));
  const [x, y] = c.itens();
  assert.deepEqual([x.estado, y.estado], [ESTADO.ERRO, ESTADO.ERRO]);
  assert.equal(rotuloDe(x), "Falha recuperável");
  c.cancelar(y.id);
  assert.equal(y.estado, ESTADO.CANCELADO);
  falhar = false;
  await c.tentarDeNovo(x.id);
  assert.equal(x.estado, ESTADO.ANALISADO);
  c.estado().confirmo = true; // cada aplicação pede a confirmação de novo
  await c.aplicar();
  for (let i = 0; i < 50 && c.estado().executando; i += 1) await new Promise((ok) => setImmediate(ok));
  assert.equal(x.estado, ESTADO.APLICADO);
  assert.equal(y.estado, ESTADO.CANCELADO, "o cancelado não foi aplicado");
  const ev2 = { preventDefault() { this.bloqueou = true; } };
  ouvintes.beforeunload(ev2);
  assert.equal(ev2.bloqueou, undefined, "tudo recebido: pode sair sem aviso");
});

test("05/12 regressão: retomado com decisão local e avisos contados no servidor — a confirmação envia o aceite dos avisos (antes era recusada)", async () => {
  _limparSessoes();
  const srv = servidorFalso();
  const it = novoItem(arq("relatorio (45).xlsx"), 1);
  Object.assign(it, { importacaoId: "imp-45", tipoRelatorio: "SWF_ANALISE_FATURAMENTO", estado: ESTADO.ANALISADO, impressaoPrevia: "h45", decisao: { decisao: "SEGURO", motivos: ["Estabelecimento não verificado"] } });
  const guardado = new Map([["fv2.centroImportacoes3:u-sintetica", serializar([it])]]);
  const armazenamento = { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v), removeItem: (k) => guardado.delete(k) };
  const historico = [{ id: "imp-45", estado: "PRONTO_PARA_IMPORTAR", tipoRelatorio: "SWF_ANALISE_FATURAMENTO", impressaoPrevia: "h45", criadoEm: "2026-12-05T10:00:00Z", erros: 0, divergencias: 2, periodoInicio: "2026-11-01", periodoFim: "2026-11-30" }];
  const { raiz } = domMinimo();
  const c = montarCentroUnificado(raiz, deps(srv, { armazenamento, agora: () => Date.parse("2026-12-05T15:00:00Z"), dados: { acoes: { importar: true }, relatorios: [], historico } }));
  assert.equal(c.itens().length, 1);
  Object.assign(c.estado(), { justificativa: "Relatórios conferidos", confirmo: true });
  await c.aplicar();
  for (let i = 0; i < 50 && c.estado().executando; i += 1) await new Promise((ok) => setImmediate(ok));
  const conf = srv.chamadas.find(([u]) => u.endsWith("/confirmar"));
  assert.ok(conf, "confirmou");
  assert.equal(conf[1].aceitarPendencias, true, "os avisos contados no servidor são aceitos com o motivo informado");
});

test("05/12 não bloquear o relatório inteiro: sangria a classificar e repasse da 99Food que não fecha são avisos; subtotal da sangria e linha de venda da 99Food continuam bloqueando", () => {
  const p = (codigo) => previa({ divergencias: [{ codigo, mensagem: codigo }], totalDivergencias: 1, divergenciasPorCodigo: { [codigo]: 1 } });
  assert.equal(classificarPrevia(p("VALOR_A_CLASSIFICAR"), "SWF_SANGRIAS").decisao, "SEGURO");
  assert.equal(classificarPrevia(p("TOTAL_NAO_CONFERE"), "SWF_SANGRIAS").decisao, "DECISAO");
  assert.equal(classificarPrevia(p("TOTAL_NAO_CONFERE"), "NOVENTA_E_NOVE_FOOD_RELATORIO").decisao, "SEGURO");
  assert.equal(classificarPrevia(p("LINHA_NAO_FECHA"), "NOVENTA_E_NOVE_FOOD_RELATORIO").decisao, "DECISAO");
  assert.equal(classificarPrevia(p("TOTAL_NAO_CONFERE"), "SWF_PAGAMENTOS").decisao, "DECISAO", "a regra é só para esses relatórios");
});

test("05/12 sem 'Aplicado' falso: sangrias vão para a tela das Sangrias (decisão humana); relatório que só confere não diz 'Aplicado'", async () => {
  assert.equal(destinoDe("SWF_SANGRIAS"), "DECISAO");
  const it = novoItem(arq("a.xlsx"), 1);
  assert.equal(rotuloDe({ ...it, estado: ESTADO.APLICADO, aplicacao: { soConferencia: true } }), "Recebido para conferência");
  _limparSessoes();
  const srv = servidorFalso();
  const enviar = async (url, corpo) => (url.endsWith("/aprovar-e-aplicar-prontas") ? (srv.chamadas.push([url, corpo]), { ok: true, dados: { aplicadas: 0, restantes: 0 } }) : srv.enviar(url, corpo));
  const { raiz } = domMinimo();
  const c = montarCentroUnificado(raiz, deps(srv, { enviar }));
  c.adicionar([arq("analise faturamento.xlsx")]);
  for (let i = 0; i < 50 && c.estado().executando; i += 1) await new Promise((ok) => setImmediate(ok));
  Object.assign(c.estado(), { justificativa: "Relatórios conferidos", confirmo: true });
  await c.aplicar();
  for (let i = 0; i < 50 && c.estado().executando; i += 1) await new Promise((ok) => setImmediate(ok));
  assert.equal(rotuloDe(c.itens()[0]), "Recebido para conferência");
  assert.match(c.itens()[0].mensagem, /não gera lançamento/);
});
