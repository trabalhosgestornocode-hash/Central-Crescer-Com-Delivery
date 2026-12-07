// MOVA 3.0 · Frente D (PR B) — habilitação SEGURA da gravação da confirmação cadastral. Só leitura de ambiente e módulo em memória; dados sintéticos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerConfiguracaoMova } from "../../src/modules/fv2-integracao/mova.js";
import { IDENTIDADE_MOVA } from "../../src/modules/fv2-integracao/leitorMova.js";
import { criarIdentidadeEmpresarialAdmin } from "../../src/modules/mova-financeiro/aplicacao/identidadeEmpresarialAdmin.js";

const U1 = "dddddddd-0000-4000-8000-0000000a2a01";
const BASE = {
  MOVA_HABILITADO: "1", MOVA_DATABASE_URL: "postgres://mova@local/sintetico", MOVA_SERVICO_USUARIO_ID: IDENTIDADE_MOVA,
  MOVA_MODO: "OPERACAO", MOVA_AMBIENTE: "operacao", MOVA_OPERACAO_MARCADOR: "marcador-sintetico-01",
  MOVA_FINANCEIRO_LEITURA_URL: "postgres://leitor@local/sintetico", MOVA_OPERACAO_UNIDADES: U1,
};

test("IGH-1 a gravação nasce DESLIGADA: sem a variável, e com valores que não sejam exatamente \"1\", continua desligada", () => {
  assert.equal(lerConfiguracaoMova(BASE).identidadeGravar, false);
  for (const v of ["", "0", "true", "sim", "TRUE", " 1", "2"]) assert.equal(lerConfiguracaoMova({ ...BASE, MOVA_IDENTIDADE_EMPRESARIAL_GRAVAR: v }).identidadeGravar, false, `valor ${JSON.stringify(v)} não liga`);
  assert.equal(lerConfiguracaoMova({ ...BASE, MOVA_IDENTIDADE_EMPRESARIAL_GRAVAR: "1" }).identidadeGravar, true);
});

test("IGH-2 só liga na OPERACAO: fora dela a configuração é contraditória e o MOVA nem sobe", () => {
  const piloto = lerConfiguracaoMova({ ...BASE, MOVA_MODO: "PILOTO", MOVA_AMBIENTE: "piloto", MOVA_PILOTO_UNIDADE_ID: U1, MOVA_OPERACAO_UNIDADES: undefined, MOVA_OPERACAO_MARCADOR: undefined, MOVA_HOMOLOGACAO_MARCADOR: "marcador-sintetico-02", MOVA_IDENTIDADE_EMPRESARIAL_GRAVAR: "1" });
  assert.equal(piloto.habilitado, false);
  assert.ok((piloto.contradicoes ?? []).includes("IDENTIDADE_GRAVACAO_FORA_DA_OPERACAO"));
});

test("IGH-3 a habilitação é INDEPENDENTE da escrita financeira: ligá-la não liga autonomia nem escrita, e MOVA_SUSPENSO vence", () => {
  const c = lerConfiguracaoMova({ ...BASE, MOVA_IDENTIDADE_EMPRESARIAL_GRAVAR: "1" });
  assert.deepEqual([c.habilitado, c.autonomia, c.escrita, c.criarDespesas, c.operarContas], [true, false, false, false, false]);
  assert.equal(lerConfiguracaoMova({ ...BASE, MOVA_IDENTIDADE_EMPRESARIAL_GRAVAR: "1", MOVA_SUSPENSO: "1" }).habilitado, false, "suspensão desliga tudo");
});

// ——— O que a confirmação (já habilitada) NÃO faz ———
const CNPJ = "11222333000181";
const UN = { unidadeId: "u-a", organizacaoId: "o1", nome: "Loja A", empresa: "Loja A", documentos: [], pagadores: { nomes: ["a alimentos ltda"], documentos: [] } };
const OUTRA = { unidadeId: "u-b", organizacaoId: "o1", nome: "Loja B", empresa: "Loja B", documentos: [], pagadores: { nomes: ["b alimentos ltda"], documentos: [] } };
const nota = (u) => ({ unidadeId: u, estado: "ANEXADA", leitura: { tipoDocumento: "NOTA_FISCAL", pagador: "A ALIMENTOS LTDA", documentoDestinatario: CNPJ, motivos: ["TOMADOR_NAO_CONFIRMADO"] } });

test("IGH-4 habilitada, a confirmação grava SÓ a identidade da unidade: nenhuma nota é aprovada, nenhuma proposta/operação muda, outra unidade continua sem o documento", async () => {
  const notas = [nota("u-a"), nota("u-a"), nota("u-a")];
  const antes = JSON.stringify(notas);
  const tomadores = new Map(), auditoria = [], outrasEscritas = [];
  const a = {
    notasEntregador: { listar: async (e) => notas.filter((n) => n.unidadeId === e.unidadeId), aprovar: async () => outrasEscritas.push("aprovar") },
    propostas: { transicionar: async () => outrasEscritas.push("proposta"), listar: async () => [] },
    operacoes: { registrar: async () => outrasEscritas.push("operacao") },
    identidadesFiscais: { disponivel: async () => true, tomadorDaUnidade: async (u) => tomadores.get(u) ?? null, definirTomador: async (x) => { tomadores.set(x.unidadeId, { documento: x.documento, situacao: x.documento ? "CONFIGURADO" : "NAO_CONFIGURADO" }); } },
    auditoria: { registrar: async (x) => { auditoria.push(x); } },
  };
  const adm = criarIdentidadeEmpresarialAdmin({ cfg: { unidades: [UN, OUTRA] }, armazenamento: a, gravar: true, relogio: () => new Date("2026-12-07T12:00:00Z") });
  const r = await adm.confirmar({ organizacaoId: "o1", unidadeId: "u-a" }, { documento: CNPJ, confirmacaoDigitada: "11.222.333/0001-81", justificativa: "Conferido com o contrato social da empresa" });
  assert.equal(r.resultado, "CONFIRMADO");
  assert.equal(tomadores.get("u-a").documento, CNPJ);
  assert.equal(tomadores.has("u-b"), false, "o documento confirmado em uma unidade NÃO vale para outra");
  assert.deepEqual(outrasEscritas, [], "nenhuma aprovação de nota, transição de proposta ou operação");
  assert.equal(JSON.stringify(notas), antes, "as notas ficam exatamente como estavam (continuam sem aprovação)");
  assert.equal(JSON.stringify(auditoria).includes(CNPJ), false, "a auditoria guarda só o documento mascarado");
  assert.equal(auditoria.length >= 1, true);
});

test("IGH-5 mesmo habilitada, a mesma pessoa não consegue confirmar um documento já pertencente a outra unidade sem evidência adicional", async () => {
  const a = {
    notasEntregador: { listar: async () => [] }, identidadesFiscais: { disponivel: async () => true, tomadorDaUnidade: async () => null, definirTomador: async () => { throw new Error("não deveria gravar"); } },
    auditoria: { registrar: async () => {} },
  };
  const adm = criarIdentidadeEmpresarialAdmin({ cfg: { unidades: [UN, { ...OUTRA, documentos: [CNPJ] }] }, armazenamento: a, gravar: true, relogio: () => new Date("2026-12-07T12:00:00Z") });
  await assert.rejects(adm.confirmar({ organizacaoId: "o1", unidadeId: "u-a" }, { documento: CNPJ, confirmacaoDigitada: CNPJ, justificativa: "Conferido com o contrato social da empresa" }), (e) => e.codigo === "DOCUMENTO_DE_OUTRA_UNIDADE");
});
