// Centro de Importação compartilhado — lógica pura (30/11/2026): reconhecimento só sugere, validações bloqueiam, consolidado soma só contagens,
// progresso nunca inventa número, retomada guarda só ids. Dados 100% sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ETAPA, LIMITE_ARQUIVO, reconhecerPeloNome, novoItem, validarItem, consolidarPrevias, progressoDoItem, duracao, serializarFila, restaurarFila, chaveDeRetomada, ehFinal } from "../financeiro-v2/importacaoLote.js";

const SWF = [{ tipoRelatorio: "SWF_CANAIS", aceitaArquivo: true }, { tipoRelatorio: "SWF_ANALISE_FATURAMENTO", aceitaArquivo: true }, { tipoRelatorio: "SWF_PAGAMENTOS", aceitaArquivo: true }];
const UM = [{ tipoRelatorio: "SAIPOS_VENDAS", aceitaArquivo: true }];
const arq = (name, size = 1000) => ({ name, size });

test("reconhecimento: pelo nome (76/45/03) e período; sem pista não chuta; canal de formato único é a única opção", () => {
  assert.equal(reconhecerPeloNome("Relatorio 76 vendas canais 2026-11-01 a 2026-11-15.xlsx", SWF).tipoRelatorio, "SWF_CANAIS");
  assert.equal(reconhecerPeloNome("analise_faturamento_45.xlsx", SWF).tipoRelatorio, "SWF_ANALISE_FATURAMENTO");
  assert.equal(reconhecerPeloNome("tipo de pagamento 03.xlsx", SWF).tipoRelatorio, "SWF_PAGAMENTOS");
  const r = reconhecerPeloNome("2026-11-01_a_2026-11-15.xlsx", SWF);
  assert.equal(r.tipoRelatorio, null); assert.equal(r.confianca, "NENHUMA");
  assert.deepEqual([r.periodoInicio, r.periodoFim], ["2026-11-01", "2026-11-15"]);
  assert.equal(reconhecerPeloNome("qualquer.xlsx", UM).confianca, "UNICA_OPCAO");
  assert.equal(reconhecerPeloNome("vendas 15-11-2026.xlsx", UM).periodoInicio, "2026-11-15", "data brasileira");
  assert.equal(reconhecerPeloNome("x 2026-13-45.xlsx", UM).periodoInicio, null, "data impossível é ignorada");
  assert.equal(reconhecerPeloNome("76.xlsx", [{ tipoRelatorio: "SWF_CANAIS", aceitaArquivo: false }]).tipoRelatorio, null, "formato que o servidor não aceita nunca é sugerido");
});

test("novoItem: período padrão = mês inteiro; nada enviado", () => {
  const i = novoItem({ arquivo: arq("qualquer.xlsx"), formatos: SWF, competencia: "2026-11", canal: "SWF", indice: 0 });
  assert.equal(i.etapa, ETAPA.ESCOLHIDO); assert.equal(i.importacaoId, null);
  assert.deepEqual([i.periodoInicio, i.periodoFim], ["2026-11-01", "2026-11-30"]);
  assert.equal(novoItem({ arquivo: arq("a.xlsx"), formatos: UM, competencia: "2028-02", canal: "SAIPOS", indice: 1 }).periodoFim, "2028-02-29", "bissexto");
});

const base = (o = {}) => ({ id: "i0", nome: "a.xlsx", tamanho: 1000, tipoRelatorio: "SWF_CANAIS", canal: "SWF", periodoInicio: "2026-11-01", periodoFim: "2026-11-15", substitui: "", ...o });
const ctxV = { competencia: "2026-11", formatos: SWF };

