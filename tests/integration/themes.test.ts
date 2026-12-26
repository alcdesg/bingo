/**
 * Fase D (26/12) — Agente 05 (QA). Room themes (rooms.theme) from migration
 * 20261226000100_room_theme.sql.
 *
 * - default 'classico' when the client omits `theme` (older clients still work);
 * - every valid theme stored on create and on update (lobby) and returned by
 *   get_room_state.room.theme / get_room_by_code.theme (also to a non-member);
 * - unknown / non-string theme → invalid_config (create and update), no side effects;
 * - update after start → invalid_state (theme unchanged); finished → room_finished;
 * - non-host cannot change the theme;
 * - catalog: private.cfg_theme not executable by anon/authenticated/PUBLIC;
 * - realtime row of rooms carries `theme` (plain setting, not a secret).
 *
 * All game actions are RPCs by real anonymous users; SQL is used only to read.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { RoomLookup, RoomSnapshot } from '../../src/types/contracts'
import {
  assertStackUp,
  cleanupClients,
  closeDb,
  config,
  createRoom,
  draw,
  errCode,
  joinAll,
  q,
  rpc,
  signIn,
  signInMany,
  state,
  subscribeRoom,
  waitFor,
  warmUp,
  type User,
} from './helpers'

const THEMES = ['classico', 'natal', 'ano_novo', 'pascoa', 'festa_junina', 'verao', 'inverno', 'aniversario'] as const

let users: User[] = []

beforeAll(async () => {
  await assertStackUp()
  users = await signInMany(6)
})

afterAll(async () => {
  await cleanupClients()
  await closeDb()
})

const dbTheme = async (roomId: string) =>
  (await q<{ theme: string }>('select theme from public.rooms where id = $1', [roomId]))[0].theme

/** A config exactly as an old client sends it: no `theme` key at all. */
function legacyConfig() {
  const c = config() as unknown as Record<string, unknown>
  delete c.theme
  return c
}

describe('themes: create_room', () => {
  it('omitting theme (old client) → classico in DB, snapshot and lookup; explicit null → classico', async () => {
    const [host, stranger] = users
    const cfg = legacyConfig()
    expect('theme' in cfg).toBe(false)
    const r = await createRoom(host, cfg as never, 'Sem tema')
    expect(await dbTheme(r.room_id)).toBe('classico')
    expect((await state(host, r.room_id)).room.theme).toBe('classico')
    expect((await rpc<RoomLookup>(stranger, 'get_room_by_code', { p_code: r.code })).theme).toBe('classico')

    const r2 = await createRoom(host, { ...config(), theme: null } as never, 'Tema null')
    expect(await dbTheme(r2.room_id)).toBe('classico')
  })

  it('each of the 8 themes is stored and returned by get_room_state and get_room_by_code (non-member)', async () => {
    const [host, stranger] = users
    for (const t of THEMES) {
      const r = await createRoom(host, config({ theme: t }), `Tema ${t}`)
      expect(await dbTheme(r.room_id), `${t}: DB`).toBe(t)
      const s = await state(host, r.room_id)
      expect(s.room.theme, `${t}: snapshot`).toBe(t)
      const look = await rpc<RoomLookup>(stranger, 'get_room_by_code', { p_code: r.code })
      expect(look.is_player || look.is_host || look.is_viewer, `${t}: stranger is not a member`).toBe(false)
      expect(look.theme, `${t}: lookup (non-member)`).toBe(t)
      // audit keeps the normalized config incl. theme
      const audit = await q<{ t: string }>(
        `select details->'config'->>'theme' t from public.audit_log where room_id = $1 and action = 'room_created'`,
        [r.room_id],
      )
      expect(audit).toEqual([{ t }])
    }
  })

  it('unknown / non-string / wrong-case / padded theme → invalid_config and no room is created', async () => {
    const [host] = users
    const before = (await q<{ n: number }>('select count(*)::int n from public.rooms where created_by = $1', [host.uid]))[0].n
    const bad: unknown[] = ['halloween', 'Natal', 'NATAL', ' natal', 'natal ', '', 'classico\u200b', 1, 0, true, false, ['natal'], { key: 'natal' }]
    for (const theme of bad) {
      expect(
        await errCode(host, 'create_room', { p_name: 'Tema ruim', p_config: { ...config(), theme } }),
        `theme=${JSON.stringify(theme)}`,
      ).toBe('invalid_config')
    }
    const after = (await q<{ n: number }>('select count(*)::int n from public.rooms where created_by = $1', [host.uid]))[0].n
    expect(after).toBe(before)
  })

  it('the DB check constraint also rejects an invalid theme written directly (defense in depth)', async () => {
    const [host] = users
    const r = await createRoom(host, config({ theme: 'natal' }), 'Constraint')
    await expect(q(`update public.rooms set theme = 'halloween' where id = $1`, [r.room_id])).rejects.toThrow(/rooms_theme_valid/)
    expect(await dbTheme(r.room_id)).toBe('natal')
  })
})

