// 06/12/2026 — Conciliação Bancária Inteligente 2.0: motor de sugestões EXPLICADAS (puro). Dados 100% SINTÉTICOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NIVEL, TIPO_CANDIDATO, alvoDaLinha, alvoDoTitulo, avaliarCandidato, candidatoDaLinha, chaveDoFavorecido, combinacoesComSoma,
  compararDocumentosFiscais, documentosFiscaisDoTexto, memoriaDeFavorecidos, paresDeTransferenciaEEstorno, sugerir,
} from "../../src/modules/financeiro-v2/dominio/correspondenciaInteligente.js";

const linha = (o = {}) => ({ propostaId: o.id ?? "L1", sentido: "SAIDA", valorCentavos: 6450, data: "2026-11-10", historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / ATACADO ALFA SINTETICO )", ...o });
const pag = (o = {}) => ({ id: o.id ?? "P1", tipo: TIPO_CANDIDATO.PAGAMENTO, sentido: "SAIDA", valorCentavos: 6450, data: "2026-11-10", descricao: "Pagamento", nomes: ["Atacado Alfa Sintético"], ...o });
const tit = (o = {}) => ({ id: o.id ?? "T1", tipo: TIPO_CANDIDATO.OBRIGACAO, sentido: "SAIDA", valorCentavos: 6450, saldoCentavos: 6450, data: "2026-11-10", competencia: "2026-11", descricao: "Conta", nomes: ["Atacado Alfa Sintético"], ...o });

test("CI-1 comprovada: favorecido + mesmo valor + data, um único candidato; explicação com evidências e diferenças", () => {
  const s = sugerir(alvoDaLinha(linha()), [pag()]);
  assert.equal(s.nivel, NIVEL.COMPROVADA);
  assert.equal(s.principalId, "P1");
  const x = s.sugestoes[0];
  assert.deepEqual(x.favoraveis.map((e) => e.codigo).sort(), ["FAVORECIDO", "MESMA_DATA", "VALOR_IGUAL"]);
  assert.equal(x.diferencaCentavos, 0);
  assert.equal(x.diferencaDias, 0);
  assert.match(s.motivo, /único candidato/);
  assert.match(s.aviso, /não é probabilidade/);
});

test("CI-2 valor e data isolados nunca comprovam: sem nome → PROVÁVEL; dois de mesmo valor → AMBÍGUA", () => {
  const sem = sugerir(alvoDaLinha(linha()), [pag({ nomes: [], descricao: "" })]);
  assert.equal(sem.nivel, NIVEL.PROVAVEL);
  assert.match(sem.motivo, /Só valor e data/);
  const dois = sugerir(alvoDaLinha(linha()), [pag({ id: "A", nomes: [] }), pag({ id: "B", nomes: [] })]);
  assert.equal(dois.nivel, NIVEL.AMBIGUA);
  assert.equal(dois.principalId, null);
});

test("CI-3 ambígua mesmo com pontuação máxima: dois candidatos com favorecido e valor iguais (registro em dobro)", () => {
  const s = sugerir(alvoDaLinha(linha()), [pag({ id: "A" }), pag({ id: "B" })]);
  assert.equal(s.nivel, NIVEL.AMBIGUA);
  assert.ok(s.sugestoes.every((x) => x.pontuacao >= 60), "pontuação alta não muda o nível");
  assert.equal(s.principalId, null);
});

test("CI-4 favorecido igual com outro candidato de mesmo valor sem nome → PROVÁVEL (conferir)", () => {
  const s = sugerir(alvoDaLinha(linha()), [pag({ id: "A" }), pag({ id: "B", nomes: ["Outro Fornecedor"] })]);
  assert.equal(s.nivel, NIVEL.PROVAVEL);
  assert.equal(s.principalId, "A");
});

test("CI-5 restrições: sentido oposto, já vinculado, estornado e CPF/CNPJ incompatível eliminam o candidato (aparece bloqueado com motivo)", () => {
  const alvo = alvoDaLinha(linha({ historico: "PIX ENVIADO 12345678000199 ATACADO ALFA SINTETICO" }));
  const s = sugerir(alvo, [
    pag({ id: "OPOSTO", sentido: "ENTRADA" }), pag({ id: "VINC", jaVinculado: true }), pag({ id: "EST", estornado: true }),
    pag({ id: "CNPJ", documentosFiscais: ["99888777000166"] }),
  ]);
  assert.equal(s.nivel, NIVEL.SEM_CORRESPONDENCIA);
  assert.equal(s.sugestoes.length, 0);
  const motivos = Object.fromEntries(s.bloqueados.map((b) => [b.id, b.restricoes.map((r) => r.codigo)]));
  assert.deepEqual(motivos.OPOSTO, ["SENTIDO_OPOSTO"]);
  assert.deepEqual(motivos.VINC, ["JA_VINCULADO"]);
  assert.deepEqual(motivos.EST, ["ESTORNADO"]);
  assert.deepEqual(motivos.CNPJ, ["DOCUMENTO_FISCAL_INCOMPATIVEL"]);
});

test("CI-6 outra unidade nunca é sugerida; identificador forte igual comprova mesmo com nome diferente", () => {
  assert.equal(sugerir(alvoDaLinha(linha()), [pag({ outraUnidade: true })]).nivel, NIVEL.SEM_CORRESPONDENCIA);
  const alvo = alvoDaLinha(linha({ historico: "PIX ( Doc.: E1234567820261110ABCDEF / LOJA XYZ )" }));
  const s = sugerir(alvo, [pag({ nomes: ["Nome Cadastral Diferente"], documentos: [alvo.identificadores[0] ?? "x"] })]);
  assert.equal(alvo.identificadores.length, 1);
  assert.equal(s.nivel, NIVEL.COMPROVADA);
  assert.ok(s.sugestoes[0].favoraveis.some((e) => e.codigo === "IDENTIFICADOR"));
  // Identificador forte DIFERENTE nos dois lados: bloqueia.
  assert.equal(sugerir(alvo, [pag({ documentos: ["E9999999920261110ZZZZZZ"] })]).bloqueados[0].restricoes[0].codigo, "IDENTIFICADOR_INCOMPATIVEL");
});

test("CI-7 divergente: favorecido confere, valor não (parcial/juros) — e título com saldo maior sinaliza parcial possível", () => {
  const d = sugerir(alvoDaLinha(linha({ valorCentavos: 5000 })), [pag()]);
  assert.equal(d.nivel, NIVEL.DIVERGENTE);
  const t = avaliarCandidato(alvoDaLinha(linha({ valorCentavos: 3000 })), tit());
  assert.ok(t.favoraveis.some((e) => e.codigo === "PAGAMENTO_PARCIAL_POSSIVEL"));
});

test("CI-8 memória: vínculo confirmado antes é evidência com origem, mas sozinha não comprova", () => {
  const memoria = memoriaDeFavorecidos([{ favorecido: "FRANCISCO SINTETICO", contraparteId: "CP9", origem: { linha: "Lx", por: "u1", em: "2026-10-01" } }]);
  assert.equal(memoria.get(chaveDoFavorecido("Francisco Sintético"))[0].contraparteId, "CP9");
  const alvo = alvoDaLinha(linha({ historico: "PIX ( Doc.: PGTO / FRANCISCO SINTETICO )" }));
  const s = sugerir(alvo, [pag({ nomes: ["Gás Fornecedor"], descricao: "Botijão", contraparteId: "CP9" })], { memoria });
  assert.equal(s.nivel, NIVEL.PROVAVEL, "memória sozinha não comprova");
  assert.ok(s.sugestoes[0].memoria);
  assert.equal(s.sugestoes[0].favoraveis.find((e) => e.codigo === "MEMORIA").origem.por, "u1");
});

test("CI-9 documentos fiscais: CPF/CNPJ formatado, raiz de 8 dígitos e incompatibilidade só entre completos", () => {
  assert.deepEqual(documentosFiscaisDoTexto("PIX 12.345.678/0001-99 X"), ["12345678000199"]);
  assert.equal(compararDocumentosFiscais(["12345678"], ["12345678000199"]), "IGUAL");
  assert.equal(compararDocumentosFiscais(["12345678000199"], ["98765432000100"]), "INCOMPATIVEL");
  assert.equal(compararDocumentosFiscais(["12345678"], ["98765432100"]), null, "raiz × CPF: sem como comparar");
});

test("CI-10 combinações exatas e LIMITADAS: nunca completa diferença e respeita o teto de passos", () => {
  const itens = [{ id: "a", valorCentavos: 1000 }, { id: "b", valorCentavos: 2500 }, { id: "c", valorCentavos: 1500 }, { id: "d", valorCentavos: 700 }];
  const r = combinacoesComSoma(4000, itens);
  assert.deepEqual(r.combinacoes.map((x) => [...x.ids].sort().join("+")), ["b+c"]);
  assert.ok(r.combinacoes.every((x) => x.somaCentavos === 4000));
  assert.equal(combinacoesComSoma(4001, itens).combinacoes.length, 0, "sem soma exata, nenhuma combinação");
  const muitos = Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, valorCentavos: 100 + i * 7 }));
  const lim = combinacoesComSoma(999999, muitos, { maxPassos: 500 });
  assert.ok(lim.consideradas <= 16, "pool limitado");
  assert.ok(lim.passos <= 500);
});

