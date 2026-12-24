-- =============================================================================
-- Bingo de Natal — segurança: privilégios, RLS e Realtime (Agente 02, Backend)
-- Contrato: docs/architecture.md §6.
--
-- Modelo: as tabelas só podem ser LIDAS pelo papel authenticated, filtradas por
-- RLS. Nenhuma política de escrita existe: INSERT/UPDATE/DELETE apenas dentro
-- das RPCs SECURITY DEFINER (donas: postgres, que ignora RLS).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Auxiliares de autorização usadas pelas políticas (SECURITY DEFINER para não
-- recursar na RLS das próprias tabelas consultadas).
-- -----------------------------------------------------------------------------
create or replace function private.is_host(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.room_hosts h
    where h.room_id = p_room_id and h.user_id = auth.uid());
$$;

-- Membro = host, jogador ativo ou TV (viewer).
create or replace function private.is_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    exists (select 1 from public.room_hosts h
            where h.room_id = p_room_id and h.user_id = auth.uid())
    or exists (select 1 from public.players p
               where p.room_id = p_room_id and p.user_id = auth.uid() and p.status = 'active')
    or exists (select 1 from public.room_viewers v
               where v.room_id = p_room_id and v.user_id = auth.uid()));
$$;

-- Cartela visível: membro E (dono OU host OU cartela vencedora).
create or replace function private.can_read_card(p_room_id uuid, p_player_id uuid, p_card_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_member(p_room_id) and (
    exists (select 1 from public.players p
            where p.id = p_player_id and p.user_id = auth.uid() and p.status = 'active')
    or private.is_host(p_room_id)
    or exists (select 1 from public.winners w where w.card_id = p_card_id));
$$;

-- Tópico Realtime 'room:<uuid>' → o usuário é membro da sala?
create or replace function private.can_use_topic(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_topic is null or p_topic !~* '^room:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return private.is_member(substr(p_topic, 6)::uuid);
end;
$$;

-- -----------------------------------------------------------------------------
-- Privilégios de tabelas
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on
  public.rooms, public.room_hosts, public.room_viewers, public.players,
  public.cards, public.stages, public.draws, public.winners, public.audit_log
to authenticated;

-- Objetos futuros criados por postgres em public não ficam expostos por padrão.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Privilégios de funções
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.create_room(text, jsonb),
  public.update_room_config(uuid, jsonb),
  public.get_room_by_code(text),
  public.claim_host(text, text),
  public.join_as_viewer(text, text),
  public.join_room(text, text),
  public.remove_player(uuid, uuid),
  public.start_game(uuid),
  public.draw_next(uuid, uuid, integer),
  public.pause_game(uuid),
  public.resume_game(uuid),
  public.finish_game(uuid),
  public.get_room_state(uuid),
  public.my_rooms()
to authenticated;

-- Schemas internos: engine sem acesso algum; private só com USAGE para
-- authenticated porque as políticas RLS (avaliadas com o papel do usuário)
-- chamam private.is_member/is_host/can_read_card/can_use_topic. O schema
-- private não é exposto pelo PostgREST e as tabelas dele não têm GRANT.
revoke all on schema engine from public, anon, authenticated;
revoke execute on all functions in schema engine from public, anon, authenticated;
revoke all on schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function
  private.is_host(uuid),
  private.is_member(uuid),
  private.can_read_card(uuid, uuid, uuid),
  private.can_use_topic(text)
to authenticated;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.rooms        enable row level security;
alter table public.room_hosts   enable row level security;
alter table public.room_viewers enable row level security;
alter table public.players      enable row level security;
alter table public.cards        enable row level security;
alter table public.stages       enable row level security;
alter table public.draws        enable row level security;
alter table public.winners      enable row level security;
alter table public.audit_log    enable row level security;
alter table private.room_secrets enable row level security; -- sem políticas: ninguém além do dono

create policy rooms_select_member on public.rooms
  for select to authenticated using (private.is_member(id));

create policy room_hosts_select on public.room_hosts
  for select to authenticated using (user_id = auth.uid() or private.is_host(room_id));

create policy room_viewers_select on public.room_viewers
  for select to authenticated using (user_id = auth.uid() or private.is_host(room_id));

create policy players_select_member on public.players
  for select to authenticated
  using (private.is_member(room_id) and (status = 'active' or private.is_host(room_id)));

create policy cards_select_visible on public.cards
  for select to authenticated using (private.can_read_card(room_id, player_id, id));

create policy stages_select_member on public.stages
  for select to authenticated using (private.is_member(room_id));

create policy draws_select_member on public.draws
  for select to authenticated using (private.is_member(room_id));

create policy winners_select_member on public.winners
  for select to authenticated using (private.is_member(room_id));

create policy audit_log_select_host on public.audit_log
  for select to authenticated using (private.is_host(room_id));

-- -----------------------------------------------------------------------------
-- Realtime
-- -----------------------------------------------------------------------------
-- postgres_changes em rooms: o Realtime aplica a RLS acima (só membros recebem).
alter publication supabase_realtime add table public.rooms;

-- Canal privado 'room:<room_id>': membros recebem (presence/broadcast) e
-- enviam apenas presença.
create policy bingo_room_members_receive on realtime.messages
  for select to authenticated
  using (private.can_use_topic(realtime.topic()));

create policy bingo_room_members_presence on realtime.messages
  for insert to authenticated
  with check (realtime.messages.extension = 'presence' and private.can_use_topic(realtime.topic()));
