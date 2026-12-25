# Relatório de testes — Bingo de Natal

Documento mantido pelo **Agente 05 (QA / Testes e Confiabilidade)**.

- **Fase A**: backend, motor, concorrência, segurança e Realtime, sempre contra a
  pilha **real** do Supabase local (Postgres + PostgREST + Auth + Realtime).
- **Fase B**: E2E no navegador (Playwright + Chromium), app de produção
  (`vite build` + `vite preview`, base `/bingo/`) contra a mesma pilha; revisão
  das mudanças do Tech Lead (`private.clean_text`, `limit_reached`, fim automático
  após 75 bolas) e aquecimento do Realtime para o CI.

Todos os números abaixo foram medidos em **24/12/2026 (UTC)**, na pilha local
(`http://127.0.0.1:54321`, banco `127.0.0.1:54322`). Nada foi estimado.

## Como rodar

```bash
npm run db:start                 # pilha local (aplica supabase/migrations)
npm run test:integration         # = vitest run --project integration (globalSetup aquece o Realtime)
npm run test:e2e                 # = playwright test (build + preview em :4173 automático)
npx vitest run --project unit src/engine   # motor (inclui paridade SQL se houver PG em :5432)
```

Variáveis (todas opcionais; o padrão é a pilha local):
`SUPABASE_URL`/`VITE_SUPABASE_URL`, `SUPABASE_ANON_KEY`/`VITE_SUPABASE_ANON_KEY`,
`SUPABASE_DB_URL` (ou `ENGINE_PG_URL`, que o CI define) para as consultas de auditoria,
`REALTIME_WARMUP_MS` (padrão 90000) para o aquecimento do Realtime.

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
| `tests/integration/global-setup.ts` | — | `globalSetup` do projeto integration: cria sala, assina o canal privado como membro e alterna pausa/retomada até chegar 1 evento (≤ 90 s); falha com mensagem clara se o Realtime nunca entregar (CI run 51675352871) |
| `tests/integration/security.test.ts` | 21 | anon, RLS por papel e tabela, escrita direta, auditoria do catálogo de privilégios, schemas internos, chaves, jogador removido, vazamento de segredos (agora tolerante a partida a frio, ≤ 30 s, exigindo evento em **todos** os membros), validação de entrada, `clean_text`, `limit_reached` (32 KB, 30 salas/24 h, 300 jogadores) |
| `tests/integration/realtime.test.ts` | 10 | campainha no canal privado, 40 assinantes em rajada, não membro, removido, presença, falsificação, reconexão (inclusive no meio dos sorteios), atualização da página, monotonicidade da versão |
| `tests/integration/engine-extra.test.ts` | 4 | motor SQL **na pilha do Supabase** (1000 cartelas, paridade TS, uniformidade) |
| `playwright.config.ts` | — | `webServer` = build + preview :4173; projetos `chromium` (tudo) e `mobile` (Pixel 7, só `@mobile`); 1 worker; retries 1 no CI |
| `e2e/helpers.ts` | — | aparelhos (1 contexto = 1 usuário anônimo; jogadores em Pixel 7), fluxos de tela (criar sala com padrão personalizado, entrar), leitura da bola/contagem/cartelas pelo DOM, `storageSnapshot`, segundo aparelho via supabase-js, `pg` só para conferência |
| `e2e/game.spec.ts` | 1 | partida completa: organizador + 5 jogadores + TV |
| `e2e/resilience.spec.ts` | 6 | recarregar, offline/online, clique duplo/triplo, queda no meio do sorteio, `/organizar` sem ser organizador, chave errada, isolamento de salas |
| `e2e/no-cache.spec.ts` | 3 | regra do dono do produto (§7.1): armazenamento, service worker, `no-store`, recarregar sem rede de RPC |
| `e2e/errors.spec.ts` | 7 (6 × 2 projetos + 1) | mensagens em português: código inexistente, `room_locked`, removido, sala encerrada, chave da TV errada, controle positivo de entrada atrasada; BUG do aviso de remoção |

Total: **54 testes de integração** em 5 arquivos e **23 execuções E2E** (17 testes
no `chromium` + 6 no `mobile`) em 4 arquivos.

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

## Resultados reais (fase A)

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

## Fase B — E2E no navegador

### O que cada spec prova

