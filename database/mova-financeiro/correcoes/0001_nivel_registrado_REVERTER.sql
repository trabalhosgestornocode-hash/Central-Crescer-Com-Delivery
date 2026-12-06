-- MOVA 3.0 — REVERSÃO da correção acima. $1 = responsável. A trilha é append-only: a reversão ACRESCENTA uma linha; as anteriores permanecem.
-- Vale a última linha por operação (os indicadores usam coalesce(última correção vigente, nível gravado)). Idempotente.
with ult as (
  select distinct on (alvo) alvo, acao from mova.auditoria
  where acao in ('REGISTRO_NIVEL_CORRIGIDO', 'REGISTRO_NIVEL_CORRECAO_REVERTIDA')
  order by alvo, seq desc
)
insert into mova.auditoria (acao, ator_tipo, ator_ref, alvo, dados)
select 'REGISTRO_NIVEL_CORRECAO_REVERTIDA', 'USUARIO', $1, u.alvo, jsonb_build_object('lote', 'nivel-registrado-2026-12')
from ult u where u.acao = 'REGISTRO_NIVEL_CORRIGIDO'
returning alvo;
