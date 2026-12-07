// Leitor da NFS-e nacional (DANFSe) ao anexar a nota do entregador. Dados 100% SINTÉTICOS (nomes, CNPJs e chaves inventados).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CODIGO, criarCofreMemoria, criarNucleoFinanceiro, criarRepositorioMemoria } from "../../src/modules/financeiro-v2/index.js";
import { lerNotaDeServico, centavosDeTexto, conferirChaveDeAcesso } from "../../src/modules/financeiro-v2/dominio/notaFiscalServico.js";
import { lerPdf } from "../../src/modules/financeiro-v2/importacao/formatos/pdf.js";
import { semanaDe } from "../../src/modules/financeiro-v2/dominio/entregadoresProprios.js";
import { ORG_A, TODAS, UNI_A, ctx, rejeita, ESCOPOS_PADRAO } from "./helpers/cenario.js";
import { EM_POSTGRES, repositorioPostgresDeTeste } from "./helpers/postgres.js";
import { pdf } from "./helpers/formatos.js";

const CHAVE = "22110012200000000000100000000000012326110000000001";
/** Linhas no mesmo layout do DANFSe v2.0 (rótulo numa linha, valor na seguinte; CNPJ com espaço como o PDF entrega). */
const danfse = ({ chave = CHAVE, numero = "123", valor = "R$ 1.234,50", tomador = true, descricao = "Referente aos serviços de entrega dos dias 02/11/2026 a 08/11/2026" } = {}) => [
  "Município: Cidade Teste - PI", "DANFSe v2.0", "Documento Auxiliar da NFS- e Tipo de Ambiente: 1",
  "CHAVE DE ACESSO DA NFS- e", chave,
  "NÚMERO DA NFS- e COMPETÊNCIA DA NFS- e DATA E HORA DA EMISSÃO DA NFS- e", `${numero} 08/11/2026 09/11/2026 10:30:15`,
  "EMITENTE DA NFS- e SITUAÇÃO DA NFS- e FINALIDADE", "Prestador NFS- e MEI -",
  "PRESTADOR / FORNECEDOR CNPJ / CPF / NIF Indicador Municipal (Inscrição) Telefone", "11.222.333/0001- 81 - (00) 90000- 0000",
  "Nome / Nome Empresarial Município / Sigla UF Código IBGE / CEP", "11.222.333 FULANO ENTREGADOR DE TESTE Cidade Teste / PI 22.11001 / 64.000- 000",
  ...(tomador
    ? ["TOMADOR / ADQUIRENTE CNPJ / CPF / NIF Indicador Municipal (Inscrição) Telefone", "44.555.666/0001- 99 - -",
      "Nome / Nome Empresarial Município / Sigla UF Código IBGE / CEP", "EMPRESA TOMADORA TESTE LTDA Cidade Teste / PI 22.11001 / 64.000- 001"]
    : ["TOMADOR/ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS- e"]),
  "Descrição do Serviço", descricao,
  "VALOR TOTAL DA NFS- e VALOR DA OPERAÇÃO / SERVIÇO Desconto Incondicionado Desconto Condicionado", `${valor} - -`,
  "Total das Retenções (ISSQN / Federais) VALOR LÍQUIDO DA NFS- e Total do IBS/CBS VALOR LÍQUIDO DA NFS- e + IBS/CBS", `- ${valor} R$ 0,00 R$ 0,00`,
];

