// Memória e disponibilidade da importação de relatório grande (incidente de 04/12: o backend caiu por falta de memória).
// Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { analisarArquivo, analisarArquivoCedendo } from "../../src/modules/financeiro-v2/importacao/motor.js";
import { IFOOD_CONCILIACAO } from "../../src/modules/financeiro-v2/importacao/fontes/ifoodConciliacao.js";
import { LIMITE_DE_LINHAS_POR_ABA } from "../../src/modules/financeiro-v2/importacao/formatos/index.js";
import { diaOperacional, hojeEm } from "../../src/modules/financeiro-v2/dominio/tempo.js";
import { ACOES_PESADAS, CONSULTAS_PESADAS, criarLimiteDePesados } from "../../src/modules/fv2-integracao/limiteDePesados.js";
import { CONSULTAS } from "../../src/modules/fv2-integracao/consultas.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";

const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const PERIODO = { inicio: "2026-11-01", fim: "2026-11-30" };

function csv(pedidos) {
  const linhas = [COLUNAS.join(";")];
  for (let i = 0; i < pedidos; i += 1) {
    const pedido = `${i.toString(16).padStart(8, "0")}-0000-4000-8000-${i.toString(16).padStart(12, "0")}`;
    const v = { competencia: "2026-11", fato_gerador: "Venda", tipo_lancamento: "Entrada Financeira", descricao_lancamento: "Entrada Financeira", valor: 49, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: pedido, pedido_associado_ifood_curto: "0001", motivo_cancelamento: "", data_criacao_pedido_associado: "2026-11-03T12:00:00.000Z", data_repasse_esperada: "2026-12-02", valor_transacao: 49, loja_id: "LOJA-SINTETICA", cnpj: "00000000000000", data_faturamento: "2026-11-03T12:30:00.000Z", data_apuracao_inicio: "2026-11-02", data_apuracao_fim: "2026-11-08", valor_cesta_final: 50, responsavel_transacao: "IFOOD", impacto_no_repasse: "SIM", id_saldo: `S${i}`, metodo_pagamento: "Pix" };
    linhas.push(COLUNAS.map((k) => v[k]).join(";"));
  }
  return new TextEncoder().encode(linhas.join("\n"));
}

test("conversão de fuso: um formatador por fuso, reaproveitado (nunca um por linha do relatório)", () => {
  hojeEm(new Date("2026-11-03T12:00:00Z"), "America/Fortaleza");
  const Original = Intl.DateTimeFormat;
  let criados = 0;
  Intl.DateTimeFormat = function contado(...a) { criados += 1; return new Original(...a); };
  try {
    for (let i = 0; i < 5000; i += 1) diaOperacional("2026-11-03T02:30:00.000Z", "America/Fortaleza");
  } finally { Intl.DateTimeFormat = Original; }
  assert.equal(criados, 0);
  assert.equal(diaOperacional("2026-11-03T02:30:00.000Z", "America/Fortaleza").data, "2026-11-02");
});

test("análise que devolve o laço de eventos: mesmo resultado, com outras tarefas atendidas no meio", async () => {
  const entrada = () => ({ bytes: csv(6500), adaptador: IFOOD_CONCILIACAO, periodo: PERIODO });
  let batidas = 0;
  let ativo = true;
  const bater = () => { if (ativo) { batidas += 1; setImmediate(bater); } };
  setImmediate(bater);
  const cedendo = await analisarArquivoCedendo(entrada());
  ativo = false;
  assert.ok(batidas >= 5, `o laço de eventos foi devolvido ${batidas} vez(es)`);
  assert.deepEqual(cedendo, analisarArquivo(entrada()));
});

