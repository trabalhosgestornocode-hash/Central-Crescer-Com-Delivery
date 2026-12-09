// REVERSÃO da 0044 (leitura por lotação operacional) — para ensaios em PostgreSQL ISOLADO e base do kit de produção (só com autorização).
// Recusa se houver auditoria de leitura gravada; devolve EXATAMENTE a fv2_tem_acao da 0043 e remove políticas, funções, gatilho e tabelas da 0044.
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

export function reversaoDa0044() {
  const temAcao = textoAplicado(trecho(ler("0043_"), "create or replace function fv2_tem_acao(", "\n$$;"));
  return `-- REVERSÃO da 0044 (gerada; não editar à mão).
set local search_path = financeiro_v2, pg_catalog, public;
do $$ begin
  if exists (select 1 from fv2_leitura_lotacao_auditoria) then
    raise exception '0044 reversão: há auditoria de leitura por lotação gravada — nada foi feito';
  end if;
end $$;
grant fv2_guardiao to current_user;
grant create on schema financeiro_v2 to fv2_guardiao;
do $$ declare p record; begin
  for p in select schemaname, tablename, policyname from pg_policies where schemaname = 'financeiro_v2' and (policyname like '%\\_leitura\\_lotacao' or policyname like '%\\_fora\\_leitura\\_lotacao') loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
end $$;
${temAcao}
drop trigger fv2_lotacao_colaborador_externa on fv2_lotacao_colaborador;
drop policy fv2_lotacao_colaborador_guardiao_leitura on fv2_lotacao_colaborador;
revoke select on fv2_lotacao_colaborador from fv2_guardiao;
drop function fv2_abrir_sessao_leitura_lotacao(uuid, uuid, uuid, uuid, uuid, integer, text);
drop function fv2__fora_da_leitura_lotacao();
drop function fv2__linha_na_lotacao(uuid);
drop function fv2__leitura_lotacao_unidade();
drop function fv2__registrar_lotacao_externa();
drop table fv2_sessao_leitura_lotacao;
drop table fv2_leitura_lotacao_auditoria;
drop function fv2_leitura_lotacao_imutavel();
drop table fv2_lotacao_externa;
revoke create on schema financeiro_v2 from fv2_guardiao;
revoke fv2_guardiao from current_user;
delete from fv2_migracao where nome like '0044\\_%';
do $$ begin
  if exists (select 1 from pg_proc where pronamespace = 'financeiro_v2'::regnamespace and prosrc ~ 'fv2__leitura_lotacao_unidade|fv2__linha_na_lotacao') then
    raise exception '0044 reversão: ainda há referência à leitura por lotação — nada foi feito';
  end if;
end $$;
`;
}
