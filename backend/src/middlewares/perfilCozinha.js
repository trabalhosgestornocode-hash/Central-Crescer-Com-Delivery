// Perfil COZINHA (`kitchen` / `kitchen_editor`): bloqueio "nega tudo, exceto a lista". Mesmo desenho do perfil de
// exibição (perfilExibicao.js).
//
// A conta da cozinha só pode consultar, imprimir e escalonar fichas de PRODUÇÃO (sem custo, preço ou margem). Cada
// rota já exige a sua permissão e este papel não tem `cmv.ver`. Mesmo assim, este middleware é uma segunda trava
// independente: com um papel de cozinha, só as rotas da lista abaixo respondem e QUALQUER outra recebe 403 antes de
// chegar ao módulo. Isso vale para dashboard, insumos, financeiro, vendas, agente e para uma rota futura que alguém
// esqueça de proteger.
//
// As rotas de escrita da lista (salvar ficha operacional e enviar foto) continuam exigindo, no próprio router,
// `produtos.editar` ou `ficha_operacional.editar`. Esta última só o papel `kitchen_editor` tem (concessão explícita).
// A conferência é por MÉTODO + CAMINHO, com o id do produto obrigatoriamente no formato UUID. Sem prefixo nem curinga.
import { ApiError } from "../shared/ApiError.js";
import { ehPapelCozinha } from "../shared/permissoes.js";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Rotas do tenant (relativas ao router do tenant, sem `/api/v1`) que o perfil de cozinha pode chamar. */
export const ROTAS_PERFIL_COZINHA = Object.freeze([
  Object.freeze({ metodo: "GET", padrao: new RegExp("^/produtos/cmv/producao$") }),                   // lista de fichas (sem custo)
  Object.freeze({ metodo: "GET", padrao: new RegExp(`^/produtos/cmv/fichas/${UUID}/producao$`) }),     // visão de produção
  Object.freeze({ metodo: "POST", padrao: new RegExp(`^/produtos/cmv/fichas/${UUID}/escalar$`) }),     // escalonamento (simulação)
  Object.freeze({ metodo: "GET", padrao: new RegExp(`^/produtos/cmv/fichas/${UUID}/operacional$`) }),  // leitura p/ edição (sem custo)
  Object.freeze({ metodo: "PUT", padrao: new RegExp(`^/produtos/cmv/fichas/${UUID}/operacional$`) }),  // só com ficha_operacional.editar
  Object.freeze({ metodo: "POST", padrao: new RegExp(`^/produtos/cmv/fichas/${UUID}/fotos$`) }),       // só com ficha_operacional.editar
]);

/** Caminho comparável: sem barra final e em minúsculas (o Express casa rotas sem diferenciar caixa nem barra final). */
const normalizar = (caminho) => String(caminho ?? "").toLowerCase().replace(/\/+$/, "") || "/";

/** A rota é permitida ao perfil de cozinha? Função pura. */
export function rotaPermitidaAoPerfilCozinha(metodo, caminho) {
  const m = String(metodo ?? "").toUpperCase();
  const c = normalizar(caminho);
  if (c.includes("..") || c.includes("//")) return false;
  const metodoEfetivo = m === "HEAD" ? "GET" : m; // HEAD cai no handler do GET no Express
  return ROTAS_PERFIL_COZINHA.some((r) => r.metodo === metodoEfetivo && r.padrao.test(c));
}

/** Middleware (depois de `requireContexto`). Os demais papéis passam intactos. */
export function restringirPerfilCozinha(req, _res, next) {
  if (!ehPapelCozinha(req.acesso?.papel)) return next();
  if (rotaPermitidaAoPerfilCozinha(req.method, req.path)) return next();
  return next(ApiError.forbidden("Permissão insuficiente para esta ação."));
}
