# Relatório de testes — Bingo de Natal

Documento mantido pelo **Agente 05 (QA / Testes e Confiabilidade)**.
Fase A: backend, motor, concorrência, segurança e Realtime, sempre contra a
pilha **real** do Supabase local (Postgres + PostgREST + Auth + Realtime).
A fase B (E2E no navegador, Playwright) virá quando o frontend estiver pronto;
por enquanto existe só `playwright.config.ts` e `e2e/.gitkeep`.

Todos os números abaixo foram medidos em **24/12/2026 (UTC)**, na pilha local
(`http://127.0.0.1:54321`, banco `127.0.0.1:54322`). Nada foi estimado.

## Como rodar

```bash
npm run db:start                 # pilha local (aplica supabase/migrations)
npm run test:integration         # = vitest run --project integration
npx vitest run --project unit src/engine   # motor (inclui paridade SQL se houver PG em :5432)
```

Variáveis (todas opcionais; o padrão é a pilha local):
`SUPABASE_URL`/`VITE_SUPABASE_URL`, `SUPABASE_ANON_KEY`/`VITE_SUPABASE_ANON_KEY`,
`SUPABASE_DB_URL` (ou `ENGINE_PG_URL`, que o CI define) para as consultas de auditoria.

Princípios:

- **Ações de jogo só por RPC** com supabase-js e sessões anônimas, como o app real.
  Acesso direto ao Postgres (`pg`) é usado **apenas para conferência** (auditoria,
  contagens, `engine.matches`).
- **Nunca** `supabase db reset`: cada teste cria salas novas (salas são isoladas),
  então a suíte roda enquanto outras pessoas usam a mesma pilha.
- Realtime é tratado como **campainha**: o estado é conferido por snapshot
  (`get_room_state`) depois de um evento ou de uma espera limitada; a perda de
  eventos é **medida** (linhas `[metrics]`).

## Arquivos

| Arquivo | Testes | O que cobre |
|---|---|---|
| `tests/integration/helpers.ts` | — | fábrica de clientes (`persistSession:false`, `cache:'no-store'`), login anônimo, `rpc` que lança `RpcError` com o código, construtores de configuração, `pg.Pool` para auditoria, limpeza de canais/sockets; verificadores de ganhadores (SQL, TS a partir do snapshot e **simulação independente das regras**) |
| `tests/integration/multiplayer.test.ts` | 8 | 40 jogadores, cartelas, partida completa de 75 bolas vista por todos, regras das etapas |
| `tests/integration/concurrency.test.ts` | 11 | sorteios simultâneos, requisições duplicadas, organizador em 2 aparelhos, pausa × sorteio, entradas × início, remoção × entrada, sorteio sem privilégio, 5 salas em paralelo |
| `tests/integration/security.test.ts` | 16 | anon, RLS por papel e tabela, escrita direta, auditoria do catálogo de privilégios, schemas internos, chaves, jogador removido, vazamento de segredos, validação de entrada |
| `tests/integration/realtime.test.ts` | 10 | campainha no canal privado, 40 assinantes em rajada, não membro, removido, presença, falsificação, reconexão (inclusive no meio dos sorteios), atualização da página, monotonicidade da versão |
| `tests/integration/engine-extra.test.ts` | 4 | motor SQL **na pilha do Supabase** (1000 cartelas, paridade TS, uniformidade) |
| `playwright.config.ts`, `e2e/.gitkeep` | — | preparação da fase B |

Total: **49 testes de integração** em 5 arquivos.

### Como os ganhadores são conferidos (três verificações independentes)

1. **SQL**: para cada ganhador, `engine.matches(engine.marked_mask(cartela, sorteios ≤ draw_seq), máscaras)`.
2. **Motor TS a partir do snapshot** de um membro (o que qualquer cliente pode
   conferir): a cartela vencedora completa o padrão em `draw_seq` **e não** estava
   completa em `draw_seq − 1`, a menos que a etapa tenha sido ativada (ou o jogador
   tenha entrado) depois do sorteio `draw_seq − 1` — caso das etapas encadeadas,
   da retomada após auto-pausa e da entrada atrasada, em que a etapa não foi
   avaliada antes para aquele jogador. Um **controle negativo** prova que o
   verificador acusa um ganhador registrado cedo ou tarde demais.
