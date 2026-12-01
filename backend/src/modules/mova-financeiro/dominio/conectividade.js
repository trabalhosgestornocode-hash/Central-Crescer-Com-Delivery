// MOVA — conectividade do ENVIO pelo Gateway do WhatsApp (queda de 30/11 21:16 a 01/12 11:26: erro 405 de versão do WhatsApp Web).
// Puro e determinístico (sem I/O, sem relógio próprio): quem usa injeta `relogio` e `registrar`.
//
// Por quê: com o Gateway indisponível, cada tentativa de envio falhava "antes do envio" e GASTAVA uma das 3 tentativas da mensagem;
// em ~1 minuto toda a fila virava FALHOU. Falha de CONECTIVIDADE não é falha da mensagem: a mensagem espera (com espera
// progressiva, até o teto de 5 min) e só sai quando o Gateway voltar, ou expira pela validade (nunca sai velha).
// O alerta técnico NÃO pode depender do mesmo canal que caiu: sai como evento estruturado (log/auditoria) e no painel de estado.

/** Códigos que provam que a mensagem NÃO chegou a ser enviada porque o Gateway/WhatsApp está fora (seguro repetir sem gastar tentativa). */
export const CODIGOS_DE_CONECTIVIDADE = Object.freeze(["GATEWAY_INALCANCAVEL", "WHATSAPP_GATEWAY_NOT_CONNECTED"]);
export const ehFalhaDeConectividade = (codigo) => CODIGOS_DE_CONECTIVIDADE.includes(String(codigo ?? ""));

/** Espera progressiva (sem aleatório): 15 s, 30 s, 1 min, 2 min, 4 min, depois 5 min. Menor que a da falha comum: a volta deve ser rápida. */
export function esperaDeIndisponibilidade(adiamentos) {
  const n = Math.max(1, Number(adiamentos) || 1);
  return Math.min(5 * 60_000, 15_000 * 2 ** (n - 1));
}

/**
 * Monitor de conectividade. `falha()` conta falhas SEGUIDAS; ao atingir `limiar` declara INDISPONIVEL (1 evento por queda).
 * `sucesso()` encerra a queda (1 evento com a duração e o que ficou represado). Nunca guarda texto, destino nem identificador.
 */
export function criarMonitorConectividade({ relogio = () => new Date(), registrar = () => {}, limiar = 3 } = {}) {
  const e = { situacao: "OK", falhasSeguidas: 0, desde: null, ultimoCodigo: null, ultimaFalhaEm: null, ultimoSucessoEm: null, quedas: 0, ultimaQueda: null };
  return Object.freeze({
    falha(codigo) {
      const agora = relogio();
      e.falhasSeguidas += 1; e.ultimoCodigo = String(codigo ?? "ERRO").slice(0, 60); e.ultimaFalhaEm = agora.toISOString();
      if (e.situacao === "OK" && e.falhasSeguidas >= limiar) {
        e.situacao = "INDISPONIVEL"; e.desde = e.ultimaFalhaEm; e.quedas += 1;
        registrar({ tipo: "MOVA_GATEWAY_INDISPONIVEL", codigo: e.ultimoCodigo, falhasSeguidas: e.falhasSeguidas, desde: e.desde });
        return { mudou: "INDISPONIVEL" };
      }
      return { mudou: null };
    },
    sucesso(extra = {}) {
      const agora = relogio();
      const eraQueda = e.situacao === "INDISPONIVEL";
      const desde = e.desde;
      e.situacao = "OK"; e.falhasSeguidas = 0; e.ultimoSucessoEm = agora.toISOString();
      if (!eraQueda) return { mudou: null };
      const duracaoMs = Math.max(0, agora.getTime() - new Date(desde).getTime());
      e.ultimaQueda = { desde, ate: e.ultimoSucessoEm, duracaoMs };
      e.desde = null;
      registrar({ tipo: "MOVA_GATEWAY_RECUPERADO", desde, ate: e.ultimoSucessoEm, duracaoMs, ...extra });
      return { mudou: "RECUPERADO", duracaoMs };
    },
    estado: () => ({ ...e, ultimaQueda: e.ultimaQueda ? { ...e.ultimaQueda } : null }),
  });
}
