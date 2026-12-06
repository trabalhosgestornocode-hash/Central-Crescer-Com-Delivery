// MOVA 3.0 · Frente D — confirmação administrativa da identidade empresarial (sem banco; dados sintéticos).
import { test } from "node:test";
import assert from "node:assert/strict";
import { criarIdentidadeEmpresarialAdmin } from "../../src/modules/mova-financeiro/aplicacao/identidadeEmpresarialAdmin.js";

const CNPJ_ALFA = "11222333000181", CNPJ_BETA = "45723174000110", CNPJ_X = "11444777000161";
const ALFA = { unidadeId: "u-alfa", organizacaoId: "o1", nome: "Loja Alfa", empresa: "Loja Alfa", documentos: [], pagadores: { nomes: ["alfa alimentos ltda"], documentos: [] } };
const BETA = { unidadeId: "u-beta", organizacaoId: "o2", nome: "Loja Beta", empresa: "Loja Beta", documentos: [CNPJ_BETA], pagadores: { nomes: ["beta produtos ltda"], documentos: [] } };
const nota = (unidadeId, pagador, doc, extra = {}) => ({ unidadeId, estado: "ANEXADA", leitura: { tipoDocumento: "NOTA_FISCAL", pagador, documentoDestinatario: doc, motivos: ["TOMADOR_NAO_CONFIRMADO"], ...extra } });
const NOTAS = [...Array(4)].map(() => nota("u-alfa", "ALFA ALIMENTOS LTDA", CNPJ_ALFA)), OUTRA = nota("u-alfa", "ALFA ALIMENTOS LTDA", CNPJ_ALFA, { motivos: ["TOMADOR_NAO_CONFIRMADO", "COMPETENCIA_DIVERGENTE"] });

function montar({ gravar = false, notas = [...NOTAS, OUTRA], unidades = [ALFA, BETA] } = {}) {
  const tomadores = new Map(), auditoria = [], escritas = [];
  const a = {
    notasEntregador: { listar: async (e) => notas.filter((n) => n.unidadeId === e.unidadeId) },
    identidadesFiscais: { disponivel: async () => true, tomadorDaUnidade: async (u) => tomadores.get(u) ?? null, definirTomador: async (x) => { escritas.push(x); tomadores.set(x.unidadeId, x.documento ? { documento: x.documento, situacao: x.situacao } : null); } },
    auditoria: { registrar: async (x) => { auditoria.push(x); } },
  };
  return { adm: criarIdentidadeEmpresarialAdmin({ cfg: { unidades }, armazenamento: a, gravar, relogio: () => new Date("2026-12-06T12:00:00Z") }), tomadores, auditoria, escritas };
}
const ESC = { organizacaoId: "o1", unidadeId: "u-alfa" };
const PEDIDO = { documento: CNPJ_ALFA, confirmacaoDigitada: "11.222.333/0001-81", justificativa: "Conferido com o contrato social" };

test("IDA-1 sugestões: evidência completa, documento só MASCARADO, exige confirmação humana e nada é gravado", async () => {
  const { adm, escritas } = montar();
  const s = await adm.sugestoes(ESC);
  assert.deepEqual([s.situacao, s.unidadeProposta, s.notasCorrespondentes, s.razaoSocialIdentificada, s.titularBancarioRelacionado, s.exigeConfirmacaoHumana, s.gravacaoLigada], ["SUGERIDO", "Loja Alfa", 5, "ALFA ALIMENTOS LTDA", "alfa alimentos ltda", true, false]);
  assert.equal(s.documentoCandidato.includes(CNPJ_ALFA), false);
  assert.match(s.documentoCandidato, /^\*\*\.\*\*\*\.\d{3}\/\*{4}-\d{2}$/);
  assert.equal(JSON.stringify(s).includes(CNPJ_ALFA), false, "o documento completo não trafega nas sugestões");
  assert.deepEqual(s.divergencias, []);
  assert.deepEqual(escritas, []);
});

