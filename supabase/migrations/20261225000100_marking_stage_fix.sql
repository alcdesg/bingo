-- =============================================================================
-- Bingo de Natal — marcação manual + correção de etapas que nunca terminavam
--
-- 1. Etapa concluída também quando NÃO sobra jogador que possa ganhá-la
--    (antes: cota 3 com 2 jogadores travava o jogo na 1ª etapa até a bola 75).
-- 2. "Quem já ganhou não concorre" deixa de valer quando todos já ganharam.
-- 3. Marcação manual opcional (rooms.manual_marking): o jogador toca nas casas;
--    as marcações ficam no banco (cards.marked_mask) e só elas contam para vencer.
-- =============================================================================

alter table public.rooms add column manual_marking boolean not null default false;

-- Máscara de 25 bits das casas marcadas pelo jogador; bit 12 (livre) sempre ligado.
alter table public.cards add column marked_mask integer not null default 4096
  constraint cards_marked_mask_valid check (marked_mask >= 0 and marked_mask < 33554432
                                            and (marked_mask & 4096) = 4096);

-- Jogadores ativos (com cartela) que ainda podem ganhar a etapa.
create or replace function private.stage_eligible_left(p_room_id uuid, p_stage_id uuid, p_repeat boolean)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
  from public.players p
  where p.room_id = p_room_id and p.status = 'active'
    and exists (select 1 from public.cards c where c.player_id = p.id)
    and not exists (select 1 from public.winners w
                    where w.stage_id = p_stage_id and w.player_id = p.id)
    and (p_repeat or not exists (select 1 from public.winners w
                                 where w.room_id = p_room_id and w.player_id = p.id));
$$;