test("leitor: número, chave, competência, emissão, prestador, tomador, valor e período", () => {
  const n = lerNotaDeServico(danfse());
  assert.deepEqual(n, {
    modelo: "DANFSE_NACIONAL", chaveAcesso: CHAVE, numero: "123", competencia: "2026-11-08", emissao: "2026-11-09",
    prestador: { documento: "11.222.333/0001-81", nome: "FULANO ENTREGADOR DE TESTE" },
    tomador: { documento: "44.555.666/0001-99", nome: "EMPRESA TOMADORA TESTE LTDA" },
    valorCentavos: 123450, valorLiquidoCentavos: 123450, periodo: { inicio: "2026-11-02", fim: "2026-11-08" },
    descricao: "Referente aos serviços de entrega dos dias 02/11/2026 a 08/11/2026",
  });
  assert.deepEqual(lerNotaDeServico(danfse({ tomador: false })).tomador, { documento: null, nome: null, naoIdentificado: true });
  assert.deepEqual(lerNotaDeServico(danfse({ descricao: "entregas no período de 02/11 a 08/11" })).periodo, { inicio: "2026-11-02", fim: "2026-11-08" }, "ano ausente vem da competência");
  assert.equal(lerNotaDeServico(danfse({ descricao: "Serviço de entrega" })).periodo, null, "sem datas: não inventa período");
  assert.equal(lerNotaDeServico(["Nota de outro modelo", "Valor R$ 10,00"]), null, "layout desconhecido: nada é inventado");
  assert.deepEqual([centavosDeTexto("R$ 0,05"), centavosDeTexto("R$ 12.345,67"), centavosDeTexto("-")], [5, 1234567, null]);
});

test("PDF: stream com 'endobj' no meio e zlib sem fecho válido são lidos (geradores como o do emissor nacional)", () => {
  const linhas = ["CHAVE endobj DE TESTE", "segunda linha"];
  for (const opcoes of [{ semCompressao: true }, { fechoZlibInvalido: true }]) {
    const r = lerPdf(pdf([linhas], opcoes));
    assert.deepEqual([r.incompleto, r.paginas[0].linhas], [false, linhas], JSON.stringify(opcoes));
  }
});

// ---------------------------------------------------------------- anexo no fechamento semanal
const SEG = "2026-11-02";
const dias = () => Array.from({ length: 7 }, (_, i) => ({ data: `2026-11-0${2 + i}`, fonte: "foody", provisorio: false, aberto: false, triagem: 0 }));
const entrega = (id, centavos) => ({ id: `pedido:${id}`, tipo: "ENTREGA", entregadorChave: "fulano", entregadorNome: "Fulano", data: "2026-11-03", numeroPedido: String(id), situacao: "Entregue", valorCentavos: centavos, elegivel: true, emRevisao: false });
async function montar(valores = [100000, 23450]) {
  const repositorio = EM_POSTGRES ? repositorioPostgresDeTeste(ESCOPOS_PADRAO) : criarRepositorioMemoria();
  const cofre = criarCofreMemoria();
  const n = criarNucleoFinanceiro({ repositorio, escoposAutorizados: ESCOPOS_PADRAO, relogio: () => new Date("2026-11-09T12:00:00.000Z"), cofre, entregadores: { fonte: { apurar: async ({ inicio }) => ({ disponivel: true, dias: inicio === SEG ? dias() : dias().map((d, i) => ({ ...d, data: semanaDe("2026-11-09").inicio.slice(0, 8) + String(9 + i).padStart(2, "0") })), entregas: valores.map((v, i) => entrega(i + 1, v)) }) }, inicioDaOperacao: SEG, cofreDeNotas: cofre } });
  const c = ctx(ORG_A, UNI_A, TODAS);
  await n.implantarPlanoDeContas(c, { modelo: "ACAITERIA" });
  await n.fecharSemanaDeEntregadores(c, { inicio: SEG });
  return { n, c };
}
const arquivo = (linhas, nome = "nota.pdf") => ({ conteudo: pdf([linhas]), nome, tipoMime: "application/pdf" });
const conferido = { emitente: true, tomador: true, periodo: true, valor: true, numero: true, duplicidade: true };

