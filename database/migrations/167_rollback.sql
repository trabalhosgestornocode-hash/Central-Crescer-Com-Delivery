-- Rollback da 167 — Site Institucional. Remove SÓ o que a 167 criou. Apaga conteúdos, inscrições e métricas do site:
-- exporte antes se houver dado real. O bucket site-midias só é removido se estiver vazio.
begin;
drop table if exists public.site_metricas_diarias;
drop table if exists public.site_configuracoes_historico;
drop table if exists public.site_configuracoes;
drop table if exists public.site_inscricoes_eventos;
drop table if exists public.site_inscricoes;
drop table if exists public.site_midias;
drop table if exists public.site_conteudos_historico;
drop table if exists public.site_conteudos;
drop table if exists public.site_permissoes;
drop function if exists public.site_metrica_incrementar(date, text, text);
drop function if exists public.site_somente_insercao();
do $$
declare v_tem boolean;
begin
  if to_regclass('storage.objects') is not null then
    execute 'select exists (select 1 from storage.objects where bucket_id = ''site-midias'')' into v_tem;
    if not v_tem then execute 'delete from storage.buckets where id = ''site-midias'''; end if;
  end if;
end $$;
commit;
