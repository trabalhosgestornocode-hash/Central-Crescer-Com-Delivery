# Gestão Crescer 1.0 — procedimento de publicação

> Documento operacional. **Não contém nem deve receber** nomes de clientes, CNPJs, valores ou qualquer dado da planilha.
> Os totais de conferência da planilha real ficam fora do repositório (relatório privado da equipe).
> Cada passo marcado com 🔒 exige autorização expressa antes de ser executado.

Escopo da mudança: migration `176_gestao_crescer.sql` (só objetos `gc_*`, aditiva), módulo `backend/src/modules/gestao-crescer`,
tela `frontend/src/gestaoCrescer*` no Painel Administrativo. Não altera tabelas, policies ou dados existentes; não se liga a
organizações, unidades, Financeiro v2, gestão financeira ou MOVA.

## 1. Backup e verificação do ambiente de produção (somente leitura)

1. Confirmar no painel do Supabase que o backup diário / PITR do projeto está ativo e anotar o horário do último ponto de restauração.
2. Conferir que a 176 ainda não existe e que as dependências existem (somente leitura):
   ```sql
   select to_regclass('public.gc_clientes') is null                               as gc_livre,      -- esperado: true
          to_regprocedure('public.set_updated_at()') is not null                  as tem_updated_at, -- esperado: true
          to_regclass('public.perfis') is not null                                as tem_perfis,     -- esperado: true
          (select count(*) from pg_proc where proname like 'gc\_%')               as funcoes_gc,     -- esperado: 0
          (select count(*) from pg_class where relname like 'gc\_%')              as objetos_gc;     -- esperado: 0
   ```
3. Confirmar na `main` que `database/migrations/` não tem outra `176_*` além desta.

## 2. 🔒 Aplicação da migration

Aplicar `database/migrations/176_gestao_crescer.sql` inteira (ela tem `begin/commit` e `lock_timeout` de 5 s; se der timeout,
nada é aplicado — repetir fora do horário de pico). Em seguida, conferir:
```sql
select count(*) from pg_class where relname like 'gc\_%' and relkind = 'r';                         -- 9 tabelas
select bool_and(relrowsecurity) from pg_class where relname like 'gc\_%' and relkind = 'r';         -- true
select count(*) from pg_policies where tablename like 'gc\_%';                                       -- 0 (só o backend acessa)
select has_table_privilege('anon', 'public.gc_parcelas', 'select'),
       has_table_privilege('authenticated', 'public.gc_parcelas', 'select'),
       has_function_privilege('anon', 'public.gc_dados()', 'execute'),
       has_function_privilege('authenticated', 'public.gc_dados()', 'execute');                     -- todos false
select count(*) from pg_proc where proname like 'gc\_%' and prosecdef;                              -- 0
```
Com a migration aplicada e o código antigo no ar, nada muda para ninguém (nenhuma tela usa as tabelas ainda).

## 3. 🔒 Merge do PR #297

Merge na `main` (sem squash de outros trabalhos). Conferir que a `main` não ganhou outra migration 176 desde a revisão.

## 4. 🔒 Deploy do frontend e do backend

- Backend (Render): o serviço faz deploy automático a partir da `main` (sem `rootDir`). Conferir no painel que o deploy do
  commit do merge terminou e o health está ok.
- Frontend: conferir que o deploy do mesmo commit terminou (incluindo `frontend/src/gestaoCrescer.css`).
- Nenhuma variável de ambiente nova.

## 5. Validação da versão publicada

1. Entrar no Painel Administrativo com um SuperAdmin → menu **Gestão Crescer** aparece; telas abrem vazias, sem erro.
2. Com uma conta de Painel **sem** permissão: a tela mostra "não tem acesso"; `GET /api/v1/administrativo/gestao-crescer/dados` → 403.
3. Com uma conta de empresa (mentorado): `GET /api/v1/administrativo/gestao-crescer/dados` → 403.

## 6. 🔒 Concessão de permissões

Somente às contas **nominalmente autorizadas** pela direção — nunca "todos do Painel". Em Gestão Crescer → **Permissões**
(só SuperAdmin vê): marcar por conta
- `gestao.ver` — consulta e exportação Excel do mês;
- `gestao.editar` — cadastro e edição (inclui ver);
- `gestao.importar` — importação da planilha (inclui ver).
Cada concessão vai para a auditoria (`gestao_crescer.permissoes_alteradas`). Revogar vale na hora.

## 7. 🔒 Importação da planilha pela interface oficial

Gestão Crescer → **Importar planilha** → escolher o arquivo → **Gerar prévia**. Conferir na prévia:
- contagens e totais recalculados iguais aos do relatório privado de homologação;
- quadro mensal × cronogramas sem divergência; contratos com diferença apenas os já conhecidos (sinalizados, não corrigidos);
- tabela de comparação: tudo "Novo" na primeira vez; nenhum "Ambíguo".
Só então **Aplicar importação**. Reimportar o mesmo arquivo depois deve mostrar tudo "Já existe" e criar 0 registros.

## 8. Conferência dos totais e backup dos dados importados

No banco (somente leitura), comparar com o relatório privado:
```sql
select (select count(*) from gc_clientes where excluido_em is null)  as clientes,
       (select count(*) from gc_contratos where excluido_em is null) as contratos,
       (select count(*) from gc_empresas where excluido_em is null)  as empresas,
       (select count(*) from gc_parcelas where excluido_em is null)  as parcelas,
       (select count(*) from gc_parcelas where data_pagamento_deduzida) as datas_deduzidas;
select count(*), sum(valor) from gc_parcelas where excluido_em is null and vencimento >= '<AAAA-MM>-01' and vencimento < ('<AAAA-MM>-01'::date + interval '1 month');
select sum(valor_estimado) from gc_despesas where excluido_em is null and mes = '<AAAA-MM>-01';
```
Nas quatro telas: Visão Geral (recebimentos previstos, despesas estimadas, diferença projetada), Contratos e Parcelas
(contagem no topo), Cobranças do Mês (total do rodapé), Despesas (total). Exportar o Excel do mês e conferir os mesmos totais.

**Backup logo após a importação** (guardar FORA do repositório, em local privado):
```bash
pg_dump "$URL_DIRETA_DO_BANCO" --data-only --table='public.gc_*' --file=gestao-crescer-AAAAMMDD.sql
```

## 9. Validação do isolamento dos demais módulos

- Dashboard iFood, Financeiro v2, Núcleo Mentorados, Site Institucional, Comunicação: abrir e conferir que funcionam como antes.
- Com uma conta de mentorado: nenhuma rota `gestao-crescer` responde (403) e nada da Crescer aparece.
- `select count(*) from pg_policies where tablename like 'gc\_%'` continua 0; nenhuma tabela fora de `gc_*` mudou.

## Recuperação

| Situação | Ação (não destrutiva primeiro) |
|---|---|
| Problema na tela/rotas | Revogar as permissões `gestao.*` (Permissões) — o módulo some para a equipe sem perder dados; corrigir e redeployar. Ou redeploy do commit anterior ao merge (as tabelas `gc_*` ficam intactas e sem uso). |
| Importação errada | Excluir pela própria tela (exclusão lógica, fica no histórico) ou restaurar o backup do passo 8. |
| Remover o módulo inteiro | 🔒 Somente com backup do passo 8 conferido **e** autorização específica: `176_rollback.sql` (APAGA os dados da Gestão Crescer). |