test("anexar a nota em PDF que confere tudo já aprova e LIBERA o pagamento no mesmo ato", async () => {
  const { n, c } = await montar();
  const r = await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()) });
  assert.deepEqual([r.leituraDaNota.lida, r.leituraDaNota.liberadaAutomaticamente, r.leituraDaNota.motivos, r.situacaoDocumental], [true, true, [], "LIBERADO_PAGAMENTO"]);
  const d = await n.detalharFechamentoDoEntregador(c, { inicio: SEG, entregador: "fulano" });
  assert.deepEqual([d.notaVigente.numero, d.notaVigente.emitente, d.notaVigente.tomador, d.notaVigente.valorCentavos, d.notaVigente.leitura.chaveAcesso, d.notaVigente.situacao],
    ["123", "FULANO ENTREGADOR DE TESTE (11.222.333/0001-81)", "EMPRESA TOMADORA TESTE LTDA (44.555.666/0001-99)", 123450, CHAVE, "NF_APROVADA"]);
  assert.equal(d.impedimentoDocumental, false, "sem impedimento: a baixa pelo extrato fica liberada");
  assert.ok(d.conferencias.at(-1).automatica && d.historico.some((h) => /automaticamente/.test(h.justificativa ?? "")), "o histórico registra que foi automático");
  await rejeita(n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse({ numero: "321" }), "x.pdf") }), CODIGO.OPERACAO_INVALIDA);
});

test("liberação automática NÃO acontece se algo não confere: fica para a conferência manual, com o motivo", async () => {
  const casos = [
    [{ valor: "R$ 1.000,00" }, /valor da nota é diferente/],
    [{ tomador: false }, /não identifica o tomador/],
    [{ descricao: "Entregas de 09/11/2026 a 15/11/2026" }, /período escrito/],
  ];
  for (const [opcoes, motivo] of casos) {
    const { n, c } = await montar();
    const r = await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse(opcoes)) });
    assert.equal(r.situacaoDocumental, "NF_RECEBIDA", JSON.stringify(opcoes));
    assert.ok(r.leituraDaNota.motivos.some((m) => motivo.test(m)), r.leituraDaNota.motivos.join(" | "));
  }
  // sem a permissão de conferir e sem nota aprovada antes (tomador e emitente nunca confirmados), não libera
  const { n, c } = await montar();
  const semConferir = { ...c, permissoes: c.permissoes.filter((p) => p !== "financeiro_v2.conciliar") };
  const r = await n.anexarDocumentoDoEntregador(semConferir, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()) });
  assert.equal(r.situacaoDocumental, "NF_RECEBIDA");
  assert.ok(r.leituraDaNota.motivos.some((m) => /primeira é conferida à mão/.test(m)) && r.leituraDaNota.motivos.some((m) => /emitente/.test(m)), r.leituraDaNota.motivos.join(" | "));
});

// 02/12: nota pelo WhatsApp (MOVA) = identidade técnica sem "conciliar". Antes NUNCA liberava; agora libera com tomador e emitente já aprovados.
const SEG2 = "2026-11-09";
const semanaDosDias = (inicio) => Array.from({ length: 7 }, (_, i) => ({ data: `2026-11-${String(Number(inicio.slice(8)) + i).padStart(2, "0")}`, fonte: "foody", provisorio: false, aberto: false, triagem: 0 }));
async function montarDuasSemanas() {
  const repositorio = EM_POSTGRES ? repositorioPostgresDeTeste(ESCOPOS_PADRAO) : criarRepositorioMemoria();
  const cofre = criarCofreMemoria();
  const n = criarNucleoFinanceiro({ repositorio, escoposAutorizados: ESCOPOS_PADRAO, relogio: () => new Date("2026-11-16T12:00:00.000Z"), cofre, entregadores: { fonte: { apurar: async ({ inicio }) => ({ disponivel: true, dias: semanaDosDias(inicio), entregas: [{ ...entrega(inicio === SEG ? 1 : 2, 123450), id: `pedido:${inicio}`, data: semanaDosDias(inicio)[1].data }] }) }, inicioDaOperacao: SEG, cofreDeNotas: cofre } });
  const c = ctx(ORG_A, UNI_A, TODAS);
  await n.implantarPlanoDeContas(c, { modelo: "ACAITERIA" });
  await n.fecharSemanaDeEntregadores(c, { inicio: SEG });
  await n.fecharSemanaDeEntregadores(c, { inicio: SEG2 });
  return { n, c, tecnico: { ...c, permissoes: c.permissoes.filter((p) => p !== "financeiro_v2.conciliar") } };
}
const notaDaSemana2 = (opcoes = {}) => danfse({ numero: "124", chave: "3".repeat(50), descricao: "Referente aos serviços de entrega dos dias 09/11/2026 a 15/11/2026", ...opcoes }).map((l) => l.replace("08/11/2026 09/11/2026 10:30:15", "15/11/2026 16/11/2026 10:30:15"));

