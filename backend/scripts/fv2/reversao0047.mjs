// REVERSÃO da 0047 (interempresas no extrato) — para ensaios em PostgreSQL ISOLADO e base do kit de produção (só com autorização).
// Recusa se algum movimento já tiver consumo entre empresas (desfazer apagaria a explicação do extrato). Devolve EXATAMENTE a conferência
// da 0001 e a regra da chave vinculada da 0034, remove o gatilho/funções da 0047 e tira da política de alteração do movimento a ação registrar_intercompany. Não toca em dado.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PASTA_DE_MIGRACOES, textoAplicado } from "./ambiente.mjs";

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

export function reversaoDa0047() {
  const daChave = textoAplicado(trecho(ler("0034_"), "create function fv2_intercompany_da_chave(", "end $$;")).replace("create function fv2_intercompany_da_chave(", "create or replace function fv2_intercompany_da_chave(");
  const conferencia = textoAplicado(trecho(ler("0001_"), "create function fv2_conferir_movimentacao(", "end $$;")).replace("create function fv2_conferir_movimentacao(", "create or replace function fv2_conferir_movimentacao(");
  return `-- REVERSÃO da 0047 (gerada; não editar à mão).
set local search_path = financeiro_v2, pg_catalog, public;
do $$ begin
  if exists (select 1 from fv2_movimentacao where fv2_entre_empresas_do_movimento(extras) <> 0) then
    raise exception '0047 reversão: há movimento do extrato consumido por operação entre empresas — nada foi feito';
  end if;
end $$;
drop trigger fv2_movimentacao_entre_empresas on fv2_movimentacao;
drop function fv2_movimentacao_entre_empresas();
${conferencia}
${daChave}
drop function fv2_entre_empresas_do_movimento(jsonb);
do $$
declare
  r record;
  expr text;
  limpa text;
begin
  for r in select * from (values ('using'), ('check')) as v(parte) loop
    select case when r.parte = 'using' then pg_get_expr(p.polqual, p.polrelid) else pg_get_expr(p.polwithcheck, p.polrelid) end into expr
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = current_schema() and c.relname = 'fv2_movimentacao' and p.polname = 'fv2_movimentacao_alterar';
    -- a 0047 acrescentou "OR (SELECT fv2_tem_acao(ARRAY['financeiro_v2.registrar_intercompany']))" ao fim; o pg devolve a cadeia achatada
    limpa := regexp_replace(expr, '^\\((.*) OR \\( SELECT fv2_tem_acao\\(ARRAY\\[''financeiro_v2\\.registrar_intercompany''::text\\]\\) AS fv2_tem_acao\\)\\)$', '(\\1)');
    if limpa = expr or limpa ~ 'registrar_intercompany' then
      raise exception '0047 reversão: política fv2_movimentacao_alterar (%) em formato inesperado — nada foi feito', r.parte;
    end if;
    execute format('alter policy fv2_movimentacao_alterar on fv2_movimentacao %s (%s)', case when r.parte = 'using' then 'using' else 'with check' end, limpa);
  end loop;
end $$;
delete from fv2_migracao where nome like '0047\\_%';
`;
}
