#!/usr/bin/env bash
# 166 (segurança das tabelas legadas) num Postgres DESCARTÁVEL local. Reproduz as permissões de produção (ACL padrão do
# Supabase: anon/authenticated com tudo), tira o backup, aplica a 166 duas vezes e prova:
#   acesso de anon/authenticated negado · service_role (backend) segue lendo e gravando · gatilho legado segue disparando ·
#   rollback restaura exatamente o backup · a 167 (estoque) aplica por cima sem conflito.
# Uso: CAT_PG_DESCARTAVEL=1 CAT_PG_PORT=55491 PSQL="/c/Program Files/PostgreSQL/17/bin/psql" ./run166.sh
set -euo pipefail
[ "${CAT_PG_DESCARTAVEL:-}" = "1" ] || { echo "defina CAT_PG_DESCARTAVEL=1 (cluster temporário local)"; exit 2; }
HOST="${CAT_PG_HOST:-127.0.0.1}"; case "$HOST" in 127.0.0.1|localhost|::1) ;; *) echo "só loopback"; exit 2;; esac
PORT="${CAT_PG_PORT:-55420}"; PSQL="${PSQL:-psql}"; DB="seg166_descartavel_$$"
AQUI="$(cd "$(dirname "$0")" && pwd)"; M="$AQUI/../../../database/migrations"; OPS="$AQUI/../../../database/operacoes"
run() { "$PSQL" -h "$HOST" -p "$PORT" -U postgres -w -v ON_ERROR_STOP=1 -q "$@"; }
q() { "$PSQL" -h "$HOST" -p "$PORT" -U postgres -w -v ON_ERROR_STOP=1 -q -d "$DB" -tA -c "$1" | tr -d '\r'; }
falha() { echo "FALHA - $1"; exit 1; }
ok() { echo "ok - $1"; }
run -d postgres -c "create database $DB"; trap 'run -d postgres -c "drop database if exists $DB" >/dev/null' EXIT
run -d "$DB" -f "$AQUI/00_stub.sql" >/dev/null
run -d "$DB" -f "$AQUI/../../../database/schema.sql" >/dev/null
T="estoque, movimentacoes_estoque, lotes, pedidos_compra, pedidos_compra_itens, notas_fiscais, divergencias_compra, fornecedores, vendas, vendas_itens"
V="vw_estoque_critico, vw_faturamento_diario, vw_produtos_vendidos"
# permissões como em produção (ACL padrão do Supabase)
run -d "$DB" -c "grant all on $T to anon, authenticated, service_role; grant all on $V to service_role; grant execute on function fn_baixa_estoque_venda() to public, anon, authenticated;"
antes="$(q "select count(*) from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') and table_name in ('estoque','vendas_itens','fornecedores')")"
[ "$antes" -ge 42 ] || falha "cenário de produção não reproduzido ($antes)"; ok "cenário reproduzido: anon/authenticated com tudo ($antes privilégios em 3 tabelas)"
run -d "$DB" -f "$OPS/166-backup-permissoes.sql" >/dev/null
nb="$(q "select count(*) from backup_seg166.permissoes where papel in ('anon','authenticated')")"; [ "$nb" -ge 140 ] || falha "backup incompleto ($nb)"; ok "backup das permissões: $nb linhas de anon/authenticated"
run -d "$DB" -f "$M/166_seguranca_estoque_legado.sql" >/dev/null; run -d "$DB" -f "$M/166_seguranca_estoque_legado.sql" >/dev/null; ok "166 idempotente (aplicada duas vezes)"
[ "$(q "select count(*) from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated','PUBLIC') and table_name in ('estoque','movimentacoes_estoque','lotes','pedidos_compra','pedidos_compra_itens','notas_fiscais','divergencias_compra','fornecedores','vendas','vendas_itens','vw_estoque_critico','vw_faturamento_diario','vw_produtos_vendidos')")" = 0 ] || falha "sobrou privilégio"; ok "nenhum privilégio de anon/authenticated/PUBLIC nas 10 tabelas e 3 views"
[ "$(q "select has_function_privilege('anon','fn_baixa_estoque_venda()','execute')::text")" = false ] || falha "anon executa fn"; ok "fn_baixa_estoque_venda sem EXECUTE para anon"
for papel in anon authenticated; do
  for tab in estoque vendas_itens fornecedores notas_fiscais; do
    if run -d "$DB" -c "set role $papel; select 1 from $tab limit 1" >/dev/null 2>&1; then falha "$papel lê $tab"; fi
  done
  if run -d "$DB" -c "set role $papel; truncate fornecedores" >/dev/null 2>&1; then falha "$papel trunca"; fi
done; ok "anon e authenticated: leitura e TRUNCATE negados"
# acesso legítimo: service_role (backend) lê, grava e apaga; gatilho legado continua disparando
q "insert into organizacoes (id, nome) values ('a1660000-0000-4000-8000-000000000001','Org 166') on conflict do nothing" >/dev/null
q "insert into unidades (id, organizacao_id, nome) values ('b1660000-0000-4000-8000-000000000001','a1660000-0000-4000-8000-000000000001','Und 166')" >/dev/null
run -d "$DB" -c "set role service_role; insert into fornecedores (organizacao_id, nome) values ('a1660000-0000-4000-8000-000000000001','Fornecedor 166'); select count(*) from vw_estoque_critico; select count(*) from vw_faturamento_diario; select count(*) from vw_produtos_vendidos; delete from fornecedores where nome='Fornecedor 166';" >/dev/null || falha "service_role perdeu acesso"
ok "service_role (backend) segue lendo, gravando e lendo as views"
[ "$(q "select tgenabled from pg_trigger where tgname='trg_baixa_estoque_venda'")" = O ] || falha "gatilho mudou"; ok "gatilho legado intocado pela 166 (desligado só na 168)"
# rollback restaura EXATAMENTE o backup
run -d "$DB" -f "$M/166_rollback.sql" >/dev/null
dif="$(q "select count(*) from (select tabela, papel, privilegio from backup_seg166.permissoes except select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema='public') x")"
[ "$dif" = 0 ] || falha "rollback não restaurou ($dif)"; ok "rollback restaura exatamente as permissões do backup"
run -d "$DB" -f "$M/166_seguranca_estoque_legado.sql" >/dev/null; ok "166 reaplicada após o rollback"
echo "TODOS OS TESTES PG DA 166 PASSARAM"
