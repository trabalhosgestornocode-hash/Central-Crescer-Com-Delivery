// KIT — migração 0039 (despesas compartilhadas entre empresas) em PRODUÇÃO. GERA os arquivos para revisar; NÃO executa nada.
//   node scripts/fv2/kitDespesasCompartilhadas0039.mjs → database/financeiro-v2/producao/despesas-compartilhadas-0039/
// Ordem (só com autorização): 00 prévia → 01 backup verificado → 02 ../atualizar.sql (base 0038; aplica SÓ a 0039) → 03 conferência →
// deploy com FV2_DESPESAS_COMPARTILHADAS=0 → concessão das 2 ações PELA TELA (Configurações → Permissões, com 2º fator; nenhum SQL de
// concessão) → FV2_DESPESAS_COMPARTILHADAS=1 → 03 de novo. Reversão: 05 (recusa se houver dado gravado; nunca apaga).
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { atualizar } from "./pacoteProducao.mjs";
import { ACOES_0039, reversaoDa0039 } from "./reversao0039.mjs";
import { textoAplicado } from "./ambiente.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "../../..");
export const SAIDA = path.join(RAIZ, "database/financeiro-v2/producao/despesas-compartilhadas-0039");
const MIGRACAO = "0039_despesas_compartilhadas.sql";
const TABELAS = ["fv2_relacao_compartilhada", "fv2_cobranca_compartilhada"];
const FUNCOES = ["fv2_relacao_compartilhada_fato", "fv2_cobranca_compartilhada_fato", "fv2_despesa_compartilhada_da_chave"];
const sha = (t) => createHash("sha256").update(t).digest("hex");
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

export function hashDa0039() {
  const arquivo = sha(fs.readFileSync(path.join(RAIZ, "database/financeiro-v2/migracoes", MIGRACAO)));
  const m = new RegExp(`values \\('${MIGRACAO.replace(/\./g, "\\.")}', '([0-9a-f]{64})'`).exec(atualizar("0038"));
  if (!m) throw new Error("o atualizar.sql (base 0038) não aplica a 0039");
  if (m[1] !== arquivo) throw new Error("hash da 0039 no atualizar.sql difere do arquivo da migração");
  return arquivo;
}

/** Hash do texto EFETIVAMENTE aplicado (o aplicador adapta o search_path ao schema dedicado), como fica em fv2_migracao.sha256_aplicado. */
export const hashAplicadoDa0039 = () => sha(textoAplicado(fs.readFileSync(path.join(RAIZ, "database/financeiro-v2/migracoes", MIGRACAO), "utf8")));

