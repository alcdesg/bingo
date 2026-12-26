/**
 * Security: anon access, RLS per table and role, direct writes, internal
 * schemas, secrets, keys, removed players, payload leaks and input validation.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CreateRoomResult } from '../../src/types/contracts'
import {
  assertStackUp,
  cleanupClients,
  closeDb,
  config,
  createRoom,
  draw,
  errCode,
  joinAll,
  newClient,
  q,
  rpc,
  signIn,
  signInMany,
  stage,
  state,
  subscribeRoom,
  uuid,
  waitFor,
  type Player,
  type Room,
  type User,
} from './helpers'

const TABLES = ['rooms', 'room_hosts', 'room_viewers', 'players', 'cards', 'stages', 'draws', 'winners', 'audit_log'] as const
const RPCS: Record<string, Record<string, unknown>> = {
  create_room: { p_name: 'x', p_config: {} },
  update_room_config: { p_room_id: '00000000-0000-0000-0000-000000000000', p_config: {} },
  get_room_by_code: { p_code: 'ABCDEF' },
  claim_host: { p_code: 'ABCDEF', p_host_key: 'x' },
  join_as_viewer: { p_code: 'ABCDEF', p_viewer_key: 'x' },
  join_room: { p_code: 'ABCDEF', p_name: 'x' },
  remove_player: { p_room_id: '00000000-0000-0000-0000-000000000000', p_player_id: '00000000-0000-0000-0000-000000000000' },
  start_game: { p_room_id: '00000000-0000-0000-0000-000000000000' },
  draw_next: { p_room_id: '00000000-0000-0000-0000-000000000000', p_request_id: '00000000-0000-0000-0000-000000000000', p_expected_seq: 0 },
  pause_game: { p_room_id: '00000000-0000-0000-0000-000000000000' },
  resume_game: { p_room_id: '00000000-0000-0000-0000-000000000000' },
  finish_game: { p_room_id: '00000000-0000-0000-0000-000000000000' },
  get_room_state: { p_room_id: '00000000-0000-0000-0000-000000000000' },
  rotate_viewer_key: { p_room_id: '00000000-0000-0000-0000-000000000000' },
  my_rooms: {},
  mark_cell: { p_card_id: '00000000-0000-0000-0000-000000000000', p_index: 0, p_marked: true },
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

let users: User[] = []
/** A room with a finished stage (so winner cards exist), a host, players, a viewer. */
let room: Room
let players: Player[]
let viewer: User
let outsider: User

beforeAll(async () => {
  await assertStackUp()
  users = await signInMany(8)
  const host = await signIn()
  room = await createRoom(
    host,
    config({
      cards_per_player: 2,
      auto_pause_on_win: false,
      stages: [
        stage({ pattern_key: 'line_h', winners_quota: 1, tie_rule: 'random' }),
        stage({ pattern_key: 'full', winners_quota: 50, allow_repeat_winner: true }),
      ],
    }),
  )
  players = await joinAll(room.code, users.slice(0, 6))
  viewer = await signIn()
  await rpc(viewer, 'join_as_viewer', { p_code: room.code, p_viewer_key: room.viewer_key })
  outsider = await signIn()
  await rpc(host, 'start_game', { p_room_id: room.room_id })
  // draw until stage 1 has its (single) winner: exactly one winner card exists
  let seq = 0
  for (;;) {
    const d = await draw(host, room.room_id, seq)
    seq = d.seq
    if (d.new_winners > 0) break
  }
})

afterAll(async () => {
  await cleanupClients()
  await closeDb()
})

describe('security: anonymous (no session)', () => {
  it('cannot read any table', async () => {
    const anon = newClient()
    for (const t of TABLES) {
      const r = await anon.from(t).select('*').limit(5)
      // permission denied (42501) — or, at least, zero rows
      expect(r.error !== null || (r.data ?? []).length === 0, `anon read ${t}`).toBe(true)
      expect(r.error?.code, `anon ${t} error code`).toBe('42501')
    }
  })

  it('cannot call any RPC', async () => {
    const anon = newClient()
    for (const [fn, args] of Object.entries(RPCS)) {
      const r = await anon.rpc(fn, args)
      expect(r.error, `anon rpc ${fn}`).not.toBeNull()
      expect(['42501', 'PGRST202', 'PGRST301'], `anon rpc ${fn}: ${r.error?.code} ${r.error?.message}`).toContain(r.error?.code)
    }
  })
})