test("nota anexada sem a permissão de conferir (WhatsApp) LIBERA quando tomador e emitente já foram aprovados antes", async () => {
  const { n, c, tecnico } = await montarDuasSemanas();
  const r1 = await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()) });
  assert.equal(r1.situacaoDocumental, "LIBERADO_PAGAMENTO", r1.leituraDaNota.motivos.join(" | "));
  const r2 = await n.anexarDocumentoDoEntregador(tecnico, { inicio: SEG2, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(notaDaSemana2(), "whatsapp.pdf") });
  assert.deepEqual([r2.leituraDaNota.liberadaAutomaticamente, r2.leituraDaNota.motivos, r2.situacaoDocumental], [true, [], "LIBERADO_PAGAMENTO"]);
});

test("sem a permissão de conferir: emitente com CNPJ novo (mesmo nome) ou tomador diferente continuam manuais", async () => {
  for (const [troca, motivo] of [[["11.222.333/0001- 81", "99.888.777/0001- 66"], /emitente/], [["44.555.666/0001- 99", "77.666.555/0001- 44"], /tomador é diferente/]]) {
    const { n, c, tecnico } = await montarDuasSemanas();
    await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()) });
    const r = await n.anexarDocumentoDoEntregador(tecnico, { inicio: SEG2, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(notaDaSemana2().map((l) => l.replace(...troca)), "whatsapp.pdf") });
    assert.equal(r.situacaoDocumental, "NF_RECEBIDA", troca.join(" → "));
    assert.ok(r.leituraDaNota.motivos.some((m) => motivo.test(m)), r.leituraDaNota.motivos.join(" | "));
  }
});

test("emitente diferente do entregador: 1ª vez manual; aprovado uma vez, passa a ser reconhecido", async () => {
  const { n, c } = await montarDois();
  const outro = (numero, chave) => danfse({ numero, chave, valor: "R$ 50,00" }).map((l) => l.replace("FULANO ENTREGADOR DE TESTE", "PAGADOR DIFERENTE"));
  const r1 = await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "beltrano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(outro("7", "2".repeat(50))) });
  assert.equal(r1.situacaoDocumental, "NF_RECEBIDA");
  assert.ok(r1.leituraDaNota.motivos.some((m) => /emitente/.test(m)));
  await n.iniciarConferenciaDaNota(c, { inicio: SEG, entregador: "beltrano" });
  await n.decidirNotaDoEntregador(c, { inicio: SEG, entregador: "beltrano", decisao: "APROVAR", conferido, justificativa: "Pagador combinado." });
  const learn = await n.consultarEntregadoresProprios(c, { semana: SEG });
  assert.ok(learn.fechamentos.some((f) => f.entregador.chave === "beltrano" && f.situacaoDocumental === "NF_APROVADA"));
});

test("o que a pessoa digita prevalece; valor diferente e tomador ausente viram avisos (nada é aprovado sozinho)", async () => {
  const { n, c } = await montar();
  const r = await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", numero: "999", arquivo: arquivo(danfse({ valor: "R$ 1.000,00", tomador: false })) });
  assert.equal(r.leituraDaNota.liberadaAutomaticamente, false);
  assert.equal(r.leituraDaNota.numero, "999");
  assert.deepEqual(r.leituraDaNota.avisos.map((a) => a.codigo), ["VALOR_DIFERENTE", "TOMADOR_NAO_IDENTIFICADO"]);
  assert.equal(r.situacaoDocumental, "NF_RECEBIDA");
  await n.iniciarConferenciaDaNota(c, { inicio: SEG, entregador: "fulano" });
  await rejeita(n.decidirNotaDoEntregador(c, { inicio: SEG, entregador: "fulano", decisao: "APROVAR", conferido, justificativa: "x" }), CODIGO.OPERACAO_INVALIDA);
});