test("validação: erros bloqueiam; avisos não", () => {
  assert.equal(validarItem(base(), ctxV).pronto, true);
  assert.match(validarItem(base({ tipoRelatorio: null }), ctxV).erros[0], /Escolha o tipo/);
  assert.match(validarItem(base({ nome: "a.pdf" }), ctxV).erros.join(), /Extensão \.pdf/);
  assert.match(validarItem(base({ tamanho: LIMITE_ARQUIVO + 1 }), ctxV).erros.join(), /5 MiB/);
  assert.match(validarItem(base({ tamanho: 0 }), ctxV).erros.join(), /vazio/);
  assert.match(validarItem(base({ periodoFim: "2026-10-30", periodoInicio: "2026-11-01" }), ctxV).erros.join(), /anterior ao início/);
  assert.match(validarItem(base({ periodoInicio: "2026-10-01", periodoFim: "2026-10-15" }), ctxV).erros.join(), /não inclui nenhum dia da competência 2026-11/);
  assert.match(validarItem(base({ periodoInicio: "2026-12-01", periodoFim: "2026-12-01" }), ctxV).erros.join(), /não inclui/);
  const atravessa = validarItem(base({ periodoInicio: "2026-10-25", periodoFim: "2026-11-05" }), ctxV);
  assert.equal(atravessa.pronto, true); assert.match(atravessa.avisos[0], /também cobre dias de 2026-10/);
  // Relatório oficial de novembro do iFood (31/10 a 01/12) com a tela em novembro: aceito, com aviso dos dois meses vizinhos.
  const ifoodNov = validarItem(base({ periodoInicio: "2026-10-31", periodoFim: "2026-12-01" }), ctxV);
  assert.equal(ifoodNov.pronto, true, ifoodNov.erros.join());
  assert.match(ifoodNov.avisos[0], /2026-10 e 2026-12/);
  // Período que contém o mês inteiro por dentro (ex.: trimestre) também toca a competência.
  assert.equal(validarItem(base({ periodoInicio: "2026-10-01", periodoFim: "2026-12-31" }), ctxV).pronto, true);
});

test("validação: arquivo repetido na fila é erro; sobreposição é aviso; histórico avisa sem bloquear", () => {
  const a = base({ id: "a" });
  assert.match(validarItem(base({ id: "b" }), { ...ctxV, fila: [a] }).erros.join(), /repetido/);
  const sobre = validarItem(base({ id: "b", nome: "b.xlsx", periodoInicio: "2026-11-10", periodoFim: "2026-11-20" }), { ...ctxV, fila: [a] });
  assert.equal(sobre.pronto, true); assert.match(sobre.avisos.join(), /Sobrepõe/);
  const h = [{ tipoRelatorio: "SWF_CANAIS", estado: "IMPORTADO", periodoInicio: "2026-11-01", periodoFim: "2026-11-30" }];
  assert.match(validarItem(base(), { ...ctxV, historico: h }).avisos.join(), /Já há importação/);
  assert.equal(validarItem(base({ substitui: "imp-1" }), { ...ctxV, historico: h }).avisos.length, 0, "substituição marcada: sem aviso de complemento");
});

test("consolidado soma só contagens; ausência não vira zero em dinheiro; podeConfirmar exclui prévias com erro", () => {
  const itens = [
    { etapa: ETAPA.PREVIA, previa: { contagens: { registros: 10, novos: 8, jaImportados: 2, conflitos: 0 }, totalErros: 0, totalDivergencias: 1 } },
    { etapa: ETAPA.PREVIA, previa: { contagens: { registros: 5, novos: 5 }, totalErros: 2, totalDivergencias: 0 } },
    { etapa: ETAPA.ESCOLHIDO, previa: null }, { etapa: ETAPA.REJEITADO, previa: null },
  ];
  const c = consolidarPrevias(itens);
  assert.deepEqual([c.arquivos, c.comPrevia, c.aguardando, c.recusados, c.registros, c.novos, c.jaImportados, c.erros, c.divergencias, c.podeConfirmar], [4, 2, 1, 1, 15, 13, 2, 2, 1, 1]);
});

test("progresso: desconhecido = indeterminado (null); falha conta como processada; concluído = 100", () => {
  assert.equal(progressoDoItem({ etapa: ETAPA.APLICANDO, aplicadas: 0, restantes: null, falhas: [] }), null);
  assert.equal(progressoDoItem({ etapa: ETAPA.APLICANDO, aplicadas: 30, restantes: 70, falhas: [] }), 30);
  assert.equal(progressoDoItem({ etapa: ETAPA.APLICANDO, aplicadas: 30, restantes: 60, falhas: [1] }), 34);
  assert.equal(progressoDoItem({ etapa: ETAPA.CONCLUIDO }), 100);
  assert.equal(duracao(5400), "5 s"); assert.equal(duracao(125000), "2 min 05 s");
});