- **`game.spec.ts`** — organizador (desktop) cria sala com 3 etapas (padrão
  **personalizado** de 1 casa movido para 1º, linha, cartela cheia), vê a chave
  (botão só habilita após "Guardei a chave"), abre o painel; 5 jogadores (Pixel 7)
  entram pelo link de convite; TV abre pelo link da TV (`tv-code` = código).
  Conferido no banco: etapas e máscara gravadas; cartela de cada jogador na tela =
  `cards.numbers`. Depois de **cada** clique em "Sortear": o painel mostra a bola
  e a contagem iguais ao banco e as **7 telas** convergem para a mesma bola/contagem;
  `data-state` de toda casa = conjunto sorteado no banco. Primeiro ganhador:
  "Continuar" no painel, banner nos 5 jogadores, **"Você ganhou!" só no ganhador**,
  casa vencedora com `data-winning`, sobreposição da TV com a cartela, "Ver cartela"
  do organizador abre a cartela vencedora. Retomar → +3 sorteios em sincronia →
  Encerrar → "Partida encerrada" + resumo de ganhadores no painel e nos jogadores,
  "Fim de jogo! Feliz Natal!" na TV; nenhum erro de JavaScript nas páginas.
- **`resilience.spec.ts`** — (1) recarregar jogador e organizador no meio do jogo:
  mesmas 25 casas (número e estado), mesma bola/contagem, organizador continua com
  os controles e sorteia. (2) jogador e organizador offline (`setOffline`): faixa
  "Sem conexão…", "Sem conexão — aguarde para sortear.", Sortear/Pausar
  desabilitados; outro aparelho do organizador (chave via `claim_host`) sorteia 3×;
  a tela offline **não inventa estado** (mesma bola); de volta online converge sem
  recarregar (marcador em `window` preservado) e as casas batem com o banco.
  (3) `dblclick`, clique triplo, 3 cliques de mouse sem esperar e 3 `el.click()`
  síncronos na mesma tarefa → **exatamente +1** sorteio no banco em cada caso.
  (4) rede derrubada logo depois de a requisição `draw_next` sair (0 s e 2 s
  offline) → exatamente 1 sorteio, nenhum `request_id` duplicado, telas convergem.
  (5) estranho em `/organizar` vê "Recuperar acesso de organizador", sem
  controles; chave errada → "Chave inválida. Confira se copiou a chave completa.";
  chave certa → painel. (6) duas salas em paralelo (6 e 3 sorteios): cada jogador
  vê só a própria contagem/bola e as casas marcadas só com números da própria sala.
- **`no-cache.spec.ts`** — depois de uma partida (organizador + 2 jogadores + TV,
  5 sorteios): `localStorage` só com `sb-127-auth-token` em todos e, **só no
  aparelho do organizador**, `bingo:host-key:<CÓDIGO>` e `bingo:viewer-key:<CÓDIGO>`;
  nenhum valor com cara de estado de jogo; `sessionStorage`, IndexedDB e Cache
  Storage vazios; 0 service workers; recarregar sem rede falha
  (`ERR_INTERNET_DISCONNECTED`), ou seja, nada do app fica guardado offline.
  Todas as 17 RPCs do jogador (`get_room_by_code`, `join_room`, `get_room_state`)
  saíram com `Cache-Control: no-cache` e `Pragma: no-cache` (cabeçalhos que o
  Chromium só acrescenta para `cache: 'no-store'`/`reload` — Fetch spec), com
  resposta da rede, 0 servidas do cache HTTP (CDP `requestServedFromCache` /
  `fromDiskCache`); cada recarga faz um novo `get_room_state`. Com
  `get_room_state` bloqueado na recarga: sem bola, sem contagem e sem cartela
  (nunca os números antigos), tela de carregamento/erro; o organizador sorteia
  nesse meio-tempo e, liberada a rede, o jogador mostra o estado **novo** do banco.
- **`errors.spec.ts`** (`@mobile`: roda no desktop e no Pixel 7) — "O código tem 6
  letras e números."; código inexistente (formulário e link direto) → "Sala não
  encontrada" + "Confira o código ou peça um novo link ao organizador.";
  `room_locked` → "A partida já começou" + "…não aceita novos jogadores." + "Peça
  para acompanhar pela TV."; entrada atrasada ligada → entra com 25 casas
  (controle positivo); removido pelo painel → "Você saiu da sala" + "Você foi
  removido desta sala pelo organizador." (e de novo ao tentar entrar após
  recarregar); sala encerrada → "Esta partida já acabou" + "Esta partida já foi
  encerrada."; TV com chave errada → "Chave inválida".

### Resultados reais (`npm run test:e2e`)