test("IDA-2 divergências: outro documento lido, documento de outra unidade, DV inválido e nome que não é titular são apontados", async () => {
  const duplo = montar({ notas: [...NOTAS, nota("u-alfa", "ALFA ALIMENTOS LTDA", CNPJ_X)] });
  const conflito = await duplo.adm.sugestoes(ESC);
  assert.deepEqual([conflito.situacao, conflito.divergencias.includes("MAIS_DE_UM_DOCUMENTO_LIDO_COM_O_MESMO_NOME"), conflito.documentoCandidato], ["EVIDENCIA_CONFLITANTE", true, null], "dois documentos para o mesmo nome: nunca escolhe um candidato");
  const outroNome = montar({ notas: [...NOTAS, nota("u-alfa", "EMPRESA DIFERENTE LTDA", CNPJ_X)] });
  const so = await outroNome.adm.sugestoes(ESC);
  assert.deepEqual([so.situacao, so.divergencias.includes("OUTROS_DOCUMENTOS_LIDOS_COMO_TOMADOR")], ["SUGERIDO", true]);
  const dobrada = montar({ unidades: [ALFA, { ...BETA, documentos: [CNPJ_ALFA] }] });
  assert.equal((await dobrada.adm.sugestoes(ESC)).divergencias.includes("DOCUMENTO_JA_USADO_POR_OUTRA_UNIDADE"), true);
  const dv = montar({ notas: [...Array(3)].map(() => nota("u-alfa", "ALFA ALIMENTOS LTDA", "11222333000182")) });
  assert.equal((await dv.adm.sugestoes(ESC)).divergencias.includes("DIGITOS_VERIFICADORES_INVALIDOS"), true);
  const sem = montar({ notas: [] });
  assert.equal((await sem.adm.sugestoes(ESC)).situacao, "SEM_EVIDENCIA");
});

test("IDA-3 prévia: efeito simulado nas notas; confirmar o tomador NÃO aprova nota e quem tem outra divergência continua separado", async () => {
  const { adm } = montar();
  const p = await adm.previa(ESC, { documento: CNPJ_ALFA });
  assert.deepEqual([p.efeitoNasNotas.passamAConferirNoTomador, p.efeitoNasNotas.continuamPorOutraDivergencia, p.aprovaNotas, p.dvValido], [4, 1, false, true]);
  assert.equal(JSON.stringify(p).includes(CNPJ_ALFA), false);
  await assert.rejects(() => adm.previa(ESC, { documento: "123" }), { codigo: "DOCUMENTO_INVALIDO" });
});

test("IDA-4 com a gravação DESLIGADA (padrão) a confirmação é recusada e nada é escrito nem auditado", async () => {
  const { adm, escritas, auditoria } = montar({ gravar: false });
  await assert.rejects(() => adm.confirmar(ESC, PEDIDO), { codigo: "GRAVACAO_DESLIGADA" });
  await assert.rejects(() => adm.revogar(ESC, { justificativa: "voltar atrás nisto" }), { codigo: "GRAVACAO_DESLIGADA" });
  assert.deepEqual([escritas.length, auditoria.length, adm.gravacaoLigada], [0, 0, false]);
});

test("IDA-5 confirmação ligada: exige digitar de novo, CNPJ válido e justificativa; grava CONFIGURADO + auditoria sem o documento completo; idempotente", async () => {
  const { adm, escritas, auditoria, tomadores } = montar({ gravar: true });
  await assert.rejects(() => adm.confirmar(ESC, { ...PEDIDO, confirmacaoDigitada: "11222333000199" }), { codigo: "CONFIRMACAO_DIVERGENTE" });
  await assert.rejects(() => adm.confirmar(ESC, { ...PEDIDO, documento: "11222333000182", confirmacaoDigitada: "11222333000182" }), { codigo: "CNPJ_INVALIDO" });
  await assert.rejects(() => adm.confirmar(ESC, { ...PEDIDO, justificativa: "curta" }), { codigo: "JUSTIFICATIVA_OBRIGATORIA" });
  assert.equal(escritas.length, 0);
  const r = await adm.confirmar(ESC, { ...PEDIDO, por: "admin-1" });
  assert.deepEqual([r.resultado, escritas.length, tomadores.get("u-alfa").situacao], ["CONFIRMADO", 1, "CONFIGURADO"]);
  assert.equal(JSON.stringify(r).includes(CNPJ_ALFA), false);
  assert.equal(auditoria[0].acao, "IDENTIDADE_EMPRESARIAL_CONFIRMADA");
  assert.equal(JSON.stringify(auditoria).includes(CNPJ_ALFA), false, "a auditoria guarda só o documento mascarado");
  assert.equal((await adm.confirmar(ESC, PEDIDO)).resultado, "SEM_MUDANCA");
  assert.equal(escritas.length, 1, "repetir não reescreve");
  assert.equal((await adm.sugestoes(ESC)).situacao, "CONFIRMADO");
});

