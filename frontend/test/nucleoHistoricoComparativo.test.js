// Núcleo Mentorados 2.0 — abas Histórico e Comparativo (construtores puros). Dados fictícios das fixtures.
// Rodar: node --test frontend/test/nucleoHistoricoComparativo.test.js
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import * as H from "../src/nucleoHistoricoComparativo.js";
import * as C from "../../backend/src/modules/nucleo-mentorados/calc.js";
import { serieReferencia } from "../../backend/test/nucleo-mentorados/fixtures.js";

const participante = { data_entrada: "2025-10-01", data_renovacao: "2026-12-20", mentor_nome: "Ana", fonte_preferencial: "importacao" };
const serie = serieReferencia().map((m) => ({ ...m, fonte: "importacao" }));
const metas = { maximos: { taxasComissoes: 13, servicosPromocoes: 5, taxasMaisServicos: 18 } };
const analise = C.analisar({ participante, serie, metas: metas.maximos, hojeIso: "2026-11-26" });
const perfil = { empresa: { id: "o", nome: "Loja" }, participante, serie, divergencias: [], metas, analise, registros: [{ id: "x", tipo: "estrategia", data_registro: "2025-11-10", titulo: "Revisão", privado: false }, { id: "y", tipo: "estrategia", data_registro: "2025-12-10", titulo: "Segredo", privado: true }], fontes: { preferencial: "importacao" } };
const estH = (extra = {}) => ({ ...H.estadoHistoricoPadrao(), ...extra });

describe("histórico 2.0", () => {
  test("agrupa por mês, trimestre, semestre e ano com cobertura e total ponderado", () => {
    for (const agrup of ["mes", "trimestre", "semestre", "ano"]) {
      const h = H.htmlHistoricoCorpo(perfil, estH({ agrup }));
      assert.match(h, /Total do período exibido/, agrup);
      assert.match(h, /data-nm-hist-agrup="mes"/);
    }
    const tri = H.htmlHistoricoCorpo(perfil, estH({ agrup: "trimestre" }));
    assert.match(tri, /tri\/24/);
    assert.match(tri, /aria-expanded="false"/);
  });
  test("grupo expandido mostra os meses; ciclos da mentoria incluem o antes", () => {
    const { grupos } = H.gruposDoHistorico(perfil, estH({ agrup: "ano" }), { primeiro: "2024-10", ultimo: "2026-09" });
    const h = H.htmlHistoricoCorpo(perfil, estH({ agrup: "ano", abertos: new Set([grupos[0].id]) }));
    assert.match(h, /nm-hist-mes/);
    const ciclo = H.htmlHistoricoCorpo(perfil, estH({ visao: "ciclo" }));
    assert.match(ciclo, /Antes da mentoria/);
    assert.match(ciclo, /1º ano de mentoria/);
  });
  test("ausência nunca vira zero e registros privados não aparecem", () => {
    const h = H.htmlHistoricoCorpo(perfil, estH());
    assert.doesNotMatch(h, /R\$ 0,00/);
    assert.match(h, /não informado/);
    assert.match(h, /Revisão/);
    assert.doesNotMatch(h, /Segredo/);
  });
  test("sem dados: estado vazio explicativo", () => {
    assert.match(H.htmlHistoricoCorpo({ ...perfil, serie: [] }, estH()), /Sem histórico/);
  });
  test("custo em reais não ganha melhor/pior como se fosse bom ou ruim", () => {
    const h = H.htmlHistoricoCorpo(perfil, estH({ metrica: "taxasComissoes" }));
    assert.match(h, /custo maior pode acompanhar vendas maiores/);
  });
});

describe("comparativo 2.0", () => {
  test("períodos predefinidos e comparação padrão (último ciclo)", () => {
    const presets = H.presetsDoComparativo(perfil);
    assert.ok(presets.some((x) => x.id === "antes") && presets.some((x) => x.id === "ciclo1"));
    const h = H.htmlComparativoCorpo(perfil, H.estadoComparativoPadrao());
    assert.match(h, /\+50,00%/);
    assert.match(h, /−6,50 p\.p\./);
    assert.match(h, /Crescimento absoluto × proporcional/);
    assert.match(h, /não é economia/i);
  });
  test("período personalizado exige mesmo tamanho e referência anterior", () => {
    const presets = H.presetsDoComparativo(perfil);
    const est = { ...H.estadoComparativoPadrao(), personalizado: true };
    assert.match(H.resolverComparativo(perfil, { ...est, atualInicio: "2026-01", atualFim: "2026-03", refInicio: "2025-01", refFim: "2025-05" }, presets).erro, /mesmo número de meses/);
    assert.match(H.resolverComparativo(perfil, { ...est, atualInicio: "2026-01", atualFim: "2026-03", refInicio: "2026-02", refFim: "2026-04" }, presets).erro, /terminar antes/);
    const ok = H.resolverComparativo(perfil, { ...est, atualInicio: "2026-01", atualFim: "2026-03" }, presets);
    assert.deepEqual([ok.referencia.inicio, ok.referencia.fim], ["2025-01", "2025-03"]);
    assert.ok(ok.automatica);
  });
  test("dados incompletos não viram variação; mudança de modelo avisa", () => {
    const mudanca = [{ mes: "2026-08", de: "marketplace", para: "full_service", texto: "Marketplace → Full Service em ago/26" }];
    const h = H.htmlComparativoCorpo({ ...perfil, analise: { ...analise, mudancas: mudanca } }, H.estadoComparativoPadrao());
    assert.match(h, /não são comparáveis/);
    assert.match(h, /Dados incompletos/);
  });
  test("sem juízo automático de bom/ruim nos cartões", () => {
    const h = H.htmlComparativoCorpo(perfil, H.estadoComparativoPadrao());
    assert.doesNotMatch(h, /nm-bom|nm-ruim/);
    assert.match(h, /não bom ou ruim/);
  });
});
