// QR Code INTERNO da ficha de produção (Produtos / CMV 2.1).
//
// O QR leva SOMENTE o endereço da própria plataforma com o id da ficha: `https://<app>/?ficha=<uuid>`. Não leva
// credencial, token, assinatura nem link público. Quem lê o QR cai na tela de login (se não estiver autenticado) e,
// depois de entrar, a ficha abre na página "Produção". O backend continua decidindo tudo: sem sessão, sem módulo, sem
// vínculo com a organização da ficha ou com um papel que não alcança a rota, a API recusa e nada é exibido.
//
// Funções puras (location/history/storage injetáveis) para testar sem navegador.
import qrcode from "./vendor/qrcode-generator.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAVE = "crescer:ficha-pedida";
/** O pedido de ficha vale por 30 min (tempo de um login com MFA/PIN com folga). */
export const VALIDADE_PEDIDO_MS = 30 * 60 * 1000;

export const ehIdFicha = (v) => typeof v === "string" && UUID.test(v);

/** Endereço gravado no QR. Recusa id fora do formato (nunca monta URL com texto arbitrário). */
export function urlDaFicha(produtoId, origem = globalThis.location?.origin) {
  if (!ehIdFicha(produtoId)) throw new Error("Ficha inválida.");
  const base = String(origem ?? "").replace(/\/+$/, "");
  if (!/^https?:\/\/[^/?#]+$/.test(base)) throw new Error("Endereço da plataforma inválido.");
  return `${base}/?ficha=${produtoId.toLowerCase()}`;
}

/**
 * Lê `?ficha=` da URL UMA vez (no carregamento da página), guarda na sessão do navegador e limpa a URL. Assim o pedido
 * sobrevive ao login e ao F5, sem ficar visível nem no histórico.
 */
export function capturarFichaPedida(location = globalThis.location, history = globalThis.history, storage = globalThis.sessionStorage, agora = Date.now()) {
  try {
    const url = new URL(location.href);
    const v = url.searchParams.get("ficha");
    if (v === null) return null;
    url.searchParams.delete("ficha");
    history?.replaceState?.(history.state, "", `${url.pathname}${url.search}${url.hash}`);
    if (!ehIdFicha(v)) return null;
    storage?.setItem?.(CHAVE, JSON.stringify({ id: v.toLowerCase(), em: agora }));
    return v.toLowerCase();
  } catch { return null; }
}

/** Ficha pedida pelo QR ainda válida (ou null). Não consome. */
export function fichaPedida(storage = globalThis.sessionStorage, agora = Date.now()) {
  try {
    const x = JSON.parse(storage?.getItem?.(CHAVE) ?? "null");
    if (!x || !ehIdFicha(x.id) || !(agora - Number(x.em) >= 0 && agora - Number(x.em) < VALIDADE_PEDIDO_MS)) return null;
    return x.id;
  } catch { return null; }
}

/** Consome o pedido (lê e apaga). */
export function consumirFichaPedida(storage = globalThis.sessionStorage, agora = Date.now()) {
  const id = fichaPedida(storage, agora);
  try { storage?.removeItem?.(CHAVE); } catch { /* sem storage */ }
  return id;
}

/** SVG do QR (texto já validado por urlDaFicha). Correção de erro M: aguenta etiqueta um pouco gasta. */
export function svgQr(texto, { celula = 4, margem = 2 } = {}) {
  const qr = qrcode(0, "M");
  qr.addData(String(texto));
  qr.make();
  const n = qr.getModuleCount();
  const lado = (n + margem * 2) * celula;
  let caminho = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (qr.isDark(y, x)) caminho += `M${(x + margem) * celula} ${(y + margem) * celula}h${celula}v${celula}h-${celula}z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" width="${lado}" height="${lado}" role="img" aria-label="QR Code da ficha" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${caminho}" fill="#000"/></svg>`;
}