test("PDF que não é DANFSe (ou ilegível) é aceito como antes, sem dados inventados; sem valor, a mensagem é clara", async () => {
  const { n, c } = await montar();
  const r = await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(["Recibo simples", "Valor R$ 1.234,50"]) });
  assert.deepEqual([r.leituraDaNota.lida, r.leituraDaNota.liberadaAutomaticamente, r.situacaoDocumental], [false, false, "NF_RECEBIDA"]);
  await n.iniciarConferenciaDaNota(c, { inicio: SEG, entregador: "fulano" });
  await assert.rejects(n.decidirNotaDoEntregador(c, { inicio: SEG, entregador: "fulano", decisao: "APROVAR", conferido, justificativa: "x" }), (e) => e.detalhes?.motivo === "VALOR_DA_NOTA_AUSENTE");
});

test("a mesma chave de acesso não serve para dois entregadores ou semanas", async () => {
  const { n, c } = await montar();
  // segundo entregador na mesma semana (montar() já fechou só com "fulano"; aqui a regra é a do anexo, por chave de acesso)
  const r1 = await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()) });
  assert.equal(r1.leituraDaNota.lida, true);
  const { n: n2, c: c2 } = await montarDois();
  await n2.anexarDocumentoDoEntregador(c2, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()) });
  await rejeita(n2.anexarDocumentoDoEntregador(c2, { inicio: SEG, entregador: "beltrano", tipoAnexo: "NOTA_FISCAL", numero: "124", emitente: "Outro", arquivo: arquivo(danfse({ numero: "124" }), "outra.pdf") }), CODIGO.OPERACAO_INVALIDA);
});
async function montarDois() {
  const repositorio = EM_POSTGRES ? repositorioPostgresDeTeste(ESCOPOS_PADRAO) : criarRepositorioMemoria();
  const cofre = criarCofreMemoria();
  const entregas = [entrega(1, 123450), { ...entrega(2, 5000), entregadorChave: "beltrano", entregadorNome: "Beltrano" }];
  const n = criarNucleoFinanceiro({ repositorio, escoposAutorizados: ESCOPOS_PADRAO, relogio: () => new Date("2026-11-09T12:00:00.000Z"), cofre, entregadores: { fonte: { apurar: async () => ({ disponivel: true, dias: dias(), entregas }) }, inicioDaOperacao: SEG, cofreDeNotas: cofre } });
  const c = ctx(ORG_A, UNI_A, TODAS);
  await n.implantarPlanoDeContas(c, { modelo: "ACAITERIA" });
  await n.fecharSemanaDeEntregadores(c, { inicio: SEG });
  return { n, c };
}

// ---------------------------------------------------------------- 07/12: nota em FOTO / PDF de impressão, lida pela IA do MOVA
/** Chave SINTÉTICA no formato nacional, com o DV módulo 11 (pesos 2..9) calculado. */
function chaveSintetica({ cnpj = "11222333000181", numero = 124, aamm = "2611" } = {}) {
  const base = `2211001` + `2` + `2` + cnpj.padStart(14, "0") + String(numero).padStart(13, "0") + aamm + "000000001";
  let p = 2, s = 0; for (let i = base.length - 1; i >= 0; i--) { s += Number(base[i]) * p; p = p === 9 ? 2 : p + 1; }
  const r = s % 11; return base + (r < 2 ? 0 : 11 - r);
}
const leituraIa = (x = {}) => ({ chaveAcesso: chaveSintetica(), numero: "124", competencia: "2026-11-15", emissao: "2026-11-16",
  prestador: { documento: "11222333000181", nome: "FULANO ENTREGADOR DE TESTE" }, tomador: { documento: "44555666000199", nome: "EMPRESA TOMADORA TESTE LTDA" },
  valorCentavos: 123450, periodo: { inicio: "2026-11-09", fim: "2026-11-15" }, ...x });
const foto = () => ({ conteudo: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), nome: "nota.jpg", tipoMime: "image/jpeg" });

