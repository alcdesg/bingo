# Supabase — banco de dados, RPCs e segurança

Documento mantido pelo **Agente 02 (Backend / Banco de Dados)**. O contrato
está em [`architecture.md`](architecture.md) (§3–§6) e
[`src/types/contracts.ts`](../src/types/contracts.ts); aqui ficam os detalhes de
implementação.

## Migrações

| Arquivo | Dono | Conteúdo |
|---|---|---|
| `supabase/migrations/20261224000100_engine.sql` | Agente 03 | Funções puras do motor (schema `engine`) |
| `supabase/migrations/20261224000200_schema.sql` | Agente 02 | Tabelas, restrições, índices; schema `private` e `private.room_secrets` |
| `supabase/migrations/20261224000300_rpc.sql` | Agente 02 | Auxiliares internas (`private.*`) e RPCs públicas |
| `supabase/migrations/20261224000400_security.sql` | Agente 02 | Privilégios, RLS, publicação Realtime e políticas de `realtime.messages` |

### Como aplicar

Localmente (pilha iniciada com `npm run db:start`):

```bash
npx supabase db reset        # recria o banco e aplica todas as migrações
```

Em produção (projeto Supabase vinculado):

```bash
npx supabase link --project-ref <ref>
npx supabase db push         # aplica as migrações pendentes
```

Depois do `db reset` o Realtime local reinicia; espere alguns segundos antes de
testar assinaturas.

## Modelo de dados

Todas as tabelas filhas têm `room_id` com `ON DELETE CASCADE` para `rooms`;
apagar uma sala apaga tudo dela. Chaves estrangeiras compostas
(`(player_id, room_id)`, `(stage_id, room_id)`, `(card_id, room_id)`) garantem que
uma cartela/ganhador nunca aponte para jogador ou etapa de outra sala.

| Tabela | Destaques |
|---|---|
| `rooms` | `code` único (6 caracteres de `ABCDEFGHJKMNPQRSTUVWXYZ23456789`); `status` ∈ lobby/running/paused/finished; `pause_reason` preenchido **se e somente se** `status='paused'`; `version` ≥ 1; `last_draw_seq` 0..75 (0 = nenhum) e `last_draw_number` nulo só quando `last_draw_seq=0`; `finished_at` preenchido sse `finished`; `current_stage_id` → `stages(id, room_id)` com `ON DELETE SET NULL (current_stage_id)` |
| `private.room_secrets` | `host_key_hash`, `viewer_key_hash` (SHA-256 em hex). Fora do schema `public`: não vai para a API nem para o Realtime |
| `room_hosts` | PK `(room_id, user_id)`, `via` ∈ creator/host_key; índice em `user_id` |
| `room_viewers` | PK `(room_id, user_id)`; índice em `user_id` |
| `players` | `UNIQUE(room_id, user_id)`; nome aparado com 1..30 caracteres; `status` ∈ active/removed |
| `cards` | `numbers smallint[25]` (1-based no Postgres: célula `i` = `numbers[i+1]`, `numbers[13]=0`); `UNIQUE(room_id, numbers)`, `UNIQUE(room_id, card_no)`; `card_no` sequencial por sala |
| `stages` | `position` 1..20 (`UNIQUE(room_id, position)`); `pattern_key` do catálogo; `masks` 1..64 máscaras, cada uma em (0, 2^25); prêmio ≤ 80; `winners_quota` 1..50; `tie_rule` all/random; `status` pending/active/completed |
| `draws` | `seq` 1..75, `number` 1..75; `UNIQUE(room_id, seq)`, `UNIQUE(room_id, number)`, `UNIQUE(room_id, request_id)`; `drawn_at = clock_timestamp()` |
| `winners` | `UNIQUE(stage_id, player_id)`; `draw_seq` 1..75; `tie_size` ≥ 1; `selection` auto/tie_random; `created_at = clock_timestamp()` (ordem de inserção) |
| `audit_log` | `actor`, `action`, `details jsonb`; índice `(room_id, id)` |

## RPCs

Todas em `public`, `SECURITY DEFINER`, `set search_path = ''` (tudo qualificado:
`public.rooms`, `auth.uid()`, `extensions.gen_random_bytes`…), executáveis só
por `authenticated`. Erros: `raise exception using errcode = 'P0001', message = '<codigo>'`
(o supabase-js entrega `error.message === '<codigo>'`). Sem sessão →
`not_authenticated` (na prática, o papel `anon` nem tem `EXECUTE`).

