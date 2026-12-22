import { createHash } from 'node:crypto'
import type { InterfaceProvider } from '@cmodjs/core/mod.js'
import { isObject, type JsonValue } from '@cmodjs/core/records.js'
import { revisionText, winsOver, type Document } from '@cmodjs/core/store.js'

export type DocumentDatabases = Pick<InterfaceProvider<'cmod/Database'>, 'device' | 'get' | 'put' | 'changes' | 'conflicts' | 'bulkDocs' | 'onChange'>
export type Entry = { readonly value: JsonValue; readonly at: string }
export type Values = Readonly<Record<string, Entry>>

export type Documents = {
  readonly get: (id: string) => Values
  readonly ids: (prefix?: string) => string[]
  readonly write: (id: string, set: (values: Values) => Readonly<Record<string, { readonly value: JsonValue; readonly at?: string }>>, now?: string) => Promise<void>
  readonly merge: (id: string, values: Values) => Promise<void>
  readonly read: () => Promise<void>
  readonly readAgain: () => Promise<void>
  readonly stop: () => void
}

type Held = { readonly winner: Document; readonly losers: readonly Document[]; readonly values: Values }

export const CONFLICT_CODE = -32095
const READ_AT_ONCE = 500
const NONE: Values = {}

const isLater = (one: Entry, other: Entry | undefined): boolean => other === undefined || one.at > other.at || (one.at === other.at && JSON.stringify(one.value) > JSON.stringify(other.value))

export const mergedValues = (all: readonly Values[]): Values =>
  all.reduce<Record<string, Entry>>((merged, values) => {
    for (const [name, entry] of Object.entries(values)) if (isLater(entry, merged[name])) merged[name] = entry
    return merged
  }, {})

const valuesIn = ({ body, isDeleted }: Document): Values => (isDeleted || !isObject(body) ? NONE : (body as unknown as Values))
const heldOf = (winner: Document, losers: readonly Document[]): Held => ({ winner, losers, values: losers.length === 0 ? valuesIn(winner) : mergedValues([winner, ...losers].map(valuesIn)) })
const isOlder = (one: Held, other: Held): boolean => winsOver(other.winner, one.winner)

const endOf = ({ id, revision, history }: Document): Document => ({
  id,
  revision: { edits: revision.edits + 1, hash: createHash('md5').update(`merged ${revisionText(revision)}`).digest('hex') },
  history: [revision, ...history],
  isDeleted: true,
  body: {},
})

export async function openDocuments({ databases, name, changed, failed }: {
  readonly databases: DocumentDatabases
  readonly name: string
  readonly changed: (ids: readonly string[]) => void
  readonly failed: (error: unknown) => void
}): Promise<Documents> {
  let held = new Map<string, Held>()
  let since = 0
  let isAskedAgain = false
  let isFromStart = false
  let reading: Promise<void> | undefined

  const readFrom = async (into: Map<string, Held>, from: number): Promise<{ readonly last: number; readonly ids: readonly string[] }> => {
    const ids: string[] = []
    for (let last = from; ; ) {
      const changes = await databases.changes(name, { since: last, limit: READ_AT_ONCE, style: 'all_docs' })
      for (const { document, leaves = [] } of changes) {
        const next = heldOf(document, leaves.length > 1 ? await databases.conflicts(name, document.id) : [])
        const known = into.get(document.id)
        if (known !== undefined && isOlder(next, known)) continue
        into.set(document.id, next)
        ids.push(document.id)
      }
      last = changes.at(-1)?.sequence ?? last
      if (changes.length < READ_AT_ONCE) return { last, ids }
    }
  }
  const readAll = async (): Promise<void> => {
    do {
      isAskedAgain = false
      const isFresh = isFromStart
      isFromStart = false
      const into = isFresh ? new Map<string, Held>() : held
      try {
        const { last, ids } = await readFrom(into, isFresh ? 0 : since)
        held = into
        since = last
        if (ids.length > 0) changed(ids)
      } catch (error) {
        isFromStart ||= isFresh
        throw error
      }
    } while (isAskedAgain)
  }
  const read = (): Promise<void> => {
    isAskedAgain = true
    reading ??= readAll().finally(() => (reading = undefined))
    return reading
  }
  const readAgain = (): Promise<void> => {
    isFromStart = true
    return read()
  }
  const readOne = async (id: string): Promise<Held | undefined> => {
    const winner = await databases.get(name, id)
    return winner === null ? undefined : heldOf(winner, await databases.conflicts(name, id))
  }
  const change = async (id: string, next: (values: Values) => Values): Promise<void> => {
    await reading
    for (let was = held.get(id); ; was = await readOne(id)) {
      const values = next(was?.values ?? NONE)
      if (was !== undefined && was.losers.length === 0 && JSON.stringify(values) === JSON.stringify(was.values)) return
      try {
        const winner = await databases.put(name, { id, body: values as unknown as JsonValue, base: was?.winner.revision ?? null })
        if (was !== undefined && was.losers.length > 0) await databases.bulkDocs(name, was.losers.map(endOf))
        const [known, stored] = [held.get(id), heldOf(winner, [])]
        if (known === undefined || !isOlder(stored, known)) held.set(id, stored)
        return changed([id])
      } catch (error) {
        if ((error as { readonly code?: unknown }).code !== CONFLICT_CODE) throw error
      }
    }
  }

  const listening = databases.onChange({ database: name }, () => void read().catch(failed))
  await readAgain()
  return {
    get: (id) => held.get(id)?.values ?? NONE,
    ids: (prefix = '') => [...held.keys()].filter((id) => id.startsWith(prefix)),
    write: (id, set, now = new Date().toISOString()) =>
      change(id, (values) => ({
        ...values,
        ...Object.fromEntries(Object.entries(set(values)).map(([key, { value, at = now }]) => {
          const was = values[key]?.at ?? ''
          return [key, { value, at: at > was ? at : new Date(Date.parse(was) + 1).toISOString() }]
        })),
      })),
    merge: (id, values) => change(id, (was) => mergedValues([was, values])),
    read,
    readAgain,
    stop: () => listening.remove(),
  }
}
