// Núcleo Mentorados 2.0 — núcleo puro do configurador da apresentação (sem DOM). Dados fictícios das fixtures.
// Rodar: node --test frontend/test/nucleoConfigurador.test.js
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import * as Cf from "../src/nucleoConfigurador.js";
import * as V from "../src/nucleoMentoradosViews.js";
import * as C from "../../backend/src/modules/nucleo-mentorados/calc.js";
import { serieReferencia } from "../../backend/test/nucleo-mentorados/fixtures.js";

const participante = { data_entrada: "2025-10-01", data_renovacao: "2026-12-20", mentor_nome: "Ana", cidade: "Cidade", uf: "BA", fonte_preferencial: "importacao" };
const serie = serieReferencia().map((m) => ({ ...m, fonte: "importacao" }));
const metas = { maximos: { taxasComissoes: 13, servicosPromocoes: 5, taxasMaisServicos: 18 } };
const analise = C.analisar({ participante, serie, metas: metas.maximos, hojeIso: "2026-11-26" });
const perfil = {
  empresa: { id: "o", nome: "Loja - Cidade - BA" }, participante, serie, divergencias: [], metas, analise, hojeIso: "2026-11-26",
  registros: [{ id: "x", tipo: "estrategia", data_registro: "2025-11-10", titulo: "Revisão", privado: false }, { id: "y", tipo: "observacao", data_registro: "2025-12-10", titulo: "Segredo", privado: true }],
  importacoes: [], escolhasFonte: [], apresentacoes: [], fontes: { importacao: 24, dashboard: 0, preferencial: "importacao" },
};

