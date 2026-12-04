# Correção: laço de logout (app:sessao-expirada ↔ /sessao/encerrar) e queda após a troca obrigatória de senha

Branch `fix/sessao-expirada-reentrada` (base `main` 3040623). Entrega **independente** da landing pública.
Não mesclada, não publicada.

## Problema (existe hoje em produção)

1. Toda resposta 401 dispara `app:sessao-expirada`, e o tratador (`app.js`) chama `logout()`.
2. O `logout()` chama `POST /api/v1/sessao/encerrar`. Com a sessão recusada, a resposta também é 401 e dispara o evento
   de novo. É uma recursão sem trava; o tratador vizinho de conta inativa já tinha a trava.
3. Na troca obrigatória de senha, o backend usa `auth.admin.updateUserById`, que **encerra todas as sessões da conta**,
   inclusive a atual. O `/me` seguinte volta 401, a pessoa é expulsa para o login e o laço passa a rodar sem fim, sem
   token e com resposta instantânea.

## Correção (3 arquivos)

| Onde | O quê |
|---|---|
| `frontend/src/sessao.js` → `logout()` | Só chama `encerrar` se houver Access Token. Ali, um 401 **não** dispara o evento (`avisar401: false`). |
| `frontend/src/app.js` | Trava de reentrada no tratador de `app:sessao-expirada`, no mesmo padrão da conta inativa. |
| `frontend/src/sessao.js` → `definirNovaSenha()` | Depois que o servidor troca a senha, entra de novo com a senha recém-definida (só em memória) antes do `/me`. Se esse login falhar, **apaga a sessão derrubada do navegador** e manda para o login; nunca reaproveita o token derrubado. |

**Política de sessões preservada:** as outras sessões da conta continuam invalidadas pela troca (medido: o token do
"outro aparelho" deixa de valer). Nenhum token inválido é mantido. Nada muda no backend, no Supabase nem nas regras de
permissão.

## Homologação no projeto de TESTE (02/12/2026)

Mesmo roteiro Playwright contra o **código original** (porta 4310) e contra a **correção** (porta 4311), cada um com a
sua conta descartável, já removida. Números = chamadas a `/sessao/encerrar` no cenário.

| Cenário | Original | Correção |
|---|---|---|
| A. Troca obrigatória de senha | **1.877 em 6 s**, expulso para o login | **0**, segue logado (seleção de empresa) |
| A. Token do "outro aparelho" após a troca | invalidado | invalidado |
| B. Renovação de token (access vencido, refresh válido) | 0, segue logado | 0, segue logado |
| C. Duas abas: sair na aba 1 | 1 / aba 2 vai ao login com 0 | 1 / 0 |
| D. Redefinição de senha pelo administrador, sessão antiga | **2.461** | 1 → login |
| D. Entrar com a senha do admin → definir nova | **1.960** e expulso | 0, segue logado |
| E. Sessão revogada (signOut global) | 2 | 1 → login |
| F. Sem rede ao sair | 1, sessão local apagada | 1, sessão local apagada |
| G. Conta desativada (403) | 1 → login | 1 → login |

## TV do Checklist (navegador real × backend real, perfil de exibição real)

`backend/test/checklist-tv-sessao-real-pg.test.js`: `createApp` + Postgres local descartável com as migrações 112/113
reais + Auth local + conta com o papel `display_operator` + Chrome. A sessão fica no localStorage, como no supabase-js.

| Cenário | `main` sem a correção | Com a correção |
|---|---|---|
| Sessão persistida → Modo TV com pedidos | ✔ | ✔ |
| F5 no Modo TV (sem 2ª sessão de contexto) | ✔ | ✔ |
| Reinício do navegador | ✔ | ✔ |
| Desligada por muito tempo (contexto vencido) → reentra pela política normal | ✔ | ✔ |
| **Login do Supabase vencido** → login, sessão local apagada | ✖ **675 chamadas** a `/sessao/encerrar` | ✔ **≤ 1** |
| Sem rede e reconexão: não sai do Checklist nem apaga a sessão | ✔ | ✔ |

As suítes reais de exibição já existentes (expiração do contexto, painel do Operador de Exibição, expediente e duas
abas) continuam como na `main` — ver o PR.

## Testes automatizados

- `frontend/test/sessaoLogoutReentrada.test.js`: **10 de 10** com a correção. No código original, 4 dos 5 testes
  iniciais falham.
- Cobre: reentrada no logout, logout sem token, 401 fora do logout continua avisando, troca de senha com novo login,
  falha do novo login sem reuso de token, dois logouts simultâneos, falha de rede, 403, vários 401 em voo, trava no
  `app.js`.
- Suíte completa do frontend nesta branch: ver o relatório da Etapa G.

## Publicação

Pode ir antes da landing e sem depender dela:
1. PR só destes 3 arquivos mais o teste.
2. Deploy normal.
3. Conferir o primeiro acesso de uma conta nova.

Rollback: reverter o commit. Não há migração.
