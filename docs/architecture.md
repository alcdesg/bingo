# Arquitetura — Bingo de Natal

Documento mantido pelo **Agente 00 (Tech Lead)**. É o contrato entre backend,
motor, frontend, QA e DevOps. Mudanças de contrato passam pelo Tech Lead.

## 1. Visão geral

```
 Navegador (GitHub Pages, SPA estática)          Supabase
 ┌──────────────────────────────┐        ┌──────────────────────────────────┐
 │ React + TS + Tailwind        │  RPC   │ PostgREST → funções SECURITY     │
 │  - telas (jogador/org/TV)    ├───────►│   DEFINER (única via de escrita) │
 │  - motor TS (só exibição)    │        │ PostgreSQL (fonte da verdade)    │
 │  - useRoomSync (snapshot +   │◄───────┤ Realtime: postgres_changes em    │
 │    versão)                   │ notif. │   rooms (versão) + Presence      │
 └──────────────────────────────┘        │ Auth: sessões anônimas           │
                                         └──────────────────────────────────┘
```

Decisões e motivos:

| Decisão | Motivo | Impacto |
|---|---|---|
| Toda escrita via RPC `SECURITY DEFINER`; tabelas só com `SELECT` via RLS | Uma única porta validada no servidor; impossível inserir sorteio/ganhador direto | Lógica de negócio fica em SQL (testada por integração) |
| Sorteio, geração de cartelas e detecção de ganhadores no Postgres, na mesma transação | Atomicidade: número + ganhadores + versão gravados juntos ou nada | O cliente nunca decide resultado |
| `rooms.version` incrementada a cada mutação; cliente baixa snapshot (`get_room_state`) quando recebe versão maior | Realtime vira só "campainha": duplicados e fora de ordem são ignorados por comparação de versão; reconexão = refazer snapshot | Uma chamada extra por evento (barata) |
| Auth anônima do Supabase para todos (jogador e organizador) | Sem cadastro; JWT assinado identifica o dispositivo | Limite de taxa de anônimos por IP precisa ser ajustado no painel (ver deploy) |
| Organizador = dono da sala (`room_hosts`) + **chave do organizador** (128 bits, só o hash no banco) para recuperar/usar em outro aparelho | Link de convite não dá privilégio; perda do aparelho não perde a sala | Chave mostrada uma vez; guardada localmente no aparelho do organizador |
| Modo TV com **chave de exibição** (`viewer_key`) separada | TV lê o estado sem ser jogador nem organizador | Link da TV não permite sortear |
| `HashRouter` (`/#/sala/ABC123`) | GitHub Pages não reescreve rotas; deep links não dão 404 | URLs com `#` |
| Cartelas sempre únicas por sala (índice único) | Mais simples e mais seguro que tornar opcional | Nenhuma configuração "permitir repetidas" |
| Uma partida por sala | Simplicidade; histórico fica completo na sala | "Nova partida" = nova sala (pode reaproveitar configuração) |
| Componentes no padrão shadcn/ui escritos no repositório (Radix + cva) | O CLI do shadcn baixa de ui.shadcn.com (indisponível no ambiente); o resultado é o mesmo código | Componentes em `src/components/ui` |

## 2. Convenções da cartela e padrões

- 75 bolas. Colunas: B 1–15, I 16–30, N 31–45, G 46–60, O 61–75.
- Cartela = `numbers: smallint[25]`, **linha a linha** (row-major):
  `index = row * 5 + col`, `row 0` = topo, `col 0` = B.
- Centro `index 12` vale **0** = espaço livre (sempre marcado).
- Em cada coluna os 5 números (4 na coluna N) são distintos, dentro do intervalo,
  **ordenados de forma crescente de cima para baixo**.
- **Máscara** de padrão: inteiro de 25 bits, bit `i` = célula `index i`
  (`1 << i`). Um padrão é uma **lista de alternativas** (`masks int[]`):
  a cartela ganha se `(marked & m) = m` para **alguma** alternativa `m`.
- `marked` = bits das células cujo número já foi sorteado **ou** a célula 12.

Catálogo de padrões (chave → alternativas). Mesma definição no SQL
(`engine.pattern_masks(key)`) e no TS (`src/engine/patterns.ts`); um teste
verifica a paridade.

