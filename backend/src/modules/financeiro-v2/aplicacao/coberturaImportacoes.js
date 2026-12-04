// Financeiro 3.0 — CALENDÁRIO DE COBERTURA das importações por fonte (iFood, 99Food, SAIPOS, SWF, movimentos de caixa).
// Diferente do calendário do dinheiro físico: aqui as cores dizem o que foi IMPORTADO, nunca o que foi conferido ou depositado.
// Leitura pura: somas por dia feitas no banco (agregar), sem carregar os registros.
import { CODIGO, falhar } from "../dominio/erros.js";
import { SITUACAO_REGISTRO_FONTE, TIPO } from "../dominio/catalogos.js";
import { exigirData } from "../dominio/tempo.js";
import { exigirTexto, semCamposDesconhecidos } from "../dominio/validacao.js";
import { calendarioDeCobertura } from "../importacao/incremental.js";

/** Dia (AAAA-MM-DD) no fuso de Brasília de um instante ISO. */
const diaEmBrasilia = (iso) => (iso ? new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10) : null);

export function operacoesDeCoberturaDeImportacoes(b) {
  return {
    consultarCoberturaDeImportacoes(ctx, e = {}) {
      semCamposDesconhecidos(e, ["fonte", "tipoRelatorio", "periodoInicio", "periodoFim"], "cobertura");
      const fonte = exigirTexto(e.fonte, "fonte", { max: 40 });
      const tipoRelatorio = exigirTexto(e.tipoRelatorio, "tipoRelatorio", { max: 60 });
      const inicio = exigirData(e.periodoInicio, "periodoInicio");
      const fim = exigirData(e.periodoFim, "periodoFim");
      if (fim < inicio || (Date.parse(fim) - Date.parse(inicio)) / 86_400_000 > 92) falhar(CODIGO.ENTRADA_INVALIDA, "Período de 1 a 93 dias.");
      return b.consultar(ctx, async (cx, tx) => {
        const importacoes = (await tx.listar(cx, TIPO.IMPORTACAO, { onde: { fonte, tipoRelatorio } }))
          .filter((i) => i.periodoInicio && i.periodoFim && i.periodoInicio <= fim && i.periodoFim >= inicio)
          .map((i) => ({ ...i, recebidoEm: diaEmBrasilia(i.criadoEm), relatorio: i.relatorio ? { incremental: i.relatorio.incremental ?? null } : null, previa: undefined }));
        const porDia = await tx.agregar(cx, TIPO.REGISTRO_FONTE, {
          onde: { fonte, tipoRelatorio, situacao: SITUACAO_REGISTRO_FONTE.ATIVO }, desde: { dataReferencia: inicio }, ate: { dataReferencia: fim }, agruparPor: "dataReferencia", somar: "valorCentavos",
        });
        const registros = porDia.filter((g) => g.grupo).map((g) => ({ situacao: "ATIVO", dataReferencia: g.grupo, valorCentavos: g.somaCentavos ?? 0, tipoRegistro: "TOTAL", _quantidade: g.quantidade }));
        // Pendências: datas com bloqueio na última importação de cada arquivo concluído.
        const pendenciasPorData = new Map();
        for (const i of importacoes) for (const d of i.relatorio?.incremental?.datasComBloqueio ?? []) pendenciasPorData.set(d, (pendenciasPorData.get(d) ?? 0) + 1);
        const cal = calendarioDeCobertura({ inicio, fim, importacoes, registros, pendenciasPorData });
        const quantidade = new Map(registros.map((r) => [r.dataReferencia, r._quantidade]));
        return { fonte, tipoRelatorio, ...cal, dias: cal.dias.map((d) => ({ ...d, registros: { quantidade: quantidade.get(d.data) ?? 0, totalCentavos: d.registros.totalCentavos } })) };
      });
    },
  };
}
