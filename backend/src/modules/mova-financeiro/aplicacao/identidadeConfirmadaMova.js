// MOVA 3.0 (PR A) — a identidade empresarial CONFIRMADA na Central passa a valer também na identificação da empresa em comprovantes, boletos e
// operações entre empresas. Reaproveita o cadastro que já existe (`mova.identidade_fiscal_tomador`, via `armazenamento.identidadesFiscais`):
// nenhuma tabela nova, nenhuma segunda fonte de identidade. O cadastro original (`cfg`) nunca é alterado: o motor recebe uma CÓPIA derivada.
//
// Segurança:
//  - FALHA FECHADA: banco indisponível, migração ausente ou erro de leitura ⇒ nenhuma sobreposição (comportamento anterior), e o erro só vai ao
//    registro técnico (sem documento, sem texto);
//  - só situação CONFIGURADO e CNPJ válido (ver `comIdentidadeConfirmada`); a confirmação de uma unidade nunca autoriza outra;
//  - sem confirmação nenhuma (estado de produção hoje) é INERTE: `cfg()` devolve exatamente o `cfg` original;
//  - cache curto (padrão 60 s) e atualização no início do processamento de um documento: uma revogação passa a valer em até 1 minuto, sem reinício.
import { comIdentidadeConfirmada } from "../dominio/identidadeEmpresarial.js";

export function criarIdentidadeConfirmada({ cfg, armazenamento, relogio = () => new Date(), registrar = () => {}, ttlMs = 60_000 }) {
  const fiscal = armazenamento?.identidadesFiscais ?? null;
  let efetiva = cfg, vigenteAte = 0, emAndamento = null;
  const original = () => cfg;

  async function ler() {
    if (!fiscal || typeof fiscal.tomadorDaUnidade !== "function" || !(await fiscal.disponivel?.())) return cfg;
    const confirmados = new Map();
    for (const u of cfg.unidades ?? []) {
      const t = await fiscal.tomadorDaUnidade(u.unidadeId);
      if (t?.situacao === "CONFIGURADO" && t.documento) confirmados.set(u.unidadeId, String(t.documento));
    }
    if (confirmados.size === 0) return cfg;
    const unidades = comIdentidadeConfirmada(cfg.unidades, confirmados);
    return unidades === cfg.unidades ? cfg : Object.freeze({ ...cfg, unidades });
  }

  /** Atualiza (no máximo 1 leitura concorrente; respeita o TTL). Nunca lança: em erro, volta ao cadastro original. */
  async function atualizar({ forcar = false } = {}) {
    const agora = relogio().getTime();
    if (!forcar && agora < vigenteAte) return efetiva;
    if (emAndamento) return emAndamento;
    emAndamento = (async () => {
      try { efetiva = await ler(); }
      catch (e) { efetiva = cfg; registrar({ tipo: "IDENTIDADE_CONFIRMADA_INDISPONIVEL", erro: String(e?.codigo ?? e?.code ?? "ERRO").slice(0, 60) }); }
      vigenteAte = relogio().getTime() + ttlMs;
      return efetiva;
    })().finally(() => { emAndamento = null; });
    return emAndamento;
  }

  return Object.freeze({ atualizar, cfg: () => efetiva, original });
}

/** Sem armazenamento de identidade (testes e configurações antigas): comportamento idêntico ao anterior. */
export const identidadeConfirmadaDesligada = (cfg) => Object.freeze({ atualizar: async () => cfg, cfg: () => cfg, original: () => cfg });