3. **Simulação independente** (`simulateRoom`): reaplica os sorteios com o motor TS
   e as regras de `docs/rules.md` §3 (cota, um prêmio por jogador por etapa com a
   cartela de menor número, `allow_repeat_winner`, `all`/`random`, encadeamento,
   fim de jogo) e exige **igualdade exata** com a tabela `winners`
   (jogador, cartela, `draw_seq`, `tie_size`, `selection`). Para desempates
   `random`, confere que o banco escolheu exatamente `vagas` entre os candidatos
   calculados e que o `audit_log` `tie_break` lista todos os empatados e os escolhidos.

## Mapeamento para a lista obrigatória de testes

| Exigência | Onde |
|---|---|
| **Motor** | `src/engine/*.test.ts` (125 testes unitários, já existentes) + `engine-extra.test.ts` (SQL na pilha: 1000 cartelas válidas e distintas, frequência por bola, paridade `marked_mask`/`matches`/`missing_cells` em 300 casos, `random_int` χ²) |
| **Multiplayer ≥ 30** | `multiplayer.test.ts`: 40 entradas simultâneas (1 e 3 cartelas por jogador); 40 jogadores conferindo snapshot idêntico após **cada um** dos 75 sorteios (3000 snapshots) |
| **Dois sorteios simultâneos** | `concurrency.test.ts`: 10 `draw_next` simultâneos com o mesmo `expected_seq` (×3 rodadas) → 1 sucesso + 9 `stale_seq`; organizador em 2 aparelhos disputando os 75 sorteios |
| **Requisições duplicadas** | `concurrency.test.ts`: 10 simultâneas com o mesmo `request_id` → mesmo número, 1 linha, 1 não-replay; replay depois de pausa, de outros sorteios e do fim; `request_id` igual em outra sala é independente |
| **Dois participantes reivindicando o mesmo padrão** | Não existe "reivindicar": o servidor decide. Coberto como **conclusão simultânea no mesmo sorteio + avaliação concorrente**: empates garantidos (etapa ativada tarde) com `all` (todos ganham, cota pode estourar) e `random` (exatamente a cota, auditado) em `multiplayer.test.ts`; empates sob sorteios concorrentes de 2 organizadores e em 5 salas paralelas em `concurrency.test.ts`; unicidade `(stage_id, player_id)` conferida |
| **Reconexão durante um sorteio** | `realtime.test.ts`: canal removido + 5 sorteios + nova assinatura + snapshot = estado do organizador; socket derrubado **enquanto o organizador continua sorteando** (30 sorteios) e reconectado no meio → converge |
| **Atualização da página** | `realtime.test.ts`: novo cliente com a mesma sessão (`setSession`) → mesmo `player_id`, mesmas 3 cartelas, mesmos sorteios, versão inalterada, canal funciona, `my_rooms` mantém o papel |
| **Sorteio sem privilégios** | `concurrency.test.ts` e `security.test.ts`: jogador, TV e estranho → `not_host` em `draw_next` (inclusive tentando reaproveitar o `request_id` do organizador), `pause/resume/start/finish/remove/update_room_config/rotate_viewer_key`; código de convite sozinho não dá organizador (`invalid_key`) |

Mapeamento para os critérios de aceite do backend: cartelas únicas e válidas
(multiplayer), números sem repetição com `seq` contíguo e horários crescentes
(multiplayer, isolation), ganhadores corretos e auditáveis (três verificações),
etapas/auto-pausa/fim (stage rules), idempotência e serialização (concurrency),
RLS e ausência de escrita direta (security), `version` +1 exato por mutação e
Realtime só para membros (realtime), sem segredos nos payloads (security).

## Resultados reais

### Motor (unitários)

`npx vitest run --project unit src/engine` — **6 arquivos, 125 testes, 125 passaram**
(4,7 s). A paridade SQL (`sql-parity.test.ts`) rodou porque havia PostgreSQL em
`127.0.0.1:5432` nesta máquina.

### Integração — suíte completa (`npx vitest run --project integration`)

| Execução (UTC) | Resultado | Duração |
|---|---|---|
| 1 — 21:50 | 48 ✔ / 1 ✘ (BUG nomes em branco) | 41,1 s |
| 2 — 21:51 | 48 ✔ / 1 ✘ (BUG nomes em branco) | 41,6 s |
| 3 — 21:51 | 47 ✔ / 2 ✘ (BUG + controle negativo instável — corrigido, ver abaixo) | 42,6 s |
| 4 — 21:55 | 48 ✔ / 1 ✘ (BUG nomes em branco) | 45,9 s |
| 5 — 21:56 | 48 ✔ / 1 ✘ (BUG nomes em branco) | 41,0 s |

