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

## Fase C (25/12) — marcação manual, etapas esgotadas, sons

Escopo: migração `20261225000100_marking_stage_fix.sql` (etapa concluída por
esgotamento, restrição de repetidos que cai quando todos já ganharam,
`rooms.manual_marking`, `cards.marked_mask`, `public.mark_cell`) e a interface do
commit `8d1286c` (modelos rápidos, cartela tocável, sons). Medido em **25/12/2026
(UTC)** na pilha local. Só resultados reais.

### Arquivos novos / alterados

| Arquivo | Testes | O que cobre |
|---|---|---|
| `tests/integration/stages-patterns.test.ts` | 11 | **A** cada padrão paga só o próprio padrão (A1–A3); **B** correção da sala 7FZA5T e casos de borda (B1–B8) |
| `tests/integration/manual-marking.test.ts` | 12 | **C** `mark_cell`: permissões, estados, entradas, só o marcado vale, marcação vencedora, versão/campainha, persistência, privacidade, concorrência; **D** desempenho; 1 teste `BUG:` |
| `tests/integration/helpers.ts` | — | `config()` envia `manual_marking:false`; `simulateRoom` implementa as regras novas (esgotamento + restrição que cai); `stageTimelineProblems` (nenhum ganhador fora da etapa ativa, ordem das etapas, 1 auditoria `stage_completed` por etapa com motivo válido); `markCell`, `dbCards`, `dbDraws`, `firstMatchSeq`, `percentile`; `playGame` retoma uma sala que já começa pausada |
| `e2e/phase-c.spec.ts` | 4 | modelos rápidos + só cartela cheia; marcação manual ponta a ponta; etapa presa pela interface; sons |
| `e2e/helpers.ts` | — | `createRoomUI({ manual, autoPause })`, `submitCreateUI`, `AUDIO_PROBE` (init script que conta `OscillatorNode.start()` por tarefa) e `soundsPlayed` |

### As 4 falhas pré-existentes (revisadas uma a uma)

| Teste | Veredito | Mudança |
|---|---|---|
| concurrency "5 rooms play complete games in parallel" (esperava 75 sorteios) | **Concordo**: etapa final `full` cota 50 > 12 jogadores agora fecha quando os 12 ganham | aceita N ≤ 75 sorteios contíguos e distintos, exige `game_finished` no sorteio N (motivo `all_stages_completed` se N < 75), mantém SQL + simulação |
| multiplayer "auto-pause … quota is not full" (esperava 75) | **Concordo**: cota 50, 5 jogadores, sem repetidos → fecha quando os 5 ganham | exige 5 ganhadores, sorteios = seq do último ganhador, etapa `completed`, auditoria `stage_completed/no_eligible_players` + `game_finished/all_stages_completed` no mesmo seq |
| security catálogo (15 RPCs) | **Concordo** | `mark_cell` entrou na lista (16 RPCs; também no teste "anon não chama nenhuma RPC"); `private.stage_eligible_left` verificado **não** executável por anon, authenticated nem PUBLIC, e não exposto em `public` |
| security colunas de `rooms` no Realtime | **Concordo**: `manual_marking` é um booleano de configuração | coluna adicionada + `typeof === 'boolean'` |

Além disso, `simulateRoom` (verificador independente) foi atualizado para as regras novas; com ele todas as partidas antigas e novas batem com o banco.

### A. Padrões — PASS

- **A1** modelo real `PRESETS['cheia']` ("Só cartela cheia"), 8 jogadores × 6 cartelas (48), sorteio a sorteio: nenhum ganhador enquanto nenhuma cartela está cheia. Medido: 4 cantos completos pela 1ª vez na bola 36, linha na 27, X na 56; **27 sorteios com cantos completos e nenhum prêmio**; 1ª cartela cheia (= ganhador, menor `card_no` do jogador) na bola 63, sala `finished`.
- **A2** uma sala por padrão (11 do catálogo + personalizado "+"), 6 jogadores × 3 cartelas, cota 50: para cada jogador, `draw_seq` do prêmio = primeiro sorteio em que **aquele** padrão fecha numa cartela dele; completo em `draw_seq` e **incompleto** em `draw_seq − 1`; máscaras no banco = catálogo. Outros padrões fecharam antes sem prêmio (ex.: `full` 58 vezes, `letter_l` 44, `four_corners` 24). Cada sala termina no sorteio do último ganhador (`no_eligible_players`).
- **A3** 12 partidas mistas (2–5 etapas, todos os padrões, auto-pausa on/off, repetidos on/off, desempate all/random): 113 ganhadores (11 por sorteio de desempate), SQL + simulação + snapshot + linha do tempo sem nenhuma divergência; nenhum ganhador com etapa pendente/fora do intervalo de ativação–conclusão.
- Conclusão sobre "as quinas pontuaram na cartela cheia": **não reproduz** — nenhuma etapa paga outro padrão.