describe('security: RLS by role', () => {
  it('authenticated non-member reads nothing of the room from any table', async () => {
    for (const t of TABLES) {
      const col = t === 'rooms' ? 'id' : 'room_id'
      const r = await outsider.client.from(t).select('*').eq(col, room.room_id)
      expect(r.error, `${t}: ${r.error?.message}`).toBeNull()
      expect(r.data, `outsider sees ${t}`).toEqual([])
    }
    expect(await errCode(outsider, 'get_room_state', { p_room_id: room.room_id })).toBe('not_member')
    expect(await errCode(outsider, 'get_room_state', { p_room_id: uuid() })).toBe('room_not_found')
    // the lookup by code is public by design but reveals no membership
    const lk = await rpc<Record<string, unknown>>(outsider, 'get_room_by_code', { p_code: room.code })
    expect(lk).toMatchObject({ is_host: false, is_player: false, is_viewer: false })
  })

  it("player reads own cards and winner cards only; never other players' non-winning cards", async () => {
    const allCards = await q<{ id: string; player_id: string }>('select id, player_id from public.cards where room_id = $1', [room.room_id])
    const winnerCards = new Set(
      (await q<{ card_id: string }>('select card_id from public.winners where room_id = $1', [room.room_id])).map((r) => r.card_id),
    )
    expect(winnerCards.size).toBeGreaterThan(0)
    for (const p of players) {
      const r = await p.client.from('cards').select('id, player_id').eq('room_id', room.room_id)
      expect(r.error).toBeNull()
      const expected = allCards.filter((c) => c.player_id === p.playerId || winnerCards.has(c.id)).map((c) => c.id)
      expect(new Set(r.data!.map((c) => c.id))).toEqual(new Set(expected))
      const s = await state(p, room.room_id)
      expect(s.my_cards.every((c) => c.player_id === p.playerId)).toBe(true)
      expect(new Set(s.winner_cards.map((c) => c.id))).toEqual(winnerCards)
    }
    // viewer: winner cards only
    const rv = await viewer.client.from('cards').select('id').eq('room_id', room.room_id)
    expect(new Set(rv.data!.map((c) => c.id))).toEqual(winnerCards)
  })

  it('audit_log is host-only; room_hosts/room_viewers show only own rows to non-hosts', async () => {
    for (const who of [players[0], viewer]) {
      expect((await who.client.from('audit_log').select('id').eq('room_id', room.room_id)).data).toEqual([])
      const h = await who.client.from('room_hosts').select('user_id').eq('room_id', room.room_id)
      expect(h.data).toEqual([])
    }
    const v = await viewer.client.from('room_viewers').select('user_id').eq('room_id', room.room_id)
    expect(v.data!.map((x) => x.user_id)).toEqual([viewer.uid])
    expect((await players[0].client.from('room_viewers').select('user_id').eq('room_id', room.room_id)).data).toEqual([])
    const ha = await room.host.client.from('audit_log').select('id').eq('room_id', room.room_id)
    expect(ha.data!.length).toBeGreaterThan(0)
  })

  it('direct INSERT/UPDATE/DELETE on every public table is denied (even for the host); nothing changes', async () => {
    const before = await q<{ t: string; n: number }>(
      `select 'rooms' t, count(*)::int n from public.rooms where id = $1
       union all select 'players', count(*)::int from public.players where room_id = $1
       union all select 'cards', count(*)::int from public.cards where room_id = $1
       union all select 'draws', count(*)::int from public.draws where room_id = $1
       union all select 'winners', count(*)::int from public.winners where room_id = $1
       union all select 'stages', count(*)::int from public.stages where room_id = $1
       union all select 'audit_log', count(*)::int from public.audit_log where room_id = $1
       union all select 'room_hosts', count(*)::int from public.room_hosts where room_id = $1
       union all select 'room_viewers', count(*)::int from public.room_viewers where room_id = $1`,
      [room.room_id],
    )
    const fingerprint = await q(`select version, status, last_draw_seq from public.rooms where id = $1`, [room.room_id])
    const rows: Record<string, Record<string, unknown>> = {
      rooms: { code: 'ZZZZZZ', name: 'hack', created_by: room.host.uid },
      room_hosts: { room_id: room.room_id, user_id: outsider.uid, via: 'creator' },
      room_viewers: { room_id: room.room_id, user_id: outsider.uid },
      players: { room_id: room.room_id, user_id: outsider.uid, name: 'hack' },
      cards: { room_id: room.room_id, player_id: players[0].playerId, card_no: 999, numbers: Array(25).fill(0) },
      stages: { room_id: room.room_id, position: 9, pattern_key: 'full', pattern_name: 'x', masks: [1], winners_quota: 1 },
      draws: { room_id: room.room_id, seq: 76, number: 1, drawn_by: room.host.uid, request_id: uuid() },
      winners: { room_id: room.room_id, stage_id: uuid(), player_id: players[0].playerId, card_id: uuid(), draw_seq: 1, tie_size: 1 },
      audit_log: { room_id: room.room_id, action: 'hack' },
    }
    const actors: [string, SupabaseClient][] = [
      ['host', room.host.client],
      ['player', players[0].client],
      ['outsider', outsider.client],
    ]
    for (const [who, c] of actors) {
      for (const t of TABLES) {
        const col = t === 'rooms' ? 'id' : 'room_id'
        const ins = await c.from(t).insert(rows[t]).select()
        expect(ins.error?.code, `${who} insert ${t}`).toBe('42501')
        const up = await c.from(t).update(t === 'rooms' ? { name: 'hack' } : { room_id: room.room_id }).eq(col, room.room_id).select()
        expect(up.error?.code, `${who} update ${t}`).toBe('42501')
        const del = await c.from(t).delete().eq(col, room.room_id).select()
        expect(del.error?.code, `${who} delete ${t}`).toBe('42501')
        const ups = await c.from(t).upsert(rows[t]).select()
        expect(ups.error?.code, `${who} upsert ${t}`).toBe('42501')
      }
      const ru = await c.from('rooms').update({ status: 'finished' }).eq('id', room.room_id).select()
      expect(ru.error).not.toBeNull()
    }
    const after = await q(
      `select 'rooms' t, count(*)::int n from public.rooms where id = $1
       union all select 'players', count(*)::int from public.players where room_id = $1
       union all select 'cards', count(*)::int from public.cards where room_id = $1
       union all select 'draws', count(*)::int from public.draws where room_id = $1
       union all select 'winners', count(*)::int from public.winners where room_id = $1
       union all select 'stages', count(*)::int from public.stages where room_id = $1
       union all select 'audit_log', count(*)::int from public.audit_log where room_id = $1
       union all select 'room_hosts', count(*)::int from public.room_hosts where room_id = $1
       union all select 'room_viewers', count(*)::int from public.room_viewers where room_id = $1`,
      [room.room_id],
    )
    expect(after).toEqual(before)
    expect(await q(`select version, status, last_draw_seq from public.rooms where id = $1`, [room.room_id])).toEqual(fingerprint)
  })

  it('catalog audit: only SELECT granted, RLS on every table, only the 16 RPCs executable, definer functions pin search_path', async () => {
    const grants = await q<{ grantee: string; table_name: string; privilege_type: string }>(
      `select grantee, table_name, privilege_type from information_schema.role_table_grants
        where table_schema in ('public', 'private', 'engine') and grantee in ('anon', 'authenticated', 'PUBLIC')`,
    )
    expect(grants.filter((g) => g.privilege_type !== 'SELECT' || g.grantee !== 'authenticated')).toEqual([])
    expect(grants.every((g) => (TABLES as readonly string[]).includes(g.table_name))).toBe(true)
    const noRls = await q(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'private') and c.relkind = 'r' and not c.relrowsecurity`,
    )
    expect(noRls).toEqual([])
    const writePolicies = await q(`select tablename, policyname from pg_policies where schemaname in ('public', 'private') and cmd <> 'SELECT'`)
    expect(writePolicies).toEqual([])
    const exec = await q<{ fn: string; anon: boolean }>(
      `select n.nspname || '.' || p.proname fn, has_function_privilege('anon', p.oid, 'execute') anon
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'private', 'engine')
          and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`,
    )
    expect(exec.filter((e) => e.anon)).toEqual([])
    expect(exec.map((e) => e.fn).sort()).toEqual(
      [
        ...Object.keys(RPCS).map((f) => `public.${f}`),
        'private.can_read_card',
        'private.can_use_topic',
        'private.is_host',
        'private.is_member',
      ].sort(),
    )
    // 20261225000100: the internal helper must not be callable by API roles
    const sel = await q<{ anon: boolean; auth: boolean; pub: boolean }>(
      `select has_function_privilege('anon', 'private.stage_eligible_left(uuid,uuid,boolean)', 'execute') anon,
              has_function_privilege('authenticated', 'private.stage_eligible_left(uuid,uuid,boolean)', 'execute') auth,
              exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where p.oid = 'private.stage_eligible_left(uuid,uuid,boolean)'::regprocedure and a.grantee = 0) pub`,
    )
    expect(sel).toEqual([{ anon: false, auth: false, pub: false }])
    const definerNoPath = await q(
      `select n.nspname || '.' || p.proname fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'private', 'engine') and p.prosecdef
          and not coalesce(p.proconfig::text[] @> array['search_path=""'], false)`,
    )
    expect(definerNoPath).toEqual([])
    const schemaUsage = await q<{ nspname: string; anon: boolean; auth: boolean }>(
      `select nspname, has_schema_privilege('anon', oid, 'usage') anon, has_schema_privilege('authenticated', oid, 'usage') auth
         from pg_namespace where nspname in ('private', 'engine')`,
    )
    expect(schemaUsage.find((s) => s.nspname === 'engine')).toMatchObject({ anon: false, auth: false })
    expect(schemaUsage.find((s) => s.nspname === 'private')).toMatchObject({ anon: false })
    const seqGrants = await q(
      `select sequence_name from information_schema.usage_privileges u
         join information_schema.sequences s on s.sequence_name = u.object_name
        where u.grantee in ('anon', 'authenticated') and u.object_schema = 'public'`,
    )
    expect(seqGrants).toEqual([])
  })
})

describe('security: internal schemas and secrets', () => {
  it('private and engine schemas are not reachable via PostgREST; room_secrets unreadable', async () => {
    for (const c of [room.host.client, outsider.client]) {
      const s1 = await c.schema('private').from('room_secrets').select('*')
      expect(s1.error).not.toBeNull()
      expect(s1.data).toBeNull()
      const s2 = await c.schema('private').rpc('is_member', { p_room_id: room.room_id })
      expect(s2.error).not.toBeNull()
      const s3 = await c.schema('engine').rpc('generate_card')
      expect(s3.error).not.toBeNull()
      const s4 = await c.schema('auth').from('users').select('*')
      expect(s4.error).not.toBeNull()
      // internal helpers are not exposed under public either
      for (const fn of ['evaluate_stage', 'advance', 'create_cards', 'hash_key', 'lock_room', 'is_member', 'stage_eligible_left']) {
        const r = await c.rpc(fn, {})
        expect(r.error, `public.${fn}`).not.toBeNull()
      }
      const s5 = await c.from('room_secrets').select('*')
      expect(s5.error).not.toBeNull()
    }
  })

  it('invite code alone does not grant host; wrong/malformed/viewer key → invalid_key; viewer cannot draw/pause', async () => {
    const r: CreateRoomResult = room
    const wrong = [
      '',
      'x',
      '0'.repeat(32),
      r.viewer_key,
      r.host_key.slice(0, 31),
      r.host_key + '0',
      sha256(r.host_key), // the hash is not the key
      "' or 1=1 --",
    ]
    for (const k of wrong) expect(await errCode(outsider, 'claim_host', { p_code: r.code, p_host_key: k })).toBe('invalid_key')
    expect(await errCode(outsider, 'claim_host', { p_code: r.code, p_host_key: null })).toBe('invalid_key')
    expect(await errCode(outsider, 'join_as_viewer', { p_code: r.code, p_viewer_key: r.host_key })).toBe('invalid_key')
    expect(await errCode(outsider, 'claim_host', { p_code: 'ZZZZZZ', p_host_key: r.host_key })).toBe('room_not_found')
    // a valid key for another room does not work here
    const other = await createRoom(await signIn(), config())
    expect(await errCode(outsider, 'claim_host', { p_code: r.code, p_host_key: other.host_key })).toBe('invalid_key')
    expect(await errCode(outsider, 'get_room_state', { p_room_id: room.room_id })).toBe('not_member')
    // the code alone gives the player role at most
    expect(await errCode(viewer, 'draw_next', { p_room_id: room.room_id, p_request_id: uuid(), p_expected_seq: 0 })).toBe('not_host')
    expect(await errCode(viewer, 'pause_game', { p_room_id: room.room_id })).toBe('not_host')
    expect(await errCode(viewer, 'finish_game', { p_room_id: room.room_id })).toBe('not_host')
    expect((await state(viewer, room.room_id)).me).toMatchObject({ role: 'viewer', is_host: false, player_id: null })
    // the key in upper case / surrounded by spaces is accepted (normalized), and grants host
    const second = await signIn()
    await rpc(second, 'claim_host', { p_code: r.code.toLowerCase(), p_host_key: `  ${r.host_key.toUpperCase()} ` })
    expect((await state(second, room.room_id)).me.role).toBe('host')
  })

  it('rotate_viewer_key: old TV key stops working for new TVs; existing TV keeps access', async () => {
    const host = await signIn()
    const rm = await createRoom(host, config())
    const tv1 = await signIn()
    await rpc(tv1, 'join_as_viewer', { p_code: rm.code, p_viewer_key: rm.viewer_key })
    const rot = await rpc<{ viewer_key: string }>(host, 'rotate_viewer_key', { p_room_id: rm.room_id })
    expect(rot.viewer_key).toMatch(/^[0-9a-f]{32}$/)
    expect(rot.viewer_key).not.toBe(rm.viewer_key)
    const tv2 = await signIn()
    expect(await errCode(tv2, 'join_as_viewer', { p_code: rm.code, p_viewer_key: rm.viewer_key })).toBe('invalid_key')
    await rpc(tv2, 'join_as_viewer', { p_code: rm.code, p_viewer_key: rot.viewer_key })
    expect((await state(tv1, rm.room_id)).me.role).toBe('viewer')
    const hashes = await q<{ viewer_key_hash: string }>('select viewer_key_hash from private.room_secrets where room_id = $1', [rm.room_id])
    expect(hashes[0].viewer_key_hash).toBe(sha256(rot.viewer_key))
  })

  it('removed player cannot rejoin and cannot read anything of the room', async () => {
    const host = await signIn()
    const rm = await createRoom(host, config())
    const [p1, p2] = await joinAll(rm.code, users.slice(6, 8))
    await rpc(host, 'remove_player', { p_room_id: rm.room_id, p_player_id: p1.playerId })
    expect(await errCode(p1, 'join_room', { p_code: rm.code, p_name: 'Volta' })).toBe('player_removed')
    expect(await errCode(p1, 'get_room_state', { p_room_id: rm.room_id })).toBe('player_removed')
    for (const t of TABLES) {
      const col = t === 'rooms' ? 'id' : 'room_id'
      const r = await p1.client.from(t).select('*').eq(col, rm.room_id)
      expect(r.data, `removed reads ${t}`).toEqual([])
    }
    const lk = await rpc<{ is_player: boolean }>(p1, 'get_room_by_code', { p_code: rm.code })
    expect(lk.is_player).toBe(false)
    const mine = await rpc<{ room_id: string }[]>(p1, 'my_rooms')
    expect(mine.map((m) => m.room_id)).not.toContain(rm.room_id)
    // other players do not see the removed player; the host does
    expect((await state(p2, rm.room_id)).players.map((p) => p.id)).toEqual([p2.playerId])
    const hs = await state(host, rm.room_id)
    expect(hs.players.find((p) => p.id === p1.playerId)?.status).toBe('removed')
  })
})

describe('security: no secret ever leaves the server', () => {
  it('key hashes never appear in API or realtime payloads; raw keys never reach players/viewers', async () => {
    const host = await signIn()
    const rm = await createRoom(host, config({ stages: [stage({ pattern_key: 'line_any', winners_quota: 50 })] }))
    const hostKeyHash = sha256(rm.host_key)
    const viewerKeyHash = sha256(rm.viewer_key)
    const stored = await q<{ host_key_hash: string; viewer_key_hash: string }>(
      'select host_key_hash, viewer_key_hash from private.room_secrets where room_id = $1',
      [rm.room_id],
    )
    expect(stored[0]).toEqual({ host_key_hash: hostKeyHash, viewer_key_hash: viewerKeyHash })
    const [p] = await joinAll(rm.code, users.slice(0, 1))
    const tv = await signIn()
    await rpc(tv, 'join_as_viewer', { p_code: rm.code, p_viewer_key: rm.viewer_key })

    const subs = await Promise.all([subscribeRoom(host, rm.room_id), subscribeRoom(p, rm.room_id), subscribeRoom(tv, rm.room_id)])
    expect(subs.map((s) => s.status)).toEqual(['SUBSCRIBED', 'SUBSCRIBED', 'SUBSCRIBED'])
    await rpc(host, 'start_game', { p_room_id: rm.room_id })
    // Cold-start tolerance (CI run 51675352871): SUBSCRIBED can precede the
    // postgres_changes binding. Toggle pause/resume (bounded, 30 s) until EVERY
    // member has received at least one doorbell; startup latency is not loss.
    let paused = false
    const warmEnd = Date.now() + 30_000
    while (!subs.every((s) => s.events.length > 0) && Date.now() < warmEnd) {
      await rpc(host, paused ? 'resume_game' : 'pause_game', { p_room_id: rm.room_id })
      paused = !paused
      await waitFor(() => subs.every((s) => s.events.length > 0), 1500)
    }
    if (paused) await rpc(host, 'resume_game', { p_room_id: rm.room_id })
    expect(subs.map((s) => s.events.length > 0), `members got no realtime event within 30 s: ${subs.map((s) => s.events.length)}`).toEqual([true, true, true])
    for (let i = 0; i < 10; i++) await draw(host, rm.room_id, i)
    await rpc(host, 'pause_game', { p_room_id: rm.room_id })
    // every member must receive the draws and the final pause (the payloads under audit below)
    expect(
      await waitFor(() => subs.every((s) => s.events.some((e) => e.status === 'paused' && e.last_draw_seq === 10)), 15000),
      `final pause not delivered: ${subs.map((s) => s.events.length)}`,
    ).toBe(true)

    const payloads: { who: string; body: unknown }[] = []
    for (const [who, u] of [
      ['host', host],
      ['player', p],
      ['viewer', tv],
    ] as const) {
      payloads.push({ who, body: await state(u, rm.room_id) })
      payloads.push({ who, body: await rpc(u, 'my_rooms') })
      payloads.push({ who, body: await rpc(u, 'get_room_by_code', { p_code: rm.code }) })
      for (const t of TABLES) {
        const col = t === 'rooms' ? 'id' : 'room_id'
        payloads.push({ who, body: (await u.client.from(t).select('*').eq(col, rm.room_id)).data })
      }
    }
    subs.forEach((s, i) => payloads.push({ who: ['host', 'player', 'viewer'][i], body: s.events.map((e) => e.raw) }))
    expect(subs.map((s) => s.events.length).every((n) => n > 0), `events per subscriber: ${subs.map((s) => s.events.length)}`).toBe(true)

    for (const { who, body } of payloads) {
      const text = JSON.stringify(body).toLowerCase()
      expect(text.includes(hostKeyHash), `${who} payload contains host key hash`).toBe(false)
      expect(text.includes(viewerKeyHash), `${who} payload contains viewer key hash`).toBe(false)
      expect(text.includes('key_hash'), `${who} payload mentions key_hash`).toBe(false)
      if (who !== 'host') {
        expect(text.includes(rm.host_key), `${who} payload contains raw host key`).toBe(false)
        expect(text.includes(rm.viewer_key), `${who} payload contains raw viewer key`).toBe(false)
      }
    }
    // realtime row has exactly the public columns of rooms
    expect(Object.keys(subs[1].events[0].raw).sort()).toEqual(
      [
        'allow_late_join', 'auto_pause_on_win', 'cards_per_player', 'code', 'created_at', 'created_by', 'current_stage_id',
        'finished_at', 'id', 'last_draw_number', 'last_draw_seq', 'manual_marking', 'name', 'pause_reason', 'started_at',
        'status', 'theme', 'version',
      ].sort(),
    )
    // the new column (20261225000100) is a plain boolean setting, not a secret
    expect(typeof subs[1].events[0].raw.manual_marking).toBe('boolean')
    // the theme column (20261226000100) is a plain enum-like setting, not a secret
    expect(subs[1].events[0].raw.theme).toBe('classico')
    // the raw keys are not even in the host-readable audit log
    const audit = JSON.stringify((await host.client.from('audit_log').select('*').eq('room_id', rm.room_id)).data)
    expect(audit.includes(rm.host_key)).toBe(false)
    expect(audit.includes(rm.viewer_key)).toBe(false)
  })
})

describe('security: anti-abuse limits (limit_reached)', () => {
  it('regression: config larger than 32 KB must be refused with limit_reached (docs §4), not invalid_config; just under the limit is accepted', async () => {
    const u = await signIn()
    const pad = (bytes: number) => ({ ...config(), padding: 'x'.repeat(bytes) })
    const size = (c: unknown) => Buffer.byteLength(JSON.stringify(c))
    const small = pad(30_000)
    expect(size(small)).toBeLessThan(32_768)
    await rpc(u, 'create_room', { p_name: 'Quase no limite', p_config: small })
    const big = pad(40_000)
    expect(size(big)).toBeGreaterThan(32_768)
    // docs/architecture.md §4: "limit_reached (… configuração ≤ 32 KB)"
    expect(await errCode(u, 'create_room', { p_name: 'Grande demais', p_config: big })).toBe('limit_reached')
    const host = await signIn()
    const rm = await createRoom(host, config())
    expect(await errCode(host, 'update_room_config', { p_room_id: rm.room_id, p_config: big })).toBe('limit_reached')
  })

  it('a session can create at most 30 rooms in 24 h; other sessions are not affected', async () => {
    const u = await signIn()
    const before = await q<{ n: number }>(
      `select count(*)::int n from public.rooms where created_by = $1 and created_at > now() - interval '24 hours'`,
      [u.uid],
    )
    expect(before[0].n).toBe(0)
    for (let i = 0; i < 30; i++) await rpc(u, 'create_room', { p_name: `Sala ${i + 1}`, p_config: config() })
    expect(await errCode(u, 'create_room', { p_name: 'Sala 31', p_config: config() })).toBe('limit_reached')
    const n = await q<{ n: number }>('select count(*)::int n from public.rooms where created_by = $1', [u.uid])
    expect(n[0].n).toBe(30)
    const other = await signIn()
    await rpc(other, 'create_room', { p_name: 'Outra sessão', p_config: config() })
  })

  it('a room accepts at most 300 players (the 301st gets limit_reached; re-entry still works)', async () => {
    const host = await signIn()
    const rm = await createRoom(host, config())
    const t0 = Date.now()
    const joined: User[] = []
    for (let batch = 0; batch < 6; batch++) {
      const us = await signInMany(50)
      await joinAll(rm.code, us, `P${batch}`)
      joined.push(...us)
    }
    console.info(`[metrics] 300 sign-ins + joins: ${Date.now() - t0} ms`)
    const count = await q<{ n: number }>('select count(*)::int n from public.players where room_id = $1', [rm.room_id])
    expect(count[0].n).toBe(300)
    const extra = await signIn()
    expect(await errCode(extra, 'join_room', { p_code: rm.code, p_name: 'Trezentos e um' })).toBe('limit_reached')
    // an existing player re-entering is not blocked by the limit
    expect(await errCode(joined[0], 'join_room', { p_code: rm.code, p_name: 'De novo' })).toBe('OK')
  }, 120_000)
})

describe('security: input validation', () => {
  const bad = (overrides: Record<string, unknown>) => ({ ...config(), ...overrides })
  const badStage = (overrides: Record<string, unknown>) => bad({ stages: [{ ...stage(), ...overrides }] })

  it('create_room rejects invalid names and configs', async () => {
    const u = await signIn()
    const cases: [string, unknown, unknown][] = [
      ['empty name', '', config()],
      ['blank name', '   ', config()],
      ['61-char name', 'x'.repeat(61), config()],
      ['null name', null, config()],
    ]
    for (const [label, name, cfg] of cases) expect(await errCode(u, 'create_room', { p_name: name, p_config: cfg }), label).toBe('invalid_name')
    const configs: [string, unknown][] = [
      ['null config', null],
      ['array config', []],
      ['string config', 'x'],
      ['stages missing', { ...config(), stages: undefined }],
      ['stages not array', bad({ stages: {} })],
      ['0 stages', bad({ stages: [] })],
      ['21 stages', bad({ stages: Array.from({ length: 21 }, () => stage()) })],
      ['stage not object', bad({ stages: [1] })],
      ['cards_per_player 0', bad({ cards_per_player: 0 })],
      ['cards_per_player 7', bad({ cards_per_player: 7 })],
      ['cards_per_player 1.5', bad({ cards_per_player: 1.5 })],
      ['cards_per_player "1"', bad({ cards_per_player: '1' })],
      ['cards_per_player missing', { ...config(), cards_per_player: undefined }],
      ['allow_late_join "true"', bad({ allow_late_join: 'true' })],
      ['auto_pause_on_win null', bad({ auto_pause_on_win: null })],
      ['quota 0', badStage({ winners_quota: 0 })],
      ['quota 51', badStage({ winners_quota: 51 })],
      ['quota -1', badStage({ winners_quota: -1 })],
      ['quota 1.5', badStage({ winners_quota: 1.5 })],
      ['quota "3"', badStage({ winners_quota: '3' })],
      ['quota missing', badStage({ winners_quota: undefined })],
      ['unknown pattern', badStage({ pattern_key: 'snake' })],
      ['pattern_key number', badStage({ pattern_key: 1 })],
      ['tie_rule none', badStage({ tie_rule: 'none' })],
      ['tie_rule missing', badStage({ tie_rule: undefined })],
      ['allow_repeat_winner "no"', badStage({ allow_repeat_winner: 'no' })],
      ['prize 81 chars', badStage({ prize: 'p'.repeat(81) })],
      ['prize number', badStage({ prize: 5 })],
      ['pattern_name 61 chars', badStage({ pattern_name: 'n'.repeat(61) })],
      ['custom without mask', badStage({ pattern_key: 'custom', custom_mask: null })],
      ['custom mask 0', badStage({ pattern_key: 'custom', custom_mask: 0 })],
      ['custom mask -1', badStage({ pattern_key: 'custom', custom_mask: -1 })],
      ['custom mask 2^25', badStage({ pattern_key: 'custom', custom_mask: 2 ** 25 })],
      ['custom mask 2^31', badStage({ pattern_key: 'custom', custom_mask: 2 ** 31 })],
      ['custom mask 1e20', badStage({ pattern_key: 'custom', custom_mask: 1e20 })],
      ['custom mask 1.5', badStage({ pattern_key: 'custom', custom_mask: 1.5 })],
      ['custom mask "31"', badStage({ pattern_key: 'custom', custom_mask: '31' })],
      ['custom mask = free cell only', badStage({ pattern_key: 'custom', custom_mask: 4096 })],
    ]
    for (const [label, cfg] of configs) expect(await errCode(u, 'create_room', { p_name: 'Sala', p_config: cfg }), label).toBe('invalid_config')
    // nothing was created by the failed calls
    const n = await q<{ n: number }>('select count(*)::int n from public.rooms where created_by = $1', [u.uid])
    expect(n[0].n).toBe(0)
  })

  it('accepts boundary values; derives catalog masks server-side (client masks ignored); trims names', async () => {
    const u = await signIn()
    const cfg = {
      cards_per_player: 6,
      allow_late_join: true,
      auto_pause_on_win: true,
      stages: [
        { ...stage({ pattern_key: 'line_h', winners_quota: 50, prize: 'p'.repeat(80), pattern_name: '  ' }), masks: [1] },
        ...Array.from({ length: 18 }, () => stage({ pattern_key: 'full' })),
        stage({ pattern_key: 'custom', custom_mask: 2 ** 25 - 1, pattern_name: 'n'.repeat(60) }),
      ],
    }
    const r = await rpc<CreateRoomResult>(u, 'create_room', { p_name: `  ${'x'.repeat(60)}  `, p_config: cfg })
    const st = await state(u, r.room_id)
    expect(st.room.name).toBe('x'.repeat(60))
    expect(st.stages).toHaveLength(20)
    expect(st.stages[0].masks).toEqual([31, 992, 31744, 1015808, 32505856])
    expect(st.stages[0].pattern_name).toBe('Uma linha horizontal')
    expect(st.stages[19].masks).toEqual([2 ** 25 - 1])
    expect(st.room.cards_per_player).toBe(6)
    // player names
    expect(await errCode(users[0], 'join_room', { p_code: r.code, p_name: 'x'.repeat(31) })).toBe('invalid_name')
    expect(await errCode(users[0], 'join_room', { p_code: r.code, p_name: '   ' })).toBe('invalid_name')
    expect(await errCode(users[0], 'join_room', { p_code: r.code, p_name: null })).toBe('invalid_name')
    await rpc(users[0], 'join_room', { p_code: r.code, p_name: `  ${'y'.repeat(30)}  ` })
    const s2 = await state(users[0], r.room_id)
    expect(s2.players[0].name).toBe('y'.repeat(30))
    expect(s2.my_cards).toHaveLength(6)
    // codes
    for (const code of ['', 'abc', 'ABCDEFG', 'IIIIII', "'; drop table rooms; --", null])
      expect(await errCode(users[0], 'get_room_by_code', { p_code: code }), String(code)).toBe('room_not_found')
    const lk = await rpc<{ room_id: string }>(users[0], 'get_room_by_code', { p_code: ` ${r.code.slice(0, 3).toLowerCase()}-${r.code.slice(3)} ` })
    expect(lk.room_id).toBe(r.room_id)
  })

  // Regression (found in phase A): names made only of NBSP / zero-width /
  // ideographic spaces used to pass "1..30 after trimming". Fixed by private.clean_text.
  it('visually blank names (only NBSP / zero-width / ideographic spaces) are rejected with invalid_name', async () => {
    const host = await signIn()
    const rm = await createRoom(host, config())
    const blanks = ['\u00A0', ' \u00A0 ', '\u200B', '\u3000', '\u2007\u202F', '\uFEFF', '\u202E', '\n\t']
    const got: Record<string, string> = {}
    for (const name of blanks) {
      const u = await signIn()
      got[JSON.stringify(name)] = await errCode(u, 'join_room', { p_code: rm.code, p_name: name })
      got[`room ${JSON.stringify(name)}`] = await errCode(u, 'create_room', { p_name: name, p_config: config() })
    }
    expect(got).toEqual(Object.fromEntries(Object.keys(got).map((k) => [k, 'invalid_name'])))
  })

  it('clean_text: strips bidi overrides (U+202E) and zero-width chars, normalizes Unicode spaces, drops control chars', async () => {
    const host = await signIn()
    const cases: [string, string][] = [
      ['\u202Eevil\u202C name', 'evil name'],
      ['Ana\u200B\u200DMaria', 'AnaMaria'],
      ['Vó\u00A0\u00A0Maria', 'Vó Maria'],
      ['Tio\u3000\u2007Beto', 'Tio Beto'],
      ['  Juju   Silva  ', 'Juju Silva'],
      ['\uFEFFBOM', 'BOM'],
    ]
    const rm = await createRoom(host, config())
    for (const [raw, clean] of cases) {
      const u = await signIn()
      const j = await rpc<{ player_id: string }>(u, 'join_room', { p_code: rm.code, p_name: raw })
      const row = await q<{ name: string }>('select name from public.players where id = $1', [j.player_id])
      expect(row[0].name, JSON.stringify(raw)).toBe(clean)
    }
    // room names and prizes go through the same cleaning
    const r = await rpc<{ room_id: string }>(host, 'create_room', {
      p_name: '\u202ENatal\u00A0da\u200B Família',
      p_config: config({ stages: [stage({ prize: '\u202EPanetone\u00A0grande', pattern_name: 'Linha\u200B' })] }),
    })
    const st = await state(host, r.room_id)
    expect(st.room.name).toBe('Natal da Família')
    expect(st.stages[0].prize).toBe('Panetone grande')
    expect(st.stages[0].pattern_name).toBe('Linha')
  })

  // Regression (fixed): clean_text used to delete \n / \t instead of turning them into a space,
  // so "Ana\nMaria" is stored as "AnaMaria" (pasted multi-line names get glued).
  it('regression: newline / tab in a name collapse to a single space ("Ana\\nMaria\\tSilva" → "Ana Maria Silva")', async () => {
    const host = await signIn()
    const rm = await createRoom(host, config())
    const u = await signIn()
    const j = await rpc<{ player_id: string }>(u, 'join_room', { p_code: rm.code, p_name: 'Ana\nMaria\tSilva' })
    const row = await q<{ name: string }>('select name from public.players where id = $1', [j.player_id])
    expect([...row[0].name].filter((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)).toEqual([])
    expect(row[0].name).toBe('Ana Maria Silva')
  })

  it('update_room_config: validates, host-only, lobby-only; resizes everyone’s cards', async () => {
    const host = await signIn()
    const rm = await createRoom(host, config({ cards_per_player: 2 }))
    const ps = await joinAll(rm.code, users.slice(0, 4))
    expect(await errCode(host, 'update_room_config', { p_room_id: rm.room_id, p_config: bad({ stages: [] }) })).toBe('invalid_config')
    await rpc(host, 'update_room_config', { p_room_id: rm.room_id, p_config: config({ cards_per_player: 5 }) })
    let counts = await q<{ n: number }>(
      `select count(*)::int n from public.cards where room_id = $1 group by player_id`,
      [rm.room_id],
    )
    expect(counts.map((c) => c.n)).toEqual([5, 5, 5, 5])
    await rpc(host, 'update_room_config', { p_room_id: rm.room_id, p_config: config({ cards_per_player: 1 }) })
    counts = await q(`select count(*)::int n from public.cards where room_id = $1 group by player_id`, [rm.room_id])
    expect(counts.map((c) => c.n)).toEqual([1, 1, 1, 1])
    const all = await q<{ numbers: number[] }>('select numbers from public.cards where room_id = $1', [rm.room_id])
    expect(new Set(all.map((c) => c.numbers.join())).size).toBe(4)
    expect((await state(ps[0], rm.room_id)).my_cards).toHaveLength(1)
    await rpc(host, 'start_game', { p_room_id: rm.room_id })
    expect(await errCode(host, 'update_room_config', { p_room_id: rm.room_id, p_config: config() })).toBe('invalid_state')
    expect(await errCode(host, 'start_game', { p_room_id: rm.room_id })).toBe('invalid_state')
  })
})
