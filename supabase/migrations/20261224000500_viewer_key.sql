-- rotate_viewer_key(p_room_id) → {room_id, viewer_key}
-- Only the hash of the TV/viewer key is stored, so a host on a second device
-- (or after losing the creation screen) cannot recover it. A host may issue a
-- new one; the old key stops working for new TV joins (viewers already in
-- room_viewers keep their access). Does not change game state, so no version bump.
create or replace function public.rotate_viewer_key(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_room public.rooms := private.lock_room(p_room_id);
  v_key text := private.new_key();
begin
  perform private.assert_host(v_room.id, v_uid);
  update private.room_secrets
     set viewer_key_hash = private.hash_key(v_key)
   where room_id = v_room.id;
  perform private.audit(v_room.id, v_uid, 'viewer_key_rotated', '{}'::jsonb);
  return jsonb_build_object('room_id', v_room.id, 'viewer_key', v_key);
end;
$$;

revoke execute on function public.rotate_viewer_key(uuid) from public, anon;
grant execute on function public.rotate_viewer_key(uuid) to authenticated;