### B. Etapas esgotadas (7FZA5T) — PASS

- **B1** modelo Natal real (linha cota 3, cantos, X, cheia), 2 jogadores, auto-pausa OFF, 8 partidas: todas jogaram as 4 etapas em ordem e terminaram `finished/all_stages_completed` no sorteio em que a etapa 4 fechou (bolas 74, 72, 73, 72, 69, 74, 75, 73). Etapa 1: 2 ganhadores, `no_eligible_players`; etapas 2–4: `quota_reached`; nas etapas 2–3 (sem repetidos) os ganhadores são jogadores que já ganharam (restrição caiu).
- **B2** idem com auto-pausa ON e retomadas, 6 partidas (fim nas bolas 68, 71, 73, 59, 72, 72); `auto_paused` ≥ 3 e `game_resumed` = `auto_paused`.
- **B3** cota 5 > 3 jogadores com desempate `random`: 3 ganhadores `auto`, fecha por esgotamento, etapa 2 ativada no mesmo seq.
- **B4** desempate `random` real: 6 candidatos para 2 vagas → 2 `tie_random`, auditoria `tie_break` com os 6.
- **B5** jogador removido no lobby não conta como elegível; remover durante a partida → `invalid_state` (logo "removido no meio da etapa" não é possível pela API).
- **B6** entrada atrasada: (a) com 1 de 3 vagas preenchida, o atrasado entra e a etapa só fecha com A, B e C (`quota_reached`); (b) A e B fecham a etapa 1 por esgotamento, C entra na pausa → na etapa 2 (sem repetidos) **só C pode ganhar** (ex.: A/B tinham os cantos nas bolas 57/59, C levou na 59). Rodado 3× seguidas, sempre PASS.
- **B7** etapa com 0 ganhadores nunca fecha por esgotamento (sala sem jogadores vai até a bola 75, `no_numbers_left`).
- **B8** A ganha a etapa 1; etapa 2 cota 3 sem repetidos → só B pode, B ganha e a etapa fecha com 1 ganhador (`no_eligible_players`); A **não** é readmitido (ver observação O2).

### C. Marcação manual — PASS (1 BUG)

- Permissões: outro jogador, organizador, TV, não membro e cartela inexistente → `not_member`; anon → `42501`; nenhuma escrita. Lobby e sala automática → `invalid_state` (máscara intacta, sala automática continua ganhando sozinha e termina com todas as máscaras = 4096); pausada → permitido; encerrada → `room_finished`.
- Entradas: número não sorteado → `number_not_drawn`; índice −1/25/100/null e `p_marked` null → `invalid_state`; índice 12 não muda nada (nem desmarca); desmarcar funciona; marcar 2× (sequencial e em paralelo) é idempotente; UPDATE direto em `cards` pela API é recusado.
- Só o marcado vale: 75 bolas, 4 jogadores × 2 cartelas, ninguém marca → 0 ganhadores (todas as cartelas estavam cheias pelos sorteios).
- Marcação vencedora: 3 cantos → `new_winners 0`, `version` inalterada, **nenhuma campainha** em 1,5 s; 4º canto → `new_winners 1`, versão sobe, ganhador gravado no seq atual, sala `paused/stage_won`, campainha no outro jogador em **360 ms**; snapshot do outro mostra `winner_cards[].marked_mask`; desmarcar depois mantém o prêmio; recarregar (nova sessão restaurada) devolve as marcações do banco. Quem não marcou não ganha, mesmo com os cantos sorteados.
- Privacidade: outro jogador e TV não leem `marked_mask` alheio (tabela e snapshot); o organizador lê todas as cartelas (por desenho, RLS "dono OU organizador OU vencedora").
- Pausa: marcações feitas com a sala pausada não são avaliadas na hora; ao retomar entram juntas e a regra de desempate vale (all: 2 ganham com `tie_size 2`; random: 1 `tie_random`).
- Concorrência: 5 salas, 4 jogadores completando os cantos na mesma bola e marcando em paralelo → exatamente a cota (1/2/1/2/3) de ganhadores, sem duplicados, todas as chamadas concluídas (sem deadlock), quem recebeu `new_winners>0` = quem ganhou. Toque duplo vencedor → 1 ganhador. Organizador sorteando a partida inteira enquanto 10 jogadores marcam tudo em paralelo: 437 marcações, 6 ganhadores, só erros `room_finished` (14, depois do fim), máscara ∩ sorteados de cada ganhador completa o padrão, cota respeitada.

### D. Desempenho — PASS

30 jogadores × 2 cartelas, cada um com 1 `mark_cell` por bola, sorteio da bola seguinte em paralelo com as marcações, partida inteira (modelo Natal, manual):

