-- 183 — Produto de REVENDA (bebida, item comprado pronto): sem receita; o custo é o de aquisição (custo_manual).
-- Aditiva: só uma coluna com default falso. Nenhum produto existente muda. Rollback: 183_rollback.sql.
begin;
set local lock_timeout = '5s';
alter table produtos add column if not exists revenda boolean not null default false;
commit;