test("IDA-6 documento que já é de OUTRA unidade exige evidência adicional (duas unidades nunca viram uma por padrão); a sessão só mexe na própria unidade", async () => {
  const { adm, escritas } = montar({ gravar: true, unidades: [ALFA, { ...BETA, documentos: [CNPJ_ALFA] }] });
  await assert.rejects(() => adm.confirmar(ESC, PEDIDO), { codigo: "DOCUMENTO_DE_OUTRA_UNIDADE" });
  assert.equal(escritas.length, 0);
  assert.equal((await adm.confirmar(ESC, { ...PEDIDO, evidenciaAdicional: "Matriz e filial do mesmo grupo conforme contrato" })).resultado, "CONFIRMADO");
  assert.equal(escritas[0].unidadeId, "u-alfa", "grava só na unidade da sessão");
  await assert.rejects(() => adm.sugestoes({ organizacaoId: "o1", unidadeId: "u-inexistente" }), { codigo: "UNIDADE_DESCONHECIDA" });
});

test("IDA-7 revogar volta a 'sem evidência' (reversão auditada) e é idempotente", async () => {
  const { adm, tomadores, auditoria } = montar({ gravar: true });
  await adm.confirmar(ESC, PEDIDO);
  const r = await adm.revogar(ESC, { justificativa: "CNPJ confirmado por engano", por: "admin-1" });
  assert.deepEqual([r.resultado, tomadores.get("u-alfa")], ["REVOGADO", null]);
  assert.equal(auditoria.at(-1).acao, "IDENTIDADE_EMPRESARIAL_REVOGADA");
  assert.equal((await adm.revogar(ESC, { justificativa: "CNPJ confirmado por engano" })).resultado, "SEM_MUDANCA");
});

import { ACOES_MOVA, executarAcaoMova } from "../../src/modules/fv2-integracao/movaRotas.js";
test("IDA-8 rotas: exigem a permissão de configurar; com a gravação desligada a confirmação responde 409 e a sugestão só mostra documento mascarado, sempre na unidade da sessão", async () => {
  const { adm, escritas } = montar();
  const mova = { identidadeEmpresarial: adm };
  const ctx = { organizacaoId: "o1", unidadeId: "u-alfa", usuarioId: "admin-1", permissoes: ["financeiro_v2.configurar"] };
  const sem = { ...ctx, permissoes: [] };
  await assert.rejects(() => executarAcaoMova(ACOES_MOVA["/mova/identidade-empresarial-sugestoes"], { ctx: sem, mova, b: {} }), (e) => e.status === 403 || e.codigoHttp === 403 || /PERMISSAO/.test(String(e.codigo)));
  const s = await executarAcaoMova(ACOES_MOVA["/mova/identidade-empresarial-sugestoes"], { ctx, mova, b: {} });
  assert.equal(JSON.stringify(s).includes(CNPJ_ALFA), false);
  const p = await executarAcaoMova(ACOES_MOVA["/mova/identidade-empresarial-previa"], { ctx, mova, b: { documento: CNPJ_ALFA } });
  assert.equal(p.aprovaNotas, false);
  await assert.rejects(() => executarAcaoMova(ACOES_MOVA["/mova/identidade-empresarial-confirmar"], { ctx, mova, b: PEDIDO }), (e) => (e.status ?? e.codigoHttp) === 409 && e.codigo === "GRAVACAO_DESLIGADA");
  assert.equal(escritas.length, 0);
  // outra unidade nunca é alvo: o escopo vem da sessão, não do corpo
  const outra = await executarAcaoMova(ACOES_MOVA["/mova/identidade-empresarial-sugestoes"], { ctx: { ...ctx, organizacaoId: "o2", unidadeId: "u-beta" }, mova, b: { unidadeId: "u-alfa" } });
  assert.equal(outra.unidadeId, "u-beta");
});
