// Aplicação independente da conciliação do iFood: a pendência de classificação de UMA loja retém só o próprio valor e o(s)
// ciclo(s) de repasse que dependem dele; o resto da unidade é aplicado. Dados 100% SINTÉTICOS (duas lojas, mesmo CNPJ).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ctx, montar } from "./helpers/cenario.js";
import { texto } from "./helpers/arquivos.js";
import { ESCRITAS } from "../../src/modules/fv2-integracao/escritas.js";

const c = ctx();
const AGORA = new Date("2026-12-20T15:00:00.000Z");
const JUST = "Conferido com o relatório sintético.";
const COLUNAS = ["competencia", "fato_gerador", "tipo_lancamento", "descricao_lancamento", "valor", "base_calculo", "percentual_taxa", "pedido_associado_ifood", "pedido_associado_ifood_curto", "motivo_cancelamento", "data_criacao_pedido_associado", "data_repasse_esperada", "valor_transacao", "loja_id", "cnpj", "data_faturamento", "data_apuracao_inicio", "data_apuracao_fim", "valor_cesta_final", "responsavel_transacao", "impacto_no_repasse", "id_saldo", "metodo_pagamento"];
const SANDUICHES = "LOJA-SANDUICHES";
const SALADAS = "LOJA-SALADAS";
const C1 = { ini: "2026-11-23", fim: "2026-11-29", repasse: "2026-12-23" };
const C2 = { ini: "2026-11-30", fim: "2026-11-30", repasse: "2026-12-30" };
const P = (n) => `a${n}a${n}a${n}a${n}-0000-4000-8000-00000000000${n}`;

function linha(o) {
  const dia = o.dia ?? "2026-11-24";
  const v = { competencia: dia.slice(0, 7), fato_gerador: o.fato ?? "Venda", tipo_lancamento: o.tipo ?? "Cobrança", descricao_lancamento: o.desc, valor: o.valor, base_calculo: 0, percentual_taxa: 0, pedido_associado_ifood: o.pedido ?? "", pedido_associado_ifood_curto: o.pedido ? o.pedido.slice(0, 4) : "", motivo_cancelamento: "", data_criacao_pedido_associado: o.pedido ? `${dia}T12:00:00.000Z` : "", data_repasse_esperada: o.repasse, valor_transacao: o.saldo, loja_id: o.loja, cnpj: "00000000000000", data_faturamento: `${dia}T12:30:00.000Z`, data_apuracao_inicio: o.ini, data_apuracao_fim: o.fim, valor_cesta_final: o.cesta ?? 0, responsavel_transacao: "LOJA", impacto_no_repasse: o.impacto ?? "SIM", id_saldo: o.idSaldo, metodo_pagamento: "Pix" };
  return COLUNAS.map((k) => v[k]).join(";");
}
const arquivo = (linhas) => texto([COLUNAS.join(";"), ...linhas].join(String.fromCharCode(10)));
// Itens 50 + entrega 7 + taxa do cliente 1 − loja 5 − iFood 4 = cliente pagou 49. Repasse do pedido = 41,50.
const venda = ({ pedido, loja, dia = "2026-11-24", ciclo = C1, idSaldo, saldo = 41.5 }) => {
  const o = { pedido, loja, dia, cesta: 50, idSaldo, saldo, ...ciclo };
  return [
    linha({ ...o, tipo: "Entrada Financeira", desc: "Entrada Financeira", valor: 49 }),
    linha({ ...o, tipo: "Subsídio", desc: "Promoção custeada pela loja", valor: -5, impacto: "NÃO" }),
    linha({ ...o, tipo: "Subsídio", desc: "Promoção custeada pelo iFood", valor: 4 }),
    linha({ ...o, tipo: "Retenção", desc: "Taxa de serviço iFood cobrada do cliente", valor: -1 }),
    linha({ ...o, desc: "Comissão do iFood (entrega própria da loja)", valor: -8 }),
    linha({ ...o, desc: "Taxa de transação", valor: -2.5 }),
  ];
};
const sanduiches = () => [...venda({ pedido: P(1), loja: SANDUICHES, idSaldo: "S1" }), ...venda({ pedido: P(2), loja: SANDUICHES, dia: "2026-11-25", idSaldo: "S2" })];
const vendaSaladas = (saldo = 41.5) => venda({ pedido: P(3), loja: SALADAS, idSaldo: "S3", saldo });
const mensalidadeSaladas = (saldo = 31.5) => linha({ loja: SALADAS, dia: "2026-11-29", fato: "Fechamento", desc: "Mensalidade", valor: -10, idSaldo: "S3", saldo, ...C1 });
const ajusteSaladas = () => linha({ loja: SALADAS, dia: "2026-11-30", fato: "Fechamento", desc: "ADJUSTMENT", valor: 10, idSaldo: "S4", saldo: 10, ...C2 });

