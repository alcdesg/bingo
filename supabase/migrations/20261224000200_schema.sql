-- =============================================================================
-- Bingo de Natal — modelo de dados (Agente 02, Backend)
-- Contrato: docs/architecture.md §3. Toda escrita acontece pelas RPCs
-- (20261224000300_rpc.sql); permissões e RLS em 20261224000400_security.sql.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
comment on schema private is
  'Funções auxiliares e segredos. Não exposto pela API (PostgREST/Realtime).';

-- -----------------------------------------------------------------------------
-- rooms: uma sala = uma partida. Publicada no Realtime (não guarda segredos).
-- -----------------------------------------------------------------------------
create table public.rooms (
  id                uuid primary key default gen_random_uuid(),
  code              text not null,
  name              text not null,
  status            text not null default 'lobby',
  pause_reason      text,
  version           bigint not null default 1,
  cards_per_player  smallint not null default 1,
  allow_late_join   boolean not null default false,
  auto_pause_on_win boolean not null default true,
  current_stage_id  uuid,
  last_draw_seq     integer not null default 0,
  last_draw_number  smallint,
  created_by        uuid not null,
  created_at        timestamptz not null default now(),
  started_at        timestamptz,
  finished_at       timestamptz,

  constraint rooms_code_key unique (code),
  constraint rooms_code_format check (code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$'),
  constraint rooms_name_len check (char_length(name) between 1 and 60 and name = btrim(name)),
  constraint rooms_status_check check (status in ('lobby', 'running', 'paused', 'finished')),
  constraint rooms_pause_reason_check check (pause_reason in ('manual', 'stage_won')),
  -- pause_reason preenchido se e somente se a sala estiver pausada
  constraint rooms_pause_reason_status check ((status = 'paused') = (pause_reason is not null)),
  constraint rooms_version_check check (version >= 1),
  constraint rooms_cards_per_player_check check (cards_per_player between 1 and 6),
  constraint rooms_last_draw_seq_check check (last_draw_seq between 0 and 75),
  constraint rooms_last_draw_number_check check (last_draw_number between 1 and 75),
  constraint rooms_last_draw_consistency check ((last_draw_seq = 0) = (last_draw_number is null)),
  constraint rooms_lobby_no_draws check (status <> 'lobby' or last_draw_seq = 0),
  constraint rooms_started_at_check check (status = 'lobby' or started_at is not null or status = 'finished'),
  constraint rooms_finished_at_check check ((status = 'finished') = (finished_at is not null))
);

comment on table public.rooms is 'Sala/partida de bingo. version cresce a cada mutação.';

-- -----------------------------------------------------------------------------
-- private.room_secrets: hashes SHA-256 das chaves do organizador e da TV.
-- -----------------------------------------------------------------------------
create table private.room_secrets (
  room_id         uuid primary key references public.rooms (id) on delete cascade,
  host_key_hash   text not null check (host_key_hash ~ '^[0-9a-f]{64}$'),
  viewer_key_hash text not null check (viewer_key_hash ~ '^[0-9a-f]{64}$')
);

-- -----------------------------------------------------------------------------
-- room_hosts / room_viewers
-- -----------------------------------------------------------------------------
create table public.room_hosts (
  room_id  uuid not null references public.rooms (id) on delete cascade,
  user_id  uuid not null,
  added_at timestamptz not null default now(),
  via      text not null,
  primary key (room_id, user_id),
  constraint room_hosts_via_check check (via in ('creator', 'host_key'))
);
create index room_hosts_user_id_idx on public.room_hosts (user_id);

create table public.room_viewers (
  room_id  uuid not null references public.rooms (id) on delete cascade,
  user_id  uuid not null,
  added_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_viewers_user_id_idx on public.room_viewers (user_id);

-- -----------------------------------------------------------------------------
-- players
-- -----------------------------------------------------------------------------
create table public.players (
  id        uuid primary key default gen_random_uuid(),
  room_id   uuid not null references public.rooms (id) on delete cascade,
  user_id   uuid not null,
  name      text not null,
  status    text not null default 'active',
  joined_at timestamptz not null default now(),
  constraint players_room_user_key unique (room_id, user_id),
  constraint players_id_room_key unique (id, room_id),
  constraint players_name_len check (char_length(name) between 1 and 30 and name = btrim(name)),
  constraint players_status_check check (status in ('active', 'removed'))
);
create index players_user_id_idx on public.players (user_id);

-- -----------------------------------------------------------------------------
-- stages (etapas / padrões / prêmios)
-- -----------------------------------------------------------------------------
create table public.stages (
  id                  uuid primary key default gen_random_uuid(),
  room_id             uuid not null references public.rooms (id) on delete cascade,
  position            integer not null,
  pattern_key         text not null,
  pattern_name        text not null,
  masks               integer[] not null,
  prize               text not null default '',
  winners_quota       integer not null,
  allow_repeat_winner boolean not null default false,
  tie_rule            text not null default 'all',
  status              text not null default 'pending',
  activated_at        timestamptz,
  completed_at        timestamptz,
  constraint stages_room_position_key unique (room_id, position),
  constraint stages_id_room_key unique (id, room_id),
  constraint stages_position_check check (position between 1 and 20),
  constraint stages_pattern_key_check check (pattern_key in (
    'line_h', 'two_lines_h', 'line_v', 'line_any', 'four_corners', 'diag_main',
    'diag_anti', 'letter_x', 'letter_t', 'letter_l', 'full', 'custom')),
  constraint stages_pattern_name_len check (char_length(pattern_name) between 1 and 60),
  constraint stages_masks_check check (
    cardinality(masks) between 1 and 64
    and array_position(masks, null) is null
    and 0 < all (masks) and 33554432 > all (masks)),
  constraint stages_prize_len check (char_length(prize) <= 80),
  constraint stages_winners_quota_check check (winners_quota between 1 and 50),
  constraint stages_tie_rule_check check (tie_rule in ('all', 'random')),
  constraint stages_status_check check (status in ('pending', 'active', 'completed')),
  constraint stages_activated_check check (status = 'pending' or activated_at is not null),
  constraint stages_completed_check check ((status = 'completed') = (completed_at is not null))
);

-- Etapa atual da sala. ON DELETE SET NULL só da coluna current_stage_id (PG15+).
alter table public.rooms
  add constraint rooms_current_stage_fk
  foreign key (current_stage_id, id) references public.stages (id, room_id)
  on delete set null (current_stage_id);

-- -----------------------------------------------------------------------------
-- cards (cartelas). numbers: 25 números linha a linha, numbers[13] (índice 12) = 0.
-- -----------------------------------------------------------------------------
create table public.cards (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.rooms (id) on delete cascade,
  player_id  uuid not null,
  card_no    integer not null,
  numbers    smallint[] not null,
  created_at timestamptz not null default now(),
  constraint cards_player_fk foreign key (player_id, room_id)
    references public.players (id, room_id) on delete cascade,
  constraint cards_room_numbers_key unique (room_id, numbers),
  constraint cards_room_card_no_key unique (room_id, card_no),
  constraint cards_id_room_key unique (id, room_id),
  constraint cards_card_no_check check (card_no >= 1),
  constraint cards_numbers_shape check (
    array_ndims(numbers) = 1 and array_lower(numbers, 1) = 1
    and cardinality(numbers) = 25 and numbers[13] = 0
    and array_position(numbers, null) is null)
);
create index cards_player_id_idx on public.cards (player_id);

-- -----------------------------------------------------------------------------
-- draws (sorteios)
-- -----------------------------------------------------------------------------
create table public.draws (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references public.rooms (id) on delete cascade,
  seq        integer not null,
  number     smallint not null,
  drawn_at   timestamptz not null default clock_timestamp(),
  drawn_by   uuid not null,
  request_id uuid not null,
  constraint draws_room_seq_key unique (room_id, seq),
  constraint draws_room_number_key unique (room_id, number),
  constraint draws_room_request_key unique (room_id, request_id),
  constraint draws_seq_check check (seq between 1 and 75),
  constraint draws_number_check check (number between 1 and 75)
);

-- -----------------------------------------------------------------------------
-- winners (ganhadores)
-- -----------------------------------------------------------------------------
create table public.winners (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.rooms (id) on delete cascade,
  stage_id   uuid not null,
  player_id  uuid not null,
  card_id    uuid not null,
  draw_seq   integer not null,
  tie_size   integer not null,
  selection  text not null default 'auto',
  created_at timestamptz not null default clock_timestamp(),
  constraint winners_stage_fk foreign key (stage_id, room_id)
    references public.stages (id, room_id) on delete cascade,
  constraint winners_player_fk foreign key (player_id, room_id)
    references public.players (id, room_id) on delete cascade,
  constraint winners_card_fk foreign key (card_id, room_id)
    references public.cards (id, room_id) on delete cascade,
  constraint winners_stage_player_key unique (stage_id, player_id),
  constraint winners_draw_seq_check check (draw_seq between 1 and 75),
  constraint winners_tie_size_check check (tie_size >= 1),
  constraint winners_selection_check check (selection in ('auto', 'tie_random'))
);
create index winners_room_id_idx on public.winners (room_id);
create index winners_player_id_idx on public.winners (player_id);
create index winners_card_id_idx on public.winners (card_id);

-- -----------------------------------------------------------------------------
-- audit_log
-- -----------------------------------------------------------------------------
create table public.audit_log (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references public.rooms (id) on delete cascade,
  actor      uuid,
  action     text not null,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  constraint audit_log_action_len check (char_length(action) between 1 and 40)
);
create index audit_log_room_id_idx on public.audit_log (room_id, id);
