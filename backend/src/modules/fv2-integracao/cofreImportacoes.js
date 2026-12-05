// Centro de Importações 3.0 (05/12/2026) — COFRE DAS IMPORTAÇÕES com cópia DURÁVEL.
// Problema: o cofre temporário (doc 37) guarda o arquivo só na memória do processo por 30 minutos; um reinício (deploy) ou a
// demora em confirmar perdia o arquivo e o operador precisava enviar de novo. Agora, depois que o servidor CONFIRMA o
// recebimento, o arquivo também fica no armazenamento PRIVADO que a plataforma já usa (bucket do Supabase dos relatórios originais de vendas, vendas-relatorios, com
// prefixo próprio fv2-importacoes/), por empresa e unidade, com retenção limitada; o operador pode sair da tela.
//
// Regras:
//   - só bucket PRIVADO (recusa se estiver público); nunca gera link; nenhum caminho de download para o cliente;
//   - endereço = SHA-256 do conteúdo, dentro de fv2-importacoes/<organização>/<unidade>/ — uma unidade nunca lê a pasta da outra;
//   - retenção: o arquivo vale `retencaoMs` (padrão 7 dias) a partir do envio; depois é apagado na limpeza da própria unidade;
//   - a leitura confere o hash; o limite de tamanho é o do cofre temporário (5 MiB por arquivo);
//   - falha no armazenamento durável NÃO impede importar: o arquivo continua no cofre temporário e a resposta diz que não é durável.
import { createHash } from "node:crypto";
import { CODIGO, ErroFinanceiro, falhar } from "../financeiro-v2/dominio/erros.js";
import { ehUuid } from "../financeiro-v2/dominio/validacao.js";

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
export const RETENCAO_PADRAO_MS = 7 * 24 * 3600 * 1000;
const INTERVALO_DE_LIMPEZA_MS = 3600 * 1000;

const pasta = (prefixo, e) => {
  if (!ehUuid(e?.organizacaoId) || !ehUuid(e?.unidadeId)) falhar(CODIGO.CONTEXTO_INVALIDO, "O cofre exige organização e unidade.");
  return `${prefixo}/${e.organizacaoId.toLowerCase()}/${e.unidadeId.toLowerCase()}`;
};
const hashDoId = (arquivoId) => {
  const m = /^cofre:([0-9a-f]{64})$/.exec(String(arquivoId));
  if (!m) falhar(CODIGO.NAO_ENCONTRADO, "Arquivo não encontrado.");
  return m[1];
};

/**
 * Armazenamento durável (só a parte de rede). `supabase.storage` = cliente do servidor da plataforma.
 * @param {{supabase:{storage:object}, bucket:string, prefixo?:string, retencaoMs?:number, agora?:()=>number, registrar?:Function}} p
 */
