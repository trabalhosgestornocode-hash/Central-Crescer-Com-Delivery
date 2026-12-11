// PORTAS DA PLATAFORMA para o adaptador do Financeiro v2 (Execução 10). Leem os vínculos REAIS da Crescer no servidor:
//   - pessoa operacional → conta: perfis_operacionais (id, conta_id, ativo)
//   - pessoa operacional → unidades: usuarios_unidades (perfil_id, unidade_id, ativo) + unidades.organizacao_id
//   - quantas pessoas ativas a conta tem (conta compartilhada com PIN ≠ conta pessoal)
// Qualquer erro de leitura LANÇA: o adaptador transforma em "falha fechada" (nada é liberado sem confirmação).
// Vínculo de EMPRESA sem vínculo de UNIDADE não dá acesso ao v2 (o v2 opera por unidade explícita).
import { criarConcessoesDoRepositorio } from "../financeiro-v2/index.js";
import { identidadeDaRequisicao, vinculoDaRequisicao } from "./clienteGateway.js";

const exigir = (r) => {
  if (r?.error) throw new Error("Financeiro v2: falha ao ler vínculos da plataforma.");
  return r?.data;
};

/** @param {{from:Function}} db cliente do servidor (supabase) — só leitura de vínculos */
export function criarVinculosDaPlataforma(db) {
  return Object.freeze({
    async contaDoPerfil({ perfilId }) {
      const p = exigir(await db.from("perfis_operacionais").select("id, conta_id, ativo").eq("id", perfilId).maybeSingle());
      return p && p.ativo === true ? String(p.conta_id).toLowerCase() : null;
    },
    async perfisAtivosDaConta({ contaId }) {
      const r = await db.from("perfis_operacionais").select("id", { count: "exact", head: true }).eq("conta_id", contaId).eq("ativo", true);
      if (r?.error || !Number.isInteger(r?.count)) throw new Error("Financeiro v2: falha ao contar pessoas da conta.");
      return r.count;
    },
    /** Nomes das pessoas (só para exibição; nunca decide acesso). */
    async nomesDosPerfis({ perfilIds }) {
      if (!perfilIds?.length) return new Map();
      const linhas = exigir(await db.from("perfis_operacionais").select("id, nome").in("id", perfilIds.slice(0, 200))) ?? [];
      return new Map(linhas.map((l) => [String(l.id).toLowerCase(), l.nome ?? null]));
    },
    async empresaDaUnidadeDoPerfil({ perfilId, unidadeId }) {
      const linhas = exigir(await db.from("usuarios_unidades").select("unidade_id, ativo, unidades(organizacao_id)").eq("perfil_id", perfilId).eq("unidade_id", unidadeId).eq("ativo", true)) ?? [];
      const l = linhas.find((x) => x?.ativo === true && x?.unidades?.organizacao_id);
      return l ? String(l.unidades.organizacao_id).toLowerCase() : null;
    },
    async unidadesDoPerfil({ perfilId, organizacaoId }) {
      const linhas = exigir(await db.from("usuarios_unidades").select("unidade_id, ativo, unidades(organizacao_id)").eq("perfil_id", perfilId).eq("ativo", true)) ?? [];
      return linhas.filter((l) => l?.ativo === true && String(l?.unidades?.organizacao_id ?? "").toLowerCase() === String(organizacaoId).toLowerCase()).map((l) => String(l.unidade_id).toLowerCase());
    },
  });
}

/**
 * ADMINISTRAÇÃO da plataforma para o atesto do administrador financeiro inicial: só quem é ADMINISTRADOR DA EMPRESA
 * (vínculo ativo em usuarios_organizacoes com papel organization_admin). Superadministrador NÃO conta por ser superadmin.
 */