test("retomada: guarda só ids/etapas (sem arquivo); etapa em trânsito volta para a prévia; lixo é ignorado", () => {
  const fila = [
    { importacaoId: "imp-1", nome: "a.xlsx", tipoRelatorio: "SWF_CANAIS", periodoInicio: "2026-11-01", periodoFim: "2026-11-15", etapa: ETAPA.APLICANDO, aplicadas: 40, restantes: 60, impressaoPrevia: "h1", arquivo: { conteudoSecreto: 1 } },
    { importacaoId: "imp-2", nome: "b.xlsx", etapa: ETAPA.GERANDO },
    { importacaoId: "imp-3", nome: "c.xlsx", etapa: ETAPA.CONCLUIDO },
    { importacaoId: null, nome: "d.xlsx", etapa: ETAPA.ESCOLHIDO },
  ];
  const txt = serializarFila(fila);
  assert.ok(!txt.includes("conteudoSecreto"), "o arquivo não é guardado");
  assert.ok(!txt.includes("imp-3"), "finalizados não são retomados");
  const r = restaurarFila(txt, "SWF");
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].etapa, r[0].aplicadas, r[0].restantes, r[0].retomado], [ETAPA.APLICANDO, 40, 60, true]);
  assert.equal(r[1].etapa, ETAPA.PREVIA, "GERANDO não é retomável como está: volta à prévia e o servidor decide");
  assert.deepEqual(restaurarFila("{lixo", "SWF"), []); assert.deepEqual(restaurarFila('{"a":1}', "SWF"), []); assert.deepEqual(restaurarFila(null, "SWF"), []);
  assert.equal(chaveDeRetomada("u1", "SWF", "2026-11"), "fv2.centroImportacao:u1:SWF:2026-11");
  assert.ok(ehFinal(ETAPA.PENDENTE_DE_DECISAO) && !ehFinal(ETAPA.PREVIA));
});

test("o tratador global de abas só reage a BOTÕES: o corpo da fonte (data-aba) não recarrega a tela a cada clique", async () => {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../financeiro-v2/app.js", import.meta.url), "utf8");
  assert.match(app, /const aba = e\.target\.closest\("button\[data-aba\]"\);/);
});

test("aplicação incompleta: não é final, é retomável, volta do servidor e nunca chega a 100%", () => {
  assert.equal(ehFinal(ETAPA.INCOMPLETO), false, "propostas aguardando aplicação: a importação não está concluída");
  const fila = [{ importacaoId: "imp-9", nome: "v.xlsx", tipoRelatorio: "SAIPOS_VENDAS", periodoInicio: "2026-11-01", periodoFim: "2026-11-05", etapa: ETAPA.INCOMPLETO, aplicadas: 400, restantes: 50 }];
  const r = restaurarFila(serializarFila(fila), "SAIPOS");
  assert.equal(r.length, 1); assert.equal(r[0].etapa, ETAPA.INCOMPLETO); assert.equal(r[0].restantes, 50);
  assert.equal(progressoDoItem(r[0]), 88, "400 de 450");
});

test("as QUATRO fontes usam o mesmo Centro de Importação (uma só arquitetura)", async () => {
  const { importacoesDoCanal } = await import("../financeiro-v2/telasImportacoesCanais.js");
  for (const canal of ["SAIPOS", "SWF", "IFOOD", "NOVENTA_E_NOVE_FOOD"]) {
    const html = importacoesDoCanal({ canal, unidade: { nome: "U" }, acoes: { importar: true }, demonstrativos: [], historico: [], formatos: [{ id: "X", tipoRelatorio: "SWF_CANAIS", nome: "Rel", principal: true, disponivel: true, aceitaArquivo: true }] });
    assert.match(html, new RegExp(`data-centro-importacao="${canal}"`), canal);
    assert.match(html, /data-zona/); assert.match(html, /data-fila/); assert.doesNotMatch(html, /name="arquivo"/, `${canal}: sem formulário paralelo`);
  }
});

test("prévia: conflitos só de anotação técnica não aparecem como diferença financeira; mudança de dia aparece à parte", async () => {
  const { conflitosPorNatureza } = await import("../financeiro-v2/telasCentroImportacao.js");
  assert.match(conflitosPorNatureza({ conflitos: 23213, conflitosTecnicos: 23213, conflitosPorNatureza: { TECNICA: 23213 } }), /só com anotação técnica \(fuso\), sem efeito financeiro/);
  const h = conflitosPorNatureza({ conflitos: 10, conflitosTecnicos: 7, conflitosPorNatureza: { TECNICA: 7, DATA_OPERACIONAL: 3, COMPETENCIA: 1 } });
  assert.match(h, /7 só técnica/); assert.match(h, /3 mudam o dia/); assert.match(h, /1 mudam o mês/);
});
