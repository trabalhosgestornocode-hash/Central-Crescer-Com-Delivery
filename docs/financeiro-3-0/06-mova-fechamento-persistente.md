# MOVA — fechamento SAIPOS por imagens com estado persistente (migração 0032, proposta)

> Sem dados reais. Testes em PostgreSQL **isolado**. A 0032 **não** foi aplicada em produção e o grupo **não** foi ativado.

## Por que
A rotina guardava as leituras em memória: reinício ou deploy perdiam a deduplicação, a janela de complemento e o controle de
confirmação. Agora o estado vive no schema `mova`.

## O que reaproveita (nada duplicado)
| Já existia | Papel |
|---|---|
| `mova.evento` | a mensagem (grupo, id, participante, hora) |
| `mova.evidencia` | a imagem privada (bytes no schema `mova`, sem URL pública) |
| `mova.fila` | tentativas, falha, retomada, exclusividade (lease) — inalterada |
| `mova.resposta` | a confirmação no grupo (caixa de saída; `SUPRIMIDA` no modo observação) |

## Tabelas novas
- `fechamento_leitura`: uma linha por imagem (hash, situação, data × frente, dados extraídos, campos ilegíveis, complemento).
  Imutável para o app; correção é outra imagem. Únicas: (grupo, mensagem) e (grupo, hash da imagem).
- `fechamento_sessao`: estado de cada sessão (grupo × data × frente): leituras, versão registrada no Financeiro, versão
  respondida, tentativas e último erro do registro, vínculos (fechamento, envelope, sangria).
- `fechamento_sessao_versao`: histórico append-only de cada composição registrada e da confirmação enfileirada.
Privilégios do `mova_app`: SELECT/INSERT; UPDATE só em colunas de estado; **nenhum DELETE**.

## Garantias e testes (FP-1..FP-10, PostgreSQL)
| Cenário | Resultado |
|---|---|
| reinício e deploy no meio da sessão | retoma do banco; nada relido |
| mensagem repetida / mesma imagem reenviada | DUPLICADO; a IA é chamada uma vez |
| falha da extração | a fila tenta de novo (erro transitório) |
| falha ao gravar no Financeiro | sessão `FALHA_REGISTRO`; a varredura regrava sem reler; só confirma depois de gravar |
| queda entre o commit do Financeiro e a marcação da versão | efeito `REPETIDO`; um fechamento, um envelope, uma sangria |
| imagens em horários diferentes + imagem corrigida | versões CRIADO → ATUALIZADO; um envelope |
| concorrência (dois processos, duas varreduras) | trava consultiva por sessão; **uma** confirmação |
| modo GRUPO | resposta `PENDENTE` (enviada pela caixa de saída) |
| banco sem a 0032 | rotina bloqueada, nada lido |
| reversão | tabelas renomeadas, dados preservados |
Suíte MOVA completa: 1113 aprovados; as 4 falhas são as pré-existentes (H1, A2-E1, ES-2, SIM-30/11, iguais na `main`).

## Numeração
Produção tem 0001–0029 (sem 0019 e 0021), hashes conferidos em leitura. 0030 e 0031 estão reservadas por PRs abertos
(#270, #279); por isso **0032**. Se aqueles PRs forem abandonados, a numeração continua válida (o pacote aplica pela lista).

## Publicação (quando autorizada)
1. #294 (e 0038 do Financeiro) antes — a rotina grava pelo Caixa Físico.
2. Backup do schema `mova`; aplicar `producao/atualizar.sql` (só a 0032); conferir as 3 tabelas e os privilégios.
3. Deploy; rotina no modo **OBSERVACAO** (nada enviado ao grupo) — homologação do doc 04.
4. Só depois, com autorização, modo GRUPO.
Reversão: `recuperacao/reverter-0032.sql` (exige ser a última; renomeia, não apaga). Prioridade: desligar a rotina e voltar o código.
