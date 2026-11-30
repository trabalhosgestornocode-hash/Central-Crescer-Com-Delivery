// Resultado aplicado de uma importação (Centro de Importação, 30/11/2026): quantas propostas estão em cada estado e quanto foi
// APLICADO ao Financeiro. Só leitura; a soma é feita aqui com o contrato monetário, nunca na tela.
import { ESTADO_PROPOSTA, TIPO } from "../dominio/catalogos.js";
import { somar } from "../dominio/dinheiro.js";
import { exigirUuid, semCamposDesconhecidos } from "../dominio/validacao.js";

export function operacoesDoResultadoDeImportacao(b) {
  return {
    consultarResultadoDaImportacao(ctx, entrada = {}) {
      semCamposDesconhecidos(entrada, ["importacaoId"], "consulta");
      const importacaoId = exigirUuid(entrada.importacaoId, "importacaoId");
      return b.consultar(ctx, async (cx, tx) => {
        const imp = await b.obterOuFalhar(tx, cx, TIPO.IMPORTACAO, importacaoId, "Importação");
        const propostas = await tx.listar(cx, TIPO.PROPOSTA, { onde: { importacaoId } });
        const porEstado = Object.fromEntries(Object.values(ESTADO_PROPOSTA).map((e) => [e, propostas.filter((p) => p.estado === e).length]).filter(([, n]) => n));
        const aplicadas = propostas.filter((p) => p.estado === ESTADO_PROPOSTA.APLICADA);
        const naoAplicadas = propostas.filter((p) => [ESTADO_PROPOSTA.PROPOSTA, ESTADO_PROPOSTA.APROVADA, ESTADO_PROPOSTA.AGUARDANDO_REVISAO, ESTADO_PROPOSTA.AGUARDANDO_EVIDENCIA].includes(p.estado));
        const soma = (lista) => (lista.length ? somar(...lista.map((p) => p.valorCentavos ?? 0)) : 0);
        return {
          importacaoId, estado: imp.estado, tipoRelatorio: imp.tipoRelatorio, periodoInicio: imp.periodoInicio, periodoFim: imp.periodoFim,
          propostas: { total: propostas.length, porEstado }, aplicadasCentavos: soma(aplicadas), pendentesDeAplicarCentavos: soma(naoAplicadas),
          pendentes: naoAplicadas.length, concluida: propostas.length > 0 && naoAplicadas.length === 0,
        };
      });
    },
  };
}
