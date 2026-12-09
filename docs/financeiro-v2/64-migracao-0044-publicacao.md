# Migração 0044 — leitura entre organizações por lotação: roteiro de publicação

**Estado:** desenvolvida e testada; NÃO aplicada em produção. A aplicação exige autorização específica e passa por um mecanismo oficial (ex.: `apply_migration` do Supabase ou o `atualizar.sql` do pacote).

## O que a migração cria
- `fv2_lotacao_externa` — índice de ids "a unidade de origem tem alguém lotado na unidade X" (gatilho em `fv2_lotacao_colaborador`; backfill das lotações já gravadas).
- `fv2_leitura_lotacao_auditoria` — auditoria imutável de cada sessão de leitura.
- `fv2_sessao_leitura_lotacao` — marca da sessão (unidade que consulta).
- Funções: `fv2_abrir_sessao_leitura_lotacao` (só a autoridade executa), `fv2__leitura_lotacao_unidade`, `fv2__linha_na_lotacao`, `fv2__fora_da_leitura_lotacao`, `fv2__registrar_lotacao_externa` (gatilho); `fv2_tem_acao` reescrita (mantém o comportamento anterior e acrescenta a sessão de leitura por lotação, só para `colaboradores_ver`).
- Políticas restritivas de leitura (só `fv2_app`) nas tabelas de pessoas e nas tabelas fechadas no modo.
- Nenhuma concessão nova, nenhuma permissão nova, nenhum dado movido ou copiado.

## Antes de aplicar
1. Backup lógico do schema `financeiro_v2` (como nas migrações anteriores) e `inventario.sql` ANTES (só leitura).
2. Conferir que a última migração registrada é a 0043 e que nenhum objeto da 0044 existe.
3. Aplicar em UMA transação; a migração é aditiva (sem DROP de dado). O gatilho e as políticas entram juntos.

## Depois de aplicar (só leitura)
- `inventario.sql` DEPOIS e comparar com o ANTES: diferem só pelos objetos acima.
- `select count(*) from fv2_lotacao_externa` = número de pares (origem → unidade de lotação) distintos já gravados.
- Teste de fumaça logado: gestor com acesso SÓ à unidade consultada abre Equipe e vê quem trabalha nela cadastrado em outra empresa.
- Conferir `fv2_leitura_lotacao_auditoria`: uma linha por sessão, com a pessoa e as duas unidades.

## Reversão (sem perda de dado)
- Desfazer o efeito de produto sem tocar em dado: remover a rota (publicar o código anterior) — a função de sessão só é chamada pela aplicação.
- Reversão do banco (se necessário): remover as políticas `*_leitura_lotacao` e `*_fora_leitura_lotacao`, o gatilho `fv2_lotacao_colaborador_externa`, as funções e as três tabelas novas; restaurar `fv2_tem_acao` da 0043. Nada de dado de Colaboradores é alterado.

## Residual conhecido
`fv2_folha_competencia` (documento da folha) permanece legível na sessão de 60 s; o servidor devolve apenas as linhas das pessoas lotadas na unidade consultante. Fechar isso no banco exige esconder a folha oficial dessas pessoas.
