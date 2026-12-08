// REVERSÃO da 0040 (Colaboradores) — para ensaios em PostgreSQL ISOLADO (e base de um futuro kit de produção; só com autorização).
// Devolve EXATAMENTE o que a 0039 deixou: catálogo de ações e fv2_tabela_do_tipo do texto da 0039; a política de inclusão do histórico
// sem os termos acrescentados. RECUSA (nada é feito) se houver qualquer registro nas tabelas da 0040 ou concessão com as ações novas.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PASTA_DE_MIGRACOES } from "./ambiente.mjs";

export const ACOES_0040 = Object.freeze(["colaboradores_ver", "colaboradores_sensivel", "colaboradores_gerir", "colaboradores_conferir", "colaboradores_aprovar_folha"].map((a) => `financeiro_v2.${a}`));
export const TABELAS_0040 = Object.freeze(["fv2_colaborador", "fv2_identificador_externo", "fv2_contrato_colaborador", "fv2_lotacao_colaborador", "fv2_jornada_prevista",
  "fv2_marcacao_ponto", "fv2_ajuste_ponto", "fv2_consolidado_horas", "fv2_regra_trabalhista", "fv2_rubrica_folha", "fv2_folha_competencia", "fv2_ajuste_retroativo",
  "fv2_beneficio_colaborador", "fv2_sincronizacao_ponto", "fv2_consulta_sensivel"]);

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

export function reversaoDa0040() {
  const m39 = ler("0039_");
  const restricao = trecho(m39, "alter table fv2_concessao add constraint fv2_concessao_acoes_lista", "::jsonb);");
  const tabelaDoTipo = trecho(m39, "create or replace function fv2_tabela_do_tipo(", "\n$$;");
  const termo = `' OR \\( SELECT (financeiro_v2\\.)?fv2_tem_acao\\(ARRAY\\[''financeiro_v2\\.colaboradores_[a-z_]+''::text\\]\\) AS fv2_tem_acao\\)'`;
  return `-- REVERSÃO da 0040 (gerada; não editar à mão).
set local search_path = financeiro_v2, pg_catalog, public;
do $$ begin
  if ${TABELAS_0040.map((t) => `exists (select 1 from ${t})`).join(" or ")} then
    raise exception '0040 reversão: há registros de Colaboradores gravados — nada foi feito';
  end if;
  if exists (select 1 from fv2_concessao where acoes ?| array[${ACOES_0040.map((a) => `'${a}'`).join(", ")}]) then
    raise exception '0040 reversão: há concessão com as ações de Colaboradores — revogue antes; nada foi feito';
  end if;
end $$;
${[...TABELAS_0040].reverse().map((t) => `drop table ${t};`).join("\n")}
drop function fv2_marcacao_ponto_imutavel();
drop function fv2_folha_competencia_imutavel();
drop function fv2_versao_com_vigencia_imutavel();
${tabelaDoTipo}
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
delete from fv2_migracao where nome like '0040\\_%';
do $$ declare resto text; begin
  select string_agg(x, ', ') into resto from (
    select c.relname || '.' || p.polname x from pg_policy p join pg_class c on c.oid = p.polrelid where c.relnamespace = 'financeiro_v2'::regnamespace
       and (coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) ~ 'colaboradores_'
    union all
    select proname from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and prosrc ~ '(fv2_colaborador|fv2_folha_competencia|fv2_marcacao_ponto)') r;
  if resto is not null then
    raise exception '0040 reversão: ainda há referência à 0040 (%) — nada foi feito', resto;
  end if;
end $$;
`;
}
