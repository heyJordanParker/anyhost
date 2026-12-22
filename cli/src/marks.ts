import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { InterfaceProvider } from '@cmodjs/core/mod.js'
import { isObject, type JsonValue } from '@cmodjs/core/records.js'
import type { Document } from '@cmodjs/core/store.js'
import { openDocuments, type DocumentDatabases, type Documents, type Entry, type Values } from './documents.ts'
import type { Relay } from './relay.ts'
import type { DatabaseBackup } from './snapshots.ts'
import { EMPTY, marksInCopy, SHARED_KEY, storedShared, type Marks, type Rule, type Shared, type Stage, type Tag, type Worktree } from './shared.ts'

export const MARKS_DATABASE = 'mod:anyhost'
export const KEY_VALUE_PREFIX = 'state/'
const REVISIONS_KEPT = 100
const BACKUP_LOCAL = 'anyhost/backup'
const backupOf = (device: string): string => `database@${MARKS_DATABASE}@${device}`
const SESSION = 'session/'
const PROJECT = 'project/'
const PREFERENCE = 'preference/'

type Given = { readonly value: JsonValue; readonly at?: string }
type Named = Record<string, Given>
type KeptValue = { readonly value: unknown; readonly at: number; readonly removed?: true }
type Row = { readonly store: string; readonly key: string; readonly value: string; readonly at: number; readonly removed: number }

export const keyValueId = (store: string, key: string): string => `${KEY_VALUE_PREFIX}${encodeURIComponent(store)}/${key}`

function documentsOf(shared: Partial<Shared>): Map<string, Named> {
  const documents = new Map<string, Named>()
  const put = (id: string, name: string, value: unknown, at?: string): void => {
    const named = documents.get(id) ?? {}
    documents.set(id, named)
    named[name] = { value: value as JsonValue, ...(at === undefined ? {} : { at }) }
  }
  const each = <T>(record: Readonly<Record<string, T>> | undefined, work: (key: string, value: T) => void): void => {
    for (const [key, value] of Object.entries(record ?? {})) work(key, value)
  }
  each(shared.archived, (id, { archived, at }) => put(`${SESSION}${id}`, 'archived', archived, at))
  each(shared.settled, (id, { settled, at }) => put(`${SESSION}${id}`, 'settled', settled, at))
  each(shared.deleted, (id, { deleted, at }) => put(`${SESSION}${id}`, 'deleted', deleted, at))
  each(shared.snoozed, (id, { until, at }) => put(`${SESSION}${id}`, 'snoozed', until, at))
  for (const name of ['purgeAsked', 'purged', 'pinned'] as const) each(shared[name], (id, at) => put(`${SESSION}${id}`, name, true, at))
  each(shared.visited, (id, at) => put(`${SESSION}${id}`, 'visited', at))
  each(shared.staged, (id, stage) => put(`${SESSION}${id}`, 'stage', stage))
  each(shared.projectNames, (key, name) => put(`${PROJECT}${key}`, 'name', name))
  each(shared.worktreeOrder, (key, worktrees) => put(`${PROJECT}${key}`, 'worktrees', worktrees))
  each(shared.tags, (id, tag) => put('tags', id, tag))
  each(shared.reach, (id, target) => put('machines', id, target))
  if (shared.projectOrder !== undefined) put('order', 'projects', shared.projectOrder)
  if (shared.pinOrder !== undefined) put('order', 'pins', shared.pinOrder)
  if (shared.stages !== undefined) put('lists', 'stages', shared.stages)
  if (shared.rules !== undefined) put('lists', 'rules', shared.rules)
  for (const name of ['settleAfterDays', 'purgeAfterDays', 'lastMachine'] as const) if (shared[name] !== undefined) put('settings', name, shared[name])
  each(shared.preferences, (key, value) => {
    if (!isObject(value) || Object.keys(value).length === 0) return put('preferences', key, value)
    each(value, (entry, held) => put(`${PREFERENCE}${key}`, entry, held))
  })
  return documents
}

