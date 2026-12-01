#!/usr/bin/env bash
# ESTOQUE (167–170) num Postgres DESCARTÁVEL local (loopback), sobre a cadeia 157→166. Exige CAT_PG_DESCARTAVEL=1.
# Uso: CAT_PG_DESCARTAVEL=1 CAT_PG_PORT=55491 PSQL="/c/Program Files/PostgreSQL/17/bin/psql" ./run167.sh
set -euo pipefail
[ "${CAT_PG_DESCARTAVEL:-}" = "1" ] || { echo "defina CAT_PG_DESCARTAVEL=1 (cluster temporário local)"; exit 2; }
HOST="${CAT_PG_HOST:-127.0.0.1}"; case "$HOST" in 127.0.0.1|localhost|::1) ;; *) echo "só loopback"; exit 2;; esac
PORT="${CAT_PG_PORT:-55420}"; PSQL="${PSQL:-psql}"; DB="est167_descartavel_$$"
TMPD="$(mktemp -d)"; AQUI="$(cd "$(dirname "$0")" && pwd)"; M="$AQUI/../../../database/migrations"
run() { "$PSQL" -h "$HOST" -p "$PORT" -U postgres -w -v ON_ERROR_STOP=1 -q "$@"; }
runh() { "$PSQL" -h "$HOST" -p "$PORT" -U postgres -w -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }
q() { runh -tA -c "$1" | tr -d '\r'; }
run -d postgres -c "create database $DB"; trap 'run -d postgres -c "drop database if exists $DB" >/dev/null' EXIT
run -d "$DB" -f "$AQUI/00_stub.sql"
run -d "$DB" -f "$AQUI/../../../database/schema.sql" >/dev/null
for m in 002_produto_historico 004_custo_manual 021_insumos_ficha_cmv 022_origem_reconstrucao; do run -d "$DB" -f "$M/$m.sql" >/dev/null; done
run -d "$DB" -f "$AQUI/05_seed_subway.sql"
for m in 157_catalogo_empresa_rendimento_importacao 158_condicoes_comerciais_e_invalidacao_homologacao 163_produtos_cmv_governanca 164_ficha_operacional; do run -d "$DB" -f "$M/$m.sql" >/dev/null; done
run -d "$DB" -f "$AQUI/45_stub_papeis.sql" >/dev/null; run -d "$DB" -f "$M/165_papel_cozinha.sql" >/dev/null
run -d "$DB" -f "$M/166_seguranca_estoque_legado.sql" >/dev/null; echo "ok - 166 (segurança do legado) aplicada antes do estoque"
# 167 recusa com legado preenchido
run -d "$DB" -c "insert into unidades (id, organizacao_id, nome) values ('e1000000-0000-4000-8000-0000000000ff','a0000000-0000-4000-8000-000000000001','Tmp'); insert into estoque (unidade_id, insumo_id) values ('e1000000-0000-4000-8000-0000000000ff','11111111-0000-4000-8000-000000000001');"
if run -d "$DB" -f "$M/167_estoque_e1.sql" >/dev/null 2>&1; then echo "FALHA: 167 aplicou com legado preenchido"; exit 1; fi; echo "ok - 167 recusa com tabelas legadas preenchidas"
run -d "$DB" -c "delete from estoque; delete from unidades where id='e1000000-0000-4000-8000-0000000000ff';"
for m in 167_estoque_e1 168_estoque_gatilho_vendas 169_custo_historico_versoes 170_estoque_fechamento_cmv_real; do
  run -d "$DB" -f "$M/$m.sql" >/dev/null; run -d "$DB" -f "$M/$m.sql" >/dev/null; echo "ok - ${m%%_*} idempotente (aplicada duas vezes)"
done
out="$(run -d "$DB" -f "$AQUI/60_estoque_e1.test.sql" 2>&1)" || { echo "$out" | grep -E "ok -|FALHA|ERRO|ERROR" | tail -20; echo "FALHA na suíte SQL"; exit 1; }
echo "$out" | grep -E "ok -|FALHA" | sed 's/^.*NOTA:  //; s/^.*NOTICE:  //'
if echo "$out" | grep -q FALHA; then exit 1; fi

