// REVERSÃO da 0039 (despesas compartilhadas entre empresas) — para ensaios em PostgreSQL ISOLADO e para o kit de produção
// (05-reversao.sql; só com autorização). Devolve EXATAMENTE o que a 0038 deixou: catálogo de ações e fv2_tabela_do_tipo do texto da
// 0038; fv2_abrir_sessao_vinculada e a restrição de finalidade do texto da 0034; a política de inclusão do histórico sem os dois
// termos acrescentados. RECUSA (nada é feito) se houver regra/cobrança compartilhada gravada, concessão com as ações novas ou
// autorização vinculada com a finalidade DESPESA_COMPARTILHADA: nunca apaga dado financeiro nem trilha de auditoria.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ESQUEMA_FINANCEIRO, PASTA_DE_MIGRACOES, textoAplicado } from "./ambiente.mjs";

export const ACOES_0039 = Object.freeze(["financeiro_v2.configurar_despesa_compartilhada", "financeiro_v2.registrar_despesa_compartilhada"]);

const ler = (prefixo) => {
  const nome = readdirSync(PASTA_DE_MIGRACOES).find((n) => n.startsWith(prefixo));
  if (!nome) throw new Error(`migração ${prefixo} não encontrada`);
  return readFileSync(join(PASTA_DE_MIGRACOES, nome), "utf8").replaceAll(String.fromCharCode(13, 10), String.fromCharCode(10));
};
const trecho = (texto, inicio, fim) => {
  const i = texto.indexOf(inicio);
  if (i < 0) throw new Error(`trecho não encontrado: ${inicio}`);
  const j = texto.indexOf(fim, i);
  if (j < 0) throw new Error(`fim do trecho não encontrado: ${fim}`);
  return texto.slice(i, j + fim.length);
};

export function reversaoDa0039() {
  const m38 = ler("0038_");
  const m34 = ler("0034_");
  const restricao = trecho(m38, "alter table fv2_concessao add constraint fv2_concessao_acoes_lista", "::jsonb);");
  const tabelaDoTipo = trecho(m38, "create or replace function fv2_tabela_do_tipo(", "\n$$;");
  // função do GUARDIÃO: o texto da 0034 com o mesmo ajuste de search_path que o aplicador fez ao instalá-la
  const sessaoVinculada = textoAplicado(trecho(m34, "create function fv2_abrir_sessao_vinculada(", "\nend $$;").replace(/^create function/, "create or replace function"));
  const termo = `' OR \\( SELECT (financeiro_v2\\.)?fv2_tem_acao\\(ARRAY\\[''financeiro_v2\\.(configurar|registrar)_despesa_compartilhada''::text\\]\\) AS fv2_tem_acao\\)'`;
  return `-- REVERSÃO da 0039 (gerada; não editar à mão).
set local search_path = financeiro_v2, pg_catalog, public;
do $$ begin
  if exists (select 1 from fv2_relacao_compartilhada) or exists (select 1 from fv2_cobranca_compartilhada) then
    raise exception '0039 reversão: há regra ou cobrança compartilhada gravada — nada foi feito';
  end if;
  if exists (select 1 from fv2_concessao where acoes ?| array[${ACOES_0039.map((a) => `'${a}'`).join(", ")}]) then
    raise exception '0039 reversão: há concessão com as ações de despesa compartilhada — revogue antes; nada foi feito';
  end if;
  if exists (select 1 from fv2_autorizacao_vinculada where finalidade = 'DESPESA_COMPARTILHADA') then
    raise exception '0039 reversão: há autorização vinculada de despesa compartilhada na trilha — nada foi feito';
  end if;
end $$;
drop table fv2_cobranca_compartilhada;
drop table fv2_relacao_compartilhada;
drop function fv2_despesa_compartilhada_da_chave();
drop function fv2_cobranca_compartilhada_fato();
drop function fv2_relacao_compartilhada_fato();
${tabelaDoTipo}
-- participação TEMPORÁRIA no guardião (igual ao aplicador de migrações) só para recriar a função dele; desfeita logo abaixo
grant fv2_guardiao to current_user;
grant create on schema ${ESQUEMA_FINANCEIRO} to fv2_guardiao;
${sessaoVinculada}
revoke create on schema ${ESQUEMA_FINANCEIRO} from fv2_guardiao;
revoke fv2_guardiao from current_user;
alter table fv2_autorizacao_vinculada drop constraint fv2_autorizacao_vinculada_finalidade_check;
alter table fv2_autorizacao_vinculada add constraint fv2_autorizacao_vinculada_finalidade_check check (finalidade = 'INTERCOMPANY');
do $$ declare r record; termo text := ${termo}; w text; begin
  for r in select c.relname tabela, p.polname politica, pg_get_expr(p.polwithcheck, p.polrelid) w
             from pg_policy p join pg_class c on c.oid = p.polrelid
            where c.relnamespace = 'financeiro_v2'::regnamespace and c.relname = 'fv2_historico' and p.polname = 'fv2_historico_incluir' loop
    w := regexp_replace(r.w, termo, '', 'g');
    if w is distinct from r.w then execute format('alter policy %I on %I with check (%s)', r.politica, r.tabela, w); end if;
  end loop;
end $$;
alter table fv2_concessao drop constraint fv2_concessao_acoes_lista;
${restricao}
delete from fv2_migracao where nome like '0039\\_%';
do $$ begin
  if exists (select 1 from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'financeiro_v2'::regnamespace
              and (coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) ~ '_despesa_compartilhada')
     or exists (select 1 from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and prosrc ~ '(DESPESA_COMPARTILHADA|_despesa_compartilhada|_compartilhada)') then
    raise exception '0039 reversão: ainda há referência à 0039 — nada foi feito';
  end if;
end $$;
`;
}
