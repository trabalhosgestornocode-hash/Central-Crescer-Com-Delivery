# MOVA 3.0 · Frente D — habilitação segura da gravação da identidade empresarial (PR B)

## O que muda
Uma única variável de ambiente, **`MOVA_IDENTIDADE_EMPRESARIAL_GRAVAR=1`**, passa a controlar se a Central pode *gravar* a confirmação do CNPJ do tomador de uma unidade (PR #321). Sem ela (padrão), `confirmar` e `revogar` respondem 409 `GRAVACAO_DESLIGADA`, exatamente como hoje.

## Regras da habilitação
- **Nasce desligada.** Só o valor exato `"1"` liga (`""`, `0`, `true`, `sim`, ` 1` não ligam).
- **Só no modo OPERACAO.** Em PILOTO/HOMOLOGAÇÃO a configuração é contraditória (`IDENTIDADE_GRAVACAO_FORA_DA_OPERACAO`) e o MOVA não sobe.
- **Independente da escrita financeira.** Não liga autonomia, escrita, despesas nem baixas. `MOVA_SUSPENSO=1` continua vencendo tudo.
- **Mesmas salvaguardas do #321** quando ligada: permissão de configurar, escopo vindo da sessão, evidência, CNPJ válido, digitação dupla, justificativa obrigatória, documento de outra unidade só com evidência adicional (≥20 caracteres), auditoria com documento mascarado, revogação auditada.
- **O que a confirmação NÃO faz** (teste IGH-4): não aprova notas, não transiciona propostas, não cria operações, não vale para outra unidade.

## Como habilitar (quando o proprietário autorizar)
1. Definir `MOVA_IDENTIDADE_EMPRESARIAL_GRAVAR=1` no serviço do backend (reinício do serviço).
2. Na Central (Configurações → Entregadores) o botão de confirmar passa a ficar habilitado; cada confirmação exige os campos acima.
3. **Desligar** = remover a variável (ou `0`) e reiniciar; as confirmações já gravadas permanecem e podem ser revogadas na Central quando religada, ou diretamente por procedimento auditado.

## Rollback
Remover a variável. Nenhuma migration; nenhum dado é alterado pelo PR.