describe('themes: update_room_config', () => {
  it('host changes the theme through all 8 values in the lobby; version bumps; snapshot/lookup follow; stages/cards kept valid', async () => {
    const [host, p1, stranger] = users
    const r = await createRoom(host, config({ theme: 'classico' }), 'Troca de tema')
    await joinAll(r.code, [p1])
    const cardsBefore = await q('select id, numbers from public.cards where room_id = $1 order by id', [r.room_id])
    for (const t of [...THEMES.slice(1), 'classico'] as const) {
      const v0 = (await state(host, r.room_id)).room.version
      const res = await rpc<{ version: number; status: string }>(host, 'update_room_config', {
        p_room_id: r.room_id,
        p_config: config({ theme: t }),
      })
      expect(res.status).toBe('lobby')
      expect(res.version).toBeGreaterThan(v0)
      expect(await dbTheme(r.room_id), `${t}: DB`).toBe(t)
      expect((await state(p1, r.room_id)).room.theme, `${t}: player snapshot`).toBe(t)
      expect((await rpc<RoomLookup>(stranger, 'get_room_by_code', { p_code: r.code })).theme, `${t}: lookup`).toBe(t)
    }
    // same cards_per_player → the player's cards are untouched by theme changes
    expect(await q('select id, numbers from public.cards where room_id = $1 order by id', [r.room_id])).toEqual(cardsBefore)
  })

  it('update without theme (old client) resets to classico — documented default, not "keep previous"', async () => {
    const [host] = users
    const r = await createRoom(host, config({ theme: 'pascoa' }), 'Update legado')
    await rpc(host, 'update_room_config', { p_room_id: r.room_id, p_config: legacyConfig() })
    // normalize_config maps a missing theme to 'classico' (docs §13: "opcional no servidor → classico")
    expect(await dbTheme(r.room_id)).toBe('classico')
  })

  it('invalid theme on update → invalid_config and nothing changes (theme, version, stages)', async () => {
    const [host] = users
    const r = await createRoom(host, config({ theme: 'verao' }), 'Update ruim')
    const fp = await q(`select version, theme from public.rooms where id = $1`, [r.room_id])
    const stagesFp = await q(`select id, pattern_key, prize from public.stages where room_id = $1 order by position`, [r.room_id])
    for (const theme of ['outono', 7, { a: 1 }, ['verao']]) {
      expect(
        await errCode(host, 'update_room_config', { p_room_id: r.room_id, p_config: { ...config(), theme } }),
        JSON.stringify(theme),
      ).toBe('invalid_config')
    }
    expect(await q(`select version, theme from public.rooms where id = $1`, [r.room_id])).toEqual(fp)
    expect(await q(`select id, pattern_key, prize from public.stages where room_id = $1 order by position`, [r.room_id])).toEqual(stagesFp)
  })

  it('non-host cannot change the theme (not_host); running/paused → invalid_state; finished → room_finished', async () => {
    const [host, p1] = users
    const r = await createRoom(host, config({ theme: 'inverno', auto_pause_on_win: false }), 'Depois do início')
    await joinAll(r.code, [p1])
    expect(await errCode(p1, 'update_room_config', { p_room_id: r.room_id, p_config: config({ theme: 'natal' }) })).toBe('not_host')
    await rpc(host, 'start_game', { p_room_id: r.room_id })
    expect(await errCode(host, 'update_room_config', { p_room_id: r.room_id, p_config: config({ theme: 'natal' }) })).toBe(
      'invalid_state',
    )
    await draw(host, r.room_id, 0)
    await rpc(host, 'pause_game', { p_room_id: r.room_id })
    expect(await errCode(host, 'update_room_config', { p_room_id: r.room_id, p_config: config({ theme: 'natal' }) })).toBe(
      'invalid_state',
    )
    expect(await dbTheme(r.room_id)).toBe('inverno')
    await rpc(host, 'finish_game', { p_room_id: r.room_id })
    expect(await errCode(host, 'update_room_config', { p_room_id: r.room_id, p_config: config({ theme: 'natal' }) })).toBe(
      'room_finished',
    )
    expect(await dbTheme(r.room_id)).toBe('inverno')
    const s: RoomSnapshot = await state(p1, r.room_id)
    expect(s.room.status).toBe('finished')
    expect(s.room.theme).toBe('inverno')
  })

  it('realtime: a theme change in the lobby reaches subscribers as a rooms UPDATE carrying the new theme', async () => {
    const [host, p1] = users
    const r = await createRoom(host, config({ theme: 'classico' }), 'Realtime tema')
    await joinAll(r.code, [p1])
    const sub = await subscribeRoom(p1, r.room_id)
    expect(sub.status).toBe('SUBSCRIBED')
    const ok = await warmUp(sub, () => rpc(host, 'update_room_config', { p_room_id: r.room_id, p_config: config({ theme: 'classico' }) }))
    expect(ok, 'realtime warm-up').toBe(true)
    const n0 = sub.events.length
    await rpc(host, 'update_room_config', { p_room_id: r.room_id, p_config: config({ theme: 'aniversario' }) })
    expect(
      await waitFor(() => sub.events.slice(n0).some((e) => e.raw.theme === 'aniversario'), 10_000),
      `events after change: ${JSON.stringify(sub.events.slice(n0).map((e) => e.raw.theme))}`,
    ).toBe(true)
  })
})

