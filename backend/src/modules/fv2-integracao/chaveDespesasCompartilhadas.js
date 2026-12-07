// 06/12 — chave de ativação da leitura das tabelas da migração 0039 (despesas compartilhadas) fora das telas próprias:
// bloco da Central de Conciliação e reserva da saída integral na baixa. DESLIGADA por padrão: só ligar DEPOIS de aplicar a 0039.
export const despesasCompartilhadasLigadas = () => process.env.FV2_DESPESAS_COMPARTILHADAS === "1";