-- normalize_config: + manual_marking (opcional, padrão false).
create or replace function private.normalize_config(p_config jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_stages jsonb := '[]'::jsonb;
  v_stage jsonb;
  v_key text;
  v_name text;
  v_masks integer[];
  v_mask_num numeric;
  v_tie text;
  v_count integer;
begin
  -- Configuração legítima tem poucos KB; recusa cargas grandes.
  if octet_length(p_config::text) > 32768 then
    raise exception using errcode = 'P0001', message = 'limit_reached';
  end if;
  if p_config is null or jsonb_typeof(p_config) <> 'object' then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  if jsonb_typeof(p_config -> 'stages') is distinct from 'array' then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  v_count := jsonb_array_length(p_config -> 'stages');
  if v_count < 1 or v_count > 20 then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;

  for v_stage in select e from jsonb_array_elements(p_config -> 'stages') as t(e) loop
    if jsonb_typeof(v_stage) <> 'object'
       or jsonb_typeof(v_stage -> 'pattern_key') is distinct from 'string' then
      raise exception using errcode = 'P0001', message = 'invalid_config';
    end if;
    v_key := v_stage ->> 'pattern_key';

    if v_key = 'custom' then
      if jsonb_typeof(v_stage -> 'custom_mask') is distinct from 'number' then
        raise exception using errcode = 'P0001', message = 'invalid_config';
      end if;
      v_mask_num := (v_stage ->> 'custom_mask')::numeric;
      if v_mask_num <> trunc(v_mask_num) or v_mask_num <= 0 or v_mask_num >= 33554432 then
        raise exception using errcode = 'P0001', message = 'invalid_config';
      end if;
      -- A máscara precisa de ao menos uma célula além do espaço livre (bit 12).
      if not coalesce(engine.validate_mask(v_mask_num::integer), false)
         or (v_mask_num::integer & ~4096) = 0 then
        raise exception using errcode = 'P0001', message = 'invalid_config';
      end if;
      v_masks := array[v_mask_num::integer];
    else
      v_masks := engine.pattern_masks(v_key);
      if v_masks is null or cardinality(v_masks) = 0 then
        raise exception using errcode = 'P0001', message = 'invalid_config';
      end if;
    end if;

    v_name := private.cfg_text(v_stage -> 'pattern_name', 60);
    if v_name = '' then
      v_name := coalesce(engine.pattern_default_name(v_key),
                         case when v_key = 'custom' then 'Personalizado' end);
      if v_name is null then
        raise exception using errcode = 'P0001', message = 'invalid_config';
      end if;
    end if;

    if jsonb_typeof(v_stage -> 'tie_rule') is distinct from 'string' then
      raise exception using errcode = 'P0001', message = 'invalid_config';
    end if;
    v_tie := v_stage ->> 'tie_rule';
    if v_tie not in ('all', 'random') then
      raise exception using errcode = 'P0001', message = 'invalid_config';
    end if;

    v_stages := v_stages || jsonb_build_array(jsonb_build_object(
      'pattern_key', v_key,
      'pattern_name', v_name,
      'masks', to_jsonb(v_masks),
      'prize', private.cfg_text(v_stage -> 'prize', 80),
      'winners_quota', private.cfg_int(v_stage -> 'winners_quota', 1, 50),
      'allow_repeat_winner', private.cfg_bool(v_stage -> 'allow_repeat_winner'),
      'tie_rule', v_tie
    ));
  end loop;

  return jsonb_build_object(
    'cards_per_player', private.cfg_int(p_config -> 'cards_per_player', 1, 6),
    'allow_late_join', private.cfg_bool(p_config -> 'allow_late_join'),
    'auto_pause_on_win', private.cfg_bool(p_config -> 'auto_pause_on_win'),
    -- Opcional (clientes antigos não enviam): padrão = marcação automática.
    'manual_marking', case when p_config ? 'manual_marking'
                           then private.cfg_bool(p_config -> 'manual_marking') else false end,
    'stages', v_stages
  );
end;
$$;

-- evaluate_stage: marcação manual; etapa concluída quando ninguém mais pode ganhá-la;
-- restrição de repetidos cai quando todos já ganharam.
create or replace function private.evaluate_stage(p_room_id uuid, p_stage_id uuid, p_actor uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_stage public.stages;
  v_seq integer;
  v_drawn smallint[];
  v_slots integer;
  v_players uuid[];
  v_cards uuid[];
  v_card_nos integer[];
  v_names text[];
  v_n integer;
  v_idx integer[];
  v_sel integer[];
  v_j integer;
  v_tmp integer;
  v_selection text;
  v_winners jsonb := '[]'::jsonb;
  v_candidates jsonb := '[]'::jsonb;
  v_count integer;
  v_manual boolean;
  v_repeat boolean;
  v_left integer;
begin
  select * into v_stage from public.stages s where s.id = p_stage_id and s.room_id = p_room_id;
  if not found or v_stage.status <> 'active' then
    return 0;
  end if;

  select r.last_draw_seq, r.manual_marking into v_seq, v_manual from public.rooms r where r.id = p_room_id;
  if v_seq = 0 then
    return 0; -- nada sorteado ainda
  end if;

  select count(*) into v_count from public.winners w where w.stage_id = p_stage_id;
  v_slots := v_stage.winners_quota - v_count;
  if v_slots <= 0 then
    update public.stages set status = 'completed', completed_at = now() where id = p_stage_id;
    return 0;
  end if;

  select coalesce(array_agg(d.number order by d.seq), '{}'::smallint[]) into v_drawn
  from public.draws d where d.room_id = p_room_id;

  -- "Quem já ganhou não concorre": se TODOS os jogadores ativos já ganharam
  -- alguma etapa, a restrição deixa de valer (senão a etapa nunca teria dono).
  v_repeat := v_stage.allow_repeat_winner or not exists (
    select 1 from public.players p
    where p.room_id = p_room_id and p.status = 'active'
      and exists (select 1 from public.cards c where c.player_id = p.id)
      and not exists (select 1 from public.winners w
                      where w.room_id = p_room_id and w.player_id = p.id));

  -- Candidatos: uma cartela por jogador (menor card_no) que satisfaz o padrão.
  select coalesce(array_agg(x.player_id order by x.card_no), '{}'),
         coalesce(array_agg(x.card_id order by x.card_no), '{}'),
         coalesce(array_agg(x.card_no order by x.card_no), '{}'),
         coalesce(array_agg(x.name order by x.card_no), '{}')
  into v_players, v_cards, v_card_nos, v_names
  from (
    select distinct on (p.id) p.id as player_id, c.id as card_id, c.card_no, p.name
    from public.cards c
    join public.players p on p.id = c.player_id and p.room_id = c.room_id
    where c.room_id = p_room_id
      and p.status = 'active'
      -- Marcação manual: valem só as casas que o jogador marcou (e já sorteadas).
      and engine.matches(case when v_manual
                              then c.marked_mask & engine.marked_mask(c.numbers, v_drawn)
                              else engine.marked_mask(c.numbers, v_drawn) end,
                         v_stage.masks)
      and not exists (select 1 from public.winners w
                      where w.stage_id = p_stage_id and w.player_id = p.id)
      and (v_repeat
           or not exists (select 1 from public.winners w
                          where w.room_id = p_room_id and w.player_id = p.id))
    order by p.id, c.card_no
  ) x;

  v_n := cardinality(v_players);
  if v_n = 0 then
    -- Etapa com ganhador e sem mais ninguém que possa ganhá-la: concluída.
    if v_count > 0 and private.stage_eligible_left(p_room_id, p_stage_id, v_repeat) = 0 then
      update public.stages set status = 'completed', completed_at = now() where id = p_stage_id;
      perform private.audit(p_room_id, p_actor, 'stage_completed', jsonb_build_object(
        'stage_id', p_stage_id, 'position', v_stage.position, 'draw_seq', v_seq,
        'reason', 'no_eligible_players'));
    end if;
    return 0;
  end if;

  if v_n <= v_slots or v_stage.tie_rule = 'all' then
    v_sel := array(select generate_series(1, v_n));
    v_selection := 'auto';
  else
    -- Desempate no servidor: Fisher-Yates parcial com bytes criptográficos.
    v_idx := array(select generate_series(1, v_n));
    for i in 1..v_slots loop
      v_j := i + engine.random_int(v_n - i + 1);
      v_tmp := v_idx[i];
      v_idx[i] := v_idx[v_j];
      v_idx[v_j] := v_tmp;
    end loop;
    v_sel := array(select u from unnest(v_idx[1:v_slots]) as u order by u);
    v_selection := 'tie_random';
  end if;

  for i in 1..v_n loop
    v_candidates := v_candidates || jsonb_build_array(jsonb_build_object(
      'player_id', v_players[i], 'player_name', v_names[i],
      'card_id', v_cards[i], 'card_no', v_card_nos[i]));
  end loop;

  foreach v_j in array v_sel loop
    insert into public.winners (room_id, stage_id, player_id, card_id, draw_seq, tie_size, selection)
    values (p_room_id, p_stage_id, v_players[v_j], v_cards[v_j], v_seq, v_n, v_selection);
    v_winners := v_winners || jsonb_build_array(jsonb_build_object(
      'player_id', v_players[v_j], 'player_name', v_names[v_j],
      'card_id', v_cards[v_j], 'card_no', v_card_nos[v_j]));
  end loop;

  if v_selection = 'tie_random' then
    perform private.audit(p_room_id, p_actor, 'tie_break', jsonb_build_object(
      'stage_id', p_stage_id, 'position', v_stage.position, 'draw_seq', v_seq,
      'slots', v_slots, 'candidates', v_candidates, 'selected', v_winners));
  end if;
  perform private.audit(p_room_id, p_actor, 'winners', jsonb_build_object(
    'stage_id', p_stage_id, 'position', v_stage.position, 'draw_seq', v_seq,
    'selection', v_selection, 'tie_size', v_n, 'winners', v_winners));

  -- Concluída ao atingir a cota OU quando não sobra ninguém que possa ganhá-la
  -- (ex.: cota 3 com 2 jogadores) — senão as próximas etapas nunca começariam.
  v_left := private.stage_eligible_left(p_room_id, p_stage_id, v_repeat);
  if v_count + cardinality(v_sel) >= v_stage.winners_quota or v_left = 0 then
    update public.stages set status = 'completed', completed_at = now() where id = p_stage_id;
    perform private.audit(p_room_id, p_actor, 'stage_completed', jsonb_build_object(
      'stage_id', p_stage_id, 'position', v_stage.position, 'draw_seq', v_seq,
      'reason', case when v_count + cardinality(v_sel) >= v_stage.winners_quota
                     then 'quota_reached' else 'no_eligible_players' end));
  end if;

  return cardinality(v_sel);
end;
$$;

-- create_room / update_room_config: persistem manual_marking.
create or replace function public.create_room(p_name text, p_config jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_name text := private.clean_text(p_name);
  v_cfg jsonb;
  v_room_id uuid;
  v_code text;
  v_host_key text := private.new_key();
  v_viewer_key text := private.new_key();
  v_attempts integer := 0;
begin
  if char_length(v_name) < 1 or char_length(v_name) > 60 then
    raise exception using errcode = 'P0001', message = 'invalid_name';
  end if;
  -- Limite contra abuso: no máximo 30 salas criadas por sessão em 24 h.
  if (select count(*) from public.rooms r
       where r.created_by = v_uid and r.created_at > now() - interval '24 hours') >= 30 then
    raise exception using errcode = 'P0001', message = 'limit_reached';
  end if;
  v_cfg := private.normalize_config(p_config);

  loop
    v_attempts := v_attempts + 1;
    if v_attempts > 50 then
      raise exception 'room_code_generation_failed';
    end if;
    v_code := private.gen_room_code();
    insert into public.rooms (code, name, cards_per_player, allow_late_join, auto_pause_on_win, manual_marking, created_by)
    values (v_code, v_name,
            (v_cfg ->> 'cards_per_player')::smallint,
            (v_cfg ->> 'allow_late_join')::boolean,
            (v_cfg ->> 'auto_pause_on_win')::boolean,
            (v_cfg ->> 'manual_marking')::boolean,
            v_uid)
    on conflict (code) do nothing
    returning id into v_room_id;
    exit when v_room_id is not null;
  end loop;

  insert into private.room_secrets (room_id, host_key_hash, viewer_key_hash)
  values (v_room_id, private.hash_key(v_host_key), private.hash_key(v_viewer_key));
  insert into public.room_hosts (room_id, user_id, via) values (v_room_id, v_uid, 'creator');
  perform private.insert_stages(v_room_id, v_cfg -> 'stages');
  perform private.audit(v_room_id, v_uid, 'room_created',
    jsonb_build_object('name', v_name, 'code', v_code, 'config', v_cfg));

  return jsonb_build_object('room_id', v_room_id, 'code', v_code,
                            'host_key', v_host_key, 'viewer_key', v_viewer_key);
end;
$$;

create or replace function public.update_room_config(p_room_id uuid, p_config jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.lock_room(p_room_id);
  v_cfg jsonb;
  v_cpp integer;
  v_player record;
  v_version bigint;
begin
  perform private.assert_host(v_room.id, v_uid);
  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  elsif v_room.status <> 'lobby' then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;
  v_cfg := private.normalize_config(p_config);
  v_cpp := (v_cfg ->> 'cards_per_player')::integer;

  update public.rooms
     set cards_per_player = v_cpp,
         allow_late_join = (v_cfg ->> 'allow_late_join')::boolean,
         auto_pause_on_win = (v_cfg ->> 'auto_pause_on_win')::boolean,
         manual_marking = (v_cfg ->> 'manual_marking')::boolean,
         current_stage_id = null,
         version = version + 1
   where id = v_room.id
  returning version into v_version;
  delete from public.stages where room_id = v_room.id;
  perform private.insert_stages(v_room.id, v_cfg -> 'stages');

  -- Mantém o invariante "cada jogador ativo tem cards_per_player cartelas".
  if v_cpp <> v_room.cards_per_player then
    for v_player in
      select p.id, (select count(*) from public.cards c where c.player_id = p.id)::integer as n
      from public.players p
      where p.room_id = v_room.id and p.status = 'active'
      order by p.joined_at, p.id
    loop
      if v_player.n < v_cpp then
        perform private.create_cards(v_room.id, v_player.id, v_cpp - v_player.n);
      elsif v_player.n > v_cpp then
        delete from public.cards c
         where c.id in (select c2.id from public.cards c2 where c2.player_id = v_player.id
                        order by c2.card_no desc limit v_player.n - v_cpp);
      end if;
    end loop;
  end if;

  perform private.audit(v_room.id, v_uid, 'config_updated', jsonb_build_object('config', v_cfg));
  return jsonb_build_object('room_id', v_room.id, 'status', 'lobby', 'version', v_version);
end;
$$;

-- get_room_state: room.manual_marking e cards[].marked_mask.
create or replace function public.get_room_state(p_room_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms;
  v_is_host boolean;
  v_is_viewer boolean;
  v_player public.players;
  v_player_id uuid;
  v_role text;
begin
  select * into v_room from public.rooms r where r.id = p_room_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'room_not_found';
  end if;

  v_is_host := private.user_is_host(v_room.id, v_uid);
  v_is_viewer := exists (select 1 from public.room_viewers v
                         where v.room_id = v_room.id and v.user_id = v_uid);
  select * into v_player from public.players p where p.room_id = v_room.id and p.user_id = v_uid;
  if found and v_player.status = 'active' then
    v_player_id := v_player.id;
  end if;

  if not v_is_host and not v_is_viewer and v_player_id is null then
    if v_player.id is not null then
      raise exception using errcode = 'P0001', message = 'player_removed';
    end if;
    raise exception using errcode = 'P0001', message = 'not_member';
  end if;

  v_role := case when v_is_host then 'host' when v_player_id is not null then 'player' else 'viewer' end;

  return jsonb_build_object(
    'version', v_room.version,
    'server_time', now(),
    'room', jsonb_build_object(
      'id', v_room.id,
      'code', v_room.code,
      'name', v_room.name,
      'status', v_room.status,
      'pause_reason', v_room.pause_reason,
      'version', v_room.version,
      'cards_per_player', v_room.cards_per_player,
      'allow_late_join', v_room.allow_late_join,
      'auto_pause_on_win', v_room.auto_pause_on_win,
      'manual_marking', v_room.manual_marking,
      'current_stage_id', v_room.current_stage_id,
      'last_draw_seq', v_room.last_draw_seq,
      'last_draw_number', v_room.last_draw_number,
      'created_at', v_room.created_at,
      'started_at', v_room.started_at,
      'finished_at', v_room.finished_at),
    'me', jsonb_build_object(
      'user_id', v_uid,
      'role', v_role,
      'is_host', v_is_host,
      'player_id', v_player_id),
    'stages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'position', s.position, 'pattern_key', s.pattern_key,
               'pattern_name', s.pattern_name, 'masks', to_jsonb(s.masks), 'prize', s.prize,
               'winners_quota', s.winners_quota, 'allow_repeat_winner', s.allow_repeat_winner,
               'tie_rule', s.tie_rule, 'status', s.status, 'activated_at', s.activated_at,
               'completed_at', s.completed_at) order by s.position)
      from public.stages s where s.room_id = v_room.id), '[]'::jsonb),
    'draws', coalesce((
      select jsonb_agg(jsonb_build_object('seq', d.seq, 'number', d.number, 'drawn_at', d.drawn_at)
                       order by d.seq)
      from public.draws d where d.room_id = v_room.id), '[]'::jsonb),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'name', p.name, 'status', p.status,
               'card_count', (select count(*) from public.cards c where c.player_id = p.id),
               'joined_at', p.joined_at) order by p.joined_at, p.id)
      from public.players p
      where p.room_id = v_room.id and (v_is_host or p.status = 'active')), '[]'::jsonb),
    'winners', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id, 'stage_id', w.stage_id, 'player_id', w.player_id,
               'player_name', p.name, 'card_id', w.card_id, 'card_no', c.card_no,
               'draw_seq', w.draw_seq, 'tie_size', w.tie_size, 'selection', w.selection,
               'created_at', w.created_at) order by w.created_at, p.name, w.id)
      from public.winners w
      join public.players p on p.id = w.player_id
      join public.cards c on c.id = w.card_id
      where w.room_id = v_room.id), '[]'::jsonb),
    'my_cards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'card_no', c.card_no, 'player_id', c.player_id,
               'numbers', to_jsonb(c.numbers), 'marked_mask', c.marked_mask) order by c.card_no)
      from public.cards c
      where v_player_id is not null and c.player_id = v_player_id), '[]'::jsonb),
    'winner_cards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'card_no', c.card_no, 'player_id', c.player_id,
               'numbers', to_jsonb(c.numbers), 'marked_mask', c.marked_mask) order by c.card_no)
      from public.cards c
      where c.room_id = v_room.id
        and exists (select 1 from public.winners w where w.card_id = c.id)), '[]'::jsonb),
    'total_cards', (select count(*) from public.cards c where c.room_id = v_room.id)
  );