// XLSX mínimo (um ZIP com a pasta de trabalho e uma aba de textos embutidos).
function zip(arquivos) {
  const tabela = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = tabela[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const partes = []; const central = []; let pos = 0;
  for (const [nome, texto] of Object.entries(arquivos)) {
    const n = Buffer.from(nome); const dados = Buffer.from(texto); const comp = deflateRawSync(dados);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc(dados), 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(dados.length, 22); local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(crc(dados), 16); dir.writeUInt32LE(comp.length, 20); dir.writeUInt32LE(dados.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(pos, 42);
    partes.push(local, n, comp); central.push(dir, n); pos += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(central); const fim = Buffer.alloc(22); const q = Object.keys(arquivos).length;
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(q, 8); fim.writeUInt16LE(q, 10); fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(pos, 16);
  return new Uint8Array(Buffer.concat([...partes, cd, fim]));
}
const planilha = (linhas) => zip({
  "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
  "xl/workbook.xml": '<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet><sheetData><row r="1">${COLUNAS.map((c) => `<c t="inlineStr"><is><t>${c}</t></is></c>`).join("")}</row>${Array.from({ length: linhas }, (_, i) => `<row r="${i + 2}"><c t="inlineStr"><is><t>x</t></is></c></row>`).join("")}</sheetData></worksheet>`,
});

test("arquivo acima do máximo de linhas é recusado durante a leitura, com orientação do que fazer", () => {
  const a = analisarArquivo({ bytes: planilha(LIMITE_DE_LINHAS_POR_ABA + 1), adaptador: IFOOD_CONCILIACAO, periodo: PERIODO });
  assert.equal(a.reconhecido, false);
  assert.equal(a.registros.length, 0);
  assert.match(a.erros[0].mensagem, /Nada foi gravado.*períodos menores/);
  assert.equal(a.erros[0].codigo, "ARQUIVO_GRANDE_DEMAIS");
  const dentro = analisarArquivo({ bytes: planilha(10), adaptador: IFOOD_CONCILIACAO, periodo: PERIODO });
  assert.doesNotMatch(JSON.stringify(dentro.erros), /períodos menores/);
});

const adiado = () => { let soltar; const p = new Promise((ok) => { soltar = ok; }); return { p, soltar }; };
const pausa = () => new Promise((ok) => setTimeout(ok, 20));

test("operações pesadas rodam uma de cada vez, em ordem, e uma falha não prende a fila", async () => {
  const g = criarLimiteDePesados();
  const porta = adiado(); const ordem = [];
  const a = g.executar("consulta", async () => { ordem.push("a:ini"); await porta.p; ordem.push("a:fim"); throw new Error("falhou"); });
  const b = g.executar("consulta", async () => { ordem.push("b"); return 2; });
  await pausa();
  assert.deepEqual(ordem, ["a:ini"]);
  porta.soltar();
  await assert.rejects(a, /falhou/);
  assert.equal(await b, 2);
  assert.deepEqual(ordem, ["a:ini", "a:fim", "b"]);
  await pausa();
  assert.deepEqual(g.situacao(), { emUso: false, naFila: 0, importacaoPendente: false });
});

test("segunda importação é recusada na hora, sem enfileirar o arquivo; depois da primeira, volta a aceitar", async () => {
  const g = criarLimiteDePesados();
  const porta = adiado(); let rodou = false;
  const a = g.executar("importacao", () => porta.p);
  await assert.rejects(g.executar("importacao", async () => { rodou = true; }), (e) => e.codigoHttp === 503 && e.codigo === "SERVIDOR_OCUPADO");
  assert.equal(rodou, false);
  porta.soltar(); await a; await pausa();
  assert.equal(await g.executar("importacao", async () => "ok"), "ok");
});

test("fila cheia, espera esgotada e pedido abandonado são recusados sem executar nada", async () => {
  const g = criarLimiteDePesados({ filaMaxima: 1, esperaMaximaMs: 30 });
  const porta = adiado(); let rodaram = 0;
  const a = g.executar("consulta", () => porta.p);
  const esperando = g.executar("consulta", async () => { rodaram += 1; });
  const cheia = g.executar("consulta", async () => { rodaram += 1; });
  await assert.rejects(cheia, /ocupado/);
  await assert.rejects(esperando, /passou do limite/);
  porta.soltar(); await a; await pausa();
  await assert.rejects(g.executar("consulta", async () => { rodaram += 1; }, () => false), /cancelado/);
  assert.equal(rodaram, 0);
  await pausa();
  assert.equal(g.situacao().emUso, false);
});

test("as rotas marcadas como pesadas existem na lista de consultas e de ações", () => {
  for (const c of CONSULTAS_PESADAS) assert.ok(CONSULTAS[c], c);
  for (const a of Object.keys(ACOES_PESADAS)) assert.ok(ESCRITAS[a], a);
});

test("CSV acima do máximo de linhas também é recusado inteiro, com o motivo (nunca truncado)", () => {
  const a = analisarArquivo({ bytes: csv(LIMITE_DE_LINHAS_POR_ABA + 1), adaptador: IFOOD_CONCILIACAO, periodo: PERIODO });
  assert.equal(a.reconhecido, false);
  assert.equal(a.registros.length, 0);
  assert.equal(a.erros[0].codigo, "ARQUIVO_GRANDE_DEMAIS");
  assert.match(a.erros[0].mensagem, /passa de 40\.000 linhas.*Nada foi gravado/);
  const noLimite = analisarArquivo({ bytes: csv(LIMITE_DE_LINHAS_POR_ABA), adaptador: IFOOD_CONCILIACAO, periodo: PERIODO });
  assert.notEqual(noLimite.erros[0]?.codigo, "ARQUIVO_GRANDE_DEMAIS");
  assert.equal(noLimite.registros.length, LIMITE_DE_LINHAS_POR_ABA);
});

test("aplicações de relatório que carregam o histórico também passam pela fila de pesados", () => {
  assert.equal(ACOES_PESADAS["/importacao/99food/aplicar"], "importacao");
  assert.equal(ACOES_PESADAS["/importacao/ifood-conciliacao/aplicar"], "importacao");
  assert.ok(ACOES_PESADAS["/importacao/reconhecer-taxas"]);
});

test("XLSX acima do máximo é recusado pela contagem das linhas, ANTES de montar qualquer célula", async () => {
  const { contarLinhas, lerXlsx } = await import("../../src/modules/financeiro-v2/importacao/formatos/xlsx.js");
  assert.equal(contarLinhas('<sheetData><row r="1"><c/></row><row r="2"/><row\tr="3"></row><rowBreaks/></sheetData>'), 3);
  let celulasMontadas = 0;
  const bytes = planilha(LIMITE_DE_LINHAS_POR_ABA + 1);
  assert.throws(() => lerXlsx(bytes, {
    antesDeLer: (_aba, total) => { if (total - 1 > LIMITE_DE_LINHAS_POR_ABA) throw new Error("grande demais"); },
    converterLinha: () => { celulasMontadas += 1; return []; },
  }), /grande demais/);
  assert.equal(celulasMontadas, 0);
  const t0 = performance.now();
  const a = analisarArquivo({ bytes, adaptador: IFOOD_CONCILIACAO, periodo: PERIODO });
  assert.equal(a.erros[0].codigo, "ARQUIVO_GRANDE_DEMAIS");
  assert.ok(performance.now() - t0 < 3000, "a recusa não pode custar a leitura inteira");
});
