import type { Database } from 'bun:sqlite'
import type { Read, Relay } from './relay.ts'
import { updateObject } from './shared.ts'

export const KEY_VALUE_PREFIX = 'state/'

type Entry = { readonly value: unknown; readonly at: number; readonly device: string; readonly removed?: true }
type Stored = Readonly<Record<string, Entry>>
type Row = { readonly key: string; readonly value: string; readonly at: number; readonly device: string; readonly removed: number; readonly pushed: number }

export type KeyValue = {
  readonly all: (store: string) => Promise<Record<string, unknown>>
  readonly get: (store: string, key: string) => Promise<unknown>
  readonly set: (store: string, key: string, value: unknown) => void
  readonly remove: (store: string, key: string) => void
  readonly heard: (objectKey: string) => void
  readonly sync: () => void
}

const objectKeyOf = (store: string): string => `${KEY_VALUE_PREFIX}${store}.json`
const storedIn = (answer: Read | undefined): Stored => (answer === undefined || answer.status === 404 ? {} : (JSON.parse(new TextDecoder().decode(answer.bytes)) as Stored))
const isNewer = (one: Entry, other: Pick<Entry, 'at' | 'device'> | undefined): boolean => other === undefined || one.at > other.at || (one.at === other.at && one.device > other.device)
const entryOf = (row: Row): Entry => ({ value: JSON.parse(row.value) as unknown, at: row.at, device: row.device, ...(row.removed === 1 ? { removed: true as const } : {}) })

export function keyValueStore(db: Database, relay: Relay, device: string, changed: (store: string, keys: readonly string[]) => void, failed: (store: string, error: unknown) => void): KeyValue {
  const rowsOf = (store: string): Row[] => db.query<Row, [string]>('select key, value, at, device, removed, pushed from key_values where store = ?').all(store)
  const write = (store: string, key: string, entry: Entry, pushed: boolean): void =>
    void db.run('insert or replace into key_values (store, key, value, at, device, removed, pushed) values (?, ?, ?, ?, ?, ?, ?)', [store, key, JSON.stringify(entry.value ?? null), entry.at, entry.device, entry.removed === true ? 1 : 0, pushed ? 1 : 0])
  const apply = (store: string, stored: Stored): void => {
    const local = new Map(rowsOf(store).map((row) => [row.key, row]))
    const moved = Object.entries(stored).filter(([key, entry]) => isNewer(entry, local.get(key)))
    if (moved.length === 0) return
    db.transaction(() => {
      for (const [key, entry] of moved) write(store, key, entry, true)
    })()
    changed(store, moved.map(([key]) => key))
  }
  const pulled = new Set<string>()
  const pull = async (store: string): Promise<void> => {
    pulled.add(store)
    apply(store, storedIn((await relay.read([objectKeyOf(store)]))[0]))
  }
  const pushing = new Map<string, Promise<void>>()
  const push = (store: string): Promise<void> => {
    const after = (pushing.get(store) ?? Promise.resolve()).then(async () => {
      const unpushed = rowsOf(store).filter((row) => row.pushed === 0)
      if (unpushed.length === 0) return pull(store)
      const stored = await updateObject(relay, objectKeyOf(store), storedIn, (now) => ({ ...now, ...Object.fromEntries(unpushed.map((row) => [row.key, entryOf(row)] as const).filter(([key, entry]) => isNewer(entry, now[key]))) }))
      db.transaction(() => {
        for (const row of unpushed) db.run('update key_values set pushed = 1 where store = ? and key = ? and at = ? and device = ?', [store, row.key, row.at, row.device])
      })()
      pulled.add(store)
      apply(store, stored)
    })
    const settled = after.catch((error: unknown) => failed(store, error))
    pushing.set(store, settled)
    return settled
  }
  const known = async (store: string): Promise<Row[]> => {
    const pulling = pulled.has(store) ? undefined : pull(store).catch((error: unknown) => failed(store, error))
    if (pulling !== undefined && relay.state.is === 'connected' && rowsOf(store).length === 0) await pulling
    return rowsOf(store).filter((row) => row.removed === 0)
  }
  const keep = (store: string, key: string, entry: Entry): void => {
    if (store === '' || key === '') throw new Error('A key-value store and its key each need a name.')
    write(store, key, entry, false)
    changed(store, [key])
    void push(store)
  }
  return {
    all: async (store) => Object.fromEntries((await known(store)).map((row) => [row.key, JSON.parse(row.value) as unknown])),
    get: async (store, key) => {
      const row = (await known(store)).find((each) => each.key === key)
      return row === undefined ? null : (JSON.parse(row.value) as unknown)
    },
    set: (store, key, value) => keep(store, key, { value, at: Date.now(), device }),
    remove: (store, key) => keep(store, key, { value: null, at: Date.now(), device, removed: true }),
    heard: (objectKey) => {
      if (!objectKey.startsWith(KEY_VALUE_PREFIX) || !objectKey.endsWith('.json')) return
      const store = objectKey.slice(KEY_VALUE_PREFIX.length, -'.json'.length)
      void pull(store).catch((error: unknown) => failed(store, error))
    },
    sync: () => {
      const stores = new Set([...pulled, ...db.query<{ store: string }, []>('select distinct store from key_values').all().map(({ store }) => store)])
      for (const store of stores) void push(store)
    },
  }
}