| key | Nome | Alternativas |
|---|---|---|
| `line_h` | Uma linha horizontal | 5 linhas |
| `two_lines_h` | Duas linhas horizontais | 10 combinações de 2 linhas |
| `line_v` | Uma linha vertical | 5 colunas |
| `line_any` | Uma linha (horizontal, vertical ou diagonal) | 12 |
| `four_corners` | Quatro cantos | 1 (índices 0,4,20,24) |
| `diag_main` | Diagonal principal | 1 (0,6,12,18,24) |
| `diag_anti` | Diagonal secundária | 1 (4,8,12,16,20) |
| `letter_x` | Letra X | 1 (as duas diagonais) |
| `letter_t` | Letra T | 1 (linha 0 + coluna 2) |
| `letter_l` | Letra L | 1 (coluna 0 + linha 4) |
| `full` | Cartela cheia | 1 (todas as 25) |
| `custom` | Personalizado | 1 máscara enviada pelo organizador (validada: ≠0, < 2^25) |

## 3. Modelo de dados (schema `public`)

```
rooms         id uuid PK, code text UNIQUE (6 chars de ABCDEFGHJKMNPQRSTUVWXYZ23456789),
              name text, status text ('lobby'|'running'|'paused'|'finished'),
              pause_reason text null ('manual'|'stage_won'),
              version bigint, cards_per_player smallint (1..6),
              allow_late_join bool, auto_pause_on_win bool,
              current_stage_id uuid null, last_draw_seq int (0 = nenhum),
              last_draw_number smallint null,
              created_by uuid, created_at, started_at, finished_at
private.room_secrets  room_id PK, host_key_hash text, viewer_key_hash text
              (schema `private`, sem acesso pela API: `rooms` vai para o Realtime e
              toda coluna dela chega aos membros, então segredos ficam fora dela)
room_hosts    room_id, user_id, added_at, via ('creator'|'host_key')  PK(room_id,user_id)
room_viewers  room_id, user_id, added_at                              PK(room_id,user_id)
players       id uuid PK, room_id, user_id, name text(1..30), status ('active'|'removed'),
              joined_at   UNIQUE(room_id,user_id)
cards         id uuid PK, room_id, player_id, card_no int (sequencial por sala, a partir de 1),
              numbers smallint[25], created_at   UNIQUE(room_id,numbers) UNIQUE(room_id,card_no)
stages        id uuid PK, room_id, position int (1..n), pattern_key text, pattern_name text,
              masks int[], prize text, winners_quota int (>=1), allow_repeat_winner bool,
              tie_rule ('all'|'random'), status ('pending'|'active'|'completed'),
              activated_at, completed_at   UNIQUE(room_id,position)
draws         id bigint PK, room_id, seq int (1..75), number smallint (1..75),
              drawn_at timestamptz, drawn_by uuid, request_id uuid
              UNIQUE(room_id,seq) UNIQUE(room_id,number) UNIQUE(room_id,request_id)
winners       id uuid PK, room_id, stage_id, player_id, card_id, draw_seq int,
              tie_size int, selection ('auto'|'tie_random'), created_at
              UNIQUE(stage_id,player_id)
audit_log     id bigint PK, room_id, actor uuid, action text, details jsonb, created_at
```

Funções puras do motor ficam no schema **`engine`** (não exposto pela API).
Funções auxiliares internas ficam no schema **`private`** (não exposto).

## 4. RPCs públicas (schema `public`, `SECURITY DEFINER`, `set search_path = ''`)

Todas exigem `auth.uid()` (sessão anônima serve). Erros são lançados com
`raise exception using errcode = 'P0001', message = '<codigo>'` — o frontend
mapeia o código para mensagem em português. Códigos: `not_authenticated`,
`room_not_found`, `not_host`, `not_member`, `invalid_config`, `invalid_name`,
`room_locked`, `room_finished`, `player_removed`, `invalid_state`,
`stale_seq`, `no_numbers_left`, `invalid_key`, `player_not_found`, `limit_reached`
(limites anti-abuso: 30 salas por sessão em 24 h, 300 jogadores por sala, configuração ≤ 32 KB).
Nomes e textos passam por `private.clean_text` (remove caracteres invisíveis/controle/bidi e
normaliza espaços Unicode). Com os 75 números sorteados e a sala ainda em jogo, a partida
é encerrada automaticamente.

