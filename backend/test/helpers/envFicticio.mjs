// Ambiente FICTÍCIO para testes que importam src/config/env.js (ex.: mova-core vinculo-producao, agente-crescer-homologacao).
// Uso: node --import ./test/helpers/envFicticio.mjs --test <arquivos>
// Só preenche o que estiver AUSENTE, com valores que não apontam para nenhum serviço real (porta 9 = discard, chaves inválidas).
// Nunca lê nem copia o .env de produção.
const FICTICIO = {
  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_SERVICE_ROLE_KEY: "chave-ficticia-de-teste-service-role",
  SUPABASE_ANON_KEY: "chave-ficticia-de-teste-anon",
};
for (const [k, v] of Object.entries(FICTICIO)) if (!process.env[k]) process.env[k] = v;
if (process.env.DATABASE_URL && !/127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL)) throw new Error("envFicticio: DATABASE_URL não local — recusado para não tocar banco real.");
