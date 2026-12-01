// Versão do WhatsApp Web com que o Gateway se apresenta ao abrir a conexão.
//
// 01/12/2026: o Baileys 6.7.24 se apresentava com a versão embutida dele (2.3000.1043857760, de julho). A partir de
// 30/11 21:16 BRT o WhatsApp passou a recusar a abertura com o código 405 (origemFechamento "failure"), em loop, com a
// sessão íntegra — nenhuma mensagem entrava nem saía, e o MOVA ficou mudo. O Baileys 7.0.0 (publicado no mesmo dia)
// traz 2.3000.1056491763. Em vez de trocar a biblioteca às pressas, a versão passa a ser explícita aqui e ajustável
// pela env WHATSAPP_WA_VERSAO ("2.3000.NNNNNNNNNN") sem novo código na próxima vez.

export const WA_VERSAO_PADRAO = Object.freeze([2, 3000, 1056491763]);

/**
 * Lê "2.3000.1056491763" (ou "2,3000,1056491763").
 * Ausente/vazio ⇒ padrão. Qualquer outro formato ⇒ null (validarConfig recusa no boot, com o nome da env).
 * @returns {number[]|null}
 */
export function lerWaVersao(bruto) {
  if (bruto === undefined || bruto === null) return [...WA_VERSAO_PADRAO];
  const texto = String(bruto).trim();
  if (texto === "") return [...WA_VERSAO_PADRAO];
  const m = /^(\d{1,3})[.,](\d{1,6})[.,](\d{1,12})$/.exec(texto);
  if (!m) return null;
  const partes = [Number(m[1]), Number(m[2]), Number(m[3])];
  return partes.every(Number.isSafeInteger) && partes[0] > 0 ? partes : null;
}

/** Envolve o makeWASocket: a versão configurada entra sempre, sem que as demais opções possam apagá-la por engano. */
export function comVersaoWa(fabricaSocket, versao) {
  return (opcoes) => fabricaSocket({ ...opcoes, version: versao });
}
