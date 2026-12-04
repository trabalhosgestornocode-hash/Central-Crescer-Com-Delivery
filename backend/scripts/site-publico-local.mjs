// Serve a landing como a PRODUÇÃO a entregaria (modo público), sem subir o backend inteiro: só o router da camada
// pública + o frontend estático. Nenhuma variável de ambiente, nenhum banco, nenhuma rota de dados.
// Uso (de backend/):  node scripts/site-publico-local.mjs [porta]   → http://localhost:4312/
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { criarSitePublico } from "../src/modules/site-publico/sitePublico.js";

const FRONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../frontend");
const app = express();
app.use(criarSitePublico({ frontendDir: FRONT, env: { NODE_ENV: "production", SITE_PUBLICO_ATIVO: "1" } }));
app.post("/api/publico/site/eventos", (_req, res) => res.status(204).end());   // métricas: no app real o endpoint grava; aqui só responde
app.use(express.static(FRONT));
const porta = Number(process.argv[2] || 4312);
app.listen(porta, "127.0.0.1", () => console.log(`landing em modo público: http://localhost:${porta}/`));
