import type { Database } from 'bun:sqlite'
import { rm } from 'node:fs/promises'
import { MAX_KEYS } from '../../relay/protocol.ts'
import { chunksPrefix, journalPrefix, writeIndex, type Capture, type IndexedSession } from './capture.ts'
import type { Relay } from './relay.ts'
import type { Agent } from './sessions.ts'
import { SHARED_KEY, sharedIn, updateShared, type Shared } from './shared.ts'
import type { MachineRoots } from './device.ts'
import { ownerOf } from './transcript.ts'

const DAY_MS = 86_400_000
const BACKUP_KEY = 'shared.before-deletes.json'

export type PurgeReason = 'deleted' | 'aged'
export type Purge = { readonly id: string; readonly title: string; readonly parent: string; readonly state: Agent['state']; readonly lastActivity: string; readonly machine: string; readonly reason: PurgeReason }
export type OldDeletes<T extends IndexedSession = IndexedSession> = { readonly agents: readonly T[]; readonly subagents: readonly T[] }

export const isSubagent = (shared: Shared, session: string): boolean => {
  const parent = shared.parents[session] ?? ''
  return parent !== '' && parent !== session
}

const isAged = (shared: Shared, agent: Agent, now: number): boolean =>
  shared.purgeAfterDays !== null && (agent.state === 'settled' || agent.state === 'archived') && Date.parse(agent.lastActivity) + shared.purgeAfterDays * DAY_MS <= now

export function purgeRefusal(shared: Shared, agent: Agent | undefined, onScreen: ReadonlySet<string>, now: number): string {
  if (agent === undefined) return 'anyhost lists no such session'
  if (!isSubagent(shared, agent.id)) return 'it has no parent, and anyhost purges only a subagent'
  if (shared.purged[agent.id] !== undefined) return 'it is purged already'
  if (shared.purgeAsked[agent.id] === undefined && !isAged(shared, agent, now)) return `nobody deleted it, and it has not rested Settled or Archived for ${shared.purgeAfterDays ?? 'the'} days since its last turn`
  if (agent.status !== '' || agent.background || agent.terminal !== '') return 'it runs on a machine'
  if (onScreen.has(agent.id)) return 'a screen shows it'
  return ''
}

export const purgesDue = (shared: Shared, agents: readonly Agent[], onScreen: ReadonlySet<string>, now: number): Purge[] =>
  agents
    .filter((agent) => purgeRefusal(shared, agent, onScreen, now) === '')
    .map(({ id, title, parent, state, lastActivity, machine, holder }) => ({ id, title, parent, state, lastActivity, machine: holder || machine, reason: shared.purgeAsked[id] === undefined ? 'aged' : 'deleted' }))

async function deleteUnder(relay: Relay, session: string, prefix: string): Promise<void> {
  const keys = (await relay.list(prefix)).map(({ key }) => key)
  for (let from = 0; from < keys.length; from += MAX_KEYS) {
    const deleted = await relay.runOne({ op: 'delete', keys: keys.slice(from, from + MAX_KEYS), holder: session })
    if (deleted.status !== 200) throw new Error(`The relay refused to delete ${prefix} with ${deleted.status}, as another machine holds ${session.slice(0, 8)}.`)
  }
}

export const hasCopyHere = (db: Database, session: string): boolean =>
  db.query<{ found: number }, [string, string]>('select 1 as found from files where session = ? union select 1 from journals where session = ?').get(session, session) !== null

export async function purgeHere({ db, roots }: { readonly db: Database; readonly roots: MachineRoots }, session: string): Promise<void> {
  const owned = db
    .query<{ path: string }, [string]>('select path from files where session = ?')
    .all(session)
    .map(({ path }) => path)
    .filter((path) => {
      const owner = ownerOf(path, roots)
      return owner !== undefined && 'session' in owner && owner.session === session
    })
  for (const path of owned) await rm(path, { force: true })
  db.transaction(() => {
    for (const table of ['files', 'journals', 'stored_chunks', 'doomed_chunks', 'rewrites', 'slots', 'borrowed_claims']) db.query(`delete from ${table} where session = ?`).run(session)
    for (const path of owned) {
      db.query('delete from line_offsets where path = ?').run(path)
      db.query('delete from fork_starts where path = ?').run(path)
    }
  })()
}

export async function purgeSession(capture: Capture, session: string, read: () => Promise<{ readonly shared: Shared; readonly agents: readonly Agent[]; readonly onScreen: ReadonlySet<string> }>, now = Date.now()): Promise<void> {
  const { shared, agents, onScreen } = await read()
  const refusal = purgeRefusal(shared, agents.find(({ id }) => id === session), onScreen, now)
  if (refusal !== '') throw new Error(`anyhost purges no ${session.slice(0, 8)}: ${refusal}.`)
  await deleteUnder(capture.relay, session, journalPrefix(session))
  await deleteUnder(capture.relay, session, chunksPrefix(session))
  await purgeHere(capture, session)
  await updateShared(capture.relay, (current) => ({ ...current, purged: { ...current.purged, [session]: new Date(now).toISOString() } }))
  await writeIndex(capture)
}

export function oldDeletes<T extends IndexedSession>(shared: Shared, sessions: readonly T[]): OldDeletes<T> {
  const removed = sessions.filter(({ id, deleted }) => deleted && shared.deleted[id] === undefined && shared.purgeAsked[id] === undefined && shared.purged[id] === undefined)
  return { agents: removed.filter(({ id }) => !isSubagent(shared, id)), subagents: removed.filter(({ id }) => isSubagent(shared, id)) }
}

export function withOldDeletes(shared: Shared, { agents, subagents }: OldDeletes, at: string): Shared {
  return {
    ...shared,
    deleted: { ...shared.deleted, ...Object.fromEntries(agents.map(({ id }) => [id, { deleted: true, at }])) },
    purgeAsked: { ...shared.purgeAsked, ...Object.fromEntries(subagents.map(({ id }) => [id, at])) },
  }
}

export async function markOldDeletesOnce(relay: Relay, listed: () => Promise<readonly IndexedSession[]>): Promise<OldDeletes> {
  const [backup] = await relay.read([BACKUP_KEY])
  if (backup !== undefined && backup.status !== 404) return { agents: [], subagents: [] }
  const [current] = await relay.read([SHARED_KEY])
  const saved = await relay.runOne({ op: 'put', key: BACKUP_KEY, bytes: current !== undefined && 'bytes' in current ? current.bytes : new TextEncoder().encode(JSON.stringify(sharedIn(current))), if: { none: '*' } })
  if (saved.status !== 200) return { agents: [], subagents: [] }
  const sessions = await listed()
  let marked: OldDeletes = { agents: [], subagents: [] }
  await updateShared(relay, (shared) => {
    marked = oldDeletes(shared, sessions)
    return withOldDeletes(shared, marked, new Date().toISOString())
  })
  return marked
}