Toda chamada que altera algo incrementa `rooms.version` **exatamente uma vez**;
chamadas que falham ou não mudam nada (reentrada, replay) não incrementam.
Mutações da mesma sala são serializadas por `SELECT … FOR UPDATE` em `rooms`.

| RPC | Regras | Retorno |
|---|---|---|
| `create_room(p_name, p_config)` | nome aparado 1..60 (`invalid_name`); `p_config` validado (abaixo, `invalid_config`); código gerado com `engine.random_int` e nova tentativa em colisão; chaves de 128 bits (`gen_random_bytes(16)` em hex, 32 caracteres), só o hash é gravado | `{room_id, code, host_key, viewer_key}` (chaves aparecem só aqui) |
| `update_room_config(p_room_id, p_config)` | host; só `lobby` (`invalid_state`, `room_finished`); substitui etapas; se `cards_per_player` mudar, completa ou reduz (maiores `card_no`) as cartelas dos jogadores ativos | `{room_id, status, version}` |
| `get_room_by_code(p_code)` | código normalizado (maiúsculas, ignora espaços/hífens); `accepting_players` = lobby ou (running/paused e `allow_late_join`); `is_player` só para jogador ativo | `RoomLookup` |
| `claim_host(p_code, p_host_key)` | chave errada ou mal formada → `invalid_key`; repetir não altera nada | `{room_id}` |
| `join_as_viewer(p_code, p_viewer_key)` | idem, com a chave da TV | `{room_id}` |
| `join_room(p_code, p_name)` | nome 1..30 (`invalid_name`); trava a sala; reentrada devolve o mesmo jogador (mesmo após o início/fim); removido → `player_removed`; `finished` → `room_finished`; fora do lobby sem `allow_late_join` → `room_locked`; gera `cards_per_player` cartelas únicas (`engine.generate_card` + nova tentativa em colisão) | `{room_id, player_id}` |
| `remove_player(p_room_id, p_player_id)` | host; só `lobby`; jogador de outra sala ou inexistente → `player_not_found`; marca `removed` e apaga as cartelas | `{room_id, player_id, version}` |
| `start_game(p_room_id)` | host; `lobby` → `running`; ativa a etapa 1 | `{room_id, status, version}` |
| `draw_next(p_room_id, p_request_id, p_expected_seq)` | ver abaixo | `DrawResult` |
| `pause_game(p_room_id)` | host; `running` → `paused` (`manual`) | `{room_id, status, version}` |
| `resume_game(p_room_id)` | host; `paused` → `running`; se a etapa atual estiver concluída, ativa a próxima e avalia **no sorteio atual** (pode voltar a `paused/stage_won` ou ir a `finished`) | `{room_id, status, version, new_winners}` |
| `finish_game(p_room_id)` | host; qualquer estado exceto `finished` | `{room_id, status, version}` |
| `get_room_state(p_room_id)` | membro; `STABLE` (todas as leituras no mesmo snapshot do banco); jogador removido → `player_removed`; não membro → `not_member` | `RoomSnapshot` |
| `my_rooms()` | salas onde sou host, jogador ativo ou TV; papel com prioridade host > player > viewer | `MyRoom[]` |

### Validação de `p_config`

- Objeto JSON; `cards_per_player` inteiro 1..6; `allow_late_join` e
  `auto_pause_on_win` booleanos (obrigatórios, sem conversão de texto).
- `stages`: 1..20 itens. Em cada item: `pattern_key` do catálogo;
  `winners_quota` inteiro 1..50; `allow_repeat_winner` booleano; `tie_rule`
  `all`/`random`; `prize` texto aparado ≤ 80 (ausente = vazio); `pattern_name`
  aparado ≤ 60 (vazio → `engine.pattern_default_name`).
- Catálogo: as máscaras vêm de `engine.pattern_masks` (o cliente é ignorado).
  `custom`: `custom_mask` inteiro com `engine.validate_mask` e com pelo menos uma
  célula além do espaço livre (máscara `4096` sozinha é rejeitada, pois
  ganharia sem nenhum número).

