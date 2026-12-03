# Financeiro 3.0 — ensaio executável da 0038, publicação e reversão (03/12/2026)

> Repositório público: sem valores, lojas, pessoas ou arquivos reais. Ensaios em **PostgreSQL isolado**; **nada foi aplicado em
> produção**. Produção foi só **lida** (sessão `read only`): ela está na 0037, sem a 0038.

## 1. Ensaio executável (`backend/scripts/fv2/ensaio0038.mjs`)
Duas bases de código no **mesmo banco**: a `main` publicada e a candidata (#294, e a integração #294 + #295). O banco-modelo é
criado pela própria `main` (migrações até a 0037, as mesmas 45 tabelas da produção).

| # | Passo | Resultado |
|---|---|---|
| 1.1 | Schema do banco igual ao de produção | 45 tabelas; sem a ação nova |
| 1.2 | `main` antes da 0038: unidade, plano, faturamento, conta a pagar, relatório de retiradas | ok |
| 1.3 | Aplicar a 0038 (dono, uma transação) | 48 tabelas |
| 1.4 | `main` depois da 0038: mesma DRE; importação, conta a pagar e consultas principais | ok |
| 1.5 | Candidata lê os dados gravados pela `main` | DRE com os mesmos valores (+ integridade e resumo) |
| 1.6 | Conferir envelope: usuário com concessão **anterior** à 0038 × usuário com a ação nova | antigo recusado **pelo banco**; novo confere e deposita |
| 1.7 | Candidata importa retiradas | viram sangrias pendentes; nenhuma despesa; reimportar não duplica |
| 1.7b | Classificar sangria / rota de recuperação | antigo recusado pelo banco; novo classifica; recuperação idempotente |
| 1.8 | `main` de novo, com dados nas tabelas novas | DRE inalterada; consultas e escrita seguem (**voltar o código é seguro**) |
| 1.9 | Reversão da 0038 com dados nas tabelas novas | **recusada**; nada apagado |
| 2.1 | 0038 sem uso → reversão | 45 tabelas; restrição de ações e `fv2_tabela_do_tipo` **idênticas** às da 0037 |
| 2.2 | `main` depois da reversão | escrita e leitura normais |
| 2.3 | Reaplicar a 0038 (ida-volta-ida) | ok |
| 3.1 | Candidata **sem** a 0038 | Visão Geral, DRE e Evolução funcionam |
| 3.2 | Candidata sem a 0038 importa retiradas | **recusada antes de confirmar** (nada gravado) |

Resultado: **15/15** contra o #294 e contra a integração.

### Defeitos que o ensaio encontrou (corrigidos no #294, `5ca9dd9`)
1. **Sangrias perdidas com a concessão atual.** Todos os usuários de hoje têm concessão **sem** `conferir_caixa_fisico`. Com a 0038
   aplicada, confirmar o relatório de sangrias deixava a importação confirmada e as sangrias `NAO_REGISTRADAS`: a sugestão do SWF e
   o alerta de retirada ausente eram UPDATEs que a política só deixava para quem confere o caixa físico. Os testes em memória não
   veem RLS e os de PostgreSQL rodavam com todas as ações.
   Correção: a sugestão nasce junto com a sangria; quem registra pode atualizar alertas e cancelar uma sangria **ainda pendente**
   corrigida na origem; **classificar ou vincular** continua exigindo `conferir_caixa_fisico` (gatilho no banco).
2. **Código publicado antes da migração.** A importação de retiradas era confirmada e as retiradas ficavam sem destino algum.
   Correção: confirmar um relatório de sangrias consulta o Caixa Físico antes; indisponível → recusa (503) e nada é confirmado.
   Rota de recuperação `/caixa-fisico/sangrias-do-relatorio` (idempotente) para relatório já confirmado.
3. **Conferência do envelope só protegida na aplicação.** Agora o banco também exige a ação (defesa em profundidade).
Testes novos: RP-8 (memória e PostgreSQL, usuário só com `registrar`) e RP-9.

## 2. Ordem de publicação (quando autorizada)
1. Backup lógico do schema `financeiro_v2` (kit da 0037) e inventário (`producao/inventario.sql`).
2. Aplicar `producao/atualizar.sql` (0038, uma transação). Conferir: 48 tabelas, restrição de ações com a ação nova.
3. **Somente depois**, publicar o #294 (e o #295 por cima). Se o código chegar antes, o passo 3.2 garante que nada se perde,
   mas o relatório de sangrias fica recusado até a migração.
4. Conceder `financeiro_v2.conferir_caixa_fisico` só a quem confere dinheiro (kit de concessão). Sem a concessão: registra
   fechamento, envelope e sangrias; não confere, não deposita, não classifica.
5. Fundo fixo de cada empresa com vigência na data de implantação (valores preparados, não aplicados).
6. Rotina do MOVA e fontes incrementais continuam **desligadas** (matriz no doc 03, plano no doc 04).

## 3. Reversão e contingência
| Situação | O que fazer | Ensaio |
|---|---|---|
| Problema no código | Voltar o deploy para a `main` anterior; a 0038 pode ficar (a `main` ignora as tabelas novas) | 1.8 |
| 0038 aplicada sem uso | Reversão gerada por `scripts/fv2/reversao0038.mjs` (restaura a restrição e a função da 0037) | 2.1–2.3 |
| 0038 com envelopes, sangrias ou movimentos | Reversão **recusa**; manter a 0038 e voltar só o código | 1.9 |
| Código novo sem a 0038 | Relatório de sangrias recusado antes de confirmar; aplicar a 0038 e reenviar | 3.2 |

## 4. Suítes finais na integração (#294 + #295)
| Suíte | Integração | `main` (mesmo critério) |
|---|---|---|
| Financeiro v2 — PostgreSQL isolado | 993/998, 3 falhas | 922/927, as mesmas 3 falhas |
| Financeiro v2 — memória | 994/998, 1 falha | a mesma falha |
| Frontend do Financeiro | 233/233 | — |
| MOVA (core + financeiro) | 1103/1107, 4 falhas | as mesmas 4 (pré-existentes) |
| Ensaio da 0038 | 15/15 | — |

Falhas pré-existentes (também na `main`): identidade técnica no banco (2), isolamento estático "10", MOVA H1, A2-E1, ES-2 e
SIM-30/11. Nenhuma regressão nova.

### Intermitência do LB2 (limpeza de bancos de teste)
Falhou uma vez na suíte completa (concorrência 4): o banco de um processo morto continuou depois do `limpar`. Investigado:
0 falhas em 12 repetições sob carga (com a suíte PostgreSQL rodando junto); reuso de PID medido 0/60. As duas causas possíveis
**mantêm** o banco (nunca apagam o de um processo vivo): (a) o Windows reutilizou o PID; (b) conexão transitória do servidor
(autovacuum). Correções: o `limpar` passa a contar só conexões de cliente; o teste trata (a) como o lado seguro e, em qualquer
outra falha, mostra a saída do `limpar` e a atividade no banco — a próxima ocorrência vem com a causa.