test("chave de acesso: DV módulo 11 e coerência com emitente, número e mês de emissão", () => {
  const k = chaveSintetica();
  assert.deepEqual(conferirChaveDeAcesso(k, { prestadorDocumento: "11.222.333/0001-81", numero: "124", emissao: "2026-11-16" }), { ok: true });
  const trocado = k.slice(0, 30) + ((Number(k[30]) + 1) % 10) + k.slice(31);
  assert.equal(conferirChaveDeAcesso(trocado, { prestadorDocumento: "11222333000181", numero: "124", emissao: "2026-11-16" }).motivo, "CHAVE_COM_DIGITO_INVALIDO");
  assert.equal(conferirChaveDeAcesso(k, { prestadorDocumento: "11222333000182", numero: "124", emissao: "2026-11-16" }).motivo, "CHAVE_NAO_BATE_COM_O_EMITENTE");
  assert.equal(conferirChaveDeAcesso(k, { prestadorDocumento: "11222333000181", numero: "125", emissao: "2026-11-16" }).motivo, "CHAVE_NAO_BATE_COM_O_NUMERO");
  assert.equal(conferirChaveDeAcesso(k, { prestadorDocumento: "11222333000181", numero: "124", emissao: "2026-12-01" }).motivo, "CHAVE_NAO_BATE_COM_A_EMISSAO");
  assert.equal(conferirChaveDeAcesso("123", {}).motivo, "CHAVE_AUSENTE_OU_INCOMPLETA");
});

test("foto lida pela IA LIBERA sozinha quando confere em tudo (chave válida, emitente e tomador já aprovados, valor exato)", async () => {
  const { n, c, tecnico } = await montarDuasSemanas();
  await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()) });
  const r = await n.anexarDocumentoDoEntregador(tecnico, { inicio: SEG2, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: foto(), leituraAssistida: leituraIa() });
  assert.deepEqual([r.leituraDaNota.liberadaAutomaticamente, r.leituraDaNota.motivos, r.situacaoDocumental], [true, [], "LIBERADO_PAGAMENTO"]);
  assert.match(r.dados.liberacao.justificativa, /foto\/impressão/);
});

test("foto lida pela IA com QUALQUER divergência fica para a conferência humana", async () => {
  const casos = [
    [{ chaveAcesso: chaveSintetica().replace(/\d$/, (d) => String((Number(d) + 1) % 10)) }, /chave de acesso/],
    [{ numero: "125" }, /chave de acesso/],
    [{ valorCentavos: 123400 }, /valor/],
    [{ tomador: { documento: "77666555000144" } }, /tomador/],
    [{ prestador: { documento: "99888777000166", nome: "FULANO ENTREGADOR DE TESTE" }, chaveAcesso: chaveSintetica({ cnpj: "99888777000166" }) }, /emitente/],
    [{ competencia: null }, /competência/],
  ];
  for (const [troca, motivo] of casos) {
    const { n, c, tecnico } = await montarDuasSemanas();
    await n.anexarDocumentoDoEntregador(c, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()) });
    const r = await n.anexarDocumentoDoEntregador(tecnico, { inicio: SEG2, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: foto(), leituraAssistida: leituraIa(troca) });
    assert.equal(r.situacaoDocumental, "NF_RECEBIDA", JSON.stringify(troca));
    assert.match(r.leituraDaNota.motivos.join(" | "), motivo, JSON.stringify(troca));
  }
});

test("1ª nota do entregador (nada aprovado antes) em foto nunca libera sozinha; PDF original continua mandando sobre a leitura da IA", async () => {
  const { n, tecnico, c } = await montarDuasSemanas();
  const r = await n.anexarDocumentoDoEntregador(tecnico, { inicio: SEG2, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: foto(), leituraAssistida: leituraIa() });
  assert.equal(r.situacaoDocumental, "NF_RECEBIDA");
  const { n: n2, c: c2 } = await montarDuasSemanas();
  const p = await n2.anexarDocumentoDoEntregador(c2, { inicio: SEG, entregador: "fulano", tipoAnexo: "NOTA_FISCAL", arquivo: arquivo(danfse()), leituraAssistida: leituraIa({ valorCentavos: 1 }) });
  assert.equal(p.dados.notas.at(-1).leitura.modelo, "DANFSE_NACIONAL", "o PDF lido prevalece sobre a leitura entregue");
  void c;
});