### `draw_next` passo a passo

1. Trava a sala (`FOR UPDATE`); exige host (`not_host`).
2. **Replay**: se já existe sorteio com esse `request_id`, devolve-o com
   `replay=true` — antes de qualquer verificação de estado (funciona mesmo se a
   sala pausou ou terminou por causa desse sorteio). `new_winners` vem do
   `audit_log` do sorteio original; `room_status` é o estado atual.
3. `finished` → `room_finished`; não `running` → `invalid_state`;
   `p_request_id` nulo → `invalid_state`.
4. `p_expected_seq` ≠ `last_draw_seq` (ou nulo) → `stale_seq`; 75 sorteados →
   `no_numbers_left`.
5. Escolhe uniformemente entre os números restantes com `engine.random_int`
   (bytes criptográficos), insere com `clock_timestamp()`, atualiza
   `last_draw_*` e `version` no mesmo `UPDATE`.
6. Avalia etapas (`private.advance`) e grava `audit_log` (`draw`).

Concorrência: chamadas simultâneas com o mesmo `p_expected_seq` → uma vence, as
outras recebem `stale_seq`; com o mesmo `request_id` → uma sorteia, as outras
recebem o replay. Índices únicos são a última barreira.

### Avaliação de ganhadores (`private.evaluate_stage` + `private.advance`)

`evaluate_stage` (etapa `active`, nada acontece com 0 sorteios):

1. Candidatos: jogadores `active` com alguma cartela cuja
   `engine.marked_mask(numbers, sorteados)` satisfaz `engine.matches(…, masks)`;
   um por jogador (menor `card_no`); exclui quem já ganhou a etapa; com
   `allow_repeat_winner=false`, exclui quem ganhou qualquer etapa da sala.
2. Vagas = `winners_quota − ganhadores da etapa`.
3. Candidatos ≤ vagas, ou `tie_rule='all'` → todos ganham (`tie_size` = nº de
   candidatos, `selection='auto'`; com `all` a cota pode ser excedida).
   Senão: Fisher–Yates parcial com `engine.random_int`, `selection='tie_random'`,
   `audit_log` `tie_break` com a lista completa de candidatos e os escolhidos.
4. Cota atingida → etapa `completed`. Também grava `audit_log` `winners`.

`advance` (só com a sala `running`), em laço:

- etapa concluída e **não há próxima** → sala `finished` (mesmo com auto-pausa:
  não há o que retomar);
- houve ganhador novo e `auto_pause_on_win` → `paused` / `stage_won` (também se
  a cota não fechou);
- etapa concluída sem auto-pausa (ou sem ganhador novo nesta chamada, caso do
  `resume_game`) → ativa a próxima e a avalia **no mesmo sorteio**.

Jogadores que entram atrasados (`allow_late_join`) participam a partir da
próxima avaliação.

### Auditoria (`audit_log.action`)

`room_created`, `config_updated`, `player_joined`, `player_removed`,
`host_claimed`, `viewer_joined`, `game_started`, `draw`, `winners`,
`tie_break`, `stage_completed`, `stage_activated`, `auto_paused`,
`game_paused`, `game_resumed`, `game_finished`. `actor = auth.uid()`.

## Segurança (RLS e privilégios)

- RLS ligada em todas as tabelas de `public` (e em `private.room_secrets`).
- Só políticas `SELECT` para `authenticated`; **nenhuma** política de escrita.
  As RPCs (donas: `postgres`, que ignora RLS) são a única via de escrita.
- `anon` e `authenticated`: `REVOKE ALL` nas tabelas e sequências; depois
  `GRANT SELECT` para `authenticated`. Privilégios padrão de `postgres` em
  `public` também revogados (tabelas, sequências e funções novas **não** ficam
  expostas automaticamente — migrações futuras precisam de `GRANT` explícito).
- Funções: `REVOKE EXECUTE` de `public`/`anon`/`authenticated` em tudo;
  `GRANT EXECUTE` só nas 14 RPCs, para `authenticated`.
- Schema `engine`: sem `USAGE` para `public`/`anon`/`authenticated`.
- Schema `private`: sem acesso para `anon`; `authenticated` tem apenas `USAGE` e
  `EXECUTE` em `private.is_host`, `private.is_member`, `private.can_read_card` e
  `private.can_use_topic`. Isso é necessário porque as políticas RLS rodam com o
  papel de quem consulta. O schema não está exposto pelo PostgREST e
  `room_secrets` não tem `GRANT`.

