// Preferências de INTERFACE da Central de Conciliação (modo de trabalho e fila recolhida), por navegador.
// Não guarda nada financeiro, credencial nem filtro de dados: só "inteligente | guiado | extrato" e "fila aberta/fechada".
const CHAVES = new Set(["modo", "fila"]);
export function guardarPreferencia(chave, valor, armazem = globalThis.localStorage) {
  if (!CHAVES.has(chave)) return;
  try { armazem?.setItem(`fv2.cb.${chave}`, String(valor)); } catch { /* sem armazenamento: vale só nesta aba */ }
}
export function lerPreferencia(chave, armazem = globalThis.localStorage) {
  if (!CHAVES.has(chave)) return null;
  try { return armazem?.getItem(`fv2.cb.${chave}`) ?? null; } catch { return null; }
}