describe("configurador — estado e configuração", () => {
  test("estado inicial inclui os 19 slides na ordem da narrativa e nada oculto", () => {
    const e = Cf.estadoInicial(perfil);
    assert.deepEqual(e.ordem, V.IDS_SLIDES);
    assert.equal(e.ordem.length, 19);
    assert.equal(e.ocultos.size, 0);
    assert.equal(e.ocultarIndisponiveis, true);
  });
  test("a configuração só leva período quando o mentor definiu um; vazio não vai", () => {
    const cfg = Cf.configuracaoDoEstado(perfil, Cf.estadoInicial(perfil));
    assert.equal(cfg.periodos, undefined);
    assert.deepEqual(cfg.explicacoes, {});
    assert.equal(cfg.observacoes, null);
  });
  test("período personalizado: valida e vira períodos; erro explica", () => {
    const e = Cf.estadoInicial(perfil);
    e.periodo = { modo: "personalizado", atualInicio: "2026-01", atualFim: "2026-03", refInicio: "2025-01", refFim: "2025-05" };
    assert.match(Cf.resolverPeriodoDoEstado(perfil, e).erro, /mesmo número de meses/);
    e.periodo.refFim = "2025-03";
    const r = Cf.resolverPeriodoDoEstado(perfil, e);
    assert.deepEqual(r.periodos, { atual: { inicio: "2026-01", fim: "2026-03" }, referencia: { inicio: "2025-01", fim: "2025-03" } });
    assert.deepEqual(Cf.configuracaoDoEstado(perfil, e).periodos, r.periodos);
  });
  test("moverSlide troca vizinhos e respeita as bordas", () => {
    assert.deepEqual(Cf.moverSlide(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
    assert.deepEqual(Cf.moverSlide(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
    assert.deepEqual(Cf.moverSlide(["a", "b", "c"], "c", 1), ["a", "b", "c"]);
  });
  test("estado reaproveita a configuração de uma versão salva (ordem completa, ocultos, textos, período)", () => {
    const e = Cf.estadoInicial(perfil, { ordem: ["plano", "capa"], slidesOcultos: ["pedidos"], explicacoes: { vendas: "x" }, observacoes: "obs",
      periodos: { atual: { inicio: "2026-01", fim: "2026-03" }, referencia: { inicio: "2025-01", fim: "2025-03" } } });
    assert.deepEqual(e.ordem.slice(0, 2), ["plano", "capa"]);
    assert.equal(e.ordem.length, 19);
    assert.ok(e.ocultos.has("pedidos"));
    assert.equal(e.periodo.modo, "personalizado");
    assert.equal(e.observacoes, "obs");
  });
});

describe("configurador — prévia fiel ao que será apresentado", () => {
  const snap = Cf.snapshotDePerfil(perfil);
  test("snapshot espelha o do servidor: números do mentorado, sem campos soltos", () => {
    assert.equal(snap.versaoSnapshot, 1);
    assert.equal(snap.participante.dataEntrada, "2025-10-01");
    assert.equal(snap.registros.find((r) => r.id === "y").privado, true);
    assert.equal(snap.fontes.preferencial, "importacao");
  });
  test("ordem, ocultação, explicação e nota privada chegam aos slides", () => {
    const e = Cf.estadoInicial(perfil);
    e.ordem = Cf.moverSlide(e.ordem, "vendas", -1);
    e.ocultos.add("capa");
    e.explicacoes.vendas = "Contexto do mentor para vendas";
    e.notas.vendas = "Só para o apresentador";
    const cfg = Cf.configuracaoDoEstado(perfil, e);
    const lista = V.slides(snap, cfg);
    assert.ok(!lista.some((s) => s.id === "capa"));
    const v = lista.find((s) => s.id === "vendas");
    assert.match(v.html, /Contexto do mentor para vendas/);
    assert.doesNotMatch(v.html, /Só para o apresentador/);
    assert.equal(v.notas, "Só para o apresentador");
    assert.ok(lista.findIndex((s) => s.id === "vendas") < lista.findIndex((s) => s.id === "estrategias"));
  });
  test("posicaoNaApresentacao retoma o mesmo slide; oculto volta ao primeiro", () => {
    const cfg = { slidesOcultos: ["capa"], ocultarIndisponiveis: true };
    const lista = V.slides(snap, cfg);
    assert.equal(Cf.posicaoNaApresentacao(snap, cfg, lista[3].id), 4);
    assert.equal(Cf.posicaoNaApresentacao(snap, cfg, "capa"), 1);
  });
  test("ações do mentor aparecem em “O que foi feito?”; privados do histórico não", () => {
    const e = Cf.estadoInicial(perfil);
    e.acoes = [{ data: "2025-11-20", titulo: "Revisão de cardápio", descricao: "d" }, { data: "", titulo: "  ", descricao: "" }];
    const cfg = Cf.configuracaoDoEstado(perfil, e);
    assert.equal(cfg.acoes.length, 1);
    const s = V.slides(snap, cfg).find((x) => x.id === "estrategias");
    assert.match(s.html, /Revisão de cardápio/);
    assert.doesNotMatch(s.html, /Segredo/);
  });
});

describe("slide de eficiência — saldo após taxas, comissões, serviços e promoções", () => {
  test("o saldo vem das fontes (vendas − taxas − serviços), tem diferença e % e avisa que não é lucro", () => {
    const snap = Cf.snapshotDePerfil(perfil);
    const s = V.slides(snap, {}).find((x) => x.id === "eficiencia");
    assert.ok(s, "slide disponível");
    const c = analise.comparativos[analise.comparativoPrincipal];
    const ag = (iv) => C.composicaoCustos(C.agregar(serie, iv.inicio, iv.fim));
    const ref = ag(c.ciclo.referencia), atu = ag(c.ciclo);
    const fmt = (v) => V.reais(v);
    assert.ok(s.html.includes(fmt(ref.restante)) && s.html.includes(fmt(atu.restante)));
    assert.ok(s.html.includes(fmt(atu.restante - ref.restante)));
    assert.match(s.html, /Saldo após taxas, comissões, serviços e promoções/);
    assert.match(s.html, /Não é lucro líquido/);
  });
});