test("CI-11 pares de estorno/transferência sem presumir titularidade; transferência sem par é sinalizada", () => {
  const ls = [
    { propostaId: "s1", sentido: "SAIDA", valorCentavos: 7700, data: "2026-11-15", historico: "PGTO PIX CARTEIRA SINTETICA", favorecido: "CARTEIRA SINTETICA" },
    { propostaId: "e1", sentido: "ENTRADA", valorCentavos: 7700, data: "2026-11-15", historico: "ESTORNO PIX CARTEIRA SINTETICA", favorecido: "CARTEIRA SINTETICA" },
    { propostaId: "t1", sentido: "SAIDA", valorCentavos: 333300, data: "2026-11-25", historico: "TRANSFERENCIA ENTRE CONTAS" },
    { propostaId: "x1", sentido: "SAIDA", valorCentavos: 500, data: "2026-11-02", historico: "PIX A" },
    { propostaId: "x2", sentido: "ENTRADA", valorCentavos: 500, data: "2026-11-03", historico: "PIX B" },
  ];
  const r = paresDeTransferenciaEEstorno(ls);
  const est = r.pares.find((p) => p.saida.propostaId === "s1");
  assert.equal(est.tipo, "ESTORNO_OU_DEVOLUCAO");
  assert.equal(est.entrada.propostaId, "e1");
  const fraco = r.pares.find((p) => p.saida.propostaId === "x1");
  assert.equal(fraco.forca, "FRACO", "mesmo valor sem outro indício é só coincidência possível");
  assert.deepEqual(r.transferenciasSemPar.map((t) => t.linha.propostaId), ["t1"]);
  assert.match(r.aviso, /não é presumida/);
});

