/**
 * Vitest globalSetup for the integration project (Agente 05 — QA).
 *
 * On a freshly started stack (CI) the Realtime server needs a while before
 * postgres_changes are delivered: the first subscribers get SUBSCRIBED but
 * receive 0 events (seen in GitHub run 51675352871). This warm-up waits until
 * Realtime really delivers a "doorbell" (rooms UPDATE) to a room member over
 * the private channel `room:<id>`, bounded to ~90 s, and fails the whole run
 * with a clear message if it never does — so later assertions measure the
 * product, not the cold start.
 */
import {
  assertStackUp,
  cleanupClients,
  closeDb,
  config,
  createRoom,
  joinAll,
  rpc,
  signIn,
  sleep,
  subscribeRoom,
  waitFor,
  type Subscription,
} from './helpers'

const WARMUP_BUDGET_MS = Number(process.env.REALTIME_WARMUP_MS ?? 90_000)

export async function setup(): Promise<void> {
  const t0 = Date.now()
  const deadline = t0 + WARMUP_BUDGET_MS
  try {
    await assertStackUp()
    const host = await signIn()
    const room = await createRoom(host, config(), 'Aquecimento do Realtime')
    const [player] = await joinAll(room.code, [await signIn()], 'Aquecimento')
    await rpc(host, 'start_game', { p_room_id: room.room_id })

    let paused = false
    let attempts = 0
    let lastStatus = 'none'
    while (Date.now() < deadline) {
      attempts++
      // a fresh subscription per attempt: a channel joined before Realtime
      // finished booting may never get its postgres_changes binding
      const sub: Subscription = await subscribeRoom(player, room.room_id, {
        timeoutMs: Math.min(15_000, Math.max(1_000, deadline - Date.now())),
      })
      lastStatus = sub.status
      if (sub.status === 'SUBSCRIBED') {
        const subEnd = Math.min(deadline, Date.now() + 12_000)
        while (Date.now() < subEnd) {
          const before = sub.events.length
          await rpc(host, paused ? 'resume_game' : 'pause_game', { p_room_id: room.room_id })
          paused = !paused
          if (await waitFor(() => sub.events.length > before, 2_000, 50)) {
            console.info(
              `[realtime warm-up] first doorbell after ${Date.now() - t0} ms (${attempts} subscription attempt(s))`,
            )
            await player.client.removeChannel(sub.channel)
            return
          }
        }
      }
      await player.client.removeChannel(sub.channel).catch(() => undefined)
      await sleep(500)
    }
    throw new Error(
      `Realtime warm-up failed: no postgres_changes event reached a room member within ${WARMUP_BUDGET_MS} ms ` +
        `(${attempts} subscription attempt(s), last channel status: ${lastStatus}). ` +
        'Is the Realtime service of the Supabase stack up and is public.rooms in the supabase_realtime publication?',
    )
  } finally {
    await cleanupClients().catch(() => undefined)
    await closeDb().catch(() => undefined)
  }
}
