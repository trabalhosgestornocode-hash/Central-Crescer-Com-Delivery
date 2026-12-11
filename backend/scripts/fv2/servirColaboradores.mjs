// PRÉVIA NAVEGÁVEL do Colaboradores 2.0 — só local (127.0.0.1), dados 100% FICTÍCIOS (cenarioColaboradores.mjs) e AvanteOne simulado.
//   node scripts/fv2/servirColaboradores.mjs <pastaFrontend> [porta]
// Nada aqui toca produção: o núcleo roda em memória; o ponto fictício responde dentro deste processo e qualquer destino externo é recusado.
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ligarAvanteOneSimulado } from "./avanteoneSimulado.mjs";
import { iniciarPlataformaSimulada } from "./plataformaSimulada.mjs";
process.env.FV2_COLABORADORES = "1";
process.env.FV2_COLABORADORES_PROVISAO = "1";
ligarAvanteOneSimulado();
const [pasta, porta = "5181"] = process.argv.slice(2);
const preparar = (await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "cenarioColaboradores.mjs")))).default;
const srv = await iniciarPlataformaSimulada({ pasta, porta: Number(porta), preparar, injetarSessao: true });
console.log(`PRÉVIA PRONTA: ${srv.url}/financeiro-v2/?modo=plataforma#/colaboradores`);
