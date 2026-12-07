# MOVA 3.0 · Fase 1 — relatório definitivo (06/12/2026)

> Nada foi mergeado, publicado, migrado em produção, cadastrado, notificado ou regularizado. Dados sensíveis ficam em relatório privado fora do repositório (público).

## Veredito
**Pronta para HOMOLOGAÇÃO e para publicação por etapas, com ressalvas.** Código, testes e plano estão prontos; nada na Fase 1 executa operação financeira. Bloqueios que dependem do proprietário: (1) confirmar o CNPJ do tomador do Açaí (e da Subway Saci); (2) decidir publicar/ordem; (3) autorizar (ou não) a correção histórica do #314 e qualquer regularização. **Não está pronta** para considerar "resolvido" o passivo: ele permanece pendente por falta de documento, extrato, cadastro e autorização (doc 08). Lacuna conhecida: a confirmação do CNPJ pela Central alimenta a conferência das notas, **não** a identificação de unidade em documentos (comprovantes) — exige decisão/PR próprio.

## 1. PRs abertos
#314 nível registrado · #315 leitura resiliente + avisos persistidos · #316 continuidade de contexto · #317 rotina/falhas da suíte · #318 identidade empresarial · #319 reavaliação simulada · #320 simulação das notas · #321 confirmação administrativa do CNPJ (base #318) · (este PR: documentação).