export function gerarKit({ data = "20261206", hash = hashDa0039(), hashAplicado = hashAplicadoDa0039() } = {}) {
  const B = `backup_0039_${data}`;
  const algumaAcao = `acoes ?| array[${ACOES_0039.map(lit).join(", ")}]`;
  const previa = `-- 00 — PRÉVIA em produção (SOMENTE LEITURA). Esperado: 38 migrações com a 0038 (o 02 confere nome+hash de todas e RECUSA se não bater);
-- a 0039 ausente; as tabelas e funções da 0039 ausentes; nenhuma concessão com as ações novas.
select (select count(*) from financeiro_v2.fv2_migracao) migracoes,
       (select count(*) from financeiro_v2.fv2_migracao where nome like '0038\\_%') tem_0038,
       (select count(*) from financeiro_v2.fv2_migracao where nome = '${MIGRACAO}') tem_0039,
       (select count(*) from pg_class where relnamespace = 'financeiro_v2'::regnamespace and relname in (${TABELAS.map(lit).join(", ")})) tabelas_novas,
       (select count(*) from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and proname in (${FUNCOES.map(lit).join(", ")})) funcoes_novas,
       (select count(*) from financeiro_v2.fv2_concessao where ${algumaAcao}) concessoes_com_as_acoes,
       (select count(*) from financeiro_v2.fv2_autorizacao_vinculada) autorizacoes_vinculadas;
`;
  const backup = `-- 01 — BACKUP VERIFICADO antes da 0039 (só cópia; nada é alterado). Rodar como o dono do banco. RECUSA se a cópia não bater.
-- Copia o que a 0039 altera: concessões, migrações, a trilha de autorizações vinculadas e as definições (funções, restrições, política).
begin;
create schema ${B};
create table ${B}.concessao_fv2 as select * from financeiro_v2.fv2_concessao;
create table ${B}.migracao_fv2 as select * from financeiro_v2.fv2_migracao;
create table ${B}.autorizacao_vinculada_fv2 as select * from financeiro_v2.fv2_autorizacao_vinculada;
create table ${B}.objetos as
  select 'funcao' tipo, p.proname nome, pg_get_functiondef(p.oid) definicao from pg_proc p
   where p.pronamespace = 'financeiro_v2'::regnamespace and p.proname in ('fv2_abrir_sessao_vinculada', 'fv2_tabela_do_tipo')
  union all select 'restricao', c.conname, pg_get_constraintdef(c.oid) from pg_constraint c
   where c.connamespace = 'financeiro_v2'::regnamespace and c.conname in ('fv2_concessao_acoes_lista', 'fv2_autorizacao_vinculada_finalidade_check')
  union all select 'politica', p.polname, jsonb_build_object('tabela', c.relname, 'check', pg_get_expr(p.polwithcheck, p.polrelid))::text
    from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'financeiro_v2'::regnamespace and c.relname = 'fv2_historico' and p.polname = 'fv2_historico_incluir';
do $$ begin
  if (select md5(coalesce(string_agg(to_jsonb(c)::text, '|' order by c.id), '')) from financeiro_v2.fv2_concessao c)
     <> (select md5(coalesce(string_agg(to_jsonb(c)::text, '|' order by c.id), '')) from ${B}.concessao_fv2 c) then raise exception '0039 backup: cópia das concessões não confere'; end if;
  if (select md5(coalesce(string_agg(nome || ':' || sha256, '|' order by nome), '')) from financeiro_v2.fv2_migracao)
     <> (select md5(coalesce(string_agg(nome || ':' || sha256, '|' order by nome), '')) from ${B}.migracao_fv2) then raise exception '0039 backup: cópia das migrações não confere'; end if;
  if (select count(*) from financeiro_v2.fv2_autorizacao_vinculada) <> (select count(*) from ${B}.autorizacao_vinculada_fv2) then raise exception '0039 backup: cópia da trilha vinculada não confere'; end if;
  if (select count(*) from ${B}.objetos) <> 5 then raise exception '0039 backup: funções, restrições e política não copiadas (esperado 5)'; end if;
end $$;
revoke all on schema ${B} from public;
select (select count(*) from ${B}.concessao_fv2) concessoes, (select count(*) from ${B}.migracao_fv2) migracoes,
       (select count(*) from ${B}.autorizacao_vinculada_fv2) autorizacoes_vinculadas, (select count(*) from ${B}.objetos) objetos;
commit;
`;
  const conferencia = `-- 03 — CONFERÊNCIA (somente leitura). Depois do 02: 39 migrações; a 0039 com o hash do Git; as 2 tabelas com RLS ligado e FORÇADO;
-- as ações novas no catálogo; a finalidade DESPESA_COMPARTILHADA aceita. Antes da concessão pela tela: nenhuma concessão com as ações.
select (select count(*) from financeiro_v2.fv2_migracao) migracoes,
       (select bool_and(sha256 = '${hash}' and sha256_aplicado = '${hashAplicado}') from financeiro_v2.fv2_migracao where nome = '${MIGRACAO}') hash_confere,
       (select count(*) from pg_class where relnamespace = 'financeiro_v2'::regnamespace and relname in (${TABELAS.map(lit).join(", ")}) and relrowsecurity and relforcerowsecurity) tabelas_com_rls,
       (select ${ACOES_0039.map((a) => `pg_get_constraintdef(oid) like '%${a.split(".")[1]}%'`).join(" and ")} from pg_constraint where conname = 'fv2_concessao_acoes_lista') acoes_no_catalogo,
       (select pg_get_constraintdef(oid) like '%DESPESA_COMPARTILHADA%' from pg_constraint where conname = 'fv2_autorizacao_vinculada_finalidade_check') finalidade_aceita,
       (select count(*) from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and proname in (${FUNCOES.map(lit).join(", ")})) funcoes_novas,
       (select count(*) from financeiro_v2.fv2_concessao where ${algumaAcao}) concessoes_com_as_acoes,
       (select count(*) from financeiro_v2.fv2_relacao_compartilhada) regras, (select count(*) from financeiro_v2.fv2_cobranca_compartilhada) cobrancas;
`;
  const reversao = `-- 05 — REVERSÃO da 0039 (só se necessário; revisar antes). Antes: FV2_DESPESAS_COMPARTILHADAS=0 e concessões revogadas pela tela.
-- RECUSA (nada é feito) se houver regra/cobrança gravada, concessão com as ações ou autorização vinculada de despesa compartilhada.
begin;
${reversaoDa0039()}commit;
`;
  const leiame = `KIT DA MIGRAÇÃO 0039 — DESPESAS COMPARTILHADAS ENTRE EMPRESAS (gerado; não editar à mão)
Hash da 0039: ${hash} (aplicado: ${hashAplicado})
Base instalada esperada: 0038 (o 02 = ../atualizar.sql confere nome+hash de cada migração instalada e RECUSA se não bater).

Ordem (cada passo só com autorização do proprietário):
  00-previa.sql        somente leitura (38 migrações; 0039 ausente)
  01-backup.sql        backup verificado (schema ${B})
  02 ../atualizar.sql  aplica SÓ a 0039, numa transação
  03-conferencia.sql   somente leitura
  deploy do código com FV2_DESPESAS_COMPARTILHADAS=0 (a tela avisa "ainda não ativa"; nada consulta as tabelas novas)
  concessão PELA TELA (Configurações → Permissões, com 2º fator) à pessoa que vai operar, nas DUAS unidades
    (Subway Saci e Açaí no Grau Saci): ${ACOES_0039.join(", ")}.
    Para substituir pagamento manual duplicado também são exigidas as ações já existentes vincular_pagamento e cancelar.
    Nenhum SQL de concessão neste kit; nenhuma identidade técnica recebe as ações.
  FV2_DESPESAS_COMPARTILHADAS=1 no serviço da API (Render) e reinício
  03-conferencia.sql de novo
Reversão: FV2_DESPESAS_COMPARTILHADAS=0 → revogar as ações pela tela → 05-reversao.sql (recusa se houver dado gravado).
`;
  return { "00-previa.sql": previa, "01-backup.sql": backup, "03-conferencia.sql": conferencia, "05-reversao.sql": reversao, "LEIA-ME.txt": leiame };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(SAIDA, { recursive: true });
  for (const [n, c] of Object.entries(gerarKit())) fs.writeFileSync(path.join(SAIDA, n), c);
  console.log(`Kit da 0039 gerado em ${SAIDA}`);
}