export function sharedFrom({ get, ids }: Pick<Documents, 'get' | 'ids'>): Shared {
  const records = { archived: {}, settled: {}, deleted: {}, snoozed: {}, purgeAsked: {}, purged: {}, pinned: {}, visited: {}, staged: {} } as { [Name in 'archived' | 'settled' | 'deleted' | 'snoozed' | 'purgeAsked' | 'purged' | 'pinned' | 'visited' | 'staged']: Record<string, Shared[Name][string]> }
  const held = (id: string): [string, Entry][] => Object.entries(get(id)).filter(([, { value }]) => value !== null)
  const valuesOf = <T>(id: string): Record<string, T> => Object.fromEntries(held(id).map(([name, { value }]) => [name, value as T]))
  for (const document of ids(SESSION)) {
    const id = document.slice(SESSION.length)
    for (const [name, { value, at }] of held(document)) {
      if (name === 'archived') records.archived[id] = { archived: value === true, at }
      if (name === 'settled') records.settled[id] = { settled: value === true, at }
      if (name === 'deleted') records.deleted[id] = { deleted: value === true, at }
      if (name === 'snoozed') records.snoozed[id] = { until: String(value), at }
      if (name === 'purgeAsked' || name === 'purged' || name === 'pinned') records[name][id] = at
      if (name === 'visited') records.visited[id] = String(value)
      if (name === 'stage') records.staged[id] = String(value)
    }
  }
  const projectNames: Record<string, string> = {}
  const worktreeOrder: Record<string, readonly Worktree[]> = {}
  for (const document of ids(PROJECT)) {
    const { name, worktrees } = valuesOf<unknown>(document)
    if (name !== undefined) projectNames[document.slice(PROJECT.length)] = name as string
    if (worktrees !== undefined) worktreeOrder[document.slice(PROJECT.length)] = worktrees as readonly Worktree[]
  }
  const preferences = valuesOf<unknown>('preferences')
  for (const document of ids(PREFERENCE)) {
    const entries = valuesOf<unknown>(document)
    if (Object.keys(entries).length > 0) preferences[document.slice(PREFERENCE.length)] = entries
  }
  const { projects = [], pins = [] } = valuesOf<readonly string[]>('order')
  const pinsSetAt = get('order')['pins']?.at ?? ''
  const { stages = [], rules = [] } = valuesOf<readonly unknown[]>('lists') as { stages?: readonly Stage[]; rules?: readonly Rule[] }
  const settings = Object.fromEntries(Object.entries(get('settings')).map(([name, { value }]) => [name, value])) as Partial<Pick<Shared, 'settleAfterDays' | 'purgeAfterDays' | 'lastMachine'>>
  return {
    ...EMPTY,
    ...records,
    ...settings,
    projectNames,
    worktreeOrder,
    projectOrder: projects,
    pinOrder: pins.filter((session) => records.pinned[session] !== undefined && records.pinned[session] <= pinsSetAt),
    stages,
    rules,
    tags: valuesOf<Tag>('tags'),
    reach: valuesOf<string>('machines'),
    preferences,
  }
}

function changesBetween(was: Shared, next: Shared): Map<string, Named> {
  const names = (Object.keys(EMPTY) as (keyof Shared)[]).filter((name) => was[name] !== next[name])
  const only = (shared: Shared): Map<string, Named> => documentsOf(Object.fromEntries(names.map((name) => [name, shared[name]])))
  const [before, after] = [only(was), only(next)]
  const changes = new Map<string, Named>()
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const [old, now] = [before.get(id) ?? {}, after.get(id) ?? {}]
    const changed = [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((name) => JSON.stringify(old[name]) !== JSON.stringify(now[name]))
    if (changed.length > 0) changes.set(id, Object.fromEntries(changed.map((name) => [name, now[name] ?? { value: null }])))
  }
  return changes
}