| Função | Quem | Retorno / efeito |
|---|---|---|
| `create_room(p_name text, p_config jsonb)` | qualquer autenticado | `{room_id, code, host_key, viewer_key}`; criador vira host |
| `update_room_config(p_room_id uuid, p_config jsonb)` | host, só em `lobby` | substitui configuração e etapas; `version+1` |
| `get_room_by_code(p_code text)` | qualquer autenticado | `{room_id, code, name, status, accepting_players, is_host, is_player, is_viewer}` |
| `claim_host(p_code text, p_host_key text)` | qualquer autenticado | `{room_id}`; adiciona em `room_hosts` (`via='host_key'`) |
| `join_as_viewer(p_code text, p_viewer_key text)` | qualquer autenticado | `{room_id}`; adiciona em `room_viewers` |
| `join_room(p_code text, p_name text)` | qualquer autenticado | `{room_id, player_id}`. **Idempotente** por usuário (reentrada devolve o mesmo jogador e cartelas). Gera `cards_per_player` cartelas no servidor. Bloqueia se `status<>'lobby'` e `allow_late_join=false` (`room_locked`), `finished` (`room_finished`), removido (`player_removed`) |
| `remove_player(p_room_id, p_player_id)` | host, só em `lobby` | status `removed`, apaga cartelas |
| `start_game(p_room_id)` | host, `lobby` | `running`, ativa etapa 1 |
| `draw_next(p_room_id uuid, p_request_id uuid, p_expected_seq int)` | host, `running` | `{seq, number, drawn_at, replay bool, new_winners int, room_status}`. Mesmo `request_id` → devolve o mesmo sorteio (`replay=true`). `p_expected_seq` ≠ `last_draw_seq` → `stale_seq` |
| `pause_game(p_room_id)` | host, `running` | `paused`, `pause_reason='manual'` |
| `resume_game(p_room_id)` | host, `paused` | se a etapa atual estiver concluída, ativa a próxima e a avalia imediatamente; `running` |
| `finish_game(p_room_id)` | host, não `finished` | `finished` |
| `get_room_state(p_room_id)` | membro (host, jogador ou TV) | snapshot `RoomSnapshot` (abaixo) |
| `rotate_viewer_key(p_room_id)` | host | `{room_id, viewer_key}` — nova chave da TV (só o hash fica no banco; permite ao organizador gerar o link da TV em qualquer aparelho) |
| `my_rooms()` | qualquer autenticado | `[{room_id, code, name, status, role, created_at}]` |

`p_config` (`RoomConfig`):

```json
{
  "cards_per_player": 1,
  "allow_late_join": false,
  "auto_pause_on_win": true,
  "stages": [
    { "pattern_key": "line_h", "pattern_name": "Uma linha", "custom_mask": null,
      "prize": "Lembrancinha", "winners_quota": 3,
      "allow_repeat_winner": false, "tie_rule": "all" }
  ]
}
```

Para chaves do catálogo o servidor **deriva as máscaras** (ignora o cliente);
para `custom` usa `custom_mask`. `pattern_name` vazio → nome padrão do catálogo.

### Concorrência e idempotência do sorteio
`draw_next` faz `SELECT … FROM rooms WHERE id = … FOR UPDATE` (serializa
sorteios da sala), verifica replay por `request_id`, verifica `p_expected_seq`,
sorteia com `extensions.gen_random_bytes` entre os números restantes, insere,
avalia a etapa ativa, atualiza `last_draw_*`, `version` e grava `audit_log`.
Índices únicos são a última linha de defesa.

### Avaliação de ganhadores (`private.evaluate_stage`)
Para a etapa `active`:
1. Candidatos = cartelas de jogadores `active` cuja `marked` satisfaz alguma
   máscara; um jogador conta uma vez por etapa (menor `card_no`); exclui quem já
   ganhou esta etapa; se `allow_repeat_winner=false`, exclui quem já ganhou
   qualquer etapa da sala.
