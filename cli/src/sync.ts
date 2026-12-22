import type { InterfaceProvider } from '@cmodjs/core/mod.js'
import type { Device } from '@cmodjs/core/session/context/turn/device.js'
import type { Subscription } from '@cmodjs/core/utils/subscription.js'

export type Databases = Pick<
  InterfaceProvider<'cmod/Database'>,
  'device' | 'databases' | 'create' | 'changes' | 'revsDiff' | 'bulkGet' | 'bulkDocs' | 'getLocal' | 'putLocal' | 'onChange'
>

export const BATCH = 100
const RETRY_MS = Number(process.env['ANYHOST_SYNC_RETRY_MS'] ?? 30_000)

const checkpointOf = (source: string): string => `anyhost/sync/${source}`

const sinceIn = (kept: unknown): number => {
  if (typeof kept !== 'object' || kept === null || !('since' in kept)) return 0
  return typeof kept.since === 'number' ? kept.since : 0
}

export async function pull(source: Databases, target: Databases, database: string, to: Device): Promise<number> {
  const checkpoint = checkpointOf(source.device.id)
  let since = sinceIn(await target.getLocal(database, checkpoint))
  let copied = 0
  for (;;) {
    const changes = await source.changes(database, { since, limit: BATCH, to, style: 'all_docs' })
    const last = changes.at(-1)
    if (last === undefined) return copied
    const missing = await target.revsDiff(database, changes.map(({ document, leaves = [document.revision] }) => ({ id: document.id, revisions: [...leaves] })))
    const wanted = missing.flatMap(({ id, missing: revisions }) => revisions.map((revision) => ({ id, revision })))
    if (wanted.length > 0) {
      const documents = await source.bulkGet(database, wanted)
      await target.bulkDocs(database, documents)
      copied += documents.length
    }
    since = last.sequence
    await target.putLocal(database, checkpoint, { since })
    if (changes.length < BATCH) return copied
  }
}

type Peer = {
  readonly source: Databases
  readonly listening: Subscription
  replicated: Set<string>
  readonly running: Map<string, Promise<void>>
  readonly again: Set<string>
  readonly retries: Map<string, ReturnType<typeof setTimeout>>
}

export type Sync = {
  readonly refresh: () => Promise<void>
  readonly pullFrom: (devices: readonly string[], database: string) => Promise<boolean>
  readonly stop: () => void
}

export function startSync({ here, to, listDatabases, copied, failed }: {
  readonly here: Databases
  readonly to: Device
  readonly listDatabases: () => Promise<readonly Databases[]>
  readonly copied: (database: string, from: Databases['device'], documents: number) => void
  readonly failed: (database: string, from: Databases['device'], error: unknown) => void
}): Sync {
  const peers = new Map<string, Peer>()
  let isStopped = false
  const replicatedOf = async (databases: Databases): Promise<Set<string>> => new Set((await databases.databases()).filter(({ isReplicated }) => isReplicated).map(({ name }) => name))
  let replicatedHere: Promise<Set<string>> | undefined
  const ensureHere = async (database: string): Promise<void> => {
    replicatedHere ??= replicatedOf(here)
    const known = await replicatedHere
    if (known.has(database)) return
    await here.create({ name: database, isReplicated: true })
    known.add(database)
  }
  const schedule = (peer: Peer, database: string): void => {
    if (isStopped || peers.get(peer.source.device.id) !== peer) return
    const waiting = peer.retries.get(database)
    if (waiting !== undefined) clearTimeout(waiting)
    peer.retries.delete(database)
    if (peer.running.has(database)) return void peer.again.add(database)
    const run = (async () => {
      try {
        if (!peer.replicated.has(database)) peer.replicated = await replicatedOf(peer.source)
        if (!peer.replicated.has(database)) return
        await ensureHere(database)
        const documents = await pull(peer.source, here, database, to)
        if (documents > 0) copied(database, peer.source.device, documents)
      } catch (error) {
        failed(database, peer.source.device, error)
        peer.retries.set(database, setTimeout(() => schedule(peer, database), RETRY_MS))
      } finally {
        peer.running.delete(database)
        if (peer.again.delete(database)) schedule(peer, database)
      }
    })()
    peer.running.set(database, run)
  }
  const drop = (id: string): void => {
    const peer = peers.get(id)
    if (peer === undefined) return
    peers.delete(id)
    peer.listening.remove()
    for (const waiting of peer.retries.values()) clearTimeout(waiting)
  }
  const syncAll = async (peer: Peer): Promise<void> => {
    try {
      peer.replicated = await replicatedOf(peer.source)
    } catch (error) {
      failed('every database', peer.source.device, error)
      if (peers.get(peer.source.device.id) === peer) peer.retries.set('', setTimeout(() => void syncAll(peer), RETRY_MS))
      return
    }
    for (const database of peer.replicated) schedule(peer, database)
  }
  const refresh = async (): Promise<void> => {
    const sources = (await listDatabases()).filter(({ device }) => device.id !== here.device.id)
    const ids = new Set(sources.map(({ device }) => device.id))
    for (const id of [...peers.keys()]) if (!ids.has(id)) drop(id)
    await Promise.all(
      sources.map(async (source) => {
        if (isStopped) return
        const known = peers.get(source.device.id)
        if (known !== undefined) return await syncAll(known)
        const peer: Peer = {
          source,
          listening: source.onChange(({ database }) => {
            const listened = peers.get(source.device.id)
            if (listened !== undefined) schedule(listened, database)
          }),
          replicated: new Set(),
          running: new Map(),
          again: new Set(),
          retries: new Map(),
        }
        peers.set(source.device.id, peer)
        await syncAll(peer)
      }),
    )
  }
  return {
    refresh,
    pullFrom: async (devices, database) => {
      const sources = new Map((await listDatabases()).map((each) => [each.device.id, each]))
      for (const device of devices) {
        const source = sources.get(device)
        if (source === undefined) return false
        try {
          await pull(source, here, database, to)
        } catch (error) {
          failed(database, source.device, error)
          return false
        }
      }
      return true
    },
    stop: () => {
      isStopped = true
      for (const id of [...peers.keys()]) drop(id)
    },
  }
}