const timed = (named: Named, otherwise: string): Values => Object.fromEntries(Object.entries(named).map(([name, { value, at = otherwise }]) => [name, { value, at }]))
const newestIn = (documents: ReadonlyMap<string, Named>): string => [...documents.values()].flatMap((named) => Object.values(named)).reduce((newest, { at = '' }) => (at > newest ? at : newest), new Date(0).toISOString())
const keptEntry = ({ value, at, removed }: KeptValue): Entry => ({ value: removed === true ? null : (value as JsonValue), at: new Date(at).toISOString() })

export async function importMarks(documents: Documents, relay: Pick<Relay, 'read' | 'list'>, db: Database): Promise<void> {
  for (const { store, key, value, at, removed } of db.query<Row, []>('select store, key, value, at, removed from key_values').all())
    await documents.merge(keyValueId(store, key), { value: keptEntry({ value: JSON.parse(value) as unknown, at, ...(removed === 1 ? { removed: true as const } : {}) }) })
  if (documents.get('imported')['shared']?.value === true) return
  const objects = (await relay.list(KEY_VALUE_PREFIX)).map(({ key }) => key).filter((key) => key.endsWith('.json'))
  const [shared, ...stores] = await relay.read([SHARED_KEY, ...objects])
  const marks = documentsOf(storedShared(shared))
  const newest = newestIn(marks)
  for (const [id, named] of marks) await documents.merge(id, timed(named, newest))
  for (const [index, answer] of stores.entries()) {
    if (answer === undefined || !('bytes' in answer)) continue
    const store = (objects[index] ?? '').slice(KEY_VALUE_PREFIX.length, -'.json'.length)
    for (const [key, entry] of Object.entries(JSON.parse(new TextDecoder().decode(answer.bytes)) as Record<string, KeptValue>)) await documents.merge(keyValueId(store, key), { value: keptEntry(entry) })
  }
  await documents.write('imported', () => ({ shared: { value: true } }))
}

export type MarksDatabases = DocumentDatabases & Pick<InterfaceProvider<'cmod/Database'>, 'create' | 'setRevisionLimit' | 'bulkGet' | 'getLocal' | 'putLocal'>

export type FollowedMarks = Marks & {
  readonly opened: Promise<void>
  readonly open: (databases: MarksDatabases) => Promise<void>
  readonly openNone: () => void
  readonly isImported: () => boolean
  readonly backup: DatabaseBackup
  readonly read: () => Promise<void>
  readonly readAgain: () => void
  readonly keyValue: {
    readonly all: (store: string) => Promise<Record<string, unknown>>
    readonly get: (store: string, key: string) => Promise<unknown>
    readonly set: (store: string, key: string, value: unknown) => Promise<void>
    readonly remove: (store: string, key: string) => Promise<void>
  }
}

const isImportedIn = (documents: Documents | undefined): documents is Documents => documents?.get('imported')['shared']?.value === true