Execuções extras de estabilidade: `security` + `realtime` 4× seguidas → 25 ✔ / 1 ✘
(o mesmo BUG) nas 4; `multiplayer` isolado: 2× 7/7 (antes de existir o controle
negativo) e 3× 8/8; controle negativo, depois da correção, 5× → 5/5.

Duração por arquivo (execução 5): multiplayer 7,1 s · concurrency 2,8 s ·
security 1,4 s · realtime 26,0 s (≈15 s são 3 recusas de canal de não membro,
que o Realtime local leva ~5 s cada para responder) · engine-extra 0,3 s.

### Métricas observadas (`[metrics]`)

- 40 entradas simultâneas: 199–309 ms.
- Partida de 75 sorteios com 40 jogadores conferindo snapshot após cada sorteio:
  3,3–5,6 s no total (3000 `get_room_state` em 3,0–5,1 s), **0 divergências**.
- 5 salas × 75 sorteios em paralelo: 509–892 ms; 5 sequências diferentes, 0 ganhador cruzado.
- Corrida entrada × início (30 entradas, início disparado 5/15/30/45 ms depois):
  de 0 a 30 entradas aceitas conforme o instante; em **todas** as rodadas cada
  jogador criado tinha exatamente 2 cartelas e `game_started` registrou as
  contagens certas.
- Corrida pausa × sorteio (20 rodadas, ordem alternada): ex. 14/6, 12/8, 11/9
  (sorteio antes da pausa / sorteio recusado com `invalid_state`); estado sempre consistente.
- Realtime, 6 membros × 21 mutações: 21/21 eventos para todos, 0 fora de ordem (5 execuções).
- Realtime, 40 assinantes, 30 sorteios em 121–139 ms: **1200/1200** eventos entregues,
  versão final vista por 40/40, 0 fora de ordem (5 execuções). Sonda manual com 40
  assinantes e intervalo 0/300/1000 ms entre sorteios: 600/600 nos três casos.
- Uma RPC pode gerar 2 eventos com a **mesma** versão: sorteio que auto-pausa
  (`running` → `paused`) e retomada que ativa a próxima etapa.
- **Perda observada uma vez**: na 1ª execução isolada do teste de vazamento de
  segredos (antes das 5 execuções acima), um dos 3 assinantes não recebeu nenhum
  evento em 8 s. Não se repetiu em nenhuma das 10 execuções seguintes.
  O cliente não depende disso (snapshot ao reconectar + rede de segurança de 20 s),
  mas o caso existe; a espera do teste foi ampliada para 15 s.

## Falhas encontradas

### 1. BUG (baixa) — nomes visualmente vazios são aceitos

- Teste: `security.test.ts › security: input validation › BUG: visually blank names (only NBSP / zero-width / ideographic spaces) must be rejected with invalid_name` (**falha de propósito** até a correção).
- Reprodução: `join_room(p_code, p_name => E'\u00A0')` (ou `U+200B`, `U+3000`,
  `U+2007 U+202F`, `U+FEFF`); idem `create_room(p_name => …)`.
- Esperado: `invalid_name` ("nome aparado com 1..30 caracteres", docs/supabase.md).
- Obtido: sucesso — `btrim()` só remove o espaço ASCII, então aparece um jogador
  (ou sala) "sem nome" no lobby e na lista de ganhadores.
- Onde: `public.join_room`, `public.create_room` (e `players_name_len`/`rooms_name_len`).
  Sugestão: aparar também os espaços Unicode (`U+00A0`, `U+2000–U+200D`,
  `U+202F`, `U+3000`, `U+FEFF`) antes de medir o tamanho, e rejeitar caracteres
  de controle/formatação (quebra de linha, `U+202E`, que inverte o texto e
  permite "fantasiar" nomes).

### 2. Instabilidade do próprio teste (corrigida)

O controle negativo do verificador de ganhadores escolhia um ganhador com
`draw_seq` estritamente entre o 1º e o último sorteio; em 1 de 6 execuções não
havia nenhum. Agora o teste sorteia até haver ganhador e faz mais um sorteio.

### Observações (não falham testes; decisão do Tech Lead)

- Depois dos 75 sorteios, se a última etapa não fechou a cota, a sala continua
  `running` sem nada para sortear (`no_numbers_left`); só o organizador encerra.