describe('themes: catalog', () => {
  it('private.cfg_theme(jsonb) is not executable by anon, authenticated or PUBLIC; column is NOT NULL default classico with check', async () => {
    const [row] = await q<{ anon: boolean; auth: boolean; pub: boolean }>(
      `select has_function_privilege('anon', 'private.cfg_theme(jsonb)', 'execute') anon,
              has_function_privilege('authenticated', 'private.cfg_theme(jsonb)', 'execute') auth,
              exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where p.oid = 'private.cfg_theme(jsonb)'::regprocedure and a.grantee = 0) pub`,
    )
    expect(row).toEqual({ anon: false, auth: false, pub: false })
    const [col] = await q<{ is_nullable: string; column_default: string; data_type: string }>(
      `select is_nullable, column_default, data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'rooms' and column_name = 'theme'`,
    )
    expect(col).toEqual({ is_nullable: 'NO', column_default: "'classico'::text", data_type: 'text' })
    const check = await q<{ def: string }>(
      `select pg_get_constraintdef(oid) def from pg_constraint where conname = 'rooms_theme_valid'`,
    )
    expect(check).toHaveLength(1)
    for (const t of THEMES) expect(check[0].def).toContain(`'${t}'`)
    // calling it through the API is impossible (not exposed: private schema)
    const u = await signIn()
    const { error } = await u.client.schema('private' as never).rpc('cfg_theme', { p_value: 'natal' })
    expect(error, 'private.cfg_theme reachable through the API').not.toBeNull()
  })
})
