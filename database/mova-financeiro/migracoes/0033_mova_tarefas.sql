-- MOVA 3.0 · Fase 2 (07/12/2026): TAREFAS do orquestrador (memória operacional). ADITIVA: nenhuma tabela existente muda; sem linhas, nada muda.
-- NÃO aplicar em produção sem autorização específica (backup + janela). Com o modo DESLIGADO nada lê nem grava aqui.
-- Decisão de reaproveitamento (0019/0020/0021): core_memoria_conversa guarda ESTADO DE CONVERSA com validade (expira_em) e core_proposta guarda a PROPOSTA
-- com expiração de até 2 h — ambas apagam conteúdo por retenção. Tarefa é outra coisa: responsabilidade que NÃO expira e liga mensagens, documentos,
-- propostas e operações. Por isso tabela própria, que REFERENCIA (sem copiar) as existentes por texto/uuid, e nunca guarda o texto da conversa.
create table mova.tarefa (
  id              uuid primary key,
  chave           text not null check (length(chave) between 3 and 260),
  organizacao_id  uuid not null,
  unidade_id      uuid,
  origem          text not null check (origem in ('MENSAGEM','DOCUMENTO','ROTINA','CENTRAL','REAVALIACAO')),
  intencao        text not null check (length(intencao) between 1 and 60),
  descricao       text check (descricao is null or length(descricao) <= 200),
  solicitante     text check (solicitante is null or length(solicitante) <= 160),
  conversa_chave  text check (conversa_chave is null or length(conversa_chave) <= 300),
  estado          text not null check (estado in ('NOVA','AGUARDANDO_INFORMACAO','AGUARDANDO_DOCUMENTO','AGUARDANDO_EXTRATO','EM_ANALISE',
                    'AGUARDANDO_DECISAO_HUMANA','PROPOSTA_PRONTA','EXECUTADA_A_VERIFICAR','BLOQUEADA','CONCLUIDA','ENCERRADA')),
  proxima_acao    jsonb check (proxima_acao is null or jsonb_typeof(proxima_acao) = 'object'),
  tentativas      integer not null default 0 check (tentativas >= 0),
  falhas          integer not null default 0 check (falhas >= 0),
  resultado       jsonb check (resultado is null or jsonb_typeof(resultado) = 'object'),
  decisao_formal  jsonb check (decisao_formal is null or jsonb_typeof(decisao_formal) = 'object'),
  modo_de_criacao text not null check (modo_de_criacao in ('DESLIGADO','OBSERVAR','PROPOR','EXECUTAR')),
  versao          bigint not null default 1 check (versao >= 1),
  criada_em       timestamptz not null,
  atualizada_em   timestamptz not null,
  encerrada_em    timestamptz,
  unique (organizacao_id, chave),
  -- tarefa aberta SEMPRE tem próxima ação; concluir exige resultado; encerrar exige decisão formal; nada some por expiração (não há coluna de validade)
  check (estado in ('CONCLUIDA','ENCERRADA') or proxima_acao is not null),
  check (estado <> 'CONCLUIDA' or resultado is not null),
  check (estado <> 'ENCERRADA' or decisao_formal is not null)
);
create index tarefa_por_estado on mova.tarefa (organizacao_id, estado, criada_em);
create index tarefa_por_unidade on mova.tarefa (organizacao_id, unidade_id, estado);
create index tarefa_por_conversa on mova.tarefa (conversa_chave) where conversa_chave is not null;

-- Mensagem ↔ tarefa (N:N), documento ↔ tarefa, proposta, operação, obrigação, movimentação, pergunta/resposta: tudo por REFERÊNCIA.
create table mova.tarefa_vinculo (
  id        bigint generated always as identity primary key,
  tarefa_id uuid not null references mova.tarefa (id),
  tipo      text not null check (tipo in ('MENSAGEM','DOCUMENTO','PERGUNTA','RESPOSTA','PROPOSTA','OPERACAO','OBRIGACAO','MOVIMENTACAO','EVIDENCIA')),
  ref       text not null check (length(ref) between 1 and 200),
  papel     text not null check (papel in ('ORIGEM','COMPLEMENTO','PERGUNTA','RESPOSTA','EVIDENCIA','RESULTADO')),
  criado_em timestamptz not null,
  unique (tarefa_id, tipo, ref)
);
create index tarefa_vinculo_por_ref on mova.tarefa_vinculo (tipo, ref);

create table mova.tarefa_historico (
  tarefa_id uuid not null references mova.tarefa (id),
  seq       integer not null check (seq >= 1),
  tipo      text not null check (length(tipo) <= 40),
  de        text,
  para      text,
  por_tipo  text not null check (length(por_tipo) <= 20),
  por_ref   text check (por_ref is null or length(por_ref) <= 160),
  motivo    text check (motivo is null or length(motivo) <= 400),
  dados     jsonb check (dados is null or jsonb_typeof(dados) = 'object'),
  em        timestamptz not null,
  primary key (tarefa_id, seq)
);
create trigger tarefa_historico_somente_insercao before update or delete on mova.tarefa_historico for each row execute function mova.somente_insercao();
create trigger tarefa_vinculo_somente_insercao before update or delete on mova.tarefa_vinculo for each row execute function mova.somente_insercao();

-- Sem DELETE para o papel da aplicação. Só o estado da tarefa muda (colunas explícitas); identidade/empresa/origem/chave são imutáveis.
grant select, insert on mova.tarefa, mova.tarefa_vinculo, mova.tarefa_historico to mova_app;
grant update (unidade_id, estado, proxima_acao, tentativas, falhas, resultado, decisao_formal, versao, atualizada_em, encerrada_em) on mova.tarefa to mova_app;
grant usage on sequence mova.tarefa_vinculo_id_seq to mova_app;
