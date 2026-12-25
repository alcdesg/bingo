-- Bingo de Natal — marcação manual: a 75ª bola não encerra a partida na hora
-- (QA Fase C, C-BUG-1: ninguém conseguia marcar a última bola).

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
  -- Na marcação manual a bola 75 ainda precisa ser marcada: não encerra sozinha
  -- (o jogo termina quando a última etapa fecha ou o organizador encerra).
  if v_room.status = 'running' and v_room.last_draw_seq >= 75 and not v_room.manual_marking then
    update public.rooms
       set status = 'finished', pause_reason = null, finished_at = now()
     where id = p_room_id;
    perform private.audit(p_room_id, p_actor, 'game_finished',
      jsonb_build_object('reason', 'no_numbers_left', 'draw_seq', v_room.last_draw_seq));
  end if;
  return v_total;
end;
$$;
