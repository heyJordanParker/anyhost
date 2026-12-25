import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, } from 'node:fs'
import { join } from 'node:path'
import { revisionText, type DatabaseInfo, type Document } from '@cmodjs/core/store.js'
import type { Databases } from './sync.ts'

const READ_AT_ONCE = Number(process.env['ANYHOST_DATABASE_BATCH'] ?? 500)
const FILE_BYTES = 64 * 2 ** 20
const COPIES_KEPT = 10
const HISTORY_KEPT = 20
const ENDING = '.jsonl'

type Line = { readonly since: number; readonly written: number; readonly isReplicated: boolean; readonly documents: readonly Document[] }
type Log = { readonly folder: string; since: number; written: number; file: number; bytes: number }

const linesIn = (path: string): Line[] =>
  readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        return line === '' ? [] : [JSON.parse(line) as Line]
      } catch {
        return []
      }
    })
const filesIn = (folder: string): number[] =>
  existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => name.endsWith(ENDING))
        .map((name) => Number(name.slice(0, -ENDING.length)))
        .sort((one, other) => one - other)
    : []
const pathOf = (folder: string, file: number): string => join(folder, `${file}${ENDING}`)

function openLog(folder: string): Log {
  const files = filesIn(folder)
  const last = files.reduceRight<Line | undefined>((found, file) => found ?? linesIn(pathOf(folder, file)).at(-1), undefined)
  return { folder, since: last?.since ?? 0, written: last?.written ?? 0, file: (files.at(-1) ?? 0) + 1, bytes: 0 }
}

export type DatabaseLogs = {
  readonly folder: string
  readonly open: (databases: Databases) => void
  readonly write: () => Promise<boolean>
  readonly restore: (from: string) => Promise<void>
}

export function keepDatabaseLogs(folder: string): DatabaseLogs {
  const logs = new Map<string, Log>()
  let here: Databases | undefined

  const writeOne = async (from: Databases, { name, sequence, documents: held, isReplicated }: DatabaseInfo): Promise<boolean> => {
    const log = logs.get(name) ?? openLog(join(folder, encodeURIComponent(name)))
    logs.set(name, log)
    if (sequence === log.since) return false
    if (sequence < log.since || log.written > held * COPIES_KEPT) {
      rmSync(log.folder, { recursive: true, force: true })
      Object.assign(log, { since: 0, written: 0, file: 1, bytes: 0 })
    }
    mkdirSync(log.folder, { recursive: true })
    for (;;) {
      const changes = await from.changes(name, { since: log.since, limit: READ_AT_ONCE, style: 'all_docs' })
      const last = changes.at(-1)
      if (last === undefined) return true
      const losers = changes.flatMap(({ document, leaves = [] }) => leaves.filter((revision) => revisionText(revision) !== revisionText(document.revision)).map((revision) => ({ id: document.id, revision })))
      const documents = [...changes.map(({ document }) => document), ...(losers.length === 0 ? [] : await from.bulkGet(name, losers))].map((document) => ({ ...document, history: document.history.slice(0, HISTORY_KEPT) }))
      if (log.bytes >= FILE_BYTES) Object.assign(log, { file: log.file + 1, bytes: 0 })
      const line = `${JSON.stringify({ since: last.sequence, written: log.written + documents.length, isReplicated, documents } satisfies Line)}\n`
      appendFileSync(pathOf(log.folder, log.file), line)
      log.bytes += Buffer.byteLength(line)
      log.written += documents.length
      log.since = last.sequence
      if (changes.length < READ_AT_ONCE) return true
    }
  }

  return {
    folder,
    open: (databases) => void (here = databases),
    write: async () => {
      if (here === undefined) return false
      let isWritten = false
      for (const database of await here.databases()) isWritten = (await writeOne(here, database)) || isWritten
      return isWritten
    },
    restore: async (from) => {
      const into = here
      if (into === undefined) return
      for (const name of existsSync(from) ? readdirSync(from) : []) {
        const database = decodeURIComponent(name)
        for (const file of filesIn(join(from, name))) {
          for (const { isReplicated, documents } of linesIn(pathOf(join(from, name), file))) {
            if (!isReplicated) continue
            await into.create({ name: database, isReplicated })
            const missing = new Set((await into.revsDiff(database, documents.map(({ id, revision }) => ({ id, revisions: [revision] })))).flatMap(({ id, missing: revisions }) => revisions.map((revision) => `${id} ${revisionText(revision)}`)))
            const wanted = documents.filter(({ id, revision }) => missing.has(`${id} ${revisionText(revision)}`))
            if (wanted.length > 0) await into.bulkDocs(database, wanted)
          }
        }
      }
    },
  }
}
