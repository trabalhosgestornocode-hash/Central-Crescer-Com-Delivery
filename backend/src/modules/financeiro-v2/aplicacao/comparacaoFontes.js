// Comparação entre períodos das centrais de fonte (iFood, 99Food, SAIPOS, SWF). Só leitura; cálculo em analiseFontes.js.
// Nunca compara dia sem dado com zero: só dias pareados (ver analiseFontes.compararJanelas).
import { CODIGO, falhar } from "../dominio/erros.js";
import { exigirData, primeiroDiaDe, ultimoDiaDe } from "../dominio/tempo.js";
import { semCamposDesconhecidos } from "../dominio/validacao.js";
import { CAMPOS_DA_COMPARACAO, compararNosTresModos, resumirSaipos } from "./analiseFontes.js";
import { operacoesDoCanalPlataforma } from "./canalPlataforma.js";
import { operacoesDoCanalSaipos } from "./canalSaipos.js";
import { operacoesDaConferenciaSwf } from "./conferenciaSwf.js";

const FONTES = ["IFOOD", "NOVENTA_E_NOVE_FOOD", "SAIPOS", "SWF"];

export function operacoesDaComparacaoDeFontes(b) {
  const plataforma = operacoesDoCanalPlataforma(b), saipos = operacoesDoCanalSaipos(b), swf = operacoesDaConferenciaSwf(b);
  return {
    async consultarComparacaoDeFonte(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["fonte", "periodoInicio", "periodoFim"], "consulta");
      const fonte = String(entrada.fonte ?? "").toUpperCase();
      if (!FONTES.includes(fonte)) falhar(CODIGO.ENTRADA_INVALIDA, `fonte: ${FONTES.join(", ")}.`, { campo: "fonte" });
      const inicio = exigirData(entrada.periodoInicio, "periodoInicio");
      const fim = exigirData(entrada.periodoFim, "periodoFim");
      if (fim < inicio) falhar(CODIGO.ENTRADA_INVALIDA, "Período invertido.");
      if (inicio.slice(0, 7) !== fim.slice(0, 7)) falhar(CODIGO.ENTRADA_INVALIDA, "O período precisa estar dentro de uma única competência.", { campo: "periodoFim" });
      const hoje = b.hoje();
      const serieDe = async (competencia) => {
        if (fonte === "IFOOD" || fonte === "NOVENTA_E_NOVE_FOOD") {
          const r = await plataforma.consultarCanalPlataforma(ctx, { canal: fonte, competencia });
          return (r.serieDiaria ?? []).filter((x) => x.aplicado);
        }
        if (fonte === "SAIPOS") {
          const r = await saipos.consultarCanalSaipos(ctx, { periodoInicio: primeiroDiaDe(competencia), periodoFim: ultimoDiaDe(competencia) });
          return resumirSaipos(r.serieDiaria ?? [], { inicio: primeiroDiaDe(competencia), fim: ultimoDiaDe(competencia), hoje }).serie;
        }
        const r = await swf.consultarConferenciaSwf(ctx, { mes: competencia });
        return r.dias ?? [];
      };
      const comparacoes = await compararNosTresModos({ inicio, fim, campos: CAMPOS_DA_COMPARACAO[fonte], serieDe });
      return {
        fonte, inicio, fim, campos: CAMPOS_DA_COMPARACAO[fonte], comparacoes,
        natureza: fonte === "SWF" ? "CONTROLE_DIARIO_TODOS_OS_CANAIS" : "FATURAMENTO",
        observacao: fonte === "SWF"
          ? "O Balcão do SWF vem como total do período e não tem valor por dia: a comparação usa o controle diário (relatório 45, todos os canais), que não é faturamento."
          : "Só entram dias aplicados ao Financeiro; dia sem dado não é tratado como zero.",
      };
    },
  };
}