2. Vagas = `winners_quota − ganhadores da etapa`.
3. Se candidatos ≤ vagas, ou `tie_rule='all'`: todos ganham (`tie_size` = nº de
   candidatos). Se `tie_rule='random'` e candidatos > vagas: sorteio no servidor
   (bytes aleatórios) entre os empatados, `selection='tie_random'`, lista
   completa dos empatados registrada em `audit_log`.
4. Se a etapa atingiu a cota → `completed`. Com `auto_pause_on_win` → sala
   `paused` com `pause_reason='stage_won'` (também pausa se houve ganhador mas a
   cota não fechou). Sem auto-pausa → ativa a próxima etapa e a avalia já.
5. Sem próxima etapa e a última concluída → sala `finished`.

## 5. Snapshot (`get_room_state`) — ver `src/types/contracts.ts`

Visibilidade: jogador vê **suas** cartelas + cartelas vencedoras; host/TV vêem
cartelas vencedoras e contagens. Ninguém vê `*_key_hash` (estão em `private.room_secrets`).

## 6. RLS e Realtime

- RLS ligado em todas as tabelas. Somente políticas `SELECT` para
  `authenticated`, condicionadas a `private.is_member(room_id)`; `cards` só
  dono, ou cartela vencedora, ou host. `audit_log` só host. Sem políticas de
  escrita: `INSERT/UPDATE/DELETE` só pelas RPCs.
- `anon` (sem sessão) não lê nada. `EXECUTE` das RPCs só para `authenticated`.
- Publicação `supabase_realtime` inclui `rooms`. Cliente assina
  `postgres_changes` `UPDATE` em `rooms` com filtro `id=eq.<room_id>`; a RLS do
  Realtime entrega só a membros.
- Presence no canal privado `room:<room_id>` (política em `realtime.messages`
  para membros). Presença é informativa (indicador "conectado"), nunca regra.

## 7. Sincronização no cliente (`useRoomSync`)

1. Ao montar: `get_room_state` → guarda `version`.
2. Assina o canal; ao receber `UPDATE` de `rooms` com `version` > atual →
   refaz snapshot (coalescendo: no máximo 1 requisição em voo + 1 pendente).
3. Snapshot só substitui o estado se `snapshot.version >= atual`.
4. Ao reconectar (`SUBSCRIBED` depois de erro/fechamento), `online`,
   `visibilitychange → visible` e a cada 20 s (rede de segurança): refaz snapshot.
5. Estado de conexão exposto: `connecting | live | reconnecting | offline`.

## 7.1 Regra do dono do produto: sem cache de jogo no navegador

Toda interação e leitura de jogo vai **direto ao banco** (RPC no Supabase).
Aceitamos que a qualidade da rede seja determinante.

- Proibido guardar estado de jogo (sala, sorteios, cartelas, ganhadores) em
  `localStorage`, `sessionStorage`, IndexedDB, Cache API ou service worker.
  Não há PWA/service worker.
- Sem UI otimista: um número, entrada, pausa ou ganhador só aparece depois que o
  banco confirma (resposta da RPC ou novo snapshot).
- Requisições com `cache: 'no-store'` (fetch customizado no cliente Supabase).
- O snapshot vive apenas em memória (estado React) e é sempre o último devolvido
  pelo banco. Ao recarregar a página, tudo é buscado de novo.
- Sem conexão: a tela indica claramente "Sem conexão", desabilita todas as ações
  e marca os dados exibidos como desatualizados até um novo snapshot chegar.
- Exceções (não são estado de jogo): a sessão de autenticação do Supabase
  (identidade do aparelho) e a chave do organizador/da TV no aparelho do próprio
  organizador.

## 8. Propriedade de arquivos (coordenação entre agentes)

| Agente | Arquivos |
|---|---|
| 00 Tech Lead | `docs/architecture.md`, `src/types/contracts.ts`, `package.json`, configs raiz |
| 01 UX/UI | `src/index.css`, `src/components/ui/**`, `src/components/bingo/**`, `docs/ux.md` |
| 02 Backend | `supabase/migrations/*_schema.sql`, `*_rpc.sql`, `*_security.sql`, `supabase/seed.sql`, `docs/supabase.md` |
| 03 Motor | `src/engine/**`, `supabase/migrations/*_engine.sql`, `docs/rules.md` |
| 04 Frontend | `src/App.tsx`, `src/main.tsx`, `src/pages/**`, `src/lib/**`, `src/hooks/**` |
| 05 QA | `tests/**`, `e2e/**`, `playwright.config.ts`, `docs/test-report.md` |
| 06 DevOps | `.github/**`, `.env.example`, `docs/deploy.md`, `README.md` |

