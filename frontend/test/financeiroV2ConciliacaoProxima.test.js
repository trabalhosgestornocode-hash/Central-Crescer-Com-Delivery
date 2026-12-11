// 10/12/2026 — "Próxima pendência" respeita ordenação, linha atual, conjunto (conta/período) e fim da lista; rejeição de sugestão na tela.
import { test } from "node:test";
import assert from "node:assert/strict";
import { proximaPendencia, chaveDoConjunto, indiceNaLista, detalheDaLinha } from "../financeiro-v2/telasConciliacaoBancaria.js";

const L = (id, data, situacao, valor = 100) => ({ propostaId: id, data, situacao, valorCentavos: valor, ordem: 0, sentido: "SAIDA" });
const d = { conta: { id: "C1" }, periodo: { inicio: "2026-11-01", fim: "2026-11-30" }, linhas: [L("a", "2026-11-01", "PENDENTE_VINCULO"), L("b", "2026-11-02", "CONCILIADA"), L("c", "2026-11-03", "PENDENTE_REGISTRO", 900), L("d", "2026-11-04", "PENDENTE_VINCULO", 500)] };

test("sem linha atual: a primeira pendente da ordenação escolhida", () => {
  assert.equal(proximaPendencia(d, "data").linha.propostaId, "a");
  assert.equal(proximaPendencia(d, "valor-desc").linha.propostaId, "c");
});
test("com linha atual: a seguinte pendente na MESMA ordenação, pulando conciliadas", () => {
  const at = (id, ordem) => ({ id, chave: chaveDoConjunto(d), indice: indiceNaLista(d, ordem, id) });
  assert.equal(proximaPendencia(d, "data", at("a", "data")).linha.propostaId, "c");
  assert.equal(proximaPendencia(d, "data", at("c", "data")).linha.propostaId, "d");
  assert.equal(proximaPendencia(d, "valor-desc", at("c", "valor-desc")).linha.propostaId, "d");
});
test("última pendência: informa que não há outras no conjunto", () => {
  const r = proximaPendencia(d, "data", { id: "d", chave: chaveDoConjunto(d), indice: 3 });
  assert.equal(r.linha, null); assert.equal(r.fim, true); assert.match(r.mensagem, /última pendência do conjunto/);
  assert.match(proximaPendencia({ ...d, linhas: [L("x", "2026-11-01", "CONCILIADA")] }, "data").mensagem, /Não existem pendências no conjunto selecionado/);
});
test("linha atual que saiu do conjunto (conciliada e filtrada): segue pelo índice; outro conjunto/empresa: recomeça", () => {
  const sem = { ...d, linhas: d.linhas.filter((l) => l.propostaId !== "a") };
  assert.equal(proximaPendencia(sem, "data", { id: "a", chave: chaveDoConjunto(sem), indice: 0 }).linha.propostaId, "c");
  const outra = { ...d, conta: { id: "C2" } };
  assert.equal(proximaPendencia(outra, "data", { id: "c", chave: chaveDoConjunto(d), indice: 2 }).linha.propostaId, "a");
});
test("painel da linha mostra 'Não é este' e as rejeições com 'Desfazer'", () => {
  const sug = { id: "t1", tipo: "OBRIGACAO", principal: true, candidato: { contraparteNome: "Forn", saldoCentavos: 100, data: "2026-11-01" }, favoraveis: [], contrarias: [], diferencaCentavos: 0, diferencaDias: 0, reapresentada: { porque: ["nova evidência: CPF/CNPJ igual"], rejeitadaEm: "2026-12-01T10:00:00Z" } };
  const linha = { propostaId: "11111111-1111-4111-8111-111111111111", situacao: "PENDENTE_VINCULO", sentido: "SAIDA", data: "2026-11-01", valorCentavos: 100, historico: "x" };
  const rej = { id: "r1", candidato: { contraparte: "Outro", valorCentavos: 100 }, em: "2026-12-02T10:00:00Z", motivo: "não é" };
  const html = detalheDaLinha({ conta: { nome: "Conta" }, linha, inteligencia: { titulos: { nivel: "PROVAVEL", rotulo: "Provável", motivo: "m", aviso: "a", sugestoes: [sug], rejeitadasOcultas: [{}] }, rejeicoes: { ativas: [rej], historico: [] } } }, { permissoes: ["financeiro_v2.conciliar"] });
  assert.match(html, /rejeitar-sugestao/); assert.match(html, /Voltou a ser sugerida/); assert.match(html, /desfazer-rejeicao/);
  assert.doesNotMatch(detalheDaLinha({ conta: { nome: "Conta" }, linha, inteligencia: { titulos: { nivel: "PROVAVEL", rotulo: "P", motivo: "m", aviso: "a", sugestoes: [sug] } } }, { permissoes: [] }), /rejeitar-sugestao/);
});

test("fase somente leitura (recursos.escritas=false): sem 'Não é este', sem desfazer e sem confirmações de transferência", () => {
  const sug = { id: "t1", tipo: "OBRIGACAO", principal: true, candidato: { contraparteNome: "Forn", saldoCentavos: 100, data: "2026-11-01" }, favoraveis: [], contrarias: [], diferencaCentavos: 0, diferencaDias: 0 };
  const linha = { propostaId: "11111111-1111-4111-8111-111111111111", situacao: "PENDENTE_VINCULO", sentido: "SAIDA", data: "2026-11-01", valorCentavos: 100, historico: "x" };
  const rej = { id: "r1", candidato: { contraparte: "Outro", valorCentavos: 100 }, em: "2026-12-02T10:00:00Z" };
  const mov = { sequencia: [{ papel: "SAÍDA", data: "2026-11-01", valorCentavos: 100, historico: "x" }], finalidades: [], evidencias: [], aviso: "a" };
  const d = (escritas) => ({ conta: { nome: "Conta" }, recursos: { inteligente: true, escritas }, linha, inteligencia: { titulos: { nivel: "PROVAVEL", rotulo: "P", motivo: "m", aviso: "a", sugestoes: [sug] }, rejeicoes: { ativas: [rej], historico: [] }, movimentoEntreEmpresas: mov, finalidadesConfirmaveis: ["REEMBOLSO"] } });
  const ctx = { permissoes: ["financeiro_v2.conciliar"] };
  const off = detalheDaLinha(d(false), ctx), on = detalheDaLinha(d(true), ctx);
  for (const r of ["rejeitar-sugestao", "desfazer-rejeicao", "confirmar-transferencia"]) { assert.doesNotMatch(off, new RegExp(r)); assert.match(on, new RegExp(r)); }
});