| Tabela | Quem lê |
|---|---|
| `rooms`, `stages`, `draws`, `winners` | membros da sala (host, jogador ativo, TV) |
| `players` | membros; não-hosts só vêem jogadores `active` |
| `cards` | membro **e** (dono **ou** host **ou** cartela vencedora) |
| `room_hosts`, `room_viewers` | a própria linha, ou host da sala |
| `audit_log` | host |
| `private.room_secrets` | ninguém pela API |

Visibilidade no snapshot (`get_room_state`): `my_cards` = cartelas do próprio
jogador; `winner_cards` = cartelas que ganharam alguma etapa (todos os membros);
`players` completos só para host. `me.role`: `host` se está em `room_hosts`,
senão `player` se jogador ativo, senão `viewer`.

## Realtime

- `public.rooms` está na publicação `supabase_realtime`. O cliente assina
  `postgres_changes` `UPDATE` em `rooms` com `filter: id=eq.<room_id>`; o
  Realtime aplica a RLS de `rooms`, então só membros recebem. `rooms` não tem
  segredos (os hashes ficam em `private.room_secrets`).
- Uma RPC pode gerar mais de um evento (ex.: sorteio que também pausa a sala);
  todos chegam depois do commit e o cliente só refaz o snapshot quando
  `version` aumenta.
- Canal privado `room:<room_id>` (`config: { private: true }`): políticas em
  `realtime.messages` — `SELECT` (receber presença/broadcast) e `INSERT` só de
  `extension = 'presence'` para membros. O tópico é validado por regex antes do
  cast para `uuid`. Não membro recebe `CHANNEL_ERROR` ("Unauthorized").
  Chame `supabase.realtime.setAuth()` antes de assinar canais privados.

## Como verificar

Os scripts de verificação usados pelo Agente 02 rodam contra a pilha local com
supabase-js (sessões anônimas) + `pg` (conferência no SQL). Eles cobriram:

- 30 entradas simultâneas → 30 jogadores, 30 cartelas distintas, `card_no` 1..30
  (e 30 × 6 = 180 cartelas distintas, `card_no` 1..180);
- 75 sorteios sem repetição, `seq` 1..75; 76º → `no_numbers_left`;
- cada ganhador conferido com `engine.matches` contra os sorteios até seu
  `draw_seq`, e uma simulação independente (JS) das regras reproduzindo
  exatamente os ganhadores do banco (incluindo desempates aleatórios);
- replay por `request_id` (também com a sala pausada), 5 sorteios simultâneos
  (1 sucesso, 4 `stale_seq`), 4 replays simultâneos (1 sorteio);
- auto-pausa / retomada com avaliação imediata da próxima etapa, cadeia sem
  auto-pausa terminando a sala no mesmo sorteio, `tie_rule` all/random;
- `version` +1 exato por mutação; isolamento entre salas (5 salas sorteando em
  paralelo); RLS (anon não lê nada, jogador só vê a própria cartela, escrita
  direta negada, membro da sala A não lê a sala B);
- Realtime: membro recebe os `UPDATE` de `rooms`, não membro não recebe;
  presença no canal privado funciona para membros e é negada a não membros.

Conferência rápida no SQL:

```sql
-- ganhadores consistentes com os sorteios
select w.id,
       engine.matches(engine.marked_mask(c.numbers,
         array(select d.number from public.draws d
               where d.room_id = w.room_id and d.seq <= w.draw_seq)), s.masks) as ok
from public.winners w
join public.cards c on c.id = w.card_id
join public.stages s on s.id = w.stage_id;
```

## Limitações conhecidas

- Limite de eventos do Realtime por projeto (local: 100/s). Cada `UPDATE` de
  `rooms` vira uma mensagem por assinante; em ritmo humano de sorteio é
  irrelevante, e a rede de segurança de 20 s do cliente cobre perdas.
- Logo após `supabase db reset` o Realtime local reinicia e pode perder eventos
  por alguns segundos.
- `players.user_id` (UUID anônimo) é visível a membros da sala; não dá acesso a
  nada, mas não é segredo.