| Execução | Bolas | `mark_cell` p50 / p95 / máx | `draw_next` p50 / p95 / máx |
|---|---|---|---|
| suíte do arquivo | 70 (2100 marcações) | 75,7 / 177,5 / 224,7 ms | 22,6 / 166,4 / 190,1 ms |
| reexecução | 66 (1980 marcações) | 57,6 / 99,8 / 122,2 ms | 14,8 / 37,0 / 82,3 ms |

### E2E (`e2e/phase-c.spec.ts`) — PASS

1. **Modelo rápido**: desligar "Pausar quando alguém ganhar", ligar "Entrar depois do início", +1 cartela, tocar "Só cartela cheia" → aplica na hora, sem diálogo, 1 etapa, `aria-pressed=true`, "Vai ser jogado: Só cartela cheia (1 etapa)", opções mantidas; no banco só `full` (cota 1) e as opções escolhidas. Partida (1 jogador na tela + 3 pela API, 8 cartelas): nenhum ganhador antes da 1ª cartela cheia; cantos completos sem prêmio em 16/28/33 sorteios e linha em 25/37/35 (3 execuções); fim na 1ª cartela cheia (bolas 67/70/69).
2. **Marcação manual** (organizador, Lia em Pixel 7, Mel desktop, TV): `data-mode=manual`, dica visível, nenhum carimbo antes de marcar (células sorteadas com `data-drawn`, `data-state=open`, sem anel de último); toque em número não sorteado → toast "Esse número ainda não saiu.", continua `open`, banco 4096; toque em sorteado com a RPC atrasada 1,5 s → `data-pending` e **sem carimbo** até o banco responder, depois `marked`/`aria-pressed=true` e o bit no banco; Mel tinha o número do padrão sorteado e não ganhou; Lia marca → "Você ganhou!" nela, faixa na Mel, no organizador e na TV; desmarcar mantém o prêmio; recarregar mantém as marcações; localStorage/sessionStorage só `sb-*` (sem marcações), sem IndexedDB/Cache/SW.
3. **Etapa presa**: modelo Natal, auto-pausa off, 2 jogadores → as 4 etapas `completed`, 2 ganhadores na etapa 1, `all_stages_completed` (bolas 74/73/75); o painel mostra a etapa atual do banco após cada sorteio.
4. **Sons**: TV mostra "Ativar som" até o toque; 1 "plim" por bola em cada aparelho, fanfarra (`my_win`) só no(s) aparelho(s) ganhador(es), jingle nos demais; "Desligar som" silencia (nenhum som na bola seguinte) e "Ligar som" volta; recarregar volta a "Desligar som" (não persiste); nenhum arquivo de áudio baixado.

### Suítes completas (25/12)

| Comando | Resultado |
|---|---|
| `npm run test:integration` (2×) | **76 passed, 1 failed** (o `BUG:` abaixo) em 77 — idêntico nas duas, 66 s e 68 s |
| `npm test` | 179 passed, 35 skipped (paridade SQL sem PG em :5432) |
| `CI=1 npx playwright test --trace off` (2×) | **27 passed**, 0 flaky (4,9 min e 4,7 min) |

Uma execução intermediária do E2E falhou no teste de sons por um defeito **do próprio teste** (agrupava osciladores por proximidade de 3 ms; com a máquina carregada um som virou 2+4); corrigido agrupando por tarefa síncrona (microtask) e reexecutado.

### Falhas encontradas (Fase C)

**C-BUG-1 (média) — marcação manual: a bola 75 encerra a partida na hora, ninguém consegue marcá-la.**
Teste: `manual-marking.test.ts › C7 › BUG: manual marking — ball 75 ends the game instantly…` (falha de propósito).
Reprodução: sala manual, etapa "Cartela cheia", 1 jogador que marca cada número assim que sai; quando o último número que falta na cartela é a 75ª bola, `draw_next` (seq 74→75) devolve `room_status: finished` (`private.advance`: "75 números sorteados e a sala ainda em jogo → fim") e `mark_cell` responde `room_finished`; 0 ganhadores. Na marcação automática essa cartela ganharia na bola 75. Pela mesma regra (dedução do código, não testada à parte), quem ainda não marcou as bolas anteriores perde a chance se o organizador sortear a 75ª rápido. Estimativa combinatória (não medida): com 2 jogadores e 1 cartela cada, ~7–11 % das partidas têm as duas cartelas dependendo da última bola → a "Cesta de Natal" fica sem dono. Reproduzido em 3 de 3 execuções (encontrado na 1ª, 3ª e 4ª sala tentada). Sugestão: na sala manual não encerrar sozinho na bola 75 (deixar o organizador encerrar, ou dar um prazo/encerrar só quando nenhuma etapa puder mais ser ganha).

### Observações (não são falhas; decisão do Tech Lead/dono do produto)