# ---------------- concorrência (duas sessões reais)
# a) duas saídas simultâneas de 6 un com saldo 7 (câmara, pão): exatamente uma passa; saldo nunca negativo
Q="select fn_estoque_movimentar('a0000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-00000000000a',(select id from locais_estoque where tipo='refrigerado' and unidade_id='e1000000-0000-4000-8000-00000000000a'),'11111111-0000-4000-8000-000000000001','consumo_interno',6,null,null,now(),'manual','Concorrencia'"
( set +e; runh -c "begin; $Q,'conc-0001',null,'S1'); select pg_sleep(1.5); commit;" >"$TMPD"/conc1.log 2>&1; echo $? > "$TMPD"/conc1.rc ) &
sleep 0.4
( set +e; runh -c "begin; $Q,'conc-0002',null,'S2'); commit;" >"$TMPD"/conc2.log 2>&1; echo $? > "$TMPD"/conc2.rc ) &
wait
R1=$(cat "$TMPD"/conc1.rc); R2=$(cat "$TMPD"/conc2.rc)
NEG=$(q "select count(*) from estoque_local where quantidade < 0")
if [ "$R1" = "0" ] && [ "$R2" != "0" ] && grep -q ESTOQUE_NEGATIVO "$TMPD"/conc2.log && [ "$NEG" = "0" ]; then echo "ok - concorrência: 2 saídas simultâneas, a segunda espera a trava e é recusada (sem negativo)"; else echo "FALHA concorrência saídas R1=$R1 R2=$R2 NEG=$NEG"; cat "$TMPD"/conc2.log; exit 1; fi
# b) duas aprovações simultâneas do mesmo inventário: exatamente uma aplica
runh -q -c "create table conc_inv as select (fn_inventario_criar('a0000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-00000000000a','parcial',jsonb_build_object('insumos',jsonb_build_array('11111111-0000-4000-8000-000000000001')),true,null,null,'C')).id;" >/dev/null
runh -q -c "select fn_inventario_contar('a0000000-0000-4000-8000-000000000001',(select id from conc_inv),i.id,3,null,false,null,null,'C') from inventario_itens i where i.inventario_id=(select id from conc_inv);" >/dev/null
runh -q -c "select fn_inventario_enviar_revisao('a0000000-0000-4000-8000-000000000001',(select id from conc_inv),1);" >/dev/null
A="select fn_inventario_aprovar('a0000000-0000-4000-8000-000000000001',(select id from conc_inv),2,true,'conc',null"
( set +e; runh -c "begin; $A,'G1'); select pg_sleep(1.5); commit;" >"$TMPD"/apr1.log 2>&1; echo $? > "$TMPD"/apr1.rc ) &
sleep 0.4
( set +e; runh -c "begin; $A,'G2'); commit;" >"$TMPD"/apr2.log 2>&1; echo $? > "$TMPD"/apr2.rc ) &
wait
NAJ=$(q "select count(*) from movimentacoes_estoque where referencia_id=(select id from conc_inv)")
NIT=$(q "select count(*) from inventario_itens where inventario_id=(select id from conc_inv) and quantidade_contada <> coalesce(saldo_sistema,0)")
ST=$(q "select status from inventarios where id=(select id from conc_inv)")
if [ "$(cat "$TMPD"/apr1.rc)" = "0" ] && [ "$(cat "$TMPD"/apr2.rc)" != "0" ] && [ "$NAJ" -le "$NIT" ] && [ "$ST" = "aprovado" ]; then echo "ok - concorrência: 2 aprovações simultâneas, só uma aplica ($NAJ lançamento(s), sem duplicar)"; else echo "FALHA aprovação concorrente NAJ=$NAJ NIT=$NIT ST=$ST"; cat "$TMPD"/apr1.log "$TMPD"/apr2.log; exit 1; fi
C=$(q "select count(*) from fn_estoque_conciliar('a0000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-00000000000a')")
[ "$C" = "0" ] && echo "ok - conciliação limpa depois da concorrência" || { echo "FALHA conciliação pós-concorrência"; exit 1; }

# ---------------- rollbacks
for r in 170 169 167; do if run -d "$DB" -f "$M/${r}_rollback.sql" >/dev/null 2>&1; then echo "FALHA: rollback $r não recusou com dados"; exit 1; fi; echo "ok - rollback da $r recusado com dados"; done
# ---------------- rollback completo num banco LIMPO (sem dados de estoque)
DB2="est167_limpo_$$"; run -d postgres -c "create database $DB2"; trap 'run -d postgres -c "drop database if exists $DB" >/dev/null; run -d postgres -c "drop database if exists $DB2" >/dev/null' EXIT
run -d "$DB2" -f "$AQUI/00_stub.sql"; run -d "$DB2" -f "$AQUI/../../../database/schema.sql" >/dev/null
for m in 002_produto_historico 004_custo_manual 021_insumos_ficha_cmv 022_origem_reconstrucao; do run -d "$DB2" -f "$M/$m.sql" >/dev/null; done
run -d "$DB2" -f "$AQUI/05_seed_subway.sql" >/dev/null
for m in 157_catalogo_empresa_rendimento_importacao 158_condicoes_comerciais_e_invalidacao_homologacao 163_produtos_cmv_governanca 164_ficha_operacional 167_estoque_e1 168_estoque_gatilho_vendas 169_custo_historico_versoes 170_estoque_fechamento_cmv_real; do run -d "$DB2" -f "$M/$m.sql" >/dev/null; done
for r in 170 169 167 168; do run -d "$DB2" -f "$M/${r}_rollback.sql" >/dev/null; echo "ok - rollback da $r aplicado (banco limpo)"; done
q2() { run -d "$DB2" -tA -c "$1" | tr -d '\r'; }
[ "$(q2 "select tgenabled from pg_trigger where tgname='trg_baixa_estoque_venda'")" = "O" ] && echo "ok - gatilho legado religado no rollback da 168" || { echo "FALHA gatilho"; exit 1; }
[ "$(q2 "select count(*) from information_schema.columns where table_name='movimentacoes_estoque'")" = "12" ] && echo "ok - movimentacoes_estoque voltou às 12 colunas legadas" || { echo "FALHA colunas"; exit 1; }
[ "$(q2 "select to_regclass('public.inventarios') is null and to_regclass('public.estoque_fechamentos') is null and to_regclass('public.ficha_versoes') is null")" = "t" ] && echo "ok - tabelas novas removidas" || { echo "FALHA tabelas"; exit 1; }
[ "$(q2 "select count(*) from snap_custo s where abs(fn_custo_produto(s.id)-s.custo)>1e-12")" = "0" ] && echo "ok - Subways idênticas após aplicar e desfazer 167–170" || { echo "FALHA subway"; exit 1; }
echo "TODOS OS TESTES PG DO ESTOQUE (167–170) PASSARAM"
