// Configurações comerciais e do formulário (com versão e histórico).
//   hotmart     → CTA secundário. Padrão DESLIGADO. Preço/condições só aparecem se "exibirCondicoes" E houver um texto
//                 de condições APROVADO e uma oferta vigente informada — nunca calculados ou deduzidos.
//   formulario  → "externo" (Google Forms oficial, padrão) ou "interno". No modo público, o interno só vale com
//                 autorização posterior; aqui não há trava de código além do padrão: a troca é registrada e auditada.
//   retencao    → meses de guarda das inscrições antes da anonimização.
import { ApiError } from "../../shared/ApiError.js";
import { texto, urlHttps } from "./esquemas.js";

export const PADROES = Object.freeze({
  hotmart: { habilitado: false, paginaOficial: "https://hotmart.com/pt-br/marketplace/produtos/desafio-crescer-com-delivery-turma-2/Y87625328Y", checkout: "https://pay.hotmart.com/Y87625328Y", rotulo: "Ver a oferta na Hotmart", destino: "pagina", ofertaVigente: null, exibirCondicoes: false, condicoesAprovadas: null },
  formulario: { destino: "externo", urlExterna: "https://docs.google.com/forms/d/e/1FAIpQLSfw73v9xzh8ERnMbCEthBYavyA3IdZVAuycD6k2TCMUZ99dSg/viewform" },
  retencao: { mesesInscricao: 24 },
});

const VALIDAR = {
  hotmart(v) {
    const habilitado = v.habilitado === true;
    const ofertaVigente = texto(v.ofertaVigente, "Oferta vigente (identificação)", 120);
    const exibirCondicoes = v.exibirCondicoes === true;
    const condicoesAprovadas = texto(v.condicoesAprovadas, "Condições comerciais aprovadas", 300);
    if (habilitado && !ofertaVigente) throw ApiError.badRequest("Para ativar o botão, informe qual oferta está vigente (ex.: turma e data da confirmação).", { codigo: "OFERTA_NAO_CONFIRMADA" });
    if (exibirCondicoes && !condicoesAprovadas) throw ApiError.badRequest("Para exibir condições, cole o texto aprovado.");
    return {
      habilitado, ofertaVigente, exibirCondicoes, condicoesAprovadas,
      paginaOficial: urlHttps(v.paginaOficial, "Página oficial", { obrigatorio: true, hosts: ["hotmart.com"] }),
      checkout: urlHttps(v.checkout, "Checkout", { obrigatorio: true, hosts: ["hotmart.com"] }),
      destino: v.destino === "checkout" ? "checkout" : "pagina",
      rotulo: texto(v.rotulo, "Texto do botão", 60, { obrigatorio: true }),
    };
  },
  formulario(v) {
    return { destino: v.destino === "interno" ? "interno" : "externo", urlExterna: urlHttps(v.urlExterna, "Formulário externo", { obrigatorio: true, hosts: ["docs.google.com", "forms.gle"] }) };
  },
  retencao(v) {
    const n = Number(v.mesesInscricao);
    if (!Number.isInteger(n) || n < 1 || n > 120) throw ApiError.badRequest("Retenção: de 1 a 120 meses.");
    return { mesesInscricao: n };
  },
};

export async function ler(deps) {
  const r = await deps.supabase.from("site_configuracoes").select("chave, valor, versao, atualizado_por_nome, updated_at").in("chave", Object.keys(PADROES));
  if (r.error) throw ApiError.internal("Falha ao ler as configurações.");
  const mapa = Object.fromEntries((r.data ?? []).map((l) => [l.chave, l]));
  return Object.fromEntries(Object.keys(PADROES).map((k) => [k, { ...PADROES[k], ...(mapa[k]?.valor ?? {}), _versao: mapa[k]?.versao ?? 0, _por: mapa[k]?.atualizado_por_nome ?? null, _em: mapa[k]?.updated_at ?? null }]));
}

export async function salvar({ chave, corpo = {}, autor, req }, deps) {
  if (!VALIDAR[chave]) throw ApiError.badRequest("Configuração desconhecida.");
  const atual = (await ler(deps))[chave];
  if (corpo._versao != null && Number(corpo._versao) !== atual._versao) throw new ApiError(409, "A configuração foi alterada por outra pessoa. Recarregue.", { codigo: "VERSAO_DESATUALIZADA" });
  const valor = VALIDAR[chave](corpo);
  const versao = atual._versao + 1;
  const r = await deps.supabase.from("site_configuracoes").upsert({ chave, valor, versao, atualizado_por: autor?.id ?? null, atualizado_por_nome: autor?.nome ?? null, updated_at: new Date().toISOString() }, { onConflict: "chave" }).select("chave");
  if (r.error) throw ApiError.internal("Falha ao salvar a configuração.");
  await deps.supabase.from("site_configuracoes_historico").insert({ chave, versao, valor, ator_id: autor?.id ?? null, ator_nome: autor?.nome ?? null });
  await deps.auditar({ acao: "site.configuracao.alterada", atorId: autor?.id, atorEmail: autor?.email, entidade: "site_configuracoes", entidadeId: chave, detalhes: { chave, versao, valor }, ip: req?.ip });
  deps.aoPublicar?.();
  return (await ler(deps))[chave];
}

/** O que a página pública pode saber (nada de quem alterou, versões ou textos não aprovados). */
export function publicas(cfg) {
  const h = cfg.hotmart;
  return {
    formulario: { destino: cfg.formulario.destino, urlExterna: cfg.formulario.urlExterna },
    hotmart: h.habilitado && h.ofertaVigente ? { url: h.destino === "checkout" ? h.checkout : h.paginaOficial, rotulo: h.rotulo, condicoes: h.exibirCondicoes ? h.condicoesAprovadas : null } : null,
  };
}