- Erros do Postgres que fogem do contrato de códigos chegam crus ao cliente:
  `22P05` (texto com `\u0000` em nome/prêmio — barrado antes da função rodar),
  `22P02` (`p_room_id`/`p_request_id` que não é UUID, `p_expected_seq` não numérico).
  O frontend precisa de uma mensagem genérica para códigos desconhecidos.
- `card_no` pode ter lacunas e ser **reutilizado** no lobby: `create_cards` usa
  `max(card_no)+1`; remover o jogador que tem o maior número (ou reduzir
  `cards_per_player`) faz o próximo a entrar receber o mesmo número.
- Recusa de canal privado para não membro leva ~5 s (`CHANNEL_ERROR`) no Realtime local.

## Revisão de segurança das migrações (por gravidade)

Nenhuma falha crítica ou alta encontrada. Confirmado por teste: anon não lê nem
executa nada; só `SELECT` concedido (para `authenticated`), RLS em todas as
tabelas, nenhuma política de escrita, exatamente as 15 RPCs + 4 auxiliares de
política executáveis, toda função `SECURITY DEFINER` com `search_path=''`,
`engine` inacessível, `private` fora da API, `room_secrets` ilegível, hashes e
chaves fora de qualquer payload (API, Realtime, auditoria), canal privado
recusado a não membro e sem falsificação de presença/broadcast.

1. **Média — sem limites de abuso**: qualquer sessão anônima cria salas sem limite
   e uma sala aceita jogadores sem limite. Cada entrada gera cartelas, incrementa
   a versão e dispara um evento para todos os membros; `get_room_state` cresce com
   o número de jogadores. Um corpo de 5 MB em `p_config` também foi aceito
   (chaves desconhecidas são descartadas, mas o custo de parse existe).
   Sugestão: teto de jogadores por sala e de salas por usuário/hora; CAPTCHA no
   login anônimo em produção; limite de tamanho do corpo no gateway.
2. **Baixa — nomes/prêmios com caracteres invisíveis, de controle e bidi**
   (ver Falha 1): permitem nomes em branco e nomes "fantasiados" em listas de ganhadores.
3. **Baixa — identificadores estáveis visíveis a membros**: `players.user_id`,
   `draws.drawn_by`, `draws.request_id` e `rooms.created_by` (também no Realtime)
   expõem o UUID anônimo do aparelho, que é o mesmo em todas as salas (permite
   ligar a participação de um aparelho entre salas). Não dá acesso a nada.
4. **Baixa — por projeto**: girar a chave da TV não revoga TVs já conectadas;
   `get_room_by_code` revela nome/estado a qualquer autenticado que tenha o código
   (31⁶ ≈ 8,9·10⁸ códigos, sem limite de tentativas no banco).
5. **Informativo**: `private.is_member/is_host/can_read_card/can_use_topic` são
   `SECURITY DEFINER` executáveis por `authenticated` (necessário para a RLS);
   como `private` não está exposto, não são chamáveis pela API (testado).

## Pendências e riscos para o CI

- **`npm run test:e2e` vai falhar no CI até existir algum teste E2E**: com
  `e2e/` vazio o Playwright sai com código 1 ("No tests found"; confirmado com
  `--list`). Opções: fase B entregar testes, ou o dono do `package.json`/CI usar
  `--pass-with-no-tests` provisoriamente.
- `src/engine/sql-parity.test.ts` exige um PostgreSQL "puro" e é **pulado no CI**
  (o job `quality` não tem banco e o job `integration` não roda os unitários).
  `engine-extra.test.ts` cobre o motor SQL na pilha do Supabase no CI.

## Lacunas para a fase B (navegador)

- Fluxos de tela: criar sala, entrar pelo link/QR, lobby, sorteio, auto-pausa,
  retomada, ganhadores, modo TV, organizador em segundo aparelho com a chave.
- `useRoomSync` real: coalescência de snapshots, guarda de versão com eventos de
  mesma versão, estados `connecting/live/reconnecting/offline`, rede de segurança
  de 20 s, `visibilitychange`/`online`.
- Regra "sem cache de jogo no navegador": conferir que nada de jogo vai para
  `localStorage`/`sessionStorage`/IndexedDB/Cache API, que não há service worker,
  que as requisições usam `no-store` e que, offline, as ações ficam desabilitadas
  e os dados marcados como desatualizados.
- Recarregar a página e trocar de aba no celular (projeto `mobile`, Pixel 7).
- Mensagens em português para cada código de erro (e para erros desconhecidos).
- Toque duplo no botão "Sortear" (idempotência vista pela interface).
