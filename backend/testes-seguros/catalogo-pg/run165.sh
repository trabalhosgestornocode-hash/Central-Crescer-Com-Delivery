#!/usr/bin/env bash
# 165 (perfil COZINHA) num Postgres DESCARTÁVEL local (loopback). Exige CAT_PG_DESCARTAVEL=1.
# Uso: CAT_PG_DESCARTAVEL=1 CAT_PG_PORT=55491 PSQL="/c/Program Files/PostgreSQL/17/bin/psql" ./run165.sh
set -euo pipefail
[ "${CAT_PG_DESCARTAVEL:-}" = "1" ] || { echo "defina CAT_PG_DESCARTAVEL=1 (cluster temporário local)"; exit 2; }
HOST="${CAT_PG_HOST:-127.0.0.1}"; case "$HOST" in 127.0.0.1|localhost|::1) ;; *) echo "só loopback"; exit 2;; esac
PORT="${CAT_PG_PORT:-55420}"; PSQL="${PSQL:-psql}"; DB="cat165_descartavel_$$"
AQUI="$(cd "$(dirname "$0")" && pwd)"; M="$AQUI/../../../database/migrations"
run() { "$PSQL" -h "$HOST" -p "$PORT" -U postgres -w -v ON_ERROR_STOP=1 -q "$@"; }
run -d postgres -c "create database $DB"; trap 'run -d postgres -c "drop database if exists $DB" >/dev/null' EXIT
run -d "$DB" -f "$AQUI/00_stub.sql"
run -d "$DB" -f "$AQUI/45_stub_papeis.sql"
run -d "$DB" -f "$M/165_papel_cozinha.sql"
run -d "$DB" -f "$M/165_papel_cozinha.sql"; echo "ok - 165 idempotente (aplicada duas vezes)"
out="$(run -d "$DB" -f "$AQUI/50_papel_cozinha_165.test.sql" 2>&1)" || { echo "$out"; echo "FALHA"; exit 1; }
echo "$out" | grep -E "ok -|FALHA" ; if echo "$out" | grep -q FALHA; then exit 1; fi
if run -d "$DB" -f "$M/165_rollback.sql" >/dev/null 2>&1; then echo "FALHA: rollback 165 não recusou com vínculo de cozinha"; exit 1; fi; echo "ok - rollback da 165 recusado com vínculo de cozinha"
run -d "$DB" -c "delete from usuarios_unidades where papel::text in ('kitchen','kitchen_editor');"
run -d "$DB" -f "$M/165_rollback.sql"; echo "ok - rollback da 165 aplicado"
N=$(run -d "$DB" -tA -c "select count(*) from pg_trigger where tgname='trg_uo_sem_papel_cozinha'"); [ "$N" = "0" ] && echo "ok - gatilho removido no rollback" || { echo "FALHA gatilho"; exit 1; }
D=$(run -d "$DB" -tA -c "select pg_get_functiondef('public.auth_unidade_ids'::regproc) like '%is distinct from ''display_operator''::papel_acesso%'"); [ "$D" = "t" ] && echo "ok - auth_unidade_ids voltou à definição da 114" || { echo "FALHA def"; exit 1; }
run -d "$DB" -f "$M/165_papel_cozinha.sql"; echo "ok - 165 reaplicada depois do rollback"
echo "TODOS OS TESTES PG (165) PASSARAM"
