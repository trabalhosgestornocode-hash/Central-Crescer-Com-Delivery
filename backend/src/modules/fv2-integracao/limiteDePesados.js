// Operações que carregam o histórico de uma fonte inteira ou leem um arquivo grande rodam UMA DE CADA VEZ no processo.
// O backend é um só (512 MB) e atende também pedidos, Operacional e mensagens: sem esta fila, uma importação junto de telas
// do iFood somava os picos de memória e deixava o laço de eventos preso por mais de 30 s (incidente de 04/12).
// Recusa é sempre ANTES de começar: nada é lido nem gravado.

export const LIMITES_DE_PESADOS = Object.freeze({ filaMaxima: 12, esperaMaximaMs: 45_000 });

const ocupado = (mensagem) => Object.assign(new Error(mensagem), { codigoHttp: 503, codigo: "SERVIDOR_OCUPADO" });

export function criarLimiteDePesados({ filaMaxima = LIMITES_DE_PESADOS.filaMaxima, esperaMaximaMs = LIMITES_DE_PESADOS.esperaMaximaMs } = {}) {
  let emUso = false;
  let importacaoPendente = false;
  const fila = [];

  function liberar() {
    // Devolve o laço de eventos antes do próximo: /health, webhooks e filas são atendidos entre duas operações pesadas.
    setTimeout(() => {
      const proximo = fila.shift();
      if (proximo) proximo(); else emUso = false;
    }, 5);
  }

  function entrar() {
    if (!emUso) { emUso = true; return Promise.resolve(); }
    if (fila.length >= filaMaxima) return Promise.reject(ocupado("O servidor está ocupado com outras consultas pesadas. Nada foi alterado: tente de novo em instantes."));
    return new Promise((ok, falha) => {
      const vez = () => { clearTimeout(prazo); ok(); };
      const prazo = setTimeout(() => { fila.splice(fila.indexOf(vez), 1); falha(ocupado("A espera pela vez passou do limite. Nada foi alterado: tente de novo em instantes.")); }, esperaMaximaMs);
      fila.push(vez);
    });
  }

  /**
   * @param {"consulta"|"importacao"} tipo só uma importação por vez em todo o processo: a segunda é recusada na hora (não enfileira
   *        um arquivo inteiro na memória à espera da vez).
   * @param {() => boolean} [aindaInteressa] falso quando quem pediu já desistiu: a operação nem começa.
   */
  async function executar(tipo, fn, aindaInteressa = () => true) {
    const importacao = tipo === "importacao";
    if (importacao && importacaoPendente) throw ocupado("Já há uma importação em andamento. Nada deste envio foi lido nem gravado: aguarde ela terminar e envie de novo.");
    if (importacao) importacaoPendente = true;
    try {
      await entrar();
      try {
        if (!aindaInteressa()) throw ocupado("O pedido foi cancelado antes de começar. Nada foi alterado.");
        return await fn();
      } finally { liberar(); }
    } finally { if (importacao) importacaoPendente = false; }
  }

  return Object.freeze({ executar, situacao: () => ({ emUso, naFila: fila.length, importacaoPendente }) });
}

/** Rotas (consultas e ações) que passam pela fila, e como. */
export const CONSULTAS_PESADAS = Object.freeze(["/canal-plataforma", "/deducoes-ifood-por-loja", "/calendario-faturamento", "/faturamento-diario", "/previa-conciliacao-ifood", "/movimentos-conciliacao-ifood", "/centro-importacoes"]);
export const ACOES_PESADAS = Object.freeze({
  "/importacao/receber": "importacao",
  "/importacao/identificar": "importacao", // lê o arquivo inteiro: a mesma vez única da importação (nunca dois pesados juntos)
  "/importacao/confirmar": "importacao",
  "/importacao/ifood-conciliacao/aplicar": "importacao",
  "/importacao/99food/aplicar": "importacao",
  "/importacao/reconhecer-taxas": "consulta",
  "/importacao/ifood-conciliacao/classificar": "consulta",
  "/importacao/ifood-conciliacao/nomear-loja": "consulta",
});
