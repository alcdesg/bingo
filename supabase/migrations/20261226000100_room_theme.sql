-- =============================================================================
-- Bingo — temas por sala (rooms.theme)
-- O organizador escolhe o tema (cores, decoração e textos da ocasião); todos os
-- aparelhos da sala e a TV usam o mesmo tema, lido do banco. Padrão: 'classico'
-- (neutro). Clientes antigos que não enviam `theme` continuam funcionando.
-- =============================================================================

alter table public.rooms add column theme text not null default 'classico'
  constraint rooms_theme_valid check (theme in ('classico', 'natal', 'ano_novo', 'pascoa',
                                                 'festa_junina', 'verao', 'inverno', 'aniversario'));

-- Valida o tema da configuração: ausente/null → 'classico'; desconhecido → invalid_config.
create or replace function private.cfg_theme(p_value jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return 'classico';
  end if;
  if jsonb_typeof(p_value) <> 'string'
     or (p_value #>> '{}') not in ('classico', 'natal', 'ano_novo', 'pascoa',
                                   'festa_junina', 'verao', 'inverno', 'aniversario') then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  return p_value #>> '{}';
end;
$$;
revoke execute on function private.cfg_theme(jsonb) from public, anon, authenticated;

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
    -- Opcional (clientes antigos não enviam): padrão = tema neutro.
    'theme', private.cfg_theme(p_config -> 'theme'),
    'stages', v_stages
  );
end;
$$;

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
    insert into public.rooms (code, name, cards_per_player, allow_late_join, auto_pause_on_win, manual_marking, theme, created_by)
    values (v_code, v_name,
            (v_cfg ->> 'cards_per_player')::smallint,
            (v_cfg ->> 'allow_late_join')::boolean,
            (v_cfg ->> 'auto_pause_on_win')::boolean,
            (v_cfg ->> 'manual_marking')::boolean,
            v_cfg ->> 'theme',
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
         theme = v_cfg ->> 'theme',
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

-- get_room_state / get_room_by_code: + theme (o convite já mostra o tema antes de entrar).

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
      'theme', v_room.theme,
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

create or replace function public.get_room_by_code(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.find_room_by_code(p_code);
begin
  return jsonb_build_object(
    'room_id', v_room.id,
    'code', v_room.code,
    'name', v_room.name,
    'status', v_room.status,
    'theme', v_room.theme,
    'accepting_players', (v_room.status = 'lobby'
                          or (v_room.status in ('running', 'paused') and v_room.allow_late_join)),
    'is_host', private.user_is_host(v_room.id, v_uid),
    'is_player', exists (select 1 from public.players p
                         where p.room_id = v_room.id and p.user_id = v_uid and p.status = 'active'),
    'is_viewer', exists (select 1 from public.room_viewers v
                         where v.room_id = v_room.id and v.user_id = v_uid)
  );
end;
$$;
