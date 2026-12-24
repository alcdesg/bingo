-- =============================================================================
-- Bingo de Natal — RPCs e regras de negócio (Agente 02, Backend)
-- Contrato: docs/architecture.md §4 e src/types/contracts.ts.
--
-- Regras gerais:
--  * Toda RPC pública é SECURITY DEFINER com search_path = '' (tudo qualificado).
--  * Erros de negócio: raise exception using errcode = 'P0001', message = '<codigo>'.
--  * Toda RPC que altera algo incrementa rooms.version exatamente uma vez.
--  * Mutações de uma sala são serializadas por SELECT ... FOR UPDATE em rooms.
--  * Funções puras do motor (schema engine) vêm de 20261224000100_engine.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Auxiliares internas (schema private, não expostas)
-- -----------------------------------------------------------------------------

create or replace function private.require_uid()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'not_authenticated';
  end if;
  return v_uid;
end;
$$;

-- Trava a linha da sala (serializa todas as mutações da sala).
create or replace function private.lock_room(p_room_id uuid)
returns public.rooms
language plpgsql
set search_path = ''
as $$
declare
  v_room public.rooms;
begin
  if p_room_id is null then
    raise exception using errcode = 'P0001', message = 'room_not_found';
  end if;
  select * into v_room from public.rooms r where r.id = p_room_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'room_not_found';
  end if;
  return v_room;
end;
$$;

create or replace function private.user_is_host(p_room_id uuid, p_uid uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.room_hosts h where h.room_id = p_room_id and h.user_id = p_uid
  );
$$;