- **O1** Entrada atrasada reativa "quem já ganhou não concorre": se todos já ganharam e alguém entra depois, numa etapa sem repetidos só o atrasado pode ganhar (B6b). Coerente com §3, mas pode surpreender.
- **O2** Esgotamento usa a regra de repetidos avaliada **antes** do prêmio: A ganhou a etapa 1; na etapa 2 (sem repetidos, cota 3) B ganha e a etapa fecha — A não é readmitido, embora depois do prêmio de B "todos já ganharam" (B8). Vale escrever isso em docs/rules.md §3.
- **O3** O organizador lê `marked_mask` de todas as cartelas (RLS existente). Ok para conferência; só registrar.
- **O4** Entrada atrasada não avalia a etapa no `join_room`: o prêmio de quem entra com o padrão pronto sai no sorteio seguinte (pré-existente).
- **O5** Na sala manual, marcações durante a pausa só contam ao retomar e viram empate entre si (pode ser desejado: "conferência" durante a pausa).

### Critérios desta fase

| Item | Situação |
|---|---|
| Cada padrão paga só o próprio padrão (incl. "Só cartela cheia") | ✔ A1–A3, E2E 1 |
| Sala 7FZA5T não trava mais (com e sem auto-pausa) | ✔ B1, B2, E2E 3 |
| Casos de borda das etapas | ✔ B3–B8 |
| Marcação manual (servidor) | ✔ C, exceto **C-BUG-1** |
| Marcação manual (interface) | ✔ E2E 2 |
| Sons | ✔ E2E 4 |
| Desempenho com 30 jogadores marcando | ✔ D (p95 `mark_cell` ≤ 178 ms) |

## Fase D (26/12) — temas por sala, navegação/CX, celular

Escopo: migração `20261226000100_room_theme.sql` (`rooms.theme`, `private.cfg_theme`,
`get_room_state.room.theme`, `get_room_by_code.theme`) e a interface do commit `865e3b2`
(8 temas, identidade neutra "Bingo", voltar/cancelar em todas as telas, ajustes de celular).
Medido em **26/12/2026 (UTC)** na pilha local (Supabase local + `vite preview`, Chromium do
Playwright). Só resultados reais; os números abaixo saíram dos logs `[metrics]` das execuções.

### Arquivos novos / alterados

| Arquivo | Testes | O que cobre |
|---|---|---|
| `tests/integration/themes.test.ts` (novo) | 10 | **A** padrão `classico` sem `theme` (cliente antigo) e com `null`; os 8 temas gravados e devolvidos por `get_room_state` e `get_room_by_code` (para quem **não** é membro) + auditoria; desconhecido/maiúsculas/espaços/vazio/número/booleano/lista/objeto → `invalid_config` sem criar sala; restrição `rooms_theme_valid` no banco; troca pelos 8 valores no lobby (versão sobe, cartelas intactas); update sem `theme` → `classico`; inválido no update não muda nada; não organizador → `not_host`; em jogo/pausa → `invalid_state`; encerrada → `room_finished`; Realtime leva o tema novo; catálogo (`private.cfg_theme` não executável por anon/authenticated/PUBLIC, coluna NOT NULL default `classico`) |
| `tests/integration/security.test.ts` | — | colunas de `rooms` no Realtime: `theme` entrou (texto de configuração, não é segredo; valor `classico`) |
| `e2e/phase-d-themes.spec.ts` (novo) | 3 + 1 `BUG:` | **B1** seletor/prévia/nome sugerido/tela continua `classico`/sala gravada; **B2** tema ao vivo em convite, jogador, painel e TV; troca no lobby sem recarregar; fora da sala `classico`; nada no armazenamento; **B3** os 8 temas: convite antes de entrar, saudação, fim na TV e **contraste WCAG medido no navegador** |
| `e2e/phase-d-nav.spec.ts` (novo) | 7 + 1 `BUG:` | **C1** Criar sala (Cancelar/‹ Início, confirmação, valores mantidos, `beforeunload`); **C2** voltar de todas as telas (tabela abaixo); **C3** guarda da chave; **C4** jogador sai e volta com as mesmas cartelas; **C5** organizador sai em jogo e volta; **C6** voltar do navegador em `?etapas`; **C7** "Voltar ao início" no carregamento após 8 s |
| `e2e/phase-d-mobile.spec.ts` (novo) | 3 + 3 `BUG:` | **D1** 8 telas × 320×640, 360×740, 390×844, 740×360; **D3** idem no aparelho do projeto (`@mobile` = Pixel 7 412×839; no projeto chromium 1280×720); **D4** TV 1920×1080 (clássico, natal, páscoa) sem sobreposição; capturas em `/tmp/claude-0/s/338338211025/scratchpad/qa-d/` |
| `e2e/game.spec.ts` | — | prêmio `Cesta de Natal` → `Prêmio principal`; fim na TV de sala clássica = "Fim de jogo! Obrigado por jogar!" e **nenhum** "Feliz Natal" (renomeações intencionais) |
| `e2e/phase-c.spec.ts` | — | "Vai ser jogado: Padrão (4 etapas)" (rótulo renomeado; id `natal` mantido) |
| `e2e/no-cache.spec.ts` | — | armazenamento: também recusa `"theme"` e nomes de tema em localStorage/sessionStorage |

