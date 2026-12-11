// Painel "Já lançados à mão" da tela de VR/VT: estados, vínculo e botão de confirmar (dados fictícios).
import { test } from "node:test";
import assert from "node:assert/strict";
import { beneficiosDiarios } from "../financeiro-v2/telasAcompanhamento.js";

const d = { competencia: "2026-12", linhas: [], totais: {}, periodo: { tipo: "MENSAL", inicio: "2026-12-01", fim: "2026-12-31" }, manuais: {}, avisos: [] };
const manuais = { aviso: "Origem é o Contas a Pagar.", resumo: { pendentes: 1 }, itens: [
  { obrigacaoId: "o1", tipo: "VR", nomeNaDescricao: "Anderson", estado: "REGISTRADO_EM_ABERTO", diasStatus: "EXATOS", dias: ["2026-12-09", "2026-12-10"], vinculo: { situacao: "PROVAVEL", colaboradorId: "c1", nome: "ANDERSON FICTICIO" } },
  { obrigacaoId: "o2", tipo: "VT", nomeNaDescricao: "Maria", estado: "QUITADO", diasStatus: "QUANTIDADE_SEM_DIAS", dias: [], vinculo: { situacao: "AMBIGUO", candidatos: [{ id: "c2", nome: "MARIA A" }, { id: "c3", nome: "MARIA B" }] } },
  { obrigacaoId: "o3", tipo: "VR", nomeNaDescricao: "Bia", estado: "CANCELADO", diasStatus: "EXATOS", dias: ["2026-12-01"], vinculo: { situacao: "SEM_CORRESPONDENCIA" } }] };
const perm = ["financeiro_v2.colaboradores_gerir", "financeiro_v2.colaboradores_sensivel"];

test("painel de lançamentos manuais: aberto não aparece como pago; ambíguo pede escolha e dias; cancelado/sem correspondência não têm botão", () => {
  const h = beneficiosDiarios(d, {}, { permissoes: perm, manuais });
  assert.match(h, /Já lançados à mão/); assert.match(h, /Em aberto \(não pago\)/); assert.match(h, /Quitado/);
  assert.equal((h.match(/data-man-confirmar=/g) ?? []).length, 2, "o1 e o2");
  assert.match(h, /data-man-dias/); assert.doesNotMatch(h, /data-man-confirmar="o3"/);
  const so = beneficiosDiarios(d, {}, { permissoes: ["financeiro_v2.colaboradores_ver"], manuais });
  assert.doesNotMatch(so, /data-man-confirmar=/, "sem permissão não confirma");
});