create or replace function private.assert_host(p_room_id uuid, p_uid uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not private.user_is_host(p_room_id, p_uid) then
    raise exception using errcode = 'P0001', message = 'not_host';
  end if;
end;
$$;

create or replace function private.audit(p_room_id uuid, p_actor uuid, p_action text, p_details jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.audit_log (room_id, actor, action, details)
  values (p_room_id, p_actor, p_action, coalesce(p_details, '{}'::jsonb));
$$;

create or replace function private.bump_version(p_room_id uuid)
returns bigint
language sql
set search_path = ''
as $$
  update public.rooms set version = version + 1 where id = p_room_id returning version;
$$;

-- Normaliza código digitado: maiúsculas, sem espaços/hífens.
create or replace function private.normalize_code(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g');
$$;

create or replace function private.find_room_by_code(p_code text)
returns public.rooms
language plpgsql
stable
set search_path = ''
as $$
declare
  v_code text := private.normalize_code(p_code);
  v_room public.rooms;
begin
  if v_code !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$' then
    raise exception using errcode = 'P0001', message = 'room_not_found';
  end if;
  select * into v_room from public.rooms r where r.code = v_code;
  if not found then
    raise exception using errcode = 'P0001', message = 'room_not_found';
  end if;
  return v_room;
end;
$$;

-- Chaves: 128 bits aleatórios em hexadecimal (32 caracteres). Só o hash é gravado.
create or replace function private.new_key()
returns text
language sql
volatile
set search_path = ''
as $$
  select encode(extensions.gen_random_bytes(16), 'hex');
$$;

create or replace function private.hash_key(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(convert_to(p_key, 'UTF8'), 'sha256'), 'hex');
$$;

-- Normaliza a chave enviada; null se o formato for inválido.
create or replace function private.normalize_key(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when lower(btrim(coalesce(p_key, ''))) ~ '^[0-9a-f]{32}$'
              then lower(btrim(p_key)) end;
$$;

create or replace function private.gen_room_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text := '';
begin
  for i in 1..6 loop
    v_code := v_code || substr(c_alphabet, engine.random_int(31) + 1, 1);
  end loop;
  return v_code;
end;
$$;

-- Inteiro em jsonb dentro de [p_min, p_max]; senão invalid_config.
create or replace function private.cfg_int(p_value jsonb, p_min integer, p_max integer)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_num numeric;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'number' then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  v_num := (p_value #>> '{}')::numeric;
  if v_num <> trunc(v_num) or v_num < p_min or v_num > p_max then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  return v_num::integer;
end;
$$;

create or replace function private.cfg_bool(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'boolean' then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  return (p_value #>> '{}')::boolean;
end;
$$;

-- Limpa texto digitado: remove caracteres de controle e invisíveis
-- (zero-width, bidi como U+202E, BOM), converte espaços Unicode (NBSP, U+3000…)
-- em espaço comum, junta espaços repetidos e apara. Um nome "em branco visual"
-- vira '' e é rejeitado por quem chama.
create or replace function private.clean_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(
           regexp_replace(
             regexp_replace(coalesce(p_text, ''),
               '[\u0001-\u0008\u000E-\u001F\u007F-\u0084\u0086-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]', '', 'g'),
             -- quebras de linha/tab e espaços Unicode viram espaço comum
             '[\u0009-\u000D\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]', ' ', 'g'),
           ' {2,}', ' ', 'g'));
$$;

-- Texto opcional (ausente/null → ''), aparado, com tamanho máximo.
create or replace function private.cfg_text(p_value jsonb, p_max integer)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_text text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return '';
  end if;
  if jsonb_typeof(p_value) <> 'string' then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  v_text := private.clean_text(p_value #>> '{}');
  if char_length(v_text) > p_max then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  return v_text;
end;
$$;

-- Valida RoomConfig e devolve a versão normalizada:
-- {cards_per_player, allow_late_join, auto_pause_on_win,
--  stages: [{pattern_key, pattern_name, masks, prize, winners_quota,
--            allow_repeat_winner, tie_rule}]}
-- Para chaves do catálogo as máscaras vêm de engine.pattern_masks (cliente ignorado).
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
    'stages', v_stages
  );
end;
$$;

create or replace function private.insert_stages(p_room_id uuid, p_stages jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.stages (room_id, position, pattern_key, pattern_name, masks, prize,
                             winners_quota, allow_repeat_winner, tie_rule)
  select p_room_id,
         t.ord::integer,
         t.e ->> 'pattern_key',
         t.e ->> 'pattern_name',
         array(select m::integer from jsonb_array_elements_text(t.e -> 'masks') as mm(m)),
         t.e ->> 'prize',
         (t.e ->> 'winners_quota')::integer,
         (t.e ->> 'allow_repeat_winner')::boolean,
         t.e ->> 'tie_rule'
  from jsonb_array_elements(p_stages) with ordinality as t(e, ord);
$$;

-- Gera p_count cartelas únicas na sala para o jogador. A sala DEVE estar travada.
create or replace function private.create_cards(p_room_id uuid, p_player_id uuid, p_count integer)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_no integer;
  v_numbers smallint[];
  v_id uuid;
  v_attempts integer;
begin
  select coalesce(max(c.card_no), 0) into v_no from public.cards c where c.room_id = p_room_id;
  for i in 1..coalesce(p_count, 0) loop
    v_attempts := 0;
    loop
      v_attempts := v_attempts + 1;
      if v_attempts > 200 then
        raise exception 'card_generation_failed';
      end if;
      v_numbers := engine.generate_card();
      if not coalesce(engine.is_valid_card(v_numbers), false) then
        raise exception 'engine_generated_invalid_card';
      end if;
      v_id := null;
      insert into public.cards (room_id, player_id, card_no, numbers)
      values (p_room_id, p_player_id, v_no + 1, v_numbers)
      on conflict (room_id, numbers) do nothing
      returning id into v_id;
      exit when v_id is not null;
    end loop;
    v_no := v_no + 1;
  end loop;
  return coalesce(p_count, 0);
end;
$$;

-- -----------------------------------------------------------------------------
-- Avaliação de ganhadores da etapa (docs/architecture.md §4)
-- Retorna o número de ganhadores novos. A sala DEVE estar travada.
-- -----------------------------------------------------------------------------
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
begin
  select * into v_stage from public.stages s where s.id = p_stage_id and s.room_id = p_room_id;
  if not found or v_stage.status <> 'active' then
    return 0;
  end if;

  select r.last_draw_seq into v_seq from public.rooms r where r.id = p_room_id;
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
      and engine.matches(engine.marked_mask(c.numbers, v_drawn), v_stage.masks)
      and not exists (select 1 from public.winners w
                      where w.stage_id = p_stage_id and w.player_id = p.id)
      and (v_stage.allow_repeat_winner
           or not exists (select 1 from public.winners w
                          where w.room_id = p_room_id and w.player_id = p.id))
    order by p.id, c.card_no
  ) x;

  v_n := cardinality(v_players);
  if v_n = 0 then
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

  if v_count + cardinality(v_sel) >= v_stage.winners_quota then
    update public.stages set status = 'completed', completed_at = now() where id = p_stage_id;
    perform private.audit(p_room_id, p_actor, 'stage_completed', jsonb_build_object(
      'stage_id', p_stage_id, 'position', v_stage.position, 'draw_seq', v_seq));
  end if;

  return cardinality(v_sel);
end;
$$;

-- Avalia a etapa atual e avança etapas enquanto possível (§4 passos 4 e 5).
-- Só age com a sala 'running'. Retorna o total de ganhadores novos. Sala travada.
create or replace function private.advance(p_room_id uuid, p_actor uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_room public.rooms;
  v_stage public.stages;
  v_next public.stages;
  v_new integer;
  v_total integer := 0;
begin
  loop
    select * into v_room from public.rooms r where r.id = p_room_id;
    exit when v_room.status <> 'running' or v_room.current_stage_id is null;

    select * into v_stage from public.stages s where s.id = v_room.current_stage_id;
    v_new := 0;
    if v_stage.status = 'active' then
      v_new := private.evaluate_stage(p_room_id, v_stage.id, p_actor);
      v_total := v_total + v_new;
      select * into v_stage from public.stages s where s.id = v_room.current_stage_id;
    end if;

    if v_stage.status = 'completed' then
      select * into v_next from public.stages s
      where s.room_id = p_room_id and s.status = 'pending'
      order by s.position limit 1;

      if not found then
        -- Última etapa concluída: fim de jogo (mesmo com auto-pausa).
        update public.rooms
           set status = 'finished', pause_reason = null, finished_at = now()
         where id = p_room_id;
        perform private.audit(p_room_id, p_actor, 'game_finished',
          jsonb_build_object('reason', 'all_stages_completed', 'draw_seq', v_room.last_draw_seq));
        exit;
      end if;

      if v_new > 0 and v_room.auto_pause_on_win then
        update public.rooms set status = 'paused', pause_reason = 'stage_won' where id = p_room_id;
        perform private.audit(p_room_id, p_actor, 'auto_paused',
          jsonb_build_object('stage_id', v_stage.id, 'draw_seq', v_room.last_draw_seq));
        exit;
      end if;

      update public.stages set status = 'active', activated_at = now() where id = v_next.id;
      update public.rooms set current_stage_id = v_next.id where id = p_room_id;
      perform private.audit(p_room_id, p_actor, 'stage_activated',
        jsonb_build_object('stage_id', v_next.id, 'position', v_next.position,
                           'draw_seq', v_room.last_draw_seq));
      -- continua o laço: avalia a nova etapa no mesmo sorteio
    else
      if v_new > 0 and v_room.auto_pause_on_win then
        update public.rooms set status = 'paused', pause_reason = 'stage_won' where id = p_room_id;
        perform private.audit(p_room_id, p_actor, 'auto_paused',
          jsonb_build_object('stage_id', v_stage.id, 'draw_seq', v_room.last_draw_seq));
      end if;
      exit;
    end if;
  end loop;

  -- 75 números sorteados e a sala ainda em jogo (ex.: cota maior que o número de
  -- jogadores): nada mais pode mudar, então a partida termina.
  select * into v_room from public.rooms r where r.id = p_room_id;
  if v_room.status = 'running' and v_room.last_draw_seq >= 75 then
    update public.rooms
       set status = 'finished', pause_reason = null, finished_at = now()
     where id = p_room_id;
    perform private.audit(p_room_id, p_actor, 'game_finished',
      jsonb_build_object('reason', 'no_numbers_left', 'draw_seq', v_room.last_draw_seq));
  end if;
  return v_total;
end;
$$;

-- -----------------------------------------------------------------------------
-- RPCs públicas
-- -----------------------------------------------------------------------------

-- create_room(p_name, p_config) → {room_id, code, host_key, viewer_key}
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
    insert into public.rooms (code, name, cards_per_player, allow_late_join, auto_pause_on_win, created_by)
    values (v_code, v_name,
            (v_cfg ->> 'cards_per_player')::smallint,
            (v_cfg ->> 'allow_late_join')::boolean,
            (v_cfg ->> 'auto_pause_on_win')::boolean,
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

-- update_room_config(p_room_id, p_config): host, só em lobby.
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

-- get_room_by_code(p_code) → RoomLookup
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

-- claim_host(p_code, p_host_key) → {room_id}
create or replace function public.claim_host(p_code text, p_host_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.find_room_by_code(p_code);
  v_key text := private.normalize_key(p_host_key);
  v_inserted integer;
begin
  perform private.lock_room(v_room.id);
  if v_key is null or not exists (
       select 1 from private.room_secrets s
       where s.room_id = v_room.id and s.host_key_hash = private.hash_key(v_key)) then
    raise exception using errcode = 'P0001', message = 'invalid_key';
  end if;
  insert into public.room_hosts (room_id, user_id, via)
  values (v_room.id, v_uid, 'host_key')
  on conflict (room_id, user_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted > 0 then
    perform private.audit(v_room.id, v_uid, 'host_claimed', '{}'::jsonb);
    perform private.bump_version(v_room.id);
  end if;
  return jsonb_build_object('room_id', v_room.id);
end;
$$;

-- join_as_viewer(p_code, p_viewer_key) → {room_id}
create or replace function public.join_as_viewer(p_code text, p_viewer_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.find_room_by_code(p_code);
  v_key text := private.normalize_key(p_viewer_key);
  v_inserted integer;
begin
  perform private.lock_room(v_room.id);
  if v_key is null or not exists (
       select 1 from private.room_secrets s
       where s.room_id = v_room.id and s.viewer_key_hash = private.hash_key(v_key)) then
    raise exception using errcode = 'P0001', message = 'invalid_key';
  end if;
  insert into public.room_viewers (room_id, user_id)
  values (v_room.id, v_uid)
  on conflict (room_id, user_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted > 0 then
    perform private.audit(v_room.id, v_uid, 'viewer_joined', '{}'::jsonb);
    perform private.bump_version(v_room.id);
  end if;
  return jsonb_build_object('room_id', v_room.id);
end;
$$;

-- join_room(p_code, p_name) → {room_id, player_id}. Idempotente por usuário.
create or replace function public.join_room(p_code text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_name text := private.clean_text(p_name);
  v_room public.rooms := private.find_room_by_code(p_code);
  v_player public.players;
  v_player_id uuid;
begin
  if char_length(v_name) < 1 or char_length(v_name) > 30 then
    raise exception using errcode = 'P0001', message = 'invalid_name';
  end if;

  v_room := private.lock_room(v_room.id); -- serializa entradas na sala

  select * into v_player from public.players p where p.room_id = v_room.id and p.user_id = v_uid;
  if found then
    if v_player.status = 'removed' then
      raise exception using errcode = 'P0001', message = 'player_removed';
    end if;
    return jsonb_build_object('room_id', v_room.id, 'player_id', v_player.id); -- reentrada
  end if;

  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  elsif v_room.status <> 'lobby' and not v_room.allow_late_join then
    raise exception using errcode = 'P0001', message = 'room_locked';
  end if;

  if (select count(*) from public.players p where p.room_id = v_room.id) >= 300 then
    raise exception using errcode = 'P0001', message = 'limit_reached';
  end if;

  insert into public.players (room_id, user_id, name)
  values (v_room.id, v_uid, v_name)
  returning id into v_player_id;
  perform private.create_cards(v_room.id, v_player_id, v_room.cards_per_player);
  perform private.audit(v_room.id, v_uid, 'player_joined', jsonb_build_object(
    'player_id', v_player_id, 'name', v_name, 'late', v_room.status <> 'lobby',
    'draw_seq', v_room.last_draw_seq));
  perform private.bump_version(v_room.id);
  return jsonb_build_object('room_id', v_room.id, 'player_id', v_player_id);
end;
$$;

-- remove_player(p_room_id, p_player_id): host, só em lobby. Apaga as cartelas.
create or replace function public.remove_player(p_room_id uuid, p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.lock_room(p_room_id);
  v_player public.players;
  v_version bigint := v_room.version;
begin
  perform private.assert_host(v_room.id, v_uid);
  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  elsif v_room.status <> 'lobby' then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;
  select * into v_player from public.players p where p.id = p_player_id and p.room_id = v_room.id;
  if not found then
    raise exception using errcode = 'P0001', message = 'player_not_found';
  end if;
  if v_player.status = 'active' then
    update public.players set status = 'removed' where id = v_player.id;
    delete from public.cards where player_id = v_player.id;
    perform private.audit(v_room.id, v_uid, 'player_removed',
      jsonb_build_object('player_id', v_player.id, 'name', v_player.name));
    v_version := private.bump_version(v_room.id);
  end if;
  return jsonb_build_object('room_id', v_room.id, 'player_id', v_player.id, 'version', v_version);
end;
$$;

-- start_game(p_room_id): host, lobby → running, ativa a etapa 1.
create or replace function public.start_game(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.lock_room(p_room_id);
  v_stage_id uuid;
  v_version bigint;
begin
  perform private.assert_host(v_room.id, v_uid);
  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  elsif v_room.status <> 'lobby' then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;
  select s.id into v_stage_id from public.stages s
  where s.room_id = v_room.id order by s.position limit 1;
  if v_stage_id is null then
    raise exception using errcode = 'P0001', message = 'invalid_config';
  end if;
  update public.stages set status = 'active', activated_at = now() where id = v_stage_id;
  update public.rooms
     set status = 'running', pause_reason = null, started_at = now(), current_stage_id = v_stage_id,
         version = version + 1
   where id = v_room.id
  returning version into v_version;
  perform private.audit(v_room.id, v_uid, 'game_started', jsonb_build_object(
    'stage_id', v_stage_id,
    'players', (select count(*) from public.players p where p.room_id = v_room.id and p.status = 'active'),
    'cards', (select count(*) from public.cards c where c.room_id = v_room.id)));
  return jsonb_build_object('room_id', v_room.id, 'status', 'running', 'version', v_version);
end;
$$;

-- draw_next(p_room_id, p_request_id, p_expected_seq) → DrawResult
create or replace function public.draw_next(p_room_id uuid, p_request_id uuid, p_expected_seq integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.lock_room(p_room_id);
  v_draw public.draws;
  v_remaining smallint[];
  v_number smallint;
  v_seq integer;
  v_new integer;
  v_status text;
begin
  perform private.assert_host(v_room.id, v_uid);
  if p_request_id is null then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;

  -- Replay ANTES das verificações de estado: mesmo request_id → mesmo sorteio.
  select * into v_draw from public.draws d
  where d.room_id = v_room.id and d.request_id = p_request_id;
  if found then
    select coalesce((a.details ->> 'new_winners')::integer, 0) into v_new
    from public.audit_log a
    where a.room_id = v_room.id and a.action = 'draw'
      and a.details ->> 'request_id' = p_request_id::text
    order by a.id limit 1;
    return jsonb_build_object('seq', v_draw.seq, 'number', v_draw.number,
                              'drawn_at', v_draw.drawn_at, 'replay', true,
                              'new_winners', coalesce(v_new, 0), 'room_status', v_room.status);
  end if;

  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  elsif v_room.status <> 'running' then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;
  if p_expected_seq is null or p_expected_seq <> v_room.last_draw_seq then
    raise exception using errcode = 'P0001', message = 'stale_seq';
  end if;
  if v_room.last_draw_seq >= 75 then
    raise exception using errcode = 'P0001', message = 'no_numbers_left';
  end if;

  select coalesce(array_agg(g.n::smallint order by g.n), '{}'::smallint[]) into v_remaining
  from generate_series(1, 75) as g(n)
  where not exists (select 1 from public.draws d where d.room_id = v_room.id and d.number = g.n);
  if cardinality(v_remaining) = 0 then
    raise exception using errcode = 'P0001', message = 'no_numbers_left';
  end if;

  v_number := v_remaining[engine.random_int(cardinality(v_remaining)) + 1];
  v_seq := v_room.last_draw_seq + 1;

  insert into public.draws (room_id, seq, number, drawn_at, drawn_by, request_id)
  values (v_room.id, v_seq, v_number, clock_timestamp(), v_uid, p_request_id)
  returning * into v_draw;

  -- Versão incrementada no mesmo UPDATE (uma mensagem Realtime a menos).
  update public.rooms
     set last_draw_seq = v_seq, last_draw_number = v_number, version = version + 1
   where id = v_room.id;

  v_new := private.advance(v_room.id, v_uid);

  perform private.audit(v_room.id, v_uid, 'draw', jsonb_build_object(
    'seq', v_seq, 'number', v_number, 'request_id', p_request_id,
    'remaining', cardinality(v_remaining) - 1, 'new_winners', v_new));
  select r.status into v_status from public.rooms r where r.id = v_room.id;

  return jsonb_build_object('seq', v_draw.seq, 'number', v_draw.number,
                            'drawn_at', v_draw.drawn_at, 'replay', false,
                            'new_winners', v_new, 'room_status', v_status);
end;
$$;

-- pause_game(p_room_id): host, running → paused (manual)
create or replace function public.pause_game(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.lock_room(p_room_id);
  v_version bigint;
begin
  perform private.assert_host(v_room.id, v_uid);
  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  elsif v_room.status <> 'running' then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;
  update public.rooms set status = 'paused', pause_reason = 'manual', version = version + 1
   where id = v_room.id
  returning version into v_version;
  perform private.audit(v_room.id, v_uid, 'game_paused',
    jsonb_build_object('draw_seq', v_room.last_draw_seq));
  return jsonb_build_object('room_id', v_room.id, 'status', 'paused', 'version', v_version);
end;
$$;

-- resume_game(p_room_id): host, paused → running. Se a etapa atual estiver
-- concluída, ativa a próxima e a avalia já (pode voltar a pausar com 'stage_won').
create or replace function public.resume_game(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.lock_room(p_room_id);
  v_new integer;
  v_version bigint;
  v_status text;
begin
  perform private.assert_host(v_room.id, v_uid);
  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  elsif v_room.status <> 'paused' then
    raise exception using errcode = 'P0001', message = 'invalid_state';
  end if;
  update public.rooms set status = 'running', pause_reason = null, version = version + 1
   where id = v_room.id;
  perform private.audit(v_room.id, v_uid, 'game_resumed',
    jsonb_build_object('draw_seq', v_room.last_draw_seq, 'previous_reason', v_room.pause_reason));
  v_new := private.advance(v_room.id, v_uid);
  select r.status, r.version into v_status, v_version from public.rooms r where r.id = v_room.id;
  return jsonb_build_object('room_id', v_room.id, 'status', v_status, 'version', v_version,
                            'new_winners', v_new);
end;
$$;

-- finish_game(p_room_id): host, qualquer estado exceto finished.
create or replace function public.finish_game(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.lock_room(p_room_id);
  v_version bigint;
begin
  perform private.assert_host(v_room.id, v_uid);
  if v_room.status = 'finished' then
    raise exception using errcode = 'P0001', message = 'room_finished';
  end if;
  update public.rooms
     set status = 'finished', pause_reason = null, finished_at = now(), version = version + 1
   where id = v_room.id
  returning version into v_version;
  perform private.audit(v_room.id, v_uid, 'game_finished',
    jsonb_build_object('reason', 'host', 'draw_seq', v_room.last_draw_seq,
                       'previous_status', v_room.status));
  return jsonb_build_object('room_id', v_room.id, 'status', 'finished', 'version', v_version);
end;
$$;

-- get_room_state(p_room_id) → RoomSnapshot. STABLE: todas as leituras usam o
-- mesmo snapshot do banco (versão, sorteios e ganhadores consistentes entre si).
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
               'numbers', to_jsonb(c.numbers)) order by c.card_no)
      from public.cards c
      where v_player_id is not null and c.player_id = v_player_id), '[]'::jsonb),
    'winner_cards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'card_no', c.card_no, 'player_id', c.player_id,
               'numbers', to_jsonb(c.numbers)) order by c.card_no)
      from public.cards c
      where c.room_id = v_room.id
        and exists (select 1 from public.winners w where w.card_id = c.id)), '[]'::jsonb),
    'total_cards', (select count(*) from public.cards c where c.room_id = v_room.id)
  );
end;
$$;

-- my_rooms() → [{room_id, code, name, status, role, created_at}]
create or replace function public.my_rooms()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'room_id', r.id, 'code', r.code, 'name', r.name, 'status', r.status,
           'role', x.role, 'created_at', r.created_at) order by r.created_at desc, r.id), '[]'::jsonb)
  from (
    select m.room_id,
           (array_agg(m.role order by m.prio))[1] as role
    from (
      select h.room_id, 'host'::text as role, 1 as prio
        from public.room_hosts h where h.user_id = private.require_uid()
      union all
      select p.room_id, 'player', 2
        from public.players p where p.user_id = private.require_uid() and p.status = 'active'
      union all
      select v.room_id, 'viewer', 3
        from public.room_viewers v where v.user_id = private.require_uid()
    ) m
    group by m.room_id
  ) x
  join public.rooms r on r.id = x.room_id;
$$;