| Execução (UTC) | Resultado | Duração |
|---|---|---|
| 1 — 22:25 | 22 ✔ / 1 ✘ (BUG aviso de remoção) | 2 min 6 s (inclui build) |
| 2 — 22:27 | 22 ✔ / 1 ✘ (o mesmo BUG) | 2 min 7 s |
| 3 — 22:30, `CI=1` (retries 1, relatório HTML, servidor novo) | 22 ✔ / 1 ✘ (o mesmo BUG, também na nova tentativa) | 2 min 55 s |

**Instabilidade: nenhuma** nas 3 execuções completas nem nas execuções
isoladas de cada arquivo durante o desenvolvimento (fora a falha de propósito).

Integração depois das mudanças (2 execuções, 22:29 e 22:34): **52 ✔ / 2 ✘** (os 2
BUGs abaixo), 44 s; aquecimento do Realtime: 1º evento em 551 ms / 209 ms
(pilha já aquecida). Unitários: **186/186**. `tsc` (strict) e `oxlint` limpos em
`tests/`, `e2e/`, `playwright.config.ts`, `vite.config.ts`; `npm run typecheck` ok.

### Métricas E2E (`[metrics]`)

- Sorteios até o 1º ganhador (etapa de 1 casa): 3, 8 e 5.
- Convergência das 7 telas depois que o painel mostrou a bola: mediana 11–134 ms,
  máximo 112–893 ms.
- Convergência ao voltar online: 111–120 ms.
- Cliques rápidos → sorteios: `dblclick` +1; triplo +1; 3 cliques de mouse +1;
  3 cliques síncronos +1 (os excedentes recebem `stale_seq` no servidor).
- Tela "Você saiu da sala" depois da remoção: **18,5 s** (sempre; é o poll de 20 s).

## Falhas encontradas

Testes `BUG:` **falham de propósito** até a correção (o Tech Lead corrige; o QA
não altera `src/**` nem `supabase/migrations/**`).

### Abertas (fase B)

**B1. BUG (baixa, UX) — o jogador removido só descobre no poll de 20 s**
- Teste: `e2e/errors.spec.ts › BUG: a removed player is told in real time (≤ 8 s), not only at the 20 s poll`.
- Reprodução: jogador entra no lobby; organizador chama `remove_player`.
- Esperado: "Você saiu da sala" em poucos segundos (campainha do Realtime, como as demais mudanças).
- Obtido: 18,5 s em todas as execuções. `remove_player` incrementa a versão, mas o
  jogador já não é membro (`rooms_select_member` → `is_member`), então a RLS filtra
  o evento e só o poll de 20 s (`useRoomSync`) traz o `player_removed`.
  Sugestão: tratar `CHANNEL_ERROR`/perda de acesso ao canal como gatilho de refetch,
  ou avisar por outro meio (ex.: refetch quando o canal privado é recusado).

**B2. BUG (baixa, contrato) — configuração > 32 KB devolve `invalid_config`, não `limit_reached`**
- Teste: `security.test.ts › security: anti-abuse limits (limit_reached) › BUG: config larger than 32 KB must be refused with limit_reached …`.
- Reprodução: `create_room(p_config => {…config válida…, "padding": "x"×40000})`
  (idem `update_room_config`).
- Esperado: `limit_reached` (docs/architecture.md §4: "limites anti-abuso: … configuração ≤ 32 KB").
- Obtido: `invalid_config` (`octet_length(p_config::text) > 32768` em `20261224000300_rpc.sql`).
  Ou o código ou a documentação deve mudar; a mensagem mostrada ao usuário também muda.

**B3. BUG (baixa) — quebra de linha/tab no nome cola as palavras**
- Teste: `security.test.ts › security: input validation › BUG: newline / tab in a name collapse to a single space …`.
- Reprodução: `join_room(p_name => E'Ana\nMaria\tSilva')`.
- Esperado: `Ana Maria Silva` (pedido de QA: "newline collapse").
- Obtido: `AnaMariaSilva` — `private.clean_text` **remove** `U+0000–U+001F`
  em vez de convertê-los em espaço. Sugestão: mapear `\n`, `\r`, `\t` para espaço
  antes de remover os demais controles.

### Corrigidas

