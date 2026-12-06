-- MOVA 3.0 — PRÉVIA (somente leitura) da correção do nível de autonomia registrado. NÃO executar escrita sem autorização.
-- Candidatas: operações gravadas como APLICAR_AUTOMATICO cuja proposta registra decisão COM_CONFIRMACAO (rótulo implícito antigo).
-- `situacao_da_correcao`: PENDENTE (nunca corrigida/ou revertida) | APLICADA. Nada é alterado; as colunas antes/depois mostram o efeito nos indicadores.
with ult as (
  select distinct on (alvo) alvo, acao from mova.auditoria
  where acao in ('REGISTRO_NIVEL_CORRIGIDO', 'REGISTRO_NIVEL_CORRECAO_REVERTIDA')
  order by alvo, seq desc
)
select o.id as operacao_executada_id, o.operacao, o.valor_centavos,
       o.nivel as nivel_gravado, p.dados->'autonomia'->>'nivel' as nivel_decidido,
       (u.acao is not distinct from 'REGISTRO_NIVEL_CORRIGIDO') as ja_corrigida,
       case when u.acao = 'REGISTRO_NIVEL_CORRIGIDO' then p.dados->'autonomia'->>'nivel' else o.nivel end as nivel_efetivo_nos_indicadores
from mova.operacao_executada o
join mova.proposta p on p.id = o.proposta_id
left join ult u on u.alvo = o.id::text
where o.nivel = 'APLICAR_AUTOMATICO' and p.dados->'autonomia'->>'nivel' = 'APLICAR_COM_CONFIRMACAO'
order by o.criada_em;
