-- =====================================================================================================================
-- Financeiro v2 — migração 0043: COLABORADORES HERDA AS PERMISSÕES DO FINANCEIRO (08/12/2026, decisão do proprietário)
--
-- Depende da 0042. Espelho exato de HERANCA_DE_ACOES (backend/src/modules/financeiro-v2/dominio/contexto.js).
--
--   * Quem tem o Financeiro de uma unidade tem o módulo Colaboradores DAQUELA unidade, sem concessão complementar:
--       financeiro_v2.ver        → colaboradores_ver, colaboradores_sensivel (salários, folha, ponto, adicionais)
--       financeiro_v2.registrar  → colaboradores_gerir, colaboradores_conferir
--       financeiro_v2.importar   → colaboradores_conferir
--       financeiro_v2.aprovar    → colaboradores_aprovar_folha
--   * A herança é avaliada a cada verificação (fv2_tem_acao): conceder ou revogar o Financeiro reflete na operação seguinte.
--   * Mesma organização + unidade + usuário da sessão vigente: o isolamento entre empresas e unidades não muda.
--   * Ações restritas de sessões vinculadas (acoes_autorizadas) também passam pela herança — nunca a ampliam para fora dela.
--   * Pedidos SEM ação colaboradores_* ficam exatamente como antes (a expansão só acrescenta as ações financeiras que
--     concedem uma ação colaboradores_* pedida).
-- =====================================================================================================================

create function fv2__acoes_com_heranca(p_acoes text[]) returns text[]
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select array(select distinct a from (
    select unnest(p_acoes) as a
    union all
    select h.origem from unnest(p_acoes) x(acao)
      join (values
        ('financeiro_v2.colaboradores_ver', 'financeiro_v2.ver'),
        ('financeiro_v2.colaboradores_sensivel', 'financeiro_v2.ver'),
        ('financeiro_v2.colaboradores_gerir', 'financeiro_v2.registrar'),
        ('financeiro_v2.colaboradores_conferir', 'financeiro_v2.registrar'),
        ('financeiro_v2.colaboradores_conferir', 'financeiro_v2.importar'),
        ('financeiro_v2.colaboradores_aprovar_folha', 'financeiro_v2.aprovar')
      ) as h(herdada, origem) on h.herdada = x.acao
  ) t)
$$;
alter function fv2__acoes_com_heranca(text[]) owner to fv2_guardiao;
revoke all on function fv2__acoes_com_heranca(text[]) from public;

create or replace function fv2_tem_acao(p_acoes text[]) returns boolean
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select exists (
    select 1
      from fv2__sessao_vigente() s
      join fv2_concessao c on c.organizacao_id = s.organizacao_id and c.unidade_id = s.unidade_id and c.usuario_id = s.usuario_id
     where s.finalidade = 'OPERACAO' and c.situacao = 'ATIVA' and c.acoes ?| fv2__acoes_com_heranca(p_acoes)
       and (s.acoes_autorizadas is null or s.acoes_autorizadas ?| fv2__acoes_com_heranca(p_acoes))
  )
$$;
