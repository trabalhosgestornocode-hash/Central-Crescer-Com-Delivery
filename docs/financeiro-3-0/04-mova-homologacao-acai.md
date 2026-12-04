# Financeiro 3.0 — plano de homologação operacional do MOVA no grupo do Açaí (03/12/2026)

> Sem identificadores reais (grupo, pessoas, números). **Nenhum grupo é ativado nesta etapa.** O grupo de Contas a Pagar não
> muda; o Subway Saci aguarda imagens reais do SWF.

Base: 218/218 leituras de imagens reais aprovadas como evidência (relatório privado). A rotina `FECHAMENTO_SAIPOS_IMAGENS` existe
e nasce **desligada**: só funciona se for montada com as dependências; em produção nada a monta.

## Pré-requisitos antes de montar
1. 0038 aplicada e #294 publicado (doc 02); fundo fixo do Açaí com vigência.
2. **Armazenamento das leituras em PostgreSQL** (schema `mova`): resolvido pela migração **0032** (doc 06-mova, PR próprio).
   Sem a 0032 aplicada a rotina fica **bloqueada** (`ROTINA_SEM_PERSISTENCIA`) e não lê nada.
3. Cadastro do grupo com `rotina: "FECHAMENTO_SAIPOS_IMAGENS"`, uma única unidade, política `GRUPO_FINANCEIRO`, lista de
   participantes conferida (acesso por participante, não pelo grupo).

## Modo observação (primeira fase)
- A rotina é montada com o **envio ao grupo desligado**: a mensagem consolidada que seria enviada é gravada na auditoria, não
  vai para o WhatsApp. A equipe não percebe mudança (continua mandando os prints como hoje).
- O registro continua **preliminar**: fechamento, envelope "à conferir" e sangria com destino pendente. **Nada** vira receita,
  despesa, baixa ou depósito; conferir envelope e classificar sangria continuam sendo ações humanas com a ação própria.
- Duração sugerida: 7 dias de loja, comparando todo dia com o relatório oficial da SAIPOS (vendas, formas, sangrias).

## Roteiro de conferência (cada item com evidência registrada)
| Item | Como conferir | Critério |
|---|---|---|
| Identificação do grupo e da empresa | mensagem de outro grupo/pessoa é ignorada | 0 registros fora do grupo |
| Imagens e agrupamento | sessões por frente e data; imagem sem cabeçalho só complementa a do mesmo participante em 10 min | 100% das sessões corretas |
| Deduplicação | reenviar o mesmo print | nenhum registro novo |
| Validação matemática | esperado × contado × formas | divergência sempre sinalizada, nunca ajustada |
| Imagem incompleta | faltar o meio da lista | pede o print que falta; nada estimado |
| Registro preliminar | fechamento/envelope/sangria no Caixa Físico | nunca despesa nem receita |
| Sangrias | conferir com o relatório de movimentações | possível duplicidade sinalizada no dia |
| Envelope e calendário | dia com fechamento → envelope à conferir | cor do dia correta |
| Mensagem consolidada | auditoria (modo observação) | uma por versão da sessão; "não legível" quando não lido |
| Controle de acesso | participante não cadastrado | ignorado em silêncio |
| Logs de auditoria | cada decisão (ignorado, duplicado, falha de leitura, registrado) | 100% rastreável |

## Critério para sair da observação (decisão do dono)
7 dias sem divergência não explicada; nenhuma sessão perdida; leituras "não legíveis" sempre pedidas. Então: ligar o envio da
mensagem consolidada ao grupo (ainda sem reconhecimento financeiro automático).

## Reversão
Desmontar a rotina (o grupo volta ao fluxo padrão). Os registros preliminares ficam como estão (auditáveis) e podem ser
cancelados com justificativa; nada foi reconhecido financeiramente.