async function importar(n, linhas) {
  const r = await n.receberArquivoParaImportacao(c, { fonte: "IFOOD", tipoRelatorio: "IFOOD_CONCILIACAO", tipoMime: "text/csv", conteudo: arquivo(linhas), periodoInicio: "2026-11-01", periodoFim: "2026-11-30" });
  assert.equal(r.importacao.estado, "PRONTO_PARA_IMPORTAR", JSON.stringify(r.previa.erros));
  return (await n.confirmarImportacao(c, { importacaoId: r.importacao.id, impressaoPrevia: r.importacao.impressaoPrevia, aceitarPendencias: true, justificativa: JUST })).importacao;
}
const novo = () => montar({ relogio: () => AGORA }).nucleo;
const aplicar = (n, imp) => n.aplicarConciliacaoIfood(c, { importacaoId: imp.id, justificativa: JUST });
const previa = (n, imp) => n.previaDaConciliacaoIfood(c, { importacaoId: imp.id });
const ativos = async (n) => (await n.consultarRegistros(c, { tipo: "LANCAMENTO" })).filter((l) => l.conciliacaoIfood && l.situacao === "ATIVO");
const recebiveis = async (n) => (await n.consultarRegistros(c, { tipo: "RECEBIVEL" })).filter((r) => r.situacao !== "CANCELADA");
const ids = (lista) => lista.map((x) => x.id).sort();
const configurar = (n) => ESCRITAS["/configuracoes/unidade"].fazer(n, c, { nomeExibicao: "Unidade sintética", justificativa: JUST });

test("pendência só da loja Saladas não impede aplicar a Sanduíches: retém o valor e os ciclos dela, aplica o resto", async () => {
  const n = novo();
  const imp = await importar(n, [...sanduiches(), ...vendaSaladas(31.5), mensalidadeSaladas(), ajusteSaladas()]);
  const p = await previa(n, imp);
  assert.deepEqual([p.podeAplicar, p.parcial, p.retidos.length, p.repasses.retidos], [true, true, 2, 2], "Mensalidade e ADJUSTMENT retêm cada um o próprio ciclo da Saladas");
  assert.ok(p.retidos.every((x) => x.loja === SALADAS), "a pendência diz de que loja é");
  assert.ok(!p.bloqueios.length, JSON.stringify(p.bloqueios));
  const itens = p.repasses.itens;
  assert.deepEqual(itens.filter((r) => r.retido).map((r) => [r.loja, r.dataPrevista]).sort(), [[SALADAS, C1.repasse], [SALADAS, C2.repasse]]);
  assert.deepEqual(itens.filter((r) => !r.retido).map((r) => [r.loja, r.previstoCentavos]), [[null, 8300]], "o repasse da Sanduíches (loja principal) segue normal");

  const r = await aplicar(n, imp);
  assert.equal(r.parcial, true);
  const l = await ativos(n);
  assert.equal(l.filter((x) => x.categoria === "VENDA_IFOOD").reduce((s, x) => s + x.valorCentavos, 0), 15000, "as vendas das DUAS lojas entram (não dependem da classificação)");
  assert.ok(!l.some((x) => x.categoria === "MENSALIDADE_IFOOD"), "o valor sem classificação não é lançado por suposição");
  const rec = await recebiveis(n);
  assert.deepEqual(rec.map((x) => x.valorBaseCentavos ?? x.brutoCentavos), [8300], "só o ciclo independente ganha previsão");

  const again = await aplicar(n, imp);
  assert.equal(again.repetido, true, "repetir não duplica nada");
  assert.deepEqual(ids(await ativos(n)), ids(l));
  assert.deepEqual(ids(await recebiveis(n)), ids(rec));
});

test("classificada depois, a pendência completa só o que faltou: nada já aplicado é refeito", async () => {
  const n = novo();
  await configurar(n);
  const imp = await importar(n, [...sanduiches(), ...vendaSaladas(31.5), mensalidadeSaladas()]);
  await aplicar(n, imp);
  const antes = await ativos(n);
  const recAntes = await recebiveis(n);
  const [pend] = (await previa(n, imp)).retidos;
  await n.classificarLancamentoIfood(c, { chave: pend.chave, categoria: "MENSALIDADE_IFOOD", justificativa: JUST });
  const p = await previa(n, imp);
  assert.deepEqual([p.parcial, p.repasses.retidos, p.lancamentos.cancelar, p.repasses.cancelar], [false, 0, 0, 0]);
  await aplicar(n, imp);
  const depois = await ativos(n);
  const novos = depois.filter((x) => !antes.some((a) => a.id === x.id));
  assert.deepEqual(novos.map((x) => [x.categoria, x.valorCentavos]), [["MENSALIDADE_IFOOD", 1000]]);
  assert.ok(antes.every((a) => depois.some((x) => x.id === a.id)), "os lançamentos já aplicados continuam os mesmos");
  const rec = await recebiveis(n);
  assert.equal(rec.length, 2);
  assert.ok(recAntes.every((a) => rec.some((x) => x.id === a.id)), "o repasse da Sanduíches não é recriado");
  assert.equal((await aplicar(n, imp)).repetido, true);
});

test("ciclo retido que já tinha previsão fica intocado (nem cancelado nem alterado) até a classificação", async () => {
  const n = novo();
  const primeiro = await importar(n, [...sanduiches(), ...vendaSaladas()]);
  await aplicar(n, primeiro);
  const recAntes = await recebiveis(n);
  assert.equal(recAntes.length, 2);
  const complemento = await importar(n, [...sanduiches(), ...vendaSaladas(31.5), mensalidadeSaladas()]);
  const p = await previa(n, complemento);
  assert.deepEqual([p.podeAplicar, p.parcial, p.repasses.retidos, p.repasses.cancelar], [true, true, 1, 0]);
  await aplicar(n, complemento);
  assert.deepEqual(ids(await recebiveis(n)), ids(recAntes), "nenhuma previsão some ou é trocada enquanto a pendência existe");
});