### As 3 falhas pré-existentes (revisadas)

| Teste | Veredito |
|---|---|
| security "colunas públicas de `rooms` no Realtime" | **Concordo**: `theme` é texto de configuração com CHECK de 8 valores; o mesmo teste continua provando que nenhum hash/chave sai do servidor |
| game.spec prêmio `Cesta de Natal` + "Fim de jogo! Feliz Natal!" | **Concordo** (renomeação pedida); o teste agora também exige que o texto de Natal **não** apareça no tema clássico |
| phase-c "Natal (padrão)" | **Concordo** ("Padrão") |

### A. Servidor — PASS

10/10 em `themes.test.ts`, nas duas execuções completas. Observação: um `theme` com `\u0000`
é recusado antes da função pelo próprio Postgres (`unsupported Unicode escape sequence`) —
o teste usa `\u200b` (recusado com `invalid_config`).

### B. Temas na interface — PASS (1 BUG)

- **B1**: os 8 cartões (`[data-theme-option]`), rádio por nome; a cada escolha `data-preview-theme` = tema, a prévia tem `data-theme` do tema, o nome sugerido muda (Nosso bingo → Bingo de Natal → … → Bingo de Aniversário) e o `<html>` continua `classico`; setas do teclado trocam o rádio; nome próprio é mantido ao trocar o tema; sala criada com `theme='pascoa'` no banco; o painel passa a `pascoa`.
- **B2**: sala `natal` → convite (antes de entrar), jogador (Pixel 7), painel e TV com `data-theme="natal"`; "🎄 Você está dentro, Lia!". Em "Editar etapas e tema" a escolha "Verão" muda só a tela do organizador (prévia); jogador/TV/banco continuam `natal` por 1,5 s. Depois de "Salvar" ("Alterações salvas!"): jogador **430 / 432 ms**, TV **432 / 434 ms** (execuções 1 / 2) — sem recarregar (marcador em `window` sobreviveu nos 3 aparelhos); título do lobby vira "☀️ Você está dentro, Lia!". `/`, `/criar`, `/recuperar` e 404 → `classico`; voltar da sala para o início pelo app → `classico`. Nenhuma chave/valor com tema em localStorage/sessionStorage; sem IndexedDB/Cache/SW.
- **B3**: para cada um dos 8 temas: convite com o tema antes de entrar, saudação exata da tabela §11.3 e fim na TV exato (e nenhum dos outros 7 textos de fim).
- **Contraste** (medido no navegador: cor calculada de cada texto visível, fundo composto de `<html>` até o elemento incluindo camadas com transparência e grupos de `opacity`; controles desabilitados isentos; 352–357 textos por tema nas telas convite, lobby, jogador em jogo, painel em jogo e TV). Limite 4,5 (3 para texto grande):

| Tema | corpo/fundo | botão primário | `muted` (mín.) | letras B-I-N-G-O (mín.) | carimbos (mín.) | menor de todos (fora "Últimos") |
|---|---|---|---|---|---|---|
| Clássico | 16,24 | 7,90 | 5,98 | 5,49 | 6,27 | 4,75 ("Ao vivo") |
| Natal | 14,57 | 7,75 | 5,10 | 5,49 | 5,49 | 4,76 ("Ao vivo") |
| Ano Novo | 16,35 | 13,60 | 5,84 | 5,47 | 5,47 | 4,74 ("Ao vivo") |
| Páscoa | 15,69 | 7,64 | 5,78 | 5,28 | 5,28 | 4,83 ("Ao vivo") |
| Festa Junina | 15,36 | 6,37 | 5,65 | 5,13 | 5,13 | 4,77 ("Ao vivo") |
| Verão | 14,38 | 5,59 | 5,62 | 5,00 | 5,57 | 4,85 ("Ao vivo") |
| Inverno | 14,79 | 8,39 | 5,55 | 5,87 | 6,16 | 4,70 ("Ao vivo") |
| Aniversário | 16,43 | 5,87 | 5,97 | 5,37 | 5,39 | 4,88 ("LIVRE") |

(Valores da execução completa 1. Carimbos dependem dos números sorteados; letras e cores fixas batem com §11.4.)
Única falha: as bolinhas antigas de "Últimos" (`opacity-90`) — **D-BUG-1** abaixo.

### C. Navegação / CX — PASS (1 BUG)

Tabela medida (C2 + C3; botão 44 px de altura em todas):

