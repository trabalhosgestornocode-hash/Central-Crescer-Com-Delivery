// Perfil de EXIBIÇÃO (Operador de Exibição) — só APRESENTAÇÃO no frontend.
//
// A conta do computador ligado à TV da loja tem um único papel, `display_operator`, com UMA permissão
// (`checklist.visualizar`). Quem AUTORIZA é o backend (middleware `restringirPerfilExibicao`: tudo fora do
// Checklist responde 403, mesmo se alguém abrir outra rota na mão). Isto aqui só evita oferecer o que a API vai
// recusar: sem menu administrativo, sem navegação desnecessária, e a entrada (login, reentrada depois do
// vencimento do contexto, reinício do navegador) cai direto no Checklist.
//
// Funções puras (recebem a sessão), para testar sem DOM.

export const PAPEL_EXIBICAO = "display_operator";

/** Os ÚNICOS itens do menu que o perfil de exibição enxerga/alcança. */
export const ROTAS_DO_PERFIL_EXIBICAO = Object.freeze(["checklist-operacional"]);

/** A sessão é de um Operador de Exibição? */
export const ehPerfilExibicao = (sessao) => sessao?.papel === PAPEL_EXIBICAO;

// Perfil COZINHA (`kitchen` / `kitchen_editor`): conta dedicada de UMA unidade, como a da TV. Enxerga só a página
// "Produção" (fichas sem custo, impressão, escalonamento e etiqueta com QR). Quem autoriza é o backend
// (middlewares/perfilCozinha.js); aqui só se evita oferecer o que a API recusaria.
export const PAPEIS_COZINHA = Object.freeze(["kitchen", "kitchen_editor"]);
export const ROTAS_DO_PERFIL_COZINHA = Object.freeze(["producao"]);
export const ehPerfilCozinha = (sessao) => PAPEIS_COZINHA.includes(sessao?.papel);

/** Conta DEDICADA (exibição ou cozinha): shell mínimo, sem troca de unidade, sem setores, sem Agente. */
export const ehPerfilDedicado = (sessao) => ehPerfilExibicao(sessao) || ehPerfilCozinha(sessao);

const rotasDoPerfil = (sessao) => (ehPerfilExibicao(sessao) ? ROTAS_DO_PERFIL_EXIBICAO : ehPerfilCozinha(sessao) ? ROTAS_DO_PERFIL_COZINHA : null);

/** O item do menu pode aparecer/abrir para este perfil? Para os demais papéis, sempre sim (as regras de módulo seguem em router.js/app.js). */
export const itemPermitidoAoPerfil = (item, sessao) => { const r = rotasDoPerfil(sessao); return !r || r.includes(item?.id); };

/** Rota de entrada do perfil dedicado; `null` para os demais papéis (eles seguem a regra de sempre). */
export const rotaInicialDoPerfil = (sessao) => rotasDoPerfil(sessao)?.[0] ?? null;