## 2. Situação das frentes
- **A (nível de autonomia):** concluída — 6 chamadores revisados, nível obrigatório (NIV-1/2), correção histórica com prévia/aplicar/reverter testada (HIST-1..3), **não executada**.
- **B (reavaliação):** concluída como simulação (#319) — DESPESA_PAGA, 464,30 correlacionado, boletos iFood Pago aptos, 1.090,61 → obrigação existente, obsoletas identificadas. Nada executado.
- **C (leitura):** concluída — avisos persistidos sem conteúdo descartado; campos que decidem seguem estritos.
- **D (identidade empresarial):** concluída em código e tela (#318, #321; gravação desligada; navegador real 9/9); **configuração real pendente do proprietário**.
- **E (continuidade):** concluída para os casos comprovados (3A3AAF00, 4A2502FB, rodadas, várias pendências, concorrência, reinício); limites: texto longo sem citação; pendência única por documento (Fase 2).
- **F (entregadores/notas):** concluída como simulação + correções (#317, #320); 24 notas: nenhuma aprovada.

## 3–4. Correções e causas-raiz comprovadas
| Problema | Causa-raiz | Correção |
|---|---|---|
| Rótulo "AUTOMATICO" em operações confirmadas por pessoa | `executarComReserva` com nível padrão implícito | nível obrigatório; chamadores revisados (#314) |
| Leitura inteira rejeitada por campo descritivo longo | `textoCurto` estrito em `instituicaoDestino` etc. | descarte com aviso persistido (#315) |
| Resposta citando pergunta virava consulta/reclassificava | motor sabia "há pendência" mas não "esta pergunta já foi respondida" | `pendenciaResolvidaDoEvento` (#316) |
| **Novo:** resposta livre com 2 perguntas abertas era associada à mais recente | `tomarPendenteRecente` sem checar ambiguidade | pergunta qual, não consome (#316, RD-2) |
| TOMADOR_NAO_CONFIRMADO em 22/24 notas | `cnpjDe` ignorava os titulares cadastrados | CNPJs dos titulares na conferência (#318) |
| SEM_IDENTIFICADOR em comprovantes | recorte de leitura; E2E em campo errado; IDs de tamanho inválido | detectado na reavaliação (#319) |
| Nota ilegível travava a semana (SIM-30/11) | PR #269 recusava 2ª nota | INCONCLUSIVA substituível (#317) |
| ES-2 | pedido de correção antes do esclarecimento | precedência (#316) |

## 5–6. Testes e as seis falhas originais
| Suíte | Resultado (integração: main + #314–#321) |
|---|---|
| MOVA Financeiro | 1009 testes: 1009 ok, 0 falhas, 0 ignorados |
| MOVA CORE | 166: 166 ok |
| Frontend relacionado ao MOVA (incl. navegador real) | 16: 16 ok (MOVA no Financeiro 7, Configurações WhatsApp, identidade 9) |
| Backend completo (755 arquivos, em lotes de 25) | 9301 testes: 9246 ok, 21 falhas, 2 cancelados, 32 ignorados; **0 arquivos sem carregar**. As 21 falhas e os 28 nomes aparecem **idênticos na `main`** (inbox WhatsApp, numeração de migrations 088/103, DT-02, logout/perfil, whatsapp-retry): pré-existentes e fora do escopo. Os 2 cancelados (arquivos `mova-grupo-multiempresa-encargos` e `mova-multiunidade-pagador`) estouraram 180 s por disputa de recursos com outros 23 arquivos no mesmo lote; **isolados passam 107/107** (não ocorreram na `main` porque o lote é diferente). |
| Frontend completo | 2367: 2334 ok, 7 falhas (todas em `financeiroInicializacao.browser.test.js`, mesmas na `main`: dependem do app real), 26 ignorados |
Isolamento entre empresas, concorrência e recuperação: cobertos nas suítes acima (A2-B3, ES-3, CC-4/5/6, RD-1/2/5, BR-5/6/7, HIST).
**As seis falhas originais:** H1, A2-E1 (testes desatualizados após o #290 — expectativas justificadas no doc 04), SIM-30/11 (código; #317), ES-2 (código; #316), `agente-crescer-homologacao` e `vinculo-producao` (**ambiente**: `config.js` encerra o processo sem as variáveis `SUPABASE_*`; com valores fictícios passam 5/5 e 4/4 — sem teste alterado; escondiam 9 testes). Reproduzido na `main` em 06/12.

## 7–8. Simulação do passivo e mensagens
Ver doc 08 (cenários A e B; categorias pedidas). Resumo: 19 propostas = 3 resolvidas tecnicamente, 3 resolvidas manualmente com evidência, 4 elegíveis, 2 dependem de extrato, 3 de documento, 1 bloqueada corretamente, 3 inconclusivas. 27 mensagens por causa (não foi refeita mensagem a mensagem). 24 notas: A = 7 passam no tomador; B = 12; nenhuma aprovada.

## 9. Auditoria dos entregadores (atualizada)
24 notas, 9 entregadores, 2 unidades: 12 só por tomador (7 já com o cadastro atual; 5 dependem do CNPJ do Açaí), 6 emitente (notas de 16/11), 4 competência, 2 período. Gregório: 2 pendentes por emitente + 2 anexadas de período outubro (pedir substitutiva). 7 pendentes de anexo e 6 recusadas (4 competência dezembro; 2 por cofre indisponível em 30/11, antes da ligação do cofre). Semanas quitadas e liberadas independentemente da nota; 15+15 avisos com baixa vinculada. Rotina e fuso: relógio injetado em America/Fortaleza; falhas antigas não eram de data.

## 10. Configurações empresariais necessárias
Confirmar CNPJ do tomador do Açaí (candidato nas notas) e da Subway Saci; North Shopping sem evidência (não habilitada para automático); documentos das unidades para identificar comprovantes (7 mensagens).

## 11–12. Dependências, ordem de merge e publicação
Doc 09: nenhuma dependência de merge entre os PRs exceto #321→#318; ordem recomendada #317, #314, #315, #318, #316, #321, #319/#320.

## 13. Migrations
Nenhuma nos 8 PRs. CORE 0019/0021 continuam não aplicadas e não são necessárias.

## 14. Rollback
Reverter o PR / redeploy anterior; scripts históricos reversíveis; gravação da identidade desligada por padrão (doc 09).

## 15. Riscos restantes
Confirmação do CNPJ não alimenta identificação de unidade em comprovantes; texto longo sem citação pode virar consulta; pendência única por documento (Fase 2); regras de pagamento sem nota conferida não impostas (decisão do proprietário); leitura completa das notas não persistida (auditoria de emitente depois do fato); CNPJ do Açaí é candidato, não confirmado; sangria segue suspensa até homologação e autorização; os testes de navegador exigem Playwright (instalado fora do repositório).

## 16. Critérios de homologação em produção
1) Cada PR publicado isoladamente com as verificações do doc 09; 2) amostra manual com o proprietário: resposta citando pergunta, resposta livre com 2 perguntas, nota Subway conferindo o tomador sem ser aprovada; 3) nenhum envio/baixa inesperado por 1 ciclo semanal; 4) confirmação do CNPJ feita pelo proprietário na Central com a gravação ligada em PR próprio e conferida por prévia; 5) só então decidir a correção histórica do #314 e a Fase 2.