| Tela | Controle | Destino | Confirmação |
|---|---|---|---|
| Criar sala (limpo / mudou) | ‹ Início, Cancelar | `#/` | — / "Descartar a nova partida?" |
| Recuperar acesso | ‹ Início | `#/` | — |
| 404, sala inexistente, convite de sala encerrada | Voltar ao início | `#/` | — |
| Convite (visitante / organizador) | ‹ Início / ‹ Painel | `#/` / painel | — |
| Pedir a chave (painel sem acesso) | ‹ Início; "Sou jogador" | `#/`; `/sala/:code` | — |
| Jogador lobby / em jogo / pausa | ‹ Sair da sala | `#/` | "Sair da sala?" ("Ficar" mantém a tela) |
| Jogador encerrada | ‹ Sair da sala + Voltar ao início | `#/` | — |
| Painel lobby / encerrada | ‹ Início | `#/` | — |
| Painel em jogo / pausa | ‹ Início | `#/` | "Voltar ao início?" ("Ficar no painel" mantém) |
| Editar etapas e tema (limpo / mudou) | ‹ Painel, Cancelar | painel | — / "Descartar as alterações?" (tema no banco não muda) |
| Chave após criar | ‹ Início | `#/` | "Você guardou a chave?" até copiar ou "Guardei" |
| Chave pelo painel | ‹ Painel | painel | — |
| TV (TV / organizador) | ‹ Sair da TV / ‹ Painel (rodapé) | `#/` / painel | — |
| Carregando > 8 s | Voltar ao início | `#/` | — |

- **C1**: limpo → Cancelar/‹ Início saem sem diálogo. Com nome, tema Inverno, marcação manual, 2 cartelas e modelo Rápido: Cancelar e ‹ Início abrem "Descartar a nova partida?" ("Nenhuma sala foi criada ainda"); "Voltar a editar" mantém **todos** os valores; fechar a aba dispara `beforeunload` (só com mudanças); "Descartar" → início e nenhuma sala com o nome no banco; formulário intocado não avisa.
- **C3**: "Voltar e guardar" fica na chave; recarregar avisa (`beforeunload`); "Sair sem guardar" → início; "Copiar chave" (área de transferência = chave) e "Guardei" liberam a saída sem pergunta; "Continuar para a sala" substitui a chave no histórico (voltar do navegador não volta para a chave).
- **C4**: "Sair da sala" → início; "Minhas salas" (papel "Jogador") e o link do convite reabrem o jogo na bola 3 com **as mesmas 50 casas** (2 cartelas) do banco; 1 jogador na sala (nenhuma inscrição nova).
- **C5**: organizador sorteia 3 pela tela, sai ("A partida continua aberta"), sala segue `running`; "Minhas salas" (papel "Organizador") → painel "Bola 3 de 75", sorteios iguais ao banco, e o 4º sorteio funciona.
- **C6**: voltar do navegador em `?etapas` → painel; avançar reabre; com mudança não salva, voltar do navegador descarta sem perguntar (limitação documentada do `HashRouter`) e o tema volta ao do banco.
- **C7**: com a RPC pendurada, "Voltar ao início" (`loading-escape`) aparece em **8303 ms** (jogador, snapshot) e **8687–8701 ms** (TV, `get_room_by_code`); ausente aos 6 s; leva ao início.

### D. Celular — PASS nas medidas pedidas (3 BUG)

- **Sem rolagem horizontal** em 8 telas × 4 tamanhos + Pixel 7 + 1280×720 (`scrollWidth == innerWidth` em todas).
- **Texto cortado**: nenhum nas telas de configuração (criar com etapa aberta, editar, chave, recuperar, convite). Cortes medidos: link do convite no painel (`truncate` com botão copiar — de propósito), nome da sala no cabeçalho em 2 linhas (O-D1) e etapa/prêmio no cabeçalho do jogador em jogo (**D-BUG-2**).
- **Rótulos ao lado de chaves/contadores**: todos ≥ 8 caracteres por linha; ajudas em largura total. Único caso abaixo de 40 % do cartão: "Cartelas por jogador" a 320 px (2 linhas, 10 car./linha, 98 px de 288) — O-D2.
- **Alvos de toque < 44×44** (**D-BUG-3**): modelos rápidos "Padrão/Clássico/Rápido/Só cartela cheia" (40 px de altura), botão de som do cabeçalho (40×40, jogador e painel), abas "Sala/Jogadores/Etapas" do painel (40 px). Chaves (com a área `::before`), contadores (44×44), voltar (44) e demais botões passam.
- **TV 1920×1080** (clássico, natal, páscoa, 8 bolas): "Sair da TV", "Tela cheia", som, "Ativar som", QR e "Entre: código" sem nenhuma interseção; "Ativar som" não cobre o painel de números; sem rolagem (1920×1080).
- Capturas olhadas uma a uma (320 e 360; 740×360 e TV também). Além dos itens acima: a 320 px o ícone da dica de marcação manual (mão) e o de "Aguardando o organizador" ficam soltos à esquerda do texto centralizado de 2 linhas (O-D4); em 740×360 o cabeçalho e o rodapé fixos deixam ~219 px de 360 para o formulário (O-D5).