export function followMarks({ relay, db, changed, keyValueChanged, failed, restore = async () => false }: {
  readonly relay: Relay
  readonly db: Database
  readonly changed: () => void
  readonly keyValueChanged: (store: string, keys: readonly string[]) => void
  readonly failed: (error: unknown) => void
  readonly restore?: (history: string, path: string) => Promise<boolean>
}): FollowedMarks {
  const copy = marksInCopy(relay)
  const { promise: opened, resolve: openedDone } = Promise.withResolvers<void>()
  let documents: Documents | undefined
  let stored: MarksDatabases | undefined
  let kept: Shared | undefined
  let changing: Promise<unknown> = Promise.resolve()
  let importing: Promise<void> | undefined
  const heard = (ids: readonly string[]): void => {
    kept = undefined
    const stores = new Map<string, string[]>()
    for (const id of ids.filter((each) => each.startsWith(KEY_VALUE_PREFIX))) {
      const at = id.indexOf('/', KEY_VALUE_PREFIX.length)
      const store = decodeURIComponent(id.slice(KEY_VALUE_PREFIX.length, at))
      stores.set(store, [...(stores.get(store) ?? []), id.slice(at + 1)])
    }
    for (const [store, keys] of stores) keyValueChanged(store, keys)
    if (isImportedIn(documents) && ids.some((id) => !id.startsWith(KEY_VALUE_PREFIX))) changed()
  }
  const restored = async (into: Documents): Promise<void> => {
    if (stored === undefined || into.ids().length > 0) return
    const folder = mkdtempSync(join(tmpdir(), 'anyhost-marks-'))
    try {
      for (const { id } of (await relay.runOne({ op: 'devices' })).devices) {
        const path = join(folder, 'database')
        if (await restore(backupOf(id), path)) await stored.bulkDocs(MARKS_DATABASE, JSON.parse(readFileSync(path, 'utf8')) as Document[])
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
    await into.read()
  }
  const writeBackup = async (path: string): Promise<(() => Promise<void>) | undefined> => {
    const from = stored
    if (from === undefined) return undefined
    const last = (await from.getLocal(MARKS_DATABASE, BACKUP_LOCAL)) as { readonly since?: number } | null
    const [newer] = await from.changes(MARKS_DATABASE, { since: last?.since ?? 0, limit: 1 })
    if (newer === undefined) return undefined
    const changes = await from.changes(MARKS_DATABASE, { style: 'all_docs' })
    const since = changes.at(-1)?.sequence ?? 0
    const all = await from.bulkGet(MARKS_DATABASE, changes.flatMap(({ document, leaves = [document.revision] }) => leaves.map((revision) => ({ id: document.id, revision }))))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(all))
    return async () => void (await from.putLocal(MARKS_DATABASE, BACKUP_LOCAL, { since }))
  }
  const importNow = (): Promise<void> | undefined => {
    const into = documents
    if (into === undefined || isImportedIn(into) || relay.state.is !== 'connected') return importing
    importing ??= restored(into).then(() => importMarks(into, relay, db)).catch(failed).finally(() => (importing = undefined))
    return importing
  }
  relay.on('welcome', () => void importNow())
  const shared = (): Shared => (isImportedIn(documents) ? (kept ??= sharedFrom(documents)) : copy.shared())
  const documentsNow = async (): Promise<Documents> => {
    await opened
    if (documents === undefined) throw new Error('cmod serve on this machine provides no cmod/Database, so anyhost keeps no value.')
    return documents
  }
  const valueOf = (from: Documents, id: string): JsonValue => from.get(id)['value']?.value ?? null
  const set = async (store: string, key: string, value: unknown): Promise<void> => {
    if (store === '' || key === '') throw new Error('A key-value store and its key each need a name.')
    await (await documentsNow()).write(keyValueId(store, key), () => ({ value: { value: value as JsonValue } }))
  }
  return {
    opened,
    openNone: openedDone,
    isImported: () => isImportedIn(documents),
    open: async (databases) => {
      try {
        await databases.create({ name: MARKS_DATABASE, isReplicated: true })
        await databases.setRevisionLimit(MARKS_DATABASE, REVISIONS_KEPT)
        stored = databases
        documents = await openDocuments({ databases, name: MARKS_DATABASE, changed: heard, failed })
        void importNow()
      } finally {
        openedDone()
      }
      heard(documents.ids())
    },
    backup: { historyOf: backupOf, write: writeBackup },
    read: async () => await documents?.read(),
    readAgain: () => void documents?.readAgain().catch(failed),
    shared,
    change: (change) => {
      const next = changing.then(async () => {
        await opened
        await importNow()
        if (!isImportedIn(documents)) return await copy.change(change)
        const was = shared()
        const now = new Date().toISOString()
        for (const [id, named] of changesBetween(was, change(was))) await documents.write(id, () => named, now)
        return shared()
      })
      changing = next.catch(() => undefined)
      return next
    },
    keyValue: {
      all: async (store) => {
        const from = await documentsNow()
        const prefix = keyValueId(store, '')
        return Object.fromEntries(from.ids(prefix).map((id) => [id.slice(prefix.length), valueOf(from, id)] as const).filter(([, value]) => value !== null))
      },
      get: async (store, key) => valueOf(await documentsNow(), keyValueId(store, key)),
      set,
      remove: (store, key) => set(store, key, null),
    },
  }
}