## 12. Extensão 25/12/2026 — marcação manual, etapas esgotadas, sons

Migração `20261225000100_marking_stage_fix.sql`.

**Etapa esgotada.** Uma etapa é concluída ao atingir a cota **ou** quando não
sobra jogador ativo (com cartela) que ainda possa ganhá-la
(`private.stage_eligible_left = 0`, exigindo ≥ 1 ganhador na etapa). Auditoria
`stage_completed.reason ∈ {quota_reached, no_eligible_players}`. Se a etapa não
aceita repetidos e **todos** os jogadores ativos já ganharam alguma etapa, a
restrição deixa de valer para ela. Motivo: sala 7FZA5T (2 jogadores, cota 3 na
linha) ficou presa na 1ª etapa até a bola 75.

**Marcação manual** (`rooms.manual_marking`, padrão `false`; `RoomConfig.manual_marking`
opcional no servidor, obrigatório no cliente).
- `cards.marked_mask int` (25 bits, bit 12 sempre ligado) guarda as casas que o
  jogador marcou — **no banco**, nunca no navegador (§7.1).
- `mark_cell(p_card_id, p_index 0..24, p_marked)` → `MarkCellResult`. Só o dono
  ativo; sala `manual_marking` em `running`/`paused`; marcar exige número já
  sorteado (`number_not_drawn`); índice 12 não muda nada; desmarcar nunca tira
  prêmio. Com a sala `running`, marcar chama `advance` (ganhador na hora; o
  primeiro a completar leva, como gritar "Bingo!"). A versão da sala só muda se
  houve ganhador/etapa/status novo; o próprio jogador aplica o `marked_mask`
  devolvido (estado do banco, não otimista) à sua cartela.
- Em modo manual a vitória usa `marked_mask & casas_sorteadas`; no automático,
  nada muda. Snapshot: `room.manual_marking`, `my_cards[].marked_mask`,
  `winner_cards[].marked_mask`.
- UI: cartela tocável, sem anel de "último número" (o jogador procura), dica
  "Falta N" calculada sobre as marcações.

**Sons** (só cliente, Web Audio sintetizado, sem arquivos): bola sorteada,
ganhador anunciado, fanfarra maior para "Você ganhou!", toque curto ao marcar.
Liga/desliga na tela (estado em memória, não persiste). TV pede um toque para
liberar o áudio (política de autoplay).

## 13. Extensão 26/12/2026 — temas por sala e revisão de navegação

Migração `20261226000100_room_theme.sql`.

**Tema da sala** (`rooms.theme`, `ThemeKey`): `classico` (neutro, padrão),
`natal`, `ano_novo`, `pascoa`, `festa_junina`, `verao`, `inverno`, `aniversario`.
- Faz parte do `RoomConfig` (`theme`, opcional no servidor → `classico`;
  desconhecido → `invalid_config`), então muda junto com a configuração
  (`create_room`, `update_room_config` — só no lobby).
- Vem do banco em `get_room_state.room.theme` e em `get_room_by_code.theme`
  (a tela de convite já mostra o tema antes de entrar). Nada de tema salvo no
  navegador (§7.1).
- Telas fora de uma sala (início, criar, recuperar) usam o visual neutro; na
  criação, a prévia mostra o tema escolhido.
- O tema muda cores (variáveis CSS), decoração e textos de ocasião (ex.: "Fim de
  jogo! Feliz Natal!" só no tema Natal). Regras do jogo, sons e dados não mudam.
- Identidade do app passa a ser neutra: **"Bingo"** (o tema dá a ocasião).

**Navegação (CX):** toda tela fora do início tem um "voltar/cancelar" dentro do
app (sem depender do botão do navegador); sair de um formulário com mudanças
pede confirmação; sair de uma sala é explícito. A navegação usa o roteador
(HashRouter) com destinos explícitos — nunca `history.back()` para um lugar
indefinido.
