// Modo da camada pública (fail-closed): "previa" só com NODE_ENV=development|test ou SITE_PREVIA=1; senão "publico".
import { ambienteDeDesenvolvimento } from "../../shared/urlPublica.js";

export const modoDoSite = (env = process.env) =>
  ambienteDeDesenvolvimento(env) || String(env.SITE_PREVIA ?? "").trim() === "1" ? "previa" : "publico";
