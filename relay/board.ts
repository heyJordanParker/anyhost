import { board, type Board } from '@vercel/board'
import { local } from '@vercel/board/backend-local'
import { BOARD_FOLDER } from './files.ts'
import type { DeviceRef } from './protocol.ts'

const WAKE_LABEL = 'wake'
type Hosted = {
  readonly deviceOf: (authorization: string | null) => Promise<DeviceRef | Response | undefined>
  readonly wake: (session: string, text: string) => void
  readonly armAt: (at: number) => void
  readonly longTimerMs: number
  readonly url: string | undefined
}

type Held = { readonly at: number; readonly run: () => void }
const held = new Map<number, Held>()
let lastHeld = 0
let isHolding = false

function holdLongTimers(armAt: (at: number) => void, longTimerMs: number): void {
  if (isHolding) return
  isHolding = true
  const setPlain = globalThis.setTimeout
  const clearPlain = globalThis.clearTimeout
  globalThis.setTimeout = ((run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
    if (ms <= longTimerMs) return setPlain(run, ms, ...args)
    lastHeld -= 1
    const at = Date.now() + ms
    held.set(lastHeld, { at, run: () => run(...args) })
    armAt(at)
    return lastHeld
  }) as typeof setTimeout
  globalThis.clearTimeout = ((id: number) => (held.delete(id) ? undefined : clearPlain(id))) as typeof clearTimeout
}

export const nextTimerAt = (): number | undefined => (held.size === 0 ? undefined : Math.min(...[...held.values()].map(({ at }) => at)))

export function runDueTimers(now: number): void {
  for (const [id, { at, run }] of held) {
    if (at > now) continue
    held.delete(id)
    run()
  }
}

type Posted = { readonly type: string; readonly message?: { readonly re: string | null; readonly labels: Readonly<Record<string, string>>; readonly by: { readonly profile: string | null } } }

export function hostBoard({ deviceOf, wake, armAt, longTimerMs, url }: Hosted): { readonly board: Board; readonly open: () => Promise<unknown> } {
  holdLongTimers(armAt, longTimerMs)
  const backend = local({ dir: BOARD_FOLDER })
  const hosted = board({
    backend,
    ...(url === undefined ? {} : { url }),
    authenticate: async (request) => {
      const device = await deviceOf(request.headers.get('authorization'))
      if (device === undefined || device instanceof Response) return device ?? null
      return { id: `oidc:anyhost:${device.id}`, kind: 'person', handle: device.name, expiresAt: null }
    },
    watch: {
      [WAKE_LABEL]: {
        tail: `--label ${WAKE_LABEL}`,
        run: async ({ event }) => {
          const { type, message } = event as Posted
          if (type !== 'message.posted' || message === undefined) return
          const labels = message.re === null ? message.labels : (await hosted.thread(message.re, { limit: 1 })).message.labels
          const session = labels[WAKE_LABEL]
          if (session === undefined || session === '' || message.by.profile?.split('/').at(-1) === session) return
          wake(session, `<board-event>${JSON.stringify(event)}</board-event>`)
        },
      },
    },
  })
  return { board: hosted, open: async () => await backend.trust?.grants() }
}