### Suítes completas (26/12)

| Comando | Resultado |
|---|---|
| `npm run test:integration` (2×) | **87 passed** em 87, nas duas (65,5 s e 64,7 s) |
| `npm test` | 227 passed, 35 skipped (paridade SQL sem PG em :5432) |
| `CI=1 npx playwright test --trace off --retries 0` (2×) | **41 passed, 5 failed** — as 5 são os testes `BUG:` abaixo (falham de propósito); 0 falhas fora deles e 0 instáveis; 8,8 min / 8,7 min |

### Falhas encontradas (Fase D)

**D-BUG-1 (baixa) — contraste: bolinhas antigas de "Últimos" abaixo de 4,5:1 em 4 temas.**
Teste: `phase-d-themes.spec.ts › BUG: recent-draw balls (opacity-90) fall below 4.5:1 in the verao theme…`.
`RecentDraws` aplica `opacity-90` às bolinhas que não são a mais recente; o número é 18 px
`font-black` (abaixo do limite de texto grande, 18,66 px) e a letra 10 px. Medido no navegador
e conferido à mão (branco 90 % sobre a cor 90 % sobre o fundo): Verão N **4,19**, Festa Junina
N **4,25** / G 4,49, Páscoa N **4,35**, Aniversário N **4,44** / G 4,49 (Clássico 4,55, Natal
4,54, Ano Novo 4,51 no limite; Inverno 4,79). Aparece no jogador, no painel e na TV. Sugestão:
tirar a opacidade (ou usar outro sinal de "antigo": tamanho menor, anel) — sem ela todas as
colunas ficam ≥ 5,0.

**D-BUG-2 (média; é a reclamação do usuário) — cabeçalho do jogador em jogo corta a etapa e o prêmio.**
Teste: `phase-d-mobile.spec.ts › BUG: player in-game header cuts the current stage name and prize…`.
Repro: sala em jogo, etapa "Uma linha horizontal", prêmio "Uma cesta de café da manhã bem
completa", jogador a 360×740 → "Uma linha horizo…" (183 px de texto em 178 px) e "Prêmio: Uma
cesta de c…" (501 em 178). A 320 px: "Uma linha ho…" (183 em 141); a 390 e 412 px o prêmio
ainda é cortado (501 em 206/226). `CurrentStage` usa `truncate` nas duas linhas; §12.3 diz
que nome e prêmio quebram linha nas listas, mas o cabeçalho em jogo (o que o jogador mais
olha) continua cortando.

**D-BUG-3 (baixa) — alvos de toque de 40 px.**
Teste: `phase-d-mobile.spec.ts › BUG: tap targets smaller than 44×44…` (360×741). Modelos
rápidos (`size="sm"`, 40 px de altura) em Criar/Editar, botão de som (`icon-sm`, 40×40) nos
cabeçalhos do jogador e do painel, abas do painel no celular (40 px). (WCAG 2.5.8 AA pede
24 px; o critério da casa é 44 px.)

