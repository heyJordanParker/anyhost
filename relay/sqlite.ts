import initSqlJs, { type Database, type Statement, type Value } from 'sql.js/dist/sql-wasm-browser.js'
import wasm from './sqlite.wasm'

type Row = Record<string, unknown>
type Written = [string, Value[]]
type Opened = { readonly db: Database; readonly write: (entry: string) => void }
export type BoardDatabase = { readonly snapshot: Uint8Array | undefined; readonly journal: readonly string[]; readonly write: (entry: string) => void }

const TRANSACTION = /^\s*(begin|commit|end|rollback)\b/i
const READ = /^\s*select\b/i
const CHANGES = 'select total_changes() as changes, (select schema_version from pragma_schema_version) as schema'
const BYTES = '$bytes'

let sqlJs: ReturnType<typeof initSqlJs> | undefined
let opened: Opened | undefined
let pending: Written[] | undefined
const prepared = new Map<string, Statement>()

const instantiateWasm = (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void): object => {
  void WebAssembly.instantiate(wasm, imports).then(done)
  return {}
}

const base64 = (bytes: Uint8Array): string => {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

const encoded = (value: Value): unknown => (value instanceof Uint8Array ? { [BYTES]: base64(value) } : value)

const decoded = (value: unknown): Value => {
  if (value === null || typeof value !== 'object') return value as Value
  return Uint8Array.from(atob((value as Record<string, string>)[BYTES] ?? ''), (char) => char.charCodeAt(0))
}

const entryOf = (written: readonly Written[]): string => JSON.stringify(written.map(([text, values]) => [text, values.map(encoded)]))

const startSqlJs = (): ReturnType<typeof initSqlJs> => {
  Object.defineProperty(globalThis, 'location', { value: { href: 'https://relay.invalid/' }, configurable: true })
  try {
    return initSqlJs({ instantiateWasm })
  } finally {
    Reflect.deleteProperty(globalThis, 'location')
  }
}

export async function openBoardDatabase({ snapshot, journal, write }: BoardDatabase): Promise<void> {
  const { Database: Opened } = await (sqlJs ??= startSqlJs())
  const db = new Opened(snapshot)
  for (const entry of journal) {
    db.exec('begin')
    for (const [text, values] of JSON.parse(entry) as [string, unknown[]][]) db.run(text, values.map(decoded))
    db.exec('commit')
  }
  prepared.clear()
  pending = undefined
  opened = { db, write }
  const builtin = process.getBuiltinModule.bind(process)
  process.getBuiltinModule = ((name: string) => (name === 'node:sqlite' ? { DatabaseSync, StatementSync } : builtin(name))) as typeof process.getBuiltinModule
}

export function exportBoardDatabase(): Uint8Array {
  prepared.clear()
  return openedDb().export()
}

const openedDb = (): Database => {
  if (opened === undefined) throw new Error('Board opened its database before the Pool loaded it.')
  return opened.db
}

const bindingOf = (value: unknown): Value => {
  if (value instanceof Uint8Array) return value
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  if (typeof value === 'boolean' || typeof value === 'bigint') return Number(value)
  return value === undefined ? null : (value as Value)
}

const statementOf = (text: string): Statement => {
  const known = prepared.get(text)
  if (known !== undefined) return known
  const made = openedDb().prepare(text)
  prepared.set(text, made)
  return made
}

const rowsOf = (text: string, values: readonly Value[]): Row[] => {
  const statement = statementOf(text)
  try {
    statement.bind(values)
    const rows: Row[] = []
    while (statement.step()) rows.push(statement.getAsObject())
    return rows
  } finally {
    statement.reset()
  }
}

const changesNow = (): string => JSON.stringify(rowsOf(CHANGES, [])[0])

const record = (written: Written): void => {
  if (pending !== undefined) return void pending.push(written)
  opened?.write(entryOf([written]))
}

function execute(text: string, values: readonly unknown[]): Row[] {
  const bound = values.map(bindingOf)
  if (READ.test(text)) return rowsOf(text, bound)
  const before = changesNow()
  const rows = rowsOf(text, bound)
  if (changesNow() !== before) record([text, bound])
  return rows
}

export class StatementSync {
  readonly #text: string

  constructor(text: string) {
    this.#text = text
  }

  all(...values: unknown[]): Row[] {
    return execute(this.#text, values)
  }

  get(...values: unknown[]): Row | undefined {
    return execute(this.#text, values)[0]
  }

  iterate(...values: unknown[]): IterableIterator<Row> {
    return execute(this.#text, values)[Symbol.iterator]()
  }

  run(...values: unknown[]): { readonly changes: number; readonly lastInsertRowid: number } {
    execute(this.#text, values)
    const [changed] = rowsOf('select changes() as changes, last_insert_rowid() as id', [])
    return { changes: Number(changed?.['changes'] ?? 0), lastInsertRowid: Number(changed?.['id'] ?? 0) }
  }
}

export class DatabaseSync {
  prepare(text: string): StatementSync {
    return new StatementSync(text)
  }

  exec(text: string): void {
    const db = openedDb()
    const verb = TRANSACTION.exec(text)?.[1]?.toLowerCase()
    if (verb === undefined) {
      const before = changesNow()
      db.exec(text)
      if (changesNow() !== before) record([text, []])
      return
    }
    db.exec(text)
    const done = pending
    pending = verb === 'begin' ? [] : undefined
    if ((verb === 'commit' || verb === 'end') && done !== undefined && done.length > 0) opened?.write(entryOf(done))
  }

  close(): void {}
}

export default { DatabaseSync, StatementSync }
