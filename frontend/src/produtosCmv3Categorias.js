// Categoria comercial para LEITURA (filtros, gráficos e listas). Regra determinística pelo nome; não grava nada.
// Vale a primeira regra que casar. Sem evidência no nome, fica a categoria da ficha de origem ou "Outros".
const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

const REGRAS = [
  ["Embalagens para viagem", /^EMBALAGEM\b/],
  ["Casquinhas e potinhos", /^(CASQUINHA|POTINHO|CONE)\b/],
  ["Sobremesas", /^(SOBREMESA|PETIT)\b/],
  ["Combos", /\bCOMBOS?\b|^PROMOCAO\b|^LANCHINHO\b|\+/],
  ["Combinados", /^COMBINADO\b/],
  ["Uramakis", /^URAMAKI\b/],
  ["Hot rolls", /^HOT (SKIN|FILADELFIA|HOSSOMAKI|BANANA)\b|^BIG HOT\b/],
  ["Hossomakis", /\bHOSSOMAKI\b/],
  ["Gunkans", /^GUNKAN\b/],
  ["Niguiris", /\bNIGUIRI\b/],
  ["Temakis", /\bTEMAKI\b/],
  ["Sashimis", /^(SASHIMI|USUZUCURI)\b/],
  ["Yakissobas e pokes", /\b(YAKISSOBA|YAKI|POKE)\b/],
  ["Porções", /\bPORCAO\b|^(GUIOZA|ANEIS|BATATA|ROLINHO|ESPETINHO|QUEIJO COALHO|NIKUMAN)\b/],
  ["Pratos quentes", /\b(GRELHAD[OA]|NO BAFO|EMPANAD[OA])\b|^SHIMEJI\b/],
  ["Chás", /^CHA\b|\bCHAI\b/],
  ["Cafés e bebidas quentes", /^(?!.*\bACAI\b).*\b(CAFE|CAFFE|CAPPUCCIN\w*|ESPRESSO|EXPRESSO|MOCHA|LATTE|MACHIATO|DOPPIO|COFFEE|COADO|FRAPPUCCINO|CHOCOLATE QUENTE)\b(?!.*\b(BROWNIE|BOLO|TORTA|ENTREMET)\b)/],
  ["Sucos, shakes e geladas", /^(SUCO|MILK ?SHAKE|SHAKE|SODA|AGUA|COCA|FANTA|H2OH|HEINEKEN|CERVEJA)\b/],
  ["Toasts", /^TOA?S\b|^TOAST\b/],
  ["Tapiocas, crepiocas e cuscuz", /^(TAPIOCA|CREPIOCA|CUSCUZ)\b/],
  ["Sanduíches e wraps", /^(SANDUICHE|WRAP|FOCCACIA)\b|^PAO NA CHAPA\b/],
  ["Bolos e tortas", /^(BOLO|TORTA|CHEESE ?CAKE|MINI CAKE|ENTREMET|TARTELETE|PAVLOVA|TERRINE|PANETONE|CHOCOTONE|CUCA|NEW YORK)\b/],
  ["Doces e confeitaria", /^(BOMBOM|BRIGADEIRO|COOKIE|BROWNIE|BLONDIE|BOLACH\w*|BISCOITO|TRUFA|PALHA|MACARRON|PUDIM|ROSQUINHA|ALFAJOR|BEIJINHO|DOIS AMORES|MORANGO DO AMOR|GA\w*U DE VOYAGE)\b/],
  ["Salgados", /^(EMPADAO|MINI EMPADAO|QUICHE|MINI QUICHE|PAO|COXINHA|KIBE|ESFIRRA|FOLHEADO|CROISSANT|PASTEL)\b/],
];
const DA_FICHA = [[/BEBIDA|CAFE/, "Sucos, shakes e geladas"], [/DOCE/, "Doces e confeitaria"], [/SALGADO|SANDUICHE/, "Salgados"]];
const PESO = ["g", "kg", "ml", "l"];

/** Todas as categorias que a regra pode sugerir, para a escolha manual. */
export const SUGESTOES = () => [...new Set([...REGRAS.map(([r]) => r), "Potes 160 ml", "Potes 500 ml", "Sabores de gelato"])].sort((a, b) => a.localeCompare(b, "pt-BR"));

export function categoriaComercial(i) {
  const n = semAcento(i.nome);
  const pote = i.tipo === "bebida" || i.revenda || /^(AGUA|COCA|FANTA|SUCO|H2OH)\b/.test(n) ? null : /\b(160|500) ?ML\b|POTE 160|\b160 DELIVERY\b/.exec(n);
  if (pote) return /500/.test(pote[0]) ? "Potes 500 ml" : "Potes 160 ml";
  const regra = REGRAS.find(([, re]) => re.test(n));
  if (regra) return regra[0];
  if (i.tipo === "bebida") return "Sucos, shakes e geladas";
  const origem = semAcento(i.categoria_ficha);
  if (origem === "GELATO" || origem === "GELATO ARTESANAL" || (/GELATO/.test(origem) && PESO.includes(i.unidade_rendimento))) return "Sabores de gelato";
  return DA_FICHA.find(([re]) => re.test(origem))?.[1] ?? "Outros";
}
