# MOVA 3.0 · Fase 1 · Frente A — nível de autonomia registrado

## Problema
Em produção, 3 operações aparecem em `mova.operacao_executada` (e na auditoria `OPERACAO_EXECUTADA`) como `APLICAR_AUTOMATICO`,
embora a decisão de autonomia da proposta tenha sido `APLICAR_COM_CONFIRMACAO` e tenham sido executadas **depois do "sim" de uma
pessoa**. Não houve bypass do gate; o que estava errado era o **registro** (auditoria e indicadores de "autonomia exercida").

## Causa-raiz
`executarComReserva` (`aplicacao/execucao.js`) tinha `nivel = NIVEL.APLICAR_AUTOMATICO` como padrão. Dois chamadores omitiam o
parâmetro: `aposContaRelatada` (conta única e parcelada) e `aposIntercompany`.
Mapa de todos os chamadores (antes → depois):

| Chamador | Antes | Depois |
|---|---|---|
| correção de conta (2 pontos) | explícito COM_CONFIRMACAO | igual |
| `aposContaNova` (CONTA_A_PAGAR) | explícito | igual |
| `aposContaRelatada` / parcelada | **omitido ⇒ AUTOMATICO** | `decisao.nivel` |
| `aposIntercompany` | **omitido ⇒ AUTOMATICO** | menos permissivo das duas unidades |
| `aposVinculoDeDocumento` | omitido (só roda se AUTOMATICO) | `decisao.nivel` explícito |
| `reservar` da despesa documental (empréstimo) | AUTOMATICO fixo, auditoria dizia COM_CONFIRMACAO | `nivelEfetivo` único |

Mudanças: `nivel` passou a ser **obrigatório** em `executarComReserva` (lança erro se ausente/inválido; nunca mais padrão
implícito) e, em intercompany, vale o nível **menos permissivo** entre devedora e credora (`NIVEIS_ORDEM`, exportado de `dominio/autonomia.js`).

## Mapeamento LID → participante autorizado (casos históricos)
O LID do confirmador (omitido aqui: repositório público) consta em `mova.participante` com telefone que casa com um `participante_autorizado` de perfil
`FINANCEIRO`, `ativo`, não revogado, com `unidades` nulo (vale o escopo das unidades do grupo multiempresa — as duas). Compatível
com a exigência `financeiroNasDuas` de `motor.js`. (Conferência feita por leitura; nenhum dado pessoal neste documento.)

## Proposta de correção dos 3 registros históricos (NÃO executada)
Sem `UPDATE` e sem apagar nada. Acrescentar uma linha de auditoria por operação e usá-la nos indicadores:

```sql
-- proposta de script (revisar antes; não rodar sem autorização)
insert into mova.auditoria (acao, ator_tipo, ator_ref, alvo, dados)
select 'REGISTRO_NIVEL_CORRIGIDO', 'USUARIO', '<responsável>', o.proposta_id::text,
       jsonb_build_object('operacaoExecutadaId', o.id, 'nivelGravado', o.nivel,
                          'nivelDecidido', p.dados->'autonomia'->>'nivel', 'motivo', 'rótulo AUTOMATICO implícito (execucao.js)')
from mova.operacao_executada o join mova.proposta p on p.id = o.proposta_id
where o.operacao in ('OPERACAO_ENTRE_EMPRESAS','CONTA_PARCELADA_RELATADA')
  and o.nivel = 'APLICAR_AUTOMATICO' and p.dados->'autonomia'->>'nivel' = 'APLICAR_COM_CONFIRMACAO'; -- 3 linhas em 06/12 (IDs no relatório privado)
```
Os indicadores devem ler `coalesce(correção, nivel gravado)`. O registro original permanece intacto.

## Testes
- `EC-5` (ampliado): operação intercompany gravada com `APLICAR_COM_CONFIRMACAO`, `confirmadoPor` presente, auditoria com o nível efetivo.
- `EC-5b` (novo): devedora AUTOMÁTICA + credora COM_CONFIRMACAO (e o inverso) ⇒ registra COM_CONFIRMACAO.
- `CR-6` (ampliado): conta parcelada relatada gravada e auditada como COM_CONFIRMACAO.
- Verificado que EC-5/EC-5b **falham sem a correção** (antes: `APLICAR_AUTOMATICO`) e passam com ela.
- Suíte `mova-financeiro` + `mova-core` (banco isolado): 1113 testes, 1107 passam; as 6 falhas são as mesmas já conhecidas (ver auditoria).

## Risco / rollback / produção
Mudança de registro apenas (não altera decisão, política, limite nem escrita financeira). Sem migration. Rollback = reverter o PR.
Após o deploy, novas operações passam a gravar o nível correto; os 3 históricos seguem com o rótulo antigo até a correção acima ser aprovada.

## Complemento (encerramento da Fase 1)
**Chamadores de `executarComReserva` (6, todos revisados):** correção de conta cadastral e operacional (nível fixo COM_CONFIRMACAO, exigem `confirmadoPor`); conta a pagar documental (nível da política: AUTOMATICO ou COM_CONFIRMACAO); conta relatada/parcelada (nível da política, exige `esclarecidoPor`); intercompany (menos permissivo das duas unidades; exige `esclarecidoPor`); anexar documento (só AUTOMATICO). Nenhum caminho usa padrão implícito. `NIV-1/NIV-2` varrem o código e falham se surgir chamador sem nível, nível AUTOMÁTICO literal ou valor padrão na assinatura.

**Correspondência política → decisão → autorização → registro:** a decisão (`decidirAutonomia`) é gravada na proposta (`dados.autonomia`); o mesmo `nivel` vai à reserva (`operacao_executada.nivel`) e à auditoria `OPERACAO_EXECUTADA`; a autorização humana (`confirmadoPor`/`esclarecidoPor`) é exigida quando o nível é COM_CONFIRMACAO e conferida antes da reserva. Cobertos por EC-5/EC-5b/CR-6 + NIV-1.

**Correção dos 3 registros históricos — scripts em `database/mova-financeiro/correcoes/0001_nivel_registrado_{PREVIA,APLICAR,REVERTER}.sql` (NÃO executados em produção):**
- PRÉVIA: só leitura; mostra nível gravado × decidido × efetivo nos indicadores.
- APLICAR (`$1` = responsável): só INSERE na trilha append-only; idempotente (não duplica); `operacao_executada` e `proposta` não são tocadas.
- REVERTER: como a trilha é append-only (gatilho recusa UPDATE/DELETE), a reversão ACRESCENTA uma linha; vale a última linha por operação; reaplicável.
- Testes `HIST-1..3` (banco isolado, dados sintéticos): prévia não escreve; aplicar duas vezes = uma; original intacto; reverter volta ao gravado e preserva todas as linhas; apagar a trilha é recusado.