export function criarAdministracaoDaPlataforma(db) {
  const vinculos = criarVinculosDaPlataforma(db);
  return Object.freeze({
    async autoridadeSobre({ contaId, organizacaoId }) {
      const r = exigir(await db.from("usuarios_organizacoes").select("papel, ativo").eq("usuario_id", contaId).eq("organizacao_id", organizacaoId).eq("ativo", true)) ?? [];
      return r.some((x) => x?.ativo === true && x?.papel === "organization_admin") ? { tipo: "ADMIN_EMPRESA" } : null;
    },
    contaDoPerfil: vinculos.contaDoPerfil,
    /** Administradores da empresa na plataforma (candidatos a administrador financeiro corporativo; a escolha é humana). */
    async administradoresDaEmpresa({ organizacaoId }) {
      const r = exigir(await db.from("usuarios_organizacoes").select("usuario_id, papel, ativo").eq("organizacao_id", organizacaoId).eq("ativo", true).eq("papel", "organization_admin")) ?? [];
      return [...new Set(r.map((x) => String(x.usuario_id).toLowerCase()))];
    },
    /** Unidades da empresa (id e nome) — só leitura, para o painel de ativação. */
    async unidadesDaEmpresa({ organizacaoId }) {
      const r = exigir(await db.from("unidades").select("id, nome").eq("organizacao_id", organizacaoId)) ?? [];
      return r.map((u) => ({ unidadeId: String(u.id).toLowerCase(), nome: u.nome ?? null }));
    },
    /** Pessoas com vínculo ATIVO na unidade (candidatas; a escolha é humana). */
    async pessoasDaUnidade({ unidadeId }) {
      const linhas = exigir(await db.from("usuarios_unidades").select("perfil_id, ativo").eq("unidade_id", unidadeId).eq("ativo", true)) ?? [];
      const ids = [...new Set(linhas.filter((l) => l?.perfil_id).map((l) => String(l.perfil_id).toLowerCase()))].slice(0, 200);
      if (!ids.length) return [];
      const perfis = exigir(await db.from("perfis_operacionais").select("id, nome, conta_id, ativo").in("id", ids)) ?? [];
      return perfis.filter((p) => p.ativo === true).map((p) => ({ perfilId: String(p.id).toLowerCase(), nome: p.nome ?? null, contaId: String(p.conta_id).toLowerCase() }));
    },
  });
}

/**
 * Concessões do v2 lidas COMO a própria pessoa (o banco recusa a sessão sem concessão ativa → "nenhuma concessão").
 *   - Unidade da SESSÃO corrente: sessão comum (a autoridade só emite sessão para a empresa + unidade da sessão).
 *   - OUTRA empresa (contraparte de uma operação entre empresas): SÓ com a autorização vinculada da operação em curso para
 *     EXATAMENTE essa empresa + unidade (`vinculo` na identidade da requisição). A sessão sai por emitirSessaoVinculada: mesma
 *     conta, 2º fator recente, chave da operação, concessão conferida pelo BANCO nas duas unidades, validade ≤ 120 s, auditoria.
 *     Sem esse vínculo, nada é lido e nada é pedido (falha fechada).
 * 07/12 (hotfix): antes, a contraparte era lida com a organização dela e a unidade da SESSÃO — par inexistente que a autoridade
 * recusava (ESCOPO_DIFERENTE_DA_SESSAO), bloqueando toda operação entre empresas em produção.
 */
export function criarConcessoesDaSessao({ repositorio }) {
  const igual = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
  return Object.freeze({
    async listar({ organizacaoId, unidadeId = null, usuarioId }) {
      const daSessao = identidadeDaRequisicao()?.sessao?.tenant;
      if (!daSessao?.unidadeId || !daSessao?.organizacaoId) return [];
      const alvo = { organizacaoId, unidadeId: unidadeId ?? daSessao.unidadeId };
      const ehDaSessao = igual(alvo.organizacaoId, daSessao.organizacaoId) && igual(alvo.unidadeId, daSessao.unidadeId);
      if (!ehDaSessao && !vinculoDaRequisicao(alvo)) throw new Error("Financeiro v2: concessões de outra empresa só pela autorização vinculada da operação.");
      return criarConcessoesDoRepositorio({ repositorio, escopos: [alvo] }).listar({ organizacaoId, usuarioId });
    },
  });
}
