-- MOVA 3.0 — APLICAÇÃO (somente depois de autorização expressa). Parâmetro $1 = responsável (texto). Só INSERE na trilha append-only.
-- Idempotente: não duplica quando a correção já está vigente. Não altera mova.operacao_executada nem mova.proposta (registro original intacto).
with ult as (
  select distinct on (alvo) alvo, acao from mova.auditoria
  where acao in ('REGISTRO_NIVEL_CORRIGIDO', 'REGISTRO_NIVEL_CORRECAO_REVERTIDA')
  order by alvo, seq desc
)
insert into mova.auditoria (acao, ator_tipo, ator_ref, alvo, dados)
select 'REGISTRO_NIVEL_CORRIGIDO', 'USUARIO', $1, o.id::text,
       jsonb_build_object('lote', 'nivel-registrado-2026-12', 'propostaId', o.proposta_id, 'nivelGravado', o.nivel,
                          'nivelDecidido', p.dados->'autonomia'->>'nivel', 'motivo', 'rótulo APLICAR_AUTOMATICO implícito (execucao.js, corrigido no PR #314)')
from mova.operacao_executada o
join mova.proposta p on p.id = o.proposta_id
left join ult u on u.alvo = o.id::text
where o.nivel = 'APLICAR_AUTOMATICO' and p.dados->'autonomia'->>'nivel' = 'APLICAR_COM_CONFIRMACAO'
  and u.acao is distinct from 'REGISTRO_NIVEL_CORRIGIDO'
returning alvo;
