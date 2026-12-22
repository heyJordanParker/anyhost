import { createHash } from 'node:crypto'
import type { JsonValue } from '@cmodjs/core/records.js'
import type { Device } from '@cmodjs/core/session/context/turn/device.js'
import { ConflictError, isSameRevision, revisionText, winsOver, type Change, type Document, type Revision } from '@cmodjs/core/store.js'
import { CONFLICT_CODE } from '../src/documents.ts'
import type { MarksDatabases } from '../src/marks.ts'
import type { Databases } from '../src/sync.ts'

type Stored = { readonly revision: Revision; readonly parent: Revision | null; readonly isDeleted: boolean; readonly body: JsonValue; isLeaf: boolean }
type Kept = { readonly isReplicated: boolean; sequence: number; readonly revisions: Map<string, Map<string, Stored>>; readonly sequences: Map<string, number>; readonly locals: Map<string, JsonValue> }

type Listener = (change: { readonly database: string; readonly sequence: number }) => void

export type MemoryDatabases = Databases & {
  readonly calls: string[]
  isTelling: boolean
  names(): string[]
  ids(database: string): string[]
  get(database: string, id: string): Document | null
  put(database: string, write: { readonly id: string; readonly body: JsonValue; readonly base: Revision | null; readonly isDeleted?: boolean }): Document
  conflicts(database: string, id: string): Document[]
  setFilter(database: string, filter: (document: Document, to: Device) => boolean): void
  fail(error: Error | undefined): void
}

export function deviceNamed(name: string): Device {
  return { id: createHash('sha256').update(name).digest('hex').slice(0, 32), name, os: 'linux', arch: 'x64' } as unknown as Device
}