**D-BUG-4 (baixa) — 320 px: o botão de som do jogador cai sozinho numa linha (cabeçalho de 3 linhas).**
Teste: `phase-d-mobile.spec.ts › BUG: 320 px player header — the sound button drops…`. Com
qualquer nome sugerido ("Nosso bingo", "Bingo de Natal", "Bingo de Aniversário", "Bingo do
Arraiá"): voltar 10–54 px, som começa em 60 px (linha própria); a 360 px fica na 1ª linha.
"‹ Sair da sala" (133 px) + nome (`basis-32`) + som não cabem em 296 px. §12.3 dava isso como
corrigido.

**D-BUG-5 (média) — jogador da sala A que abre o convite da sala B na mesma aba continua vendo a sala A.**
Teste: `phase-d-nav.spec.ts › BUG: player in room A who opens the invite of room B in the same tab…`.
Repro: entrar em A pelo convite; na mesma aba abrir `#/sala/<B>` (colar o link, trocar só o
`#`) → URL é B, mas a tela é o lobby de A (cabeçalho "Sala A"); nada de formulário de B.
Passando pelo início antes, funciona. Causa provável: `PlayerPage` guarda `joined` (id da sala
A) em `useState` e a mesma instância é reaproveitada quando só o `:code` muda.

### Observações (não falham testes; decisão do Tech Lead/UX)

- **O-D1** Nome da sala com 38 caracteres fica em 2 linhas com reticências no cabeçalho do jogador/painel até 390 px ("Bingo do Arraiá da Família…"); o nome inteiro aparece no convite.
- **O-D2** A 320 px "Cartelas por jogador" quebra em 2 linhas ao lado do contador (10 car./linha, 34 % do cartão). Legível, mas fora do critério de 40 %.
- **O-D3** Chave do organizador: depois de ligar "Guardei" e sair por "‹ Início", abrir de novo a mesma URL na mesma aba mostra "Guardei" já ligado (o estado sobrevive). Só alcançável por URL/histórico; numa aba nova começa desligado (o C3 usa aba nova para provar a guarda).
- **O-D4** A 320 px os ícones das dicas "Toque nos números…" e "Aguardando o organizador…" ficam à esquerda, desalinhados do texto centralizado que quebra em 2 linhas.
- **O-D5** Paisagem 740×360: cabeçalho (60 px) e rodapé (~80 px) fixos deixam ~219 px de 360 para o formulário de Criar/Editar.
- **O-D6** A saída da TV ("‹ Sair da TV", rodapé) é um link sem `data-testid="back-button"` (as outras telas têm); funciona e é a documentada, mas some junto com o cursor após 5 s.
- **O-D7** `update_room_config` sem `theme` (cliente antigo editando) volta a sala para `classico` em vez de manter o tema atual — coerente com "opcional → classico", mas um cliente antigo apaga o tema escolhido.

### Critérios desta fase

| Item | Situação |
|---|---|
| Tema no servidor (padrão, 8 valores, inválidos, só no lobby, convite sem ser membro, catálogo) | ✔ A |
| Tema na interface (prévia, convite, jogador, painel, TV, ao vivo sem recarregar, fora da sala neutro, sem cache) | ✔ B1, B2 |
| Textos da ocasião por tema | ✔ B3 (8/8 saudações e fins) |
| Contraste ≥ 4,5 / 3 | ✔ exceto **D-BUG-1** ("Últimos" em 4 temas) |
| Voltar/cancelar com destino explícito em todas as telas, confirmações, sem becos sem saída | ✔ C1–C7, exceto **D-BUG-5** |
| Celular: sem rolagem horizontal, sem texto cortado nas telas de configuração, rótulos legíveis | ✔ D1/D3; **D-BUG-2** e **D-BUG-4** nas telas de jogo |
| Alvos de toque ≥ 44 px | ✘ **D-BUG-3** |
| TV sem sobreposição | ✔ D4 |

### Correções do Tech Lead após a Fase D (26/12)

| Bug | Correção | Teste (agora "regression (D-BUG-n)") |
|---|---|---|
| D-BUG-1 contraste "Últimos" | sem `opacity-90` nas bolas antigas | ✔ |
| D-BUG-2 etapa/prêmio cortados no jogo | `CurrentStage` quebra linha em vez de `truncate` | ✔ |
| D-BUG-3 alvos de 40 px | botões `sm`/`icon-sm` e abas com 44 px | ✔ |
| D-BUG-4 som em linha própria a 320 px | nome da sala com `basis-0`; "‹ Sair" curto abaixo de 360 px (nome acessível "Sair da sala") | ✔ |
| D-BUG-5 convite de outra sala na mesma aba | telas de sala remontam quando o código da URL muda (`ByRoom` em `App.tsx`) | ✔ |

Além disso, o teste `regression (C-BUG-1)` de `manual-marking.test.ts` dependia
do acaso (a última bola precisava estar na cartela; ~2 % de falha em 10
tentativas) e virou determinístico: sorteia as 75 bolas sem marcar, confere que
a sala segue `running` e que a 24ª marcação ganha.

Resultados reais depois das correções (banco local):
- `npm test`: 227 passaram, 35 pulados.
- Integração: 87/87 em 6 de 7 execuções; 1 execução teve 1 falha cujo log não
  foi guardado (não se repetiu nas 5 execuções seguintes).
- E2E completo (`CI=1 … --retries 0`): **46/46 duas vezes** (8,4 e 7,4 min).
- Produção: migração `20261226000100_room_theme` aplicada; checksums idênticos ao local.


### Deploy do PR #8 barrado pelo CI e corrigido (26/12)

O CI (Ubuntu, fontes do sistema mais largas que as locais) barrou o deploy:
D1 (2 botões passando da borda a 320 px e nome da sala cortado a 360 px), B3
(contraste medido no meio de uma animação) e o E2E de marcação manual (até 74
sorteios pela interface, > 4 min). Reproduzido localmente com as fontes do CI
(fontconfig rejeitando Inter → DejaVu Sans) e corrigido: botões quebram linha,
nome da sala até 3 linhas no celular, a medição de contraste espera as
animações, o E2E de marcação sorteia a parte aleatória pela API (9 s) e o B3
sorteia até a cartela ter uma marca (antes falhava ~1 % por tema).
Resultados com as fontes do CI: E2E completo 46/46 e 45/46 (a falha foi o B3
sem marca, corrigido depois; o arquivo de temas passou 8/8 em seguida).