**A1. Nomes visualmente vazios** (NBSP, ZWSP, U+3000, U+2007+U+202F, BOM,
U+202E, `\n\t`) — corrigido por `private.clean_text`. O teste foi renomeado para
`visually blank names … are rejected with invalid_name` e passa; o novo teste
`clean_text: …` confere o valor gravado: U+202E/U+202C removidos, ZWSP/ZWJ
removidos, NBSP/U+3000/U+2007 viram espaço, espaços repetidos colapsam, BOM
removido; nome da sala, prêmio e nome do padrão passam pela mesma limpeza.

**Limites anti-abuso** (antes: risco médio "sem limites"): confirmados por teste —
30 salas por sessão em 24 h (a 31ª → `limit_reached`; outra sessão não é afetada),
300 jogadores por sala (o 301º → `limit_reached`; quem já está na sala reentra
normalmente; 300 logins + entradas em ~2 s), configuração de ~30 KB aceita.

### Instabilidade do próprio teste (fase A, corrigida)

O controle negativo do verificador de ganhadores escolhia um ganhador com
`draw_seq` estritamente entre o 1º e o último sorteio; em 1 de 6 execuções não
havia nenhum. Agora o teste sorteia até haver ganhador e faz mais um sorteio.

### Observações (não falham testes; decisão do Tech Lead)

- ~~Depois dos 75 sorteios a sala continuava `running`~~ — agora encerra sozinha
  (`audit` `no_numbers_left`); expectativas de integração ajustadas pelo Tech Lead.
- Cliques síncronos repetidos em "Sortear" (mesma tarefa do navegador) passam pela
  trava `drawing` (estado React ainda não atualizado) e geram 2 requisições extras
  com o mesmo `expected_seq`; o servidor recusa com `stale_seq` (nenhum número
  extra), mas o organizador pode ver o aviso "Outro número acabou de ser sorteado".
  Só acontece com cliques programáticos; cliques reais (duplo/triplo) não disparam.
- Um jogador removido que recarrega a página vê o formulário de entrada (o
  `get_room_by_code` não diz "removido"); só ao tentar entrar recebe "Você saiu da sala".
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

1. ~~**Média — sem limites de abuso**~~ (fase B: limites de 30 salas/24 h,
   300 jogadores/sala e 32 KB de configuração implementados e testados; restam
   CAPTCHA no login anônimo e limite de corpo no gateway). Texto original: qualquer sessão anônima cria salas sem limite
   e uma sala aceita jogadores sem limite. Cada entrada gera cartelas, incrementa
   a versão e dispara um evento para todos os membros; `get_room_state` cresce com
   o número de jogadores. Um corpo de 5 MB em `p_config` também foi aceito
   (chaves desconhecidas são descartadas, mas o custo de parse existe).
   Sugestão: teto de jogadores por sala e de salas por usuário/hora; CAPTCHA no
   login anônimo em produção; limite de tamanho do corpo no gateway.
2. ~~**Baixa — nomes/prêmios com caracteres invisíveis, de controle e bidi**~~
   corrigido por `private.clean_text` (ver A1; resta B3).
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

- **Realtime a frio** (run 51675352871: assinantes com 0 eventos numa pilha recém
  iniciada): resolvido com `tests/integration/global-setup.ts` (ligado em
  `vite.config.ts` → projeto `integration` → `globalSetup`) e com o teste de
  vazamento de segredos tolerante a atraso inicial (≤ 30 s, alternando
  pausa/retomada até **cada** membro receber um evento, e depois exigindo a pausa
  final com `last_draw_seq = 10` em todos). Testado também o caminho de falha
  (`REALTIME_WARMUP_MS=1` → erro claro e saída 1). O projeto `unit` não é afetado.
- **Enquanto houver testes `BUG:` abertos o job `integration` fica vermelho** e,
  como `test:e2e` é o passo seguinte, **o E2E nem roda no CI** até B2/B3 serem
  corrigidos (ou o passo de integração usar `continue-on-error`/`if: always()`).
  O próprio E2E também fica vermelho por B1.
- O CI precisa de `pg` e de `ENGINE_PG_URL` no E2E (já exportado no passo de
  status) e do Chromium (`npx playwright install --with-deps chromium`). Localmente
  foi usado o Chromium pré-instalado (`/opt/pw-browsers`, revisão 1243 = a do Playwright 1.63).
- `src/engine/sql-parity.test.ts` exige um PostgreSQL "puro" e é **pulado no CI**.
- **Migração editada no lugar**: `clean_text`, `limit_reached` e o fim automático
  foram escritos dentro de `20261224000300_rpc.sql` já existente; um banco que já
  aplicou essa versão (produção) **não** recebe as mudanças com `supabase db push`.
  Precisa de uma migração nova (ou reaplicação manual) antes de publicar.