export function memoryDatabases(device: Device): MemoryDatabases {
  const kept = new Map<string, Kept>()
  const filters = new Map<string, (document: Document, to: Device) => boolean>()
  const listeners = new Set<Listener>()
  const calls: string[] = []
  let failing: Error | undefined
  const databaseOf = (name: string): Kept => {
    const found = kept.get(name)
    if (found === undefined) throw new Error(`No database ${name}.`)
    return found
  }
  const historyOf = (revisions: Map<string, Stored>, revision: Revision): Revision[] => {
    const history: Revision[] = []
    let parent = revisions.get(revisionText(revision))?.parent ?? null
    while (parent !== null) {
      history.push(parent)
      parent = revisions.get(revisionText(parent))?.parent ?? null
    }
    return history
  }
  const documentOf = (revisions: Map<string, Stored>, id: string, stored: Stored): Document => ({ id, revision: stored.revision, history: historyOf(revisions, stored.revision), isDeleted: stored.isDeleted, body: stored.body })
  const winnerOf = (revisions: Map<string, Stored>): Stored | undefined => [...revisions.values()].filter(({ isLeaf }) => isLeaf).reduce<Stored | undefined>((best, each) => (best === undefined || winsOver(each, best) ? each : best), undefined)
  const changed = (name: string, database: Kept, id: string): void => {
    database.sequence += 1
    database.sequences.set(id, database.sequence)
    if (databases.isTelling) for (const listener of listeners) listener({ database: name, sequence: database.sequence })
  }
  const store = (database: Kept, id: string, stored: Stored): void => {
    const revisions = database.revisions.get(id) ?? new Map<string, Stored>()
    database.revisions.set(id, revisions)
    if (stored.parent !== null) {
      const parent = revisions.get(revisionText(stored.parent))
      if (parent !== undefined) parent.isLeaf = false
    }
    revisions.set(revisionText(stored.revision), stored)
  }
  const checked = async <T>(name: string, work: () => T): Promise<T> => {
    calls.push(name)
    if (failing !== undefined) throw failing
    return work()
  }
  const databases: MemoryDatabases = {
    isTelling: true,
    names: () => [...kept.keys()],
    ids: (database) => [...databaseOf(database).revisions.keys()],
    device: { id: device.id, name: device.name },
    calls,
    fail: (error) => void (failing = error),
    setFilter: (database, filter) => void filters.set(database, filter),
    databases: () => checked('databases', () => [...kept].map(([name, { isReplicated, sequence, revisions }]) => ({ name, isReplicated, documents: revisions.size, sequence }))),
    create: ({ name, isReplicated }) =>
      checked('create', () => {
        const found = kept.get(name) ?? { isReplicated, sequence: 0, revisions: new Map(), sequences: new Map(), locals: new Map() }
        kept.set(name, { ...found, isReplicated })
        return { name, isReplicated, documents: found.revisions.size, sequence: found.sequence }
      }),
    get(database, id) {
      const revisions = databaseOf(database).revisions.get(id)
      const winner = revisions === undefined ? undefined : winnerOf(revisions)
      return revisions === undefined || winner === undefined ? null : documentOf(revisions, id, winner)
    },
    put(name, { id, body, base, isDeleted = false }) {
      const database = databaseOf(name)
      const revisions = database.revisions.get(id)
      const winner = revisions === undefined ? undefined : winnerOf(revisions)
      if ((base === null) !== (winner === undefined) || (base !== null && winner !== undefined && !isSameRevision(base, winner.revision))) throw new ConflictError(id)
      const revision = { edits: (base?.edits ?? 0) + 1, hash: createHash('md5').update(JSON.stringify([base, body, isDeleted])).digest('hex') }
      store(database, id, { revision, parent: base, isDeleted, body, isLeaf: true })
      changed(name, database, id)
      return this.get(name, id) as Document
    },
    conflicts(name, id) {
      const revisions = databaseOf(name).revisions.get(id) ?? new Map<string, Stored>()
      const winner = winnerOf(revisions)
      return [...revisions.values()].filter((each) => each.isLeaf && !each.isDeleted && each !== winner).map((each) => documentOf(revisions, id, each))
    },
    changes: (name, { since = 0, limit = Infinity, to, style = 'main_only' } = {}) =>
      checked('changes', () => {
        const database = databaseOf(name)
        const filter = filters.get(name)
        const changes: Change[] = []
        for (const [id, sequence] of [...database.sequences].filter(([, sequence]) => sequence > since).sort(([, one], [, other]) => one - other)) {
          const revisions = database.revisions.get(id) as Map<string, Stored>
          const document = documentOf(revisions, id, winnerOf(revisions) as Stored)
          if (filter !== undefined && to !== undefined && !filter(document, to)) continue
          const leaves = [...revisions.values()].filter(({ isLeaf }) => isLeaf).map(({ revision }) => revision)
          changes.push({ sequence, document, ...(style === 'all_docs' ? { leaves } : {}) })
          if (changes.length >= limit) break
        }
        return changes
      }),
    revsDiff: (name, offered) =>
      checked('revsDiff', () => {
        const database = databaseOf(name)
        return offered.map(({ id, revisions }) => ({ id, missing: revisions.filter((revision) => !database.revisions.get(id)?.has(revisionText(revision))) })).filter(({ missing }) => missing.length > 0)
      }),
    bulkGet: (name, wanted) =>
      checked('bulkGet', () => {
        const database = databaseOf(name)
        return wanted.flatMap(({ id, revision }) => {
          const revisions = database.revisions.get(id)
          const stored = revisions?.get(revisionText(revision))
          return revisions === undefined || stored === undefined ? [] : [documentOf(revisions, id, stored)]
        })
      }),
    bulkDocs: (name, documents) =>
      checked('bulkDocs', () => {
        const database = databaseOf(name)
        for (const { id, revision, history, isDeleted, body } of documents) {
          if (database.revisions.get(id)?.has(revisionText(revision))) continue
          const chain = [...history].reverse()
          chain.forEach((each, index) => {
            if (database.revisions.get(id)?.has(revisionText(each))) return
            store(database, id, { revision: each, parent: chain[index - 1] ?? null, isDeleted: false, body: null, isLeaf: false })
          })
          store(database, id, { revision, parent: history[0] ?? null, isDeleted, body, isLeaf: true })
          changed(name, database, id)
        }
        return null
      }),
    getLocal: (name, local) => checked('getLocal', () => databaseOf(name).locals.get(local) ?? null),
    putLocal: (name, local, body) =>
      checked('putLocal', () => {
        databaseOf(name).locals.set(local, body)
        return null
      }),
    onChange: ((...given: [Listener] | [{ readonly database: string }, Listener]) => {
      const [matcher, told] = given.length === 1 ? [undefined, given[0]] : given
      const listener: Listener = (change) => (matcher === undefined || matcher.database === change.database ? told(change) : undefined)
      listeners.add(listener)
      return { remove: () => void listeners.delete(listener) }
    }) as unknown as Databases['onChange'],
  }
  return databases
}

export function providerOf(databases: MemoryDatabases): MarksDatabases {
  return {
    create: databases.create,
    setRevisionLimit: async () => null,
    bulkGet: databases.bulkGet,
    getLocal: databases.getLocal,
    putLocal: databases.putLocal,
    device: databases.device,
    changes: databases.changes,
    bulkDocs: databases.bulkDocs,
    onChange: databases.onChange,
    get: async (name, id) => databases.get(name, id),
    conflicts: async (name, id) => databases.conflicts(name, id),
    put: async (name, write) => {
      try {
        return databases.put(name, write)
      } catch (error) {
        throw error instanceof ConflictError ? Object.assign(new Error(error.message), { code: CONFLICT_CODE }) : error
      }
    },
  }
}
