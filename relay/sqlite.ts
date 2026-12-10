type Row = Record<string, unknown>
type Bound = { readonly sql: SqlStorage; readonly abort: (reason: string) => never; readonly count: (read: number, written: number) => void }

let bound: Bound | undefined
let isInTransaction = false
let hasWritten = false

export function bindSqlite(given: Bound): void {
  bound = given
  const builtin = process.getBuiltinModule.bind(process)
  process.getBuiltinModule = ((name: string) => (name === 'node:sqlite' ? { DatabaseSync, StatementSync } : builtin(name))) as typeof process.getBuiltinModule
}

const boundSql = (): Bound => {
  if (bound === undefined) throw new Error('Board opened its database before the Pool bound one.')
  return bound
}

const bindingOf = (value: unknown): unknown => {
  if (ArrayBuffer.isView(value)) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)
  if (typeof value === 'boolean') return Number(value)
  return value === undefined ? null : value
}

function execute(text: string, values: readonly unknown[]): Row[] {
  const { sql, count } = boundSql()
  const cursor = sql.exec(text, ...values.map(bindingOf))
  const rows = cursor.toArray().map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value instanceof ArrayBuffer ? new Uint8Array(value) : value])))
  count(cursor.rowsRead, cursor.rowsWritten)
  if (isInTransaction && cursor.rowsWritten > 0) hasWritten = true
  return rows
}

class StatementSync {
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
    const [changed] = execute('select changes() as changes, last_insert_rowid() as id', [])
    return { changes: Number(changed?.['changes'] ?? 0), lastInsertRowid: Number(changed?.['id'] ?? 0) }
  }
}

const TRANSACTION = /^\s*(begin|commit|end|rollback|pragma)\b/i

export class DatabaseSync {
  prepare(text: string): StatementSync {
    return new StatementSync(text)
  }

  exec(text: string): void {
    const statement = TRANSACTION.exec(text)?.[1]?.toLowerCase()
    if (statement === undefined) return void execute(text, [])
    if (statement === 'begin') {
      isInTransaction = true
      hasWritten = false
    }
    if (statement === 'commit' || statement === 'end') isInTransaction = false
    if (statement !== 'rollback') return
    const wasWritten = hasWritten
    isInTransaction = false
    hasWritten = false
    if (wasWritten) boundSql().abort('A Board transaction rolled back after it wrote, so the Pool restarts to drop its writes.')
  }

  close(): void {}
}

export default { DatabaseSync, StatementSync }