## Critérios de aceite

| # | Critério | Situação | Teste(s) que provam |
|---|---|---|---|
| 1 | Sala criada | ✔ | `e2e/game.spec.ts` (tela Criar sala → chave → painel; etapas/máscara no banco); `security.test.ts` (validação de config, limites) |
| 2 | Link de convite | ✔ | `e2e/game.spec.ts` (5 jogadores entram pelo `invite-link`; TV pelo `tv-link`); `errors.spec.ts` (link para código inexistente) |
| 3 | Diversos jogadores entram | ✔ | `e2e/game.spec.ts` (5 contextos = 5 usuários anônimos); `multiplayer.test.ts` (40 simultâneos); `security.test.ts` (300 por sala) |
| 4 | Cada um recebe cartela | ✔ | `e2e/game.spec.ts` (cartela na tela = `cards.numbers` de cada jogador); `multiplayer.test.ts`, `engine-extra.test.ts` (cartelas válidas e distintas) |
| 5 | Organizador inicia sorteio | ✔ | `e2e/game.spec.ts` ("Começar partida", "Sortear"); `resilience.spec.ts` (só o organizador: `/organizar` sem chave e chave errada); `concurrency.test.ts` (sorteio sem privilégio) |
| 6 | Todos veem o mesmo número simultaneamente | ✔ | `e2e/game.spec.ts` (7 telas iguais após cada sorteio, mediana ≤ 134 ms); `multiplayer.test.ts` (40 × 75 snapshots); `realtime.test.ts` |
| 7 | Cartelas atualizam automaticamente | ✔ | `e2e/game.spec.ts` (`data-state` = sorteios do banco após cada bola); `resilience.spec.ts` (após offline e em 2 salas) |
| 8 | Padrões identificados corretamente | ✔ | `e2e/game.spec.ts` (padrão personalizado: ganhador, casa `data-winning`); `multiplayer.test.ts` (três verificações independentes); `src/engine/*.test.ts` |
| 9 | Ganhadores validados no backend | ✔ | `multiplayer.test.ts`/`concurrency.test.ts` (SQL + TS + simulação exata das regras); `e2e/game.spec.ts` (banner = tabela `winners`) |
| 10 | Pausar e retomar | ✔ | `e2e/game.spec.ts` (auto-pausa no ganhador → "Continuar"); `resilience.spec.ts` (Pausar desabilitado offline); `concurrency.test.ts` (pausa × sorteio) |
| 11 | Atualizar a página não perde progresso | ✔ | `e2e/resilience.spec.ts` (jogador e organizador); `no-cache.spec.ts` (recarga sempre busca o banco); `realtime.test.ts` |
| 12 | Múltiplas salas independentes | ✔ | `e2e/resilience.spec.ts` (2 salas na interface); `concurrency.test.ts` (5 salas × 75 sorteios) |
| 13 | Testes de concorrência aprovados | ✔ | `concurrency.test.ts` (11/11); `e2e/resilience.spec.ts` (clique duplo/triplo e queda no meio do sorteio → exatamente 1 número) |
| 14 | Publicado e acessível | **cumprido** (25/12/2026) | Deploy run 51693198948: smoke em produção — `https://alcdesg.github.io/bingo/` HTTP 200 com título + asset JS HTTP 200; login anônimo no Supabase de produção OK; RPC `get_room_by_code` responde `room_not_found`; `rooms` não legível sem sessão. Esquema de produção com checksums idênticos ao banco testado (docs/deploy.md §8.1). Partida completa em produção com aparelhos reais: não automatizada daqui (sandbox sem acesso a `*.github.io`/`*.supabase.co`) |

Regra do dono do produto (§7.1, sem cache de jogo no navegador): ✔ —
`e2e/no-cache.spec.ts` (3 testes) + `resilience.spec.ts` (offline desabilita ações, sem estado inventado).

## Riscos restantes

- B1–B3 abertos (baixa gravidade) e a migração editada no lugar (alto impacto se
  for a produção sem migração nova).
- O E2E cobre Chromium (desktop e emulação Pixel 7); Safari/iOS e Firefox não
  foram testados (o CI só instala Chromium).
- Rede ruim real (latência alta, perda parcial) não foi simulada; só offline total.
- Os limites (30 salas/24 h) são por sessão anônima: um script que cria sessões
  novas contorna o limite sem CAPTCHA.