export function criarArmazenamentoDuravelDeImportacoes({ supabase, bucket, prefixo = "fv2-importacoes", retencaoMs = RETENCAO_PADRAO_MS, agora = () => Date.now(), registrar = () => {} }) {
  let conferido = null;
  const st = () => supabase.storage.from(bucket);
  const exigirPrivado = () => (conferido ??= (async () => {
    const { data, error } = await supabase.storage.getBucket(bucket);
    if (error || !data || data.public !== false) { conferido = null; falhar(CODIGO.COFRE_INDISPONIVEL, "O armazenamento das importações não está disponível como privado."); }
  })());
  const ultimaLimpeza = new Map();
  const vencido = (obj) => { const t = Date.parse(obj?.created_at ?? ""); return !Number.isFinite(t) || agora() - t > retencaoMs; };

  async function objeto(e, hash) {
    const { data, error } = await st().list(pasta(prefixo, e), { search: hash, limit: 2 });
    if (error) falhar(CODIGO.COFRE_INDISPONIVEL, "O armazenamento das importações não respondeu.");
    return (data ?? []).find((x) => x.name === hash) ?? null;
  }
  async function limpar(e) {
    const p = pasta(prefixo, e);
    if (agora() - (ultimaLimpeza.get(p) ?? 0) < INTERVALO_DE_LIMPEZA_MS) return 0;
    ultimaLimpeza.set(p, agora());
    const { data, error } = await st().list(p, { limit: 1000, sortBy: { column: "created_at", order: "asc" } });
    if (error) return 0;
    const velhos = (data ?? []).filter(vencido).map((x) => `${p}/${x.name}`);
    if (velhos.length) await st().remove(velhos);
    if (velhos.length) registrar({ tipo: "fv2.importacoes_cofre_limpeza", removidos: velhos.length });
    return velhos.length;
  }
  return Object.freeze({
    retencaoMs,
    async guardar(e, { conteudo, tipoMime }) {
      await exigirPrivado();
      const hash = sha256(conteudo);
      const existente = await objeto(e, hash);
      // Mesmo arquivo de novo: a retenção recomeça (substitui o objeto vencido; o vigente fica como está).
      if (existente && !vencido(existente)) return { hashSha256: hash, novo: false };
      const { error } = await st().upload(`${pasta(prefixo, e)}/${hash}`, conteudo, { contentType: tipoMime, upsert: Boolean(existente) });
      if (error) falhar(CODIGO.COFRE_INDISPONIVEL, "Não foi possível guardar o arquivo da importação.");
      limpar(e).catch(() => {});
      return { hashSha256: hash, novo: true };
    },
    async ler(e, arquivoId) {
      await exigirPrivado();
      const hash = hashDoId(arquivoId);
      const obj = await objeto(e, hash);
      if (!obj || vencido(obj)) return null;
      const { data, error } = await st().download(`${pasta(prefixo, e)}/${hash}`);
      if (error || !data) return null;
      const conteudo = new Uint8Array(await data.arrayBuffer());
      if (sha256(conteudo) !== hash) falhar(CODIGO.DOCUMENTO_INVALIDO, "O arquivo guardado não confere com o hash registrado.");
      return { conteudo, hashSha256: hash, tamanhoBytes: conteudo.byteLength, tipoMime: data.type || "application/octet-stream" };
    },
    async existe(e, arquivoId) { await exigirPrivado(); const obj = await objeto(e, hashDoId(arquivoId)); return Boolean(obj && !vencido(obj)); },
    limpar,
  });
}

/**
 * Cofre das importações = cofre temporário (memória, caminho rápido) + cópia durável. Mesma porta de contratos/cofre.js.
 * Sem durável, é exatamente o cofre temporário.
 */
export function criarCofreDeImportacoes({ temporario, duravel = null, registrar = () => {} }) {
  if (!duravel) return temporario;
  const retencaoDias = Math.round(duravel.retencaoMs / 86400000);
  return Object.freeze({
    semGuarda: false,
    duravel: true,
    async guardar(escopo, entrada) {
      const r = await temporario.guardar(escopo, entrada);
      try {
        await duravel.guardar(escopo, entrada);
        return { ...r, semGuarda: false, duravel: true, retencaoDias };
      } catch (e) {
        registrar({ tipo: "fv2.importacoes_cofre_duravel_falhou", codigo: e?.codigo ?? "ERRO" });
        return { ...r, duravel: false };
      }
    },
    async ler(escopo, arquivoId) {
      try { return await temporario.ler(escopo, arquivoId); } catch (e) {
        if (!(e instanceof ErroFinanceiro) || e.codigo !== CODIGO.NAO_ENCONTRADO) throw e;
        const x = await duravel.ler(escopo, arquivoId).catch((err) => { if (err?.codigo === CODIGO.DOCUMENTO_INVALIDO) throw err; return null; });
        if (!x) falhar(CODIGO.NAO_ENCONTRADO, `O arquivo não está mais guardado (vale ${retencaoDias} dias a partir do envio): envie o mesmo arquivo de novo (cai na mesma importação).`);
        return x;
      }
    },
    async existe(escopo, arquivoId) { return (await temporario.existe(escopo, arquivoId)) || (await duravel.existe(escopo, arquivoId).catch(() => false)); },
    async inventario() { return []; },
    async limparTemporarios() { return temporario.limparTemporarios(); },
  });
}