end;
$$;
-- mark_cell(p_card_id, p_index, p_marked) → {card_id, marked_mask, version, new_winners}
-- Só o dono da cartela, com a sala em marcação manual e em jogo (running/paused).
-- Marcar exige que o número já tenha saído. Desmarcar não tira prêmio já dado.
-- Marcar com a sala em jogo reavalia a etapa (pode gerar ganhador na hora).
-- Sem mudança visível para os outros (sem ganhador/etapa/status), a versão
-- da sala NÃO muda: evita que todos recarreguem a cada toque.
create or replace function public.mark_cell(p_card_id uuid, p_index integer, p_marked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_card public.cards;
  v_room public.rooms;
  v_after public.rooms;
  v_player public.players;
  v_mask integer;
  v_new integer := 0;
  v_version bigint;
begin
  if p_index is null or p_index < 0 or p_index > 24 or p_marked is null then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;
  select * into v_card from public.cards c where c.id = p_card_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'not_member';
  end if;
  v_room := private.lock_room(v_card.room_id);
  select * into v_player from public.players p where p.id = v_card.player_id;
  if v_player.user_id is distinct from v_uid then
    raise exception using errcode = 'P0001', message = 'not_member';
  end if;
  if v_player.status <> 'active' then
    raise exception using errcode = 'P0001', message = 'player_removed';
  end if;
  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  end if;
  if not v_room.manual_marking or v_room.status not in ('running', 'paused') then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;

  select c.marked_mask into v_mask from public.cards c where c.id = v_card.id;
  if p_index <> 12 then
    if p_marked then
      if not exists (select 1 from public.draws d
                     where d.room_id = v_room.id and d.number = v_card.numbers[p_index + 1]) then
        raise exception using errcode = 'P0001', message = 'number_not_drawn';
      end if;
      v_mask := v_mask | (1 << p_index);
    else
      v_mask := v_mask & ~(1 << p_index);
    end if;
    update public.cards set marked_mask = v_mask where id = v_card.id;
  end if;

  if p_marked and v_room.status = 'running' then
    v_new := private.advance(v_room.id, v_uid);
  end if;

  select * into v_after from public.rooms r where r.id = v_room.id;
  if v_new > 0 or v_after.status is distinct from v_room.status
     or v_after.current_stage_id is distinct from v_room.current_stage_id
     or v_after.pause_reason is distinct from v_room.pause_reason then
    v_version := private.bump_version(v_room.id);
  else
    v_version := v_after.version;
  end if;

  return jsonb_build_object('card_id', v_card.id, 'marked_mask', v_mask,
                            'version', v_version, 'new_winners', v_new);
end;
$$;

revoke execute on function public.mark_cell(uuid, integer, boolean) from public, anon;
grant execute on function public.mark_cell(uuid, integer, boolean) to authenticated;
revoke execute on function private.stage_eligible_left(uuid, uuid, boolean) from public, anon, authenticated;