test("CI-12 sentido financeiro → extrato: conta a pagar procura linhas; linha já conciliada fica bloqueada", () => {
  const alvo = alvoDoTitulo({ id: "T", tipo: "OBRIGACAO", sentido: "SAIDA", valorCentavos: 6450, saldoCentavos: 6450, vencimento: "2026-11-12", competencia: "2026-11", descricao: "Compra", contraparteNome: "Atacado Alfa Sintético" });
  const livre = candidatoDaLinha({ ...linha({ id: "L1", data: "2026-11-11" }), situacao: "REGISTRADA" });
  const usada = candidatoDaLinha({ ...linha({ id: "L2", data: "2026-11-12" }), situacao: "CONCILIADA" });
  const s = sugerir(alvo, [livre, usada], { alvoEhTitulo: true });
  assert.equal(s.nivel, NIVEL.COMPROVADA);
  assert.equal(s.principalId, "L1");
  assert.deepEqual(s.bloqueados.map((b) => [b.id, b.restricoes[0].codigo]), [["L2", "JA_VINCULADO"]]);
});

test("CI-13 desempenho: 600 linhas × 600 candidatos e 2.000 linhas de pares em tempo e memória contidos", () => {
  const cand = Array.from({ length: 600 }, (_, i) => pag({ id: `p${i}`, valorCentavos: 1000 + i, nomes: [`Fornecedor ${i}`] }));
  const t0 = performance.now();
  for (let i = 0; i < 600; i += 1) sugerir(alvoDaLinha(linha({ id: `l${i}`, valorCentavos: 1000 + i })), cand);
  const ms = performance.now() - t0;
  assert.ok(ms < 15000, `600×600 em ${Math.round(ms)} ms`);
  const ls = Array.from({ length: 2000 }, (_, i) => ({ propostaId: `z${i}`, sentido: i % 2 ? "ENTRADA" : "SAIDA", valorCentavos: 100 + (i % 300), data: "2026-11-10", historico: "PIX" }));
  const t1 = performance.now();
  paresDeTransferenciaEEstorno(ls);
  assert.ok(performance.now() - t1 < 3000);
});

