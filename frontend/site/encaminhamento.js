/* Encaminhamento da landing ("/") para o sistema ("/entrar").
 *
 * Roda no <head>, SÍNCRONO e antes da pintura (script clássico em arquivo próprio: a CSP não aceita script inline).
 * Não valida sessão nenhuma: só decide se vale a pena mandar a pessoa direto ao sistema. Quem valida é o próprio
 * sistema em /entrar (restaurarSessao → /api/v1/me). Se a sessão estiver expirada, revogada ou inválida, o sistema mostra
 * o login e o supabase-js/logout apaga a sessão guardada: a próxima visita a "/" já mostra a landing.
 * Sem laço possível: /entrar NUNCA redireciona de volta para "/".
 *
 * Regras, nesta ordem:
 *   1. ?site na URL            → fica na landing (mesmo logado).
 *   2. ?ficha / ?setor / ?checklist ou fragmento "#/…" → vai ao sistema SEMPRE, com a query e o fragmento intactos
 *      (QR impresso das fichas técnicas, atalhos do Financeiro v2, demonstração do Checklist, favoritos do Painel
 *      Administrativo "#/painel-adm/…"). As âncoras da landing nunca começam com "#/".
 *   3. sessão do Supabase com formato válido no localStorage → vai ao sistema (usuários e a TV do Checklist).
 *   4. nada disso → fica na landing.
 */
(function (raiz) {
  "use strict";
  var PARAMS_DO_SISTEMA = ["ficha", "setor", "checklist"];
  var CHAVE_SESSAO = /^sb-[a-z0-9]+-auth-token$/;

  function lerParams(search) {
    var saida = {};
    String(search || "").replace(/^\?/, "").split("&").forEach(function (par) {
      if (!par) return;
      var nome = decodeURIComponent(par.split("=")[0].replace(/\+/g, " "));
      saida[nome] = true;
    });
    return saida;
  }

  /** Há uma sessão do Supabase com formato plausível? (não prova validade: isso é do servidor) */
  function sessaoPlausivel(storage) {
    if (!storage || typeof storage.length !== "number") return false;
    for (var i = 0; i < storage.length; i++) {
      var chave = storage.key(i);
      if (!CHAVE_SESSAO.test(String(chave))) continue;
      try {
        var s = JSON.parse(storage.getItem(chave));
        if (s && s.currentSession) s = s.currentSession;   // formato antigo do supabase-js
        if (s && typeof s.access_token === "string" && s.access_token.split(".").length === 3
          && typeof s.refresh_token === "string" && s.refresh_token.length > 0
          && s.user && typeof s.user.id === "string") return true;
      } catch (e) { /* valor corrompido: não é sessão */ }
    }
    return false;
  }

  /** Destino do encaminhamento ("/entrar…") ou null para ficar na landing. */
  function destino(loc, storage) {
    if (!loc || (loc.pathname && loc.pathname !== "/")) return null;
    var params = lerParams(loc.search);
    if (params.site) return null;
    var resto = String(loc.search || "") + String(loc.hash || "");
    if (/^#\//.test(String(loc.hash || ""))) return "/entrar" + resto;   // rotas internas do sistema (#/painel-adm/…)
    for (var i = 0; i < PARAMS_DO_SISTEMA.length; i++) if (params[PARAMS_DO_SISTEMA[i]]) return "/entrar" + resto;
    return sessaoPlausivel(storage) ? "/entrar" + resto : null;
  }

  raiz.CrescerEncaminhamento = { destino: destino, sessaoPlausivel: sessaoPlausivel };

  try {
    var alvo = destino(raiz.location, raiz.localStorage);
    if (alvo) {
      raiz.document.documentElement.setAttribute("data-encaminhando", "");
      raiz.location.replace(alvo);
    }
  } catch (e) { /* sem storage (modo privado restrito): fica na landing */ }
})(this);