// ── 2ª rodada de homologação (sintéticos) ──
test("CI-ORD saldo exato do outro favorecido vem antes de 'pode ser parcial' do mesmo favorecido; o nível não muda", () => {
  const al = alvoDaLinha(linha({ valorCentavos: 15400, historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / JOAO ENTREGADOR SINTETICO )" }));
  const parcial = tit({ id: "PARC", valorCentavos: 54100, saldoCentavos: 54100, nomes: ["Joao Entregador Sintetico"], descricao: "Entregador Joao" });
  const exato = tit({ id: "EXATO", valorCentavos: 15400, saldoCentavos: 15400, nomes: ["Maria Outra Pessoa"], descricao: "Entregador Maria" });
  const s = sugerir(al, [parcial, exato]);
  assert.equal(s.sugestoes[0].id, "EXATO");
  assert.equal(s.nivel, NIVEL.PROVAVEL, "valor e data sozinhos continuam PROVÁVEL");
  assert.equal(s.principalId, "EXATO");
});

test("CI-TERC pagamento por terceiro em vale/entregador é só aviso: peso 0, nível PROVÁVEL, nenhuma relação criada", () => {
  const al = alvoDaLinha(linha({ valorCentavos: 12000, historico: "DEBITO PAGAMENTO PIX ( Doc.: PGTO PIX / PESSOA PAGADORA SINTETICA )" }));
  const c = tit({ valorCentavos: 12000, saldoCentavos: 12000, nomes: ["Funcionario Beneficiario"], descricao: "Vale transporte referente a 16/11" });
  const s = sugerir(al, [c]);
  assert.equal(s.nivel, NIVEL.PROVAVEL);
  const ev = s.sugestoes[0].favoraveis.find((e) => e.codigo === "PAGAMENTO_POR_TERCEIRO_POSSIVEL");
  assert.ok(ev && ev.peso === 0);
  const naoVale = sugerir(al, [tit({ valorCentavos: 12000, saldoCentavos: 12000, nomes: ["Funcionario Beneficiario"], descricao: "Compra de material" })]);
  assert.ok(!naoVale.sugestoes[0].favoraveis.some((e) => e.codigo === "PAGAMENTO_POR_TERCEIRO_POSSIVEL"));
});

test("CI-MEM favorecido ligado a muitas contrapartes (pagador genérico) não vira memória; associação isolada continua valendo", () => {
  const generico = memoriaDeFavorecidos([1, 2, 3, 4].map((i) => ({ favorecido: "Intermediario Pagador", contraparteId: `C${i}` })));
  assert.equal(generico.size, 0);
  const normal = memoriaDeFavorecidos([{ favorecido: "Joao da Silva", contraparteId: "C1" }]);
  assert.equal(normal.size, 1);
});
