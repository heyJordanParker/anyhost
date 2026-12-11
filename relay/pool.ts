import { DurableObject, RpcTarget } from 'cloudflare:workers'
import { hostBoard, nextTimerAt, runDueTimers } from './board.ts'
import { bindFiles } from './files.ts'
import { exportBoardDatabase, openBoardDatabase } from './sqlite.ts'
import {
  ANSWER,
  BOARD_PATH,
  CLOSE_DEVICE_LIVE,
  CLOSE_OLDER_PROGRAM,
  CLOSE_REMOVED,
  CLOSE_UNKNOWN_TOKEN,
  INVITE_MS,
  LIVE_MS,
  MAX_KEYS,
  MAX_MESSAGE_BYTES,
  MAX_OPS,
  PROTOCOL_VERSION,
  RELAY_VERSION,
  REMOVED_MESSAGE,
  REMOVED_REASON,
  REQUEST,
  cloneFixFor,
  conditionHeaders,
  decodeMessage,
  encodeMessage,
  isOlder,
  tokenOf,
  type Answer,
  type Claimed,
  type DeviceRef,
  type ErrorCode,
  type Health,
  type JoiningDevice,
  type Joined,
  type Op,
  type Presence,
  type Refusal,
  type TakeCondition,
  type Result,
  type Roots,
  type Wake,
  type Welcome,
} from './protocol.ts'

export type Env = {
  readonly BUCKET: R2Bucket
  readonly POOL: DurableObjectNamespace<Pool>
  readonly BUCKET_NAME: string
  readonly SETUP_CODE_SHA256?: string
  readonly LIVE_MS?: string
  readonly BOARD_TIMER_MS?: string
  readonly BOARD_SNAPSHOT_EVERY?: string
}

export type Reply = { readonly status: number; readonly body: object }

type Attachment = { readonly device: string; readonly name: string; readonly origin: string; readonly connectedAt: number; readonly isMachineLink: boolean }

type DeviceRow = {
  id: string
  name: string
  os: string
  arch: string
  roots: string
  token_sha256: string | null
  joined_at: number
  seen_at: number
  removed_at: number | null
  program: string
}

type Fetched = { readonly object: R2ObjectBody }

const SCHEMA = `
create table if not exists devices (id text primary key, name text not null, os text not null, arch text not null,
  roots text not null, token_sha256 text unique, joined_at integer not null, seen_at integer not null, removed_at integer, program text not null default '');
create table if not exists invites (code_sha256 text primary key, made_by text, expires_at integer, used_by text, used_at integer);
create table if not exists claims (session text primary key, device text not null, changed integer not null default 0,
  wanted text not null default '', spec text not null default '', error text not null default '', borrowed integer not null default 0);
drop table if exists waiting;
create table if not exists meta (key text primary key, value text not null);
create table if not exists wakes (id integer primary key, device text not null, session text not null, text text not null);
create table if not exists usage (day text primary key, counts text not null);
create table if not exists board_log (seq integer primary key, entry text not null);`

const CHANGES = `
create index if not exists claims_by_changed on claims (changed);
insert into meta (key, value) select 'changed', coalesce(max(changed), 0) from claims where true on conflict (key) do nothing;`

const IMPORT_READS = 50
const HEAVY_ROWS = 100
const USAGE_FLUSH_MS = 60_000
const USAGE_DAYS = 31
const BOARD_TIMER = 'board_timer_at'
const BOARD_TIMER_MS = 60_000
const BOARD_SNAPSHOT = 'board.sqlite'
const BOARD_SNAPSHOT_EVERY = 500
const POOL_TABLES = new Set(['devices', 'invites', 'claims', 'meta', 'wakes', 'usage', 'board_log'])
const dayOf = (at: number): string => iso(at).slice(0, 10)
const INVITE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

const encoder = new TextEncoder()
const iso = (ms: number): string => new Date(ms).toISOString()
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
function jsonOf(text: string | null): unknown {
  try {
    return JSON.parse(text ?? '')
  } catch {
    return undefined
  }
}
const versionOf = (header: string | null): string | null => (header !== null && /^\d+\.\d+\.\d+$/.test(header) ? header : null)
const olderProgramReason = (version: string | null, kept: string): string =>
  version === null ? `This anyhost names no version, and this machine connected with anyhost ${kept}.` : `anyhost ${version} is older than anyhost ${kept}, which this machine connected with.`
export const refuse = (status: number, error: ErrorCode, message: string, more: object = {}): Reply => ({ status, body: { error, message, ...more } satisfies Refusal })
export const reply = ({ status, body }: Reply): Response => Response.json(body, { status })

export const healthOf = (env: Env): Health => ({ relay: RELAY_VERSION, protocol: PROTOCOL_VERSION, bucket: env.BUCKET_NAME })

async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const randomBytes = (size: number): Uint8Array => crypto.getRandomValues(new Uint8Array(size))
type ClaimRow = { session: string; device: string; changed: number; wanted: string; spec: string; error: string; borrowed: number }
const claimedOf = ({ session, device, changed, wanted, spec, error }: ClaimRow): Claimed => ({
  t: 'claimed',
  changed,
  session,
  device,
  wanted,
  ...(spec === '' ? {} : { spec: JSON.parse(spec) as Readonly<Record<string, unknown>> }),
  ...(error === '' ? {} : { error }),
})
const isLink = (socket: WebSocket): boolean => (socket.deserializeAttachment() as Attachment).isMachineLink === true
const deviceOf = (socket: WebSocket): DeviceRef => {
  const { device, name } = socket.deserializeAttachment() as Attachment
  return { id: device, name }
}
const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

function inviteCode(): string {
  let bits = 0
  let value = 0
  let code = ''
  for (const byte of randomBytes(16)) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      code += INVITE_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  return bits > 0 ? code + INVITE_ALPHABET[(value << (5 - bits)) & 31] : code
}

function rootsOf(value: unknown): Roots | undefined {
  if (!isRecord(value)) return undefined
  const { home, claudeHome, claudeTmp, codexHome } = value
  return isText(home) && isText(claudeHome) && isText(claudeTmp) && isText(codexHome) ? { home, claudeHome, claudeTmp, codexHome } : undefined
}

function joiningOf(value: unknown): JoiningDevice | undefined {
  if (!isRecord(value)) return undefined
  const { id, name, os, arch } = value
  const roots = rootsOf(value['roots'])
  return isText(id) && isText(name) && isText(os) && isText(arch) && roots !== undefined ? { id, name, os, arch, roots } : undefined
}

export async function conditionalPut(bucket: R2Bucket, key: string, body: ReadableStream | Uint8Array | null, onlyIf: Headers): Promise<{ readonly stored: R2Object } | { readonly etag: string | undefined }> {
  const stored = await bucket.put(key, body, { onlyIf })
  return stored === null ? { etag: (await bucket.head(key))?.etag } : { stored }
}

type Sql = { exec<T extends Record<string, SqlStorageValue>>(query: string, ...bindings: unknown[]): { toArray(): T[] } }
type Counted = { count: number; read: number; written: number }

function loggedSql(sql: SqlStorage, count: (read: number, written: number) => void): Sql {
  return {
    exec<T extends Record<string, SqlStorageValue>>(query: string, ...bindings: unknown[]) {
      const cursor = sql.exec<T>(query, ...bindings)
      const rows = cursor.toArray()
      count(cursor.rowsRead, cursor.rowsWritten)
      if (cursor.rowsRead > HEAVY_ROWS) console.warn(`The relay read ${cursor.rowsRead} rows for ${query.trim().slice(0, 160)}`)
      return { toArray: () => rows }
    },
  }
}

class Write extends RpcTarget {
  readonly #done: () => void

  constructor(done: () => void) {
    super()
    this.#done = done
  }

  [Symbol.dispose](): void {
    this.#done()
  }
}

const boardError = (status: number, code: string, message: string, headers: Record<string, string> = {}): Response => Response.json({ error: { code, message } }, { status, headers })

async function waitOf(request: Request, path: string): Promise<number> {
  const asked = new URL(request.url).searchParams.get('wait')
  if (asked !== null) return Number(asked)
  if (request.method !== 'POST' || path !== '/tasks/claim') return 0
  const body = jsonOf(await request.clone().text())
  return isRecord(body) ? Number(body['wait'] ?? 0) : 0
}

export class Pool extends DurableObject<Env> {
  readonly #sql: Sql
  readonly #writes = new Map<string, Set<Promise<void>>>()
  readonly #heardAt = new WeakMap<WebSocket, number>()
  readonly #ended = new WeakSet<WebSocket>()
  readonly #liveMs: number
  readonly #usage = new Map<string, Counted>()
  #flushedAt = Date.now()
  #label = 'start'
  #board: Promise<ReturnType<typeof hostBoard>> | undefined
  #boardWrites = 0
  #boardPending: string[] = []
  #boardServing = 0
  #boardFlush: ReturnType<typeof setTimeout> | undefined
  #isSnapshotting = false
  #boardTimer: number | undefined

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.#liveMs = Number(env.LIVE_MS ?? LIVE_MS)
    const count = (read: number, written: number): void => {
      const counted = this.#countOf(this.#label)
      counted.read += read
      counted.written += written
    }
    this.#sql = loggedSql(ctx.storage.sql, count)
    bindFiles(env.BUCKET)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    void ctx.blockConcurrencyWhile(() => this.#start())
  }

  #countOf(label: string): Counted {
    const counted = this.#usage.get(label) ?? { count: 0, read: 0, written: 0 }
    this.#usage.set(label, counted)
    return counted
  }

  #counted(label: string): void {
    this.#flushUsage()
    this.#label = label
    this.#countOf(label).count += 1
  }

  #flushUsage(): void {
    if (this.#usage.size === 0 || Date.now() - this.#flushedAt < USAGE_FLUSH_MS) return
    const day = dayOf(Date.now())
    const unflushed = [...this.#usage]
    this.#usage.clear()
    this.#flushedAt = Date.now()
    this.#label = 'usage'
    const kept = jsonOf(this.#sql.exec<{ counts: string }>('select counts from usage where day = ?', day).toArray()[0]?.counts ?? null)
    const counts: Record<string, Counted> = isRecord(kept) ? (kept as Record<string, Counted>) : {}
    for (const [label, { count, read, written }] of unflushed) {
      const was = counts[label] ?? { count: 0, read: 0, written: 0 }
      counts[label] = { count: was.count + count, read: was.read + read, written: was.written + written }
    }
    this.#sql.exec('insert into usage (day, counts) values (?, ?) on conflict (day) do update set counts = excluded.counts', day, JSON.stringify(counts))
    this.#sql.exec('delete from usage where day < ?', dayOf(Date.now() - USAGE_DAYS * 86_400_000))
  }

  async usage(token: string): Promise<Reply> {
    this.#counted('usage')
    if (this.#tokenDevice(await sha256(token)) === undefined) return refuse(401, 'unknown_token', 'The relay knows no machine with this token. Join it with a link from Add a machine.')
    const rows = this.#sql.exec<{ day: string; counts: string }>('select day, counts from usage order by day').toArray()
    return { status: 200, body: { days: Object.fromEntries(rows.map(({ day, counts }) => [day, jsonOf(counts)])), unflushed: Object.fromEntries(this.#usage) } }
  }

  #tokenDevice(tokenSha256: string): DeviceRef | undefined {
    const row = this.#sql.exec<{ id: string; name: string }>('select id, name from devices where token_sha256 = ? and removed_at is null', tokenSha256).toArray()[0]
    return row === undefined ? undefined : { id: row.id, name: row.name }
  }

  #hostedBoard(url?: string): Promise<ReturnType<typeof hostBoard>> {
    this.#board ??= this.#loadBoard().then(() => hostBoard({
      url,
      deviceOf: async (authorization) => {
        if (authorization === null) return undefined
        return this.#tokenDevice(await sha256(tokenOf(authorization))) ?? reply(refuse(401, 'unknown_token', 'The relay knows no machine with this token. Join it with a link from Add a machine.'))
      },
      wake: (session, text) => this.#wake(session, text),
      armAt: (at) => void this.#armBoardTimer(at),
      longTimerMs: Number(this.env.BOARD_TIMER_MS ?? BOARD_TIMER_MS),
    }))
    return this.#board
  }

  async #loadBoard(): Promise<void> {
    const snapshot = await this.env.BUCKET.get(BOARD_SNAPSHOT)
    const seq = Number(snapshot?.customMetadata?.['seq'] ?? 0)
    const kept = this.#sql.exec<{ entry: string }>('select entry from board_log where seq > ? order by seq', seq).toArray()
    const moved = snapshot === null && kept.length === 0 ? this.#boardTablesEntry() : undefined
    this.#boardWrites = kept.length
    await openBoardDatabase({
      snapshot: snapshot === null ? undefined : new Uint8Array(await snapshot.arrayBuffer()),
      journal: [...(moved === undefined ? [] : [moved.entry]), ...kept.map(({ entry }) => entry)],
      write: (entry) => this.#keepBoardWrite(entry),
    })
    if (moved === undefined) return
    this.#sql.exec('insert into board_log (entry) values (?)', moved.entry)
    await this.#snapshotBoard()
    for (const table of moved.tables) this.#sql.exec(`drop table if exists "${table}"`)
  }

  #boardTablesEntry(): { readonly entry: string; readonly tables: readonly string[] } | undefined {
    const schema = this.#sql
      .exec<{ type: string; name: string; tbl_name: string; sql: string | null }>("select type, name, tbl_name, sql from sqlite_master where name not like 'sqlite_%' and name not like '_cf_%' order by type = 'table' desc, rowid")
      .toArray()
      .filter(({ tbl_name, sql }) => !POOL_TABLES.has(tbl_name) && sql !== null)
    const tables = schema.filter(({ type }) => type === 'table').map(({ name }) => name)
    if (tables.length === 0) return undefined
    const rows = tables.flatMap((table) =>
      this.#sql.exec<Record<string, SqlStorageValue>>(`select * from "${table}"`).toArray().map((row) => {
        const columns = Object.keys(row)
        const values = Object.values(row).map((value) => (value instanceof ArrayBuffer ? { $bytes: btoa(String.fromCharCode(...new Uint8Array(value))) } : value))
        return [`insert into "${table}" (${columns.map((column) => `"${column}"`).join(', ')}) values (${columns.map(() => '?').join(', ')})`, values]
      }),
    )
    return { entry: JSON.stringify([...schema.map(({ sql }) => [sql, []]), ...rows]), tables }
  }

  #keepBoardWrite(entry: string): void {
    this.#boardPending.push(entry)
    if (this.#boardServing === 0) this.#boardFlush ??= setTimeout(() => this.#flushBoard(), 0)
  }

  #flushBoard(): void {
    clearTimeout(this.#boardFlush)
    this.#boardFlush = undefined
    if (this.#boardPending.length === 0) return
    const entry = JSON.stringify(this.#boardPending.flatMap((pending) => JSON.parse(pending) as unknown[]))
    this.#boardPending = []
    try {
      this.#sql.exec('insert into board_log (entry) values (?)', entry)
    } catch (error) {
      this.ctx.abort(`The relay could not keep a Board write, so it restarts from what it kept: ${String(error)}`)
    }
    this.#boardWrites += 1
    if (this.#boardWrites < Number(this.env.BOARD_SNAPSHOT_EVERY ?? BOARD_SNAPSHOT_EVERY)) return
    this.ctx.waitUntil(Promise.resolve().then(() => this.#snapshotBoard()))
  }

  async #snapshotBoard(): Promise<void> {
    if (this.#isSnapshotting) return
    this.#isSnapshotting = true
    try {
      this.#flushBoard()
      const seq = Number(this.#sql.exec<{ seq: number | null }>('select max(seq) as seq from board_log').toArray()[0]?.seq ?? 0)
      const written = this.#boardWrites
      await this.env.BUCKET.put(BOARD_SNAPSHOT, exportBoardDatabase(), { customMetadata: { seq: String(seq) } })
      this.#sql.exec('delete from board_log where seq < ?', seq)
      this.#boardWrites -= written
    } catch (error) {
      console.error(`The relay could not keep a snapshot of the Board, so it keeps its log until the next one: ${String(error)}`)
    } finally {
      this.#isSnapshotting = false
    }
  }

  #boardTimerAt(): number {
    this.#boardTimer ??= Number(this.#sql.exec<{ value: string }>('select value from meta where key = ?', BOARD_TIMER).toArray()[0]?.value ?? Infinity)
    return this.#boardTimer
  }

  async #armBoardTimer(at: number): Promise<void> {
    if (at < this.#boardTimerAt()) {
      this.#sql.exec('insert into meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value', BOARD_TIMER, String(at))
      this.#boardTimer = at
    }
    const alarm = await this.ctx.storage.getAlarm()
    if (alarm === null || at < alarm) await this.ctx.storage.setAlarm(at)
  }

  async #serveBoard(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname.slice(BOARD_PATH.length)
    this.#counted(`board ${request.method} /${path.split('/')[1] ?? ''}`)
    if ((await waitOf(request, path)) > 0 || (request.headers.get('accept') ?? '').includes('text/event-stream')) {
      return boardError(400, 'wait_refused', 'This Board answers at once and holds no request open, because an open request keeps your relay billed for its time. Ask with wait 0, and label a thread wake=<your session> to be woken when it changes.')
    }
    this.#boardServing += 1
    try {
      return await (await this.#hostedBoard(`${url.origin}${BOARD_PATH}`)).board.fetch(request)
    } finally {
      this.#boardServing -= 1
      this.#flushBoard()
    }
  }

  #wake(session: string, text: string): void {
    const message = JSON.stringify({ t: 'wake', session, text } satisfies Wake)
    const holder = this.#holderOf(session)
    if (holder === undefined) {
      const [live] = this.#liveDevices()
      if (live === undefined || !this.#deliver(live.id, message)) console.warn(`The relay woke no machine for ${session}: no machine holds it, and none is connected.`)
      return
    }
    if (!this.#deliver(holder.id, message)) this.#sql.exec('insert into wakes (device, session, text) values (?, ?, ?)', holder.id, session, text)
  }

  #deliverWakes(device: string, socket: WebSocket): void {
    const rows = this.#sql.exec<{ id: number; session: string; text: string }>('select id, session, text from wakes where device = ? order by id', device).toArray()
    for (const { session, text } of rows) socket.send(JSON.stringify({ t: 'wake', session, text } satisfies Wake))
    if (rows.length > 0) this.#sql.exec('delete from wakes where device = ?', device)
  }

  async #start(): Promise<void> {
    this.#sql.exec(SCHEMA)
    const claimColumns = new Set(this.#sql.exec<{ name: string }>("select name from pragma_table_info('claims')").toArray().map(({ name }) => name))
    if (!claimColumns.has('changed')) {
      this.#sql.exec('alter table claims add column changed integer not null default 0')
      this.#sql.exec('update claims set changed = rowid')
    }
    for (const column of ['wanted', 'spec', 'error']) if (!claimColumns.has(column)) this.#sql.exec(`alter table claims add column ${column} text not null default ''`)
    if (!claimColumns.has('borrowed')) this.#sql.exec('alter table claims add column borrowed integer not null default 0')
    if (claimColumns.has('at')) this.#sql.exec('alter table claims drop column at')
    if (this.#sql.exec("select name from pragma_table_info('devices') where name = 'program'").toArray().length === 0) {
      this.#sql.exec("alter table devices add column program text not null default ''")
    }
    this.#sql.exec(CHANGES)
    if (this.#sql.exec('select value from meta where key = ?', 'relay').toArray().length > 0) return
    await this.#importBucket()
    this.#sql.exec('insert into meta (key, value) values (?, ?)', 'relay', String(RELAY_VERSION))
  }

  async #importBucket(): Promise<void> {
    const imported: string[] = []
    const importEach = async (prefix: string, add: (name: string, record: Record<string, unknown>, uploaded: number) => boolean): Promise<void> => {
      let cursor: string | undefined
      do {
        const page = await this.env.BUCKET.list({ prefix, limit: MAX_KEYS, ...(cursor === undefined ? {} : { cursor }) })
        for (let at = 0; at < page.objects.length; at += IMPORT_READS) {
          await Promise.all(
            page.objects.slice(at, at + IMPORT_READS).map(async ({ key }) => {
              const stored = await this.env.BUCKET.get(key)
              if (stored === null) return
              const record: unknown = await stored.json().catch(() => undefined)
              const name = key.slice(prefix.length, -'.json'.length)
              if (key.endsWith('.json') && isRecord(record) && add(name, record, stored.uploaded.getTime())) imported.push(key)
              else console.error(`The relay left ${key} in R2, because it is no record it reads.`)
            }),
          )
        }
        cursor = page.truncated ? page.cursor : undefined
      } while (cursor !== undefined)
    }
    await importEach('devices/', (id, record, uploaded) => {
      const { name, os, arch, home } = record
      const roots = rootsOf({ claudeHome: isText(home) ? `${home}/.claude` : undefined, ...record })
      if (!isText(name) || !isText(os) || !isText(arch) || roots === undefined) return false
      this.#sql.exec(
        'insert into devices (id, name, os, arch, roots, joined_at, seen_at) values (?, ?, ?, ?, ?, ?, ?) on conflict (id) do nothing',
        id,
        name,
        os,
        arch,
        JSON.stringify(roots),
        uploaded,
        uploaded,
      )
      return true
    })
    await importEach('claims/', (session, record) => {
      const { device } = record
      if (!isText(device)) return false
      if (this.#sql.exec('select session from claims where session = ?', session).toArray().length === 0) this.#writeClaim(session, { device })
      return true
    })
    for (let at = 0; at < imported.length; at += MAX_KEYS) await this.env.BUCKET.delete(imported.slice(at, at + MAX_KEYS))
    if (imported.length > 0) console.log(`The relay imported ${imported.length} device and claim records from R2 and deleted them there.`)
  }

  #deviceOf(tokenSha256: string, header: string | null): DeviceRow | { readonly olderProgram: string } | undefined {
    const row = this.#sql.exec<DeviceRow>('select * from devices where token_sha256 = ?', tokenSha256).toArray()[0]
    if (row === undefined || row.removed_at !== null) return row
    const version = versionOf(header)
    if (row.program !== '' && (version === null || isOlder(version, row.program))) return { olderProgram: olderProgramReason(version, row.program) }
    if (version !== null && (row.program === '' || isOlder(row.program, version))) this.#sql.exec('update devices set program = ? where id = ?', version, row.id)
    return row
  }

  #holderOf(session: string): DeviceRef | undefined {
    const row = this.#sql
      .exec<{ id: string; name: string | null }>("select claims.device as id, devices.name from claims left join devices on devices.id = claims.device where session = ? and claims.device != ''", session)
      .toArray()[0]
    return row === undefined ? undefined : { id: row.id, name: row.name ?? row.id }
  }

  #writeClaim(session: string, change: Partial<Pick<ClaimRow, 'device' | 'wanted' | 'spec' | 'error' | 'borrowed'>>): void {
    const changed = Number(this.#sql.exec<{ value: string }>("update meta set value = value + 1 where key = 'changed' returning value").toArray()[0]?.value)
    const before = this.#sql.exec<ClaimRow>('select * from claims where session = ?', session).toArray()[0] ?? { session, device: '', changed, wanted: '', spec: '', error: '', borrowed: 0 }
    const row: ClaimRow = { ...before, ...change, changed, borrowed: change.borrowed ?? (change.device === undefined ? before.borrowed : 0) }
    this.#sql.exec(
      'insert into claims (session, device, changed, wanted, spec, error, borrowed) values (?, ?, ?, ?, ?, ?, ?) on conflict (session) do update set device = excluded.device, changed = excluded.changed, wanted = excluded.wanted, spec = excluded.spec, error = excluded.error, borrowed = excluded.borrowed',
      session,
      row.device,
      changed,
      row.wanted,
      row.spec,
      row.error,
      row.borrowed,
    )
    this.#deliver('every machine', JSON.stringify(claimedOf(row)), this.ctx.getWebSockets())
  }

  #liveOtherThan(id: string, name: string): string | undefined {
    return this.#links(id)
      .map((socket) => (socket.deserializeAttachment() as Attachment).name)
      .find((live) => live !== name)
  }

  #startWrite(device: DeviceRef, session: string): { readonly holder: DeviceRef } | { readonly done: () => void } {
    const held = this.#holderOf(session)
    if (held !== undefined && held.id !== device.id) return { holder: held }
    if (held === undefined) this.#writeClaim(session, { device: device.id })
    const writes = this.#writes.get(session) ?? new Set()
    this.#writes.set(session, writes)
    let done = (): void => undefined
    const write = new Promise<void>((resolve) => (done = resolve))
    writes.add(write)
    return {
      done: () => {
        done()
        writes.delete(write)
        if (writes.size === 0) this.#writes.delete(session)
      },
    }
  }

  #isLive(socket: WebSocket): boolean {
    if (socket.readyState !== WebSocket.OPEN) return false
    const pingedAt = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0
    const { connectedAt } = socket.deserializeAttachment() as Attachment
    return Date.now() - Math.max(this.#heardAt.get(socket) ?? 0, pingedAt, connectedAt) <= this.#liveMs
  }

  #closeSilent(sockets: readonly WebSocket[]): void {
    const silent = sockets.filter((socket) => socket.readyState === WebSocket.OPEN && !this.#isLive(socket))
    for (const socket of silent) socket.close(1000, `The relay heard nothing on this socket for ${this.#liveMs / 1000} seconds`)
    const ended = sockets.filter((socket) => socket.readyState !== WebSocket.OPEN && !this.#ended.has(socket))
    for (const socket of ended) this.#ended.add(socket)
    for (const device of new Map(ended.map((socket) => [deviceOf(socket).id, deviceOf(socket)])).values()) this.#tellGone(device)
  }

  #links(device: string): WebSocket[] {
    return this.ctx.getWebSockets(device).filter((socket) => isLink(socket) && this.#isLive(socket))
  }

  #tellGone(device: DeviceRef): void {
    if (this.#links(device.id).length === 0) this.#tellPresence(device, false)
  }

  #tellPresence(device: DeviceRef, connected: boolean): void {
    const others = this.ctx.getWebSockets().filter((socket) => deviceOf(socket).id !== device.id && this.#isLive(socket))
    this.#deliver('every machine', JSON.stringify({ t: 'presence', device, connected } satisfies Presence), others)
  }

  #liveDevices(): DeviceRef[] {
    const live = this.ctx.getWebSockets().filter((socket) => isLink(socket) && this.#isLive(socket))
    return [...new Map(live.map((socket) => [deviceOf(socket).id, deviceOf(socket)])).values()]
  }

  async #watchLinks(): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm()
    if (this.#liveDevices().length > 1 && (alarm === null || alarm > Date.now() + this.#liveMs)) await this.ctx.storage.setAlarm(Date.now() + this.#liveMs)
  }

  override async alarm(): Promise<void> {
    this.#counted('alarm')
    this.#closeSilent(this.ctx.getWebSockets())
    if (this.#boardTimerAt() <= Date.now()) {
      this.#sql.exec('delete from meta where key = ?', BOARD_TIMER)
      this.#boardTimer = Infinity
      await (await this.#hostedBoard()).open()
      runDueTimers(Date.now())
      this.#flushBoard()
    }
    const next = Math.min(nextTimerAt() ?? Infinity, this.#liveDevices().length > 1 ? Date.now() + this.#liveMs : Infinity)
    if (next === Infinity) return
    if (next === nextTimerAt()) await this.#armBoardTimer(next)
    else await this.ctx.storage.setAlarm(next)
  }

  #deliver(device: string, message: string | Uint8Array, sockets = this.ctx.getWebSockets(device).filter(isLink)): boolean {
    this.#closeSilent(sockets)
    const live = sockets.filter((socket) => this.#isLive(socket))
    for (const socket of live) {
      try {
        socket.send(message)
      } catch (error) {
        console.error(`The relay could not send to a socket of ${device}: ${String(error)}`)
      }
    }
    return live.length > 0
  }

  async join(body: unknown, setupCodeSha256: string | undefined): Promise<Reply> {
    this.#counted('join')
    const device = isRecord(body) ? joiningOf(body['device']) : undefined
    const code = isRecord(body) ? body['invite'] : undefined
    if (device === undefined || !isText(code)) return refuse(400, 'invalid', 'A join names the invite and the device with its id, name, os, arch and roots.')
    const codeSha256 = await sha256(code)
    const now = Date.now()
    const invite = this.#sql.exec<{ expires_at: number | null; used_by: string | null; used_at: number | null }>('select expires_at, used_by, used_at from invites where code_sha256 = ?', codeSha256).toArray()[0]
    if (invite === undefined && codeSha256 !== setupCodeSha256) return refuse(403, 'invite_unknown', 'The relay made no invite with that code. Make a new one with Add a machine.')
    const usedBy = invite?.used_by == null ? undefined : this.#sql.exec<{ name: string; removed_at: number | null }>('select name, removed_at from devices where id = ?', invite.used_by).toArray()[0]
    const isRepeat = invite?.used_by === device.id && now - (invite.used_at ?? 0) <= INVITE_MS && usedBy !== undefined && usedBy.removed_at === null
    if (invite?.used_by != null && !isRepeat) {
      return refuse(403, 'invite_used', `The invite already joined ${usedBy?.name ?? invite.used_by} at ${iso(invite.used_at ?? 0)}. Make a new one with Add a machine.`)
    }
    if (!isRepeat && invite?.expires_at != null && now > invite.expires_at) return refuse(403, 'invite_expired', `The invite expired at ${iso(invite.expires_at)}, 10 minutes after it was made. Make a new one with Add a machine.`)
    const live = this.#liveOtherThan(device.id, device.name)
    if (live !== undefined) {
      return refuse(409, 'device_live', `This machine, ${device.name}, has the id of ${live}, which is connected now, as a machine cloned from it is. ${cloneFixFor(device.os)}`)
    }
    const token = base64url(randomBytes(32))
    const tokenSha256 = await sha256(token)
    this.ctx.storage.transactionSync(() => {
      this.#sql.exec(
        `insert into devices (id, name, os, arch, roots, token_sha256, joined_at, seen_at) values (?, ?, ?, ?, ?, ?, ?, ?)
          on conflict (id) do update set name = excluded.name, os = excluded.os, arch = excluded.arch, roots = excluded.roots,
          token_sha256 = excluded.token_sha256, joined_at = excluded.joined_at, seen_at = excluded.seen_at, removed_at = null, program = ''`,
        device.id,
        device.name,
        device.os,
        device.arch,
        JSON.stringify(device.roots),
        tokenSha256,
        now,
        now,
      )
      this.#sql.exec(
        'insert into invites (code_sha256, used_by, used_at) values (?, ?, ?) on conflict (code_sha256) do update set used_by = excluded.used_by, used_at = coalesce(invites.used_at, excluded.used_at)',
        codeSha256,
        device.id,
        now,
      )
    })
    return { status: 200, body: { ...healthOf(this.env), token, device: { id: device.id, name: device.name } } satisfies Joined }
  }

  async authorize(token: string, version: string | null, holder?: string): Promise<{ refused: Reply } | { device: DeviceRef; write?: Write }> {
    this.#counted('authorize')
    const row = this.#deviceOf(await sha256(token), version)
    if (row === undefined) return { refused: refuse(401, 'unknown_token', 'The relay knows no machine with this token. Join it with a link from Add a machine.') }
    if ('olderProgram' in row) return { refused: refuse(426, 'older_program', row.olderProgram) }
    if (row.removed_at !== null) return { refused: refuse(403, 'removed', REMOVED_MESSAGE) }
    const device = { id: row.id, name: row.name }
    if (holder === undefined) return { device }
    const write = this.#startWrite(device, holder)
    if ('holder' in write) return { refused: refuse(409, 'held', `${write.holder.name} holds the session ${holder}.`, { holder: write.holder }) }
    return { device, write: new Write(write.done) }
  }

  override async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname.startsWith(BOARD_PATH)) return await this.#serveBoard(request)
    this.#counted('connect')
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket]
    const opened = new Response(null, { status: 101, webSocket: client })
    const closeWith = (code: number, reason: string): Response => {
      server.accept()
      server.close(code, reason)
      return opened
    }
    const name = request.headers.get('x-anyhost-name') ?? ''
    if (name === '') return reply(refuse(400, 'invalid', 'A connect names its machine in X-Anyhost-Name.'))
    const roots = rootsOf(jsonOf(request.headers.get('x-anyhost-roots')))
    if (roots === undefined) return reply(refuse(400, 'invalid', 'A connect names its machine\'s roots as JSON in X-Anyhost-Roots.'))
    const row = this.#deviceOf(await sha256(tokenOf(request.headers.get('authorization'))), request.headers.get('x-anyhost-version'))
    if (row === undefined) return closeWith(CLOSE_UNKNOWN_TOKEN, 'The relay knows no machine with this token.')
    if ('olderProgram' in row) return closeWith(CLOSE_OLDER_PROGRAM, row.olderProgram)
    if (row.removed_at !== null) return closeWith(CLOSE_REMOVED, REMOVED_REASON)
    const live = this.#liveOtherThan(row.id, name)
    if (live !== undefined) return closeWith(CLOSE_DEVICE_LIVE, `${live.slice(0, 64)} is connected with this machine's id.`)
    const now = Date.now()
    this.#sql.exec('update devices set name = ?, roots = ?, seen_at = ? where id = ?', name, JSON.stringify(roots), now, row.id)
    this.ctx.acceptWebSocket(server, [row.id])
    server.serializeAttachment({ device: row.id, name, origin: new URL(request.url).origin, connectedAt: now, isMachineLink: request.headers.get('x-anyhost-link') === 'machine' } satisfies Attachment)
    const welcome: Welcome = { t: 'welcome', ...healthOf(this.env), device: { id: row.id, name }, changed: this.#changed() }
    server.send(JSON.stringify(welcome))
    if (!isLink(server)) return opened
    for (const device of this.#liveDevices()) if (device.id !== row.id) server.send(JSON.stringify({ t: 'presence', device, connected: true } satisfies Presence))
    this.#deliverWakes(row.id, server)
    this.#tellPresence(welcome.device, true)
    await this.#watchLinks()
    return opened
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (ws.readyState !== WebSocket.OPEN) return
    this.#counted('message')
    this.#heardAt.set(ws, Date.now())
    if (typeof message === 'string') return this.#control(ws, message)
    const bytes = new Uint8Array(message)
    if (bytes[0] === REQUEST) return await this.#request(ws, bytes)
    ws.send(JSON.stringify({ t: 'invalid', message: `The relay reads no binary message of kind ${bytes[0]}.` }))
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    this.#counted('close')
    this.#sql.exec('update devices set seen_at = ? where id = ?', Date.now(), deviceOf(ws).id)
    if (this.#ended.has(ws)) return
    this.#ended.add(ws)
    this.#tellGone(deviceOf(ws))
  }

  override async webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    console.error(`The socket of ${(ws.deserializeAttachment() as Attachment | null)?.name} failed: ${String(error)}`)
  }

  #control(ws: WebSocket, text: string): void {
    const invalid = (message: string): void => ws.send(JSON.stringify({ t: 'invalid', message }))
    let message: unknown
    try {
      message = JSON.parse(text)
    } catch {
      return invalid(`The relay reads no message ${text.slice(0, 100)}.`)
    }
    if (!isRecord(message) || !isText(message['t'])) return invalid('A message is a JSON object that names its type in t.')
    const own = ws.deserializeAttachment() as Attachment
    const from = { id: own.device, name: own.name }
    const { t, to } = message
    if (t === 'welcome' || t === 'claimed' || t === 'offline' || t === 'invalid' || t === 'presence' || t === 'wake') return invalid(`Only the relay sends ${t}.`)
    if (!isText(to)) return invalid(`A ${t} message names the machine it goes to in to.`)
    if (!this.#deliver(to, JSON.stringify({ ...message, from }))) ws.send(JSON.stringify({ t: 'offline', ...('id' in message ? { id: message['id'] } : {}), to }))
  }

  async #request(ws: WebSocket, message: Uint8Array): Promise<void> {
    const send = (answer: Answer, parts: readonly Uint8Array[] = []): void => ws.send(encodeMessage(ANSWER, answer, parts))
    let header: unknown
    let bytes: Uint8Array
    try {
      ;({ header, bytes } = decodeMessage(message))
    } catch (error) {
      return send({ id: null, error: 'invalid', message: `The relay reads no request: ${String(error)}` })
    }
    const id = isRecord(header) && typeof header['id'] === 'number' ? header['id'] : null
    const ops = isRecord(header) ? header['ops'] : undefined
    if (id === null || !Array.isArray(ops)) return send({ id, error: 'invalid', message: 'A request is {id, ops}.' })
    if (ops.length > MAX_OPS) return send({ id, error: 'too_large', message: `A request carries at most ${MAX_OPS} ops, and this one ${ops.length}.` })
    if (bytes.length > MAX_MESSAGE_BYTES) return send({ id, error: 'too_large', message: `A request carries at most ${MAX_MESSAGE_BYTES} bytes, and this one ${bytes.length}.` })
    const sizes = ops.map((op: unknown) => (isRecord(op) && op['op'] === 'put' ? op['size'] : 0))
    if (!sizes.every((size) => Number.isInteger(size) && (size as number) >= 0)) return send({ id, error: 'invalid', message: 'Every put names its size in bytes.' })
    const total = (sizes as number[]).reduce((sum, size) => sum + size, 0)
    if (total !== bytes.length) return send({ id, error: 'invalid', message: `The puts name ${total} bytes, and the request carries ${bytes.length}.` })
    const own = ws.deserializeAttachment() as Attachment
    let at = 0
    const runs = ops.map((op: unknown, index) => {
      const part = bytes.subarray(at, at + (sizes[index] as number))
      at += part.length
      return this.#run(own, op, part).catch((error: unknown): Result => {
        console.error(`The relay failed ${JSON.stringify(op).slice(0, 200)}: ${String(error)}`)
        return { status: 500, error: 'storage', message: String(error) }
      })
    })
    const done = await Promise.all(runs)
    let room = MAX_MESSAGE_BYTES
    const parts: Uint8Array[] = []
    const results: Result[] = []
    for (const result of done) {
      if (!('object' in result)) {
        results.push(result)
        continue
      }
      const { object } = result
      try {
        if (object.size > room) {
          await object.body.cancel()
          results.push({ status: 413, size: object.size, etag: object.etag })
          continue
        }
        parts.push(new Uint8Array(await object.arrayBuffer()))
        room -= object.size
        results.push({ status: 200, etag: object.etag, size: object.size })
      } catch (error) {
        console.error(`The relay failed to read ${object.key}: ${String(error)}`)
        results.push({ status: 500, error: 'storage', message: String(error) })
      }
    }
    send({ id, results }, parts)
  }

  async #run(own: Attachment, value: unknown, bytes: Uint8Array): Promise<Result | Fetched> {
    const invalid = (message: string): Result => ({ status: 400, error: 'invalid', message })
    if (!isRecord(value) || !isText(value['op'])) return invalid('An op names what it does in op.')
    const op = value as Op
    this.#label = `op ${op.op}`
    this.#countOf(this.#label).count += 1
    const device = { id: own.device, name: own.name }
    switch (op.op) {
      case 'get': {
        if (!isText(op.key)) return invalid('A get names its key.')
        const unless: unknown = op.if
        if (unless !== undefined && !(isRecord(unless) && isText(unless['noneMatch']))) return invalid('A get\'s if is {"noneMatch":"<etag>"}.')
        const object: R2Object | R2ObjectBody | null = await this.env.BUCKET.get(op.key, op.if === undefined ? {} : { onlyIf: { etagDoesNotMatch: op.if.noneMatch } })
        if (object === null) return { status: 404 }
        return 'body' in object ? { object } : { status: 304, etag: object.etag }
      }
      case 'put': {
        if (!isText(op.key)) return invalid('A put names its key.')
        const condition: unknown = op.if
        if (condition !== undefined && !(isRecord(condition) && (condition['none'] === '*' || isText(condition['match'])))) return invalid('A put\'s if is {"none":"*"} or {"match":"<etag>"}.')
        if (op.holder !== undefined && !isText(op.holder)) return invalid('A put\'s holder names a session.')
        const write = op.holder === undefined ? undefined : this.#startWrite(device, op.holder)
        if (write !== undefined && 'holder' in write) return { status: 409, holder: write.holder }
        const written = await conditionalPut(this.env.BUCKET, op.key, bytes, new Headers(op.if === undefined ? {} : conditionHeaders(op.if))).finally(write?.done)
        if ('stored' in written) return { status: 200, etag: written.stored.etag }
        return written.etag === undefined ? { status: 412 } : { status: 412, etag: written.etag }
      }
      case 'list': {
        if (typeof op.prefix !== 'string') return invalid('A list names its prefix.')
        const page = await this.env.BUCKET.list({ prefix: op.prefix, limit: MAX_KEYS, ...(isText(op.cursor) ? { cursor: op.cursor } : {}) })
        const objects = page.objects.map(({ key, size, uploaded, etag }) => ({ key, size, uploaded: uploaded.getTime(), etag }))
        return page.truncated ? { status: 200, objects, cursor: page.cursor } : { status: 200, objects }
      }
      case 'delete': {
        if (!Array.isArray(op.keys) || !op.keys.every(isText) || op.keys.length > MAX_KEYS) return invalid(`A delete names up to ${MAX_KEYS} keys.`)
        if (op.holder !== undefined && !isText(op.holder)) return invalid('A delete\'s holder names a session.')
        const held = op.holder === undefined ? undefined : this.#holderOf(op.holder)
        if (held !== undefined && held.id !== device.id) return { status: 409, holder: held }
        if (op.keys.length > 0) await this.env.BUCKET.delete([...op.keys])
        return { status: 200 }
      }
      case 'claim': {
        if (!isText(op.session) || typeof op.take !== 'boolean') return invalid('A claim names its session and whether it takes it from another machine.')
        const condition: unknown = op.if
        if (condition !== undefined && !(isRecord(condition) && condition['gone'] === true)) return invalid('A claim\'s if is {"gone":true}.')
        if (op.borrow !== undefined && op.borrow !== true) return invalid('A claim\'s borrow is true or left out.')
        return await this.#claim(device, op.session, op.take, op.if, op.borrow === true)
      }
      case 'want': {
        if (!isText(op.session) || typeof op.device !== 'string') return invalid('A want names its session and the machine it wants it on in device, or "" for none.')
        if (op.spec !== undefined && !isRecord(op.spec)) return invalid('A want\'s spec is a JSON object.')
        if (op.error !== undefined && typeof op.error !== 'string') return invalid('A want\'s error is a text.')
        const unless: unknown = op.if
        if (unless !== undefined && !(isRecord(unless) && typeof unless['wanted'] === 'string')) return invalid('A want\'s if is {"wanted":"<the machine it wants the session on now>"}.')
        const wanted = this.#sql.exec<{ wanted: string }>('select wanted from claims where session = ?', op.session).toArray()[0]?.wanted ?? ''
        if (op.if !== undefined && op.if.wanted !== wanted) return { status: 409, wanted }
        this.#writeClaim(op.session, { wanted: op.device, spec: op.spec === undefined ? '' : JSON.stringify(op.spec), error: op.error ?? '' })
        return { status: 200 }
      }
      case 'claims': {
        if (op.prefix !== undefined && typeof op.prefix !== 'string') return invalid('A claims names the start of the sessions it asks for in prefix.')
        const rows = this.#sql
          .exec<{ session: string; id: string; name: string | null }>(
            "select session, claims.device as id, devices.name from claims left join devices on devices.id = claims.device where session >= ?1 and session < ?1 || x'ff' and claims.device != ''",
            op.prefix ?? '',
          )
          .toArray()
        return { status: 200, claims: Object.fromEntries(rows.map(({ session, id, name }) => [session, { id, name: name ?? id } satisfies DeviceRef])) }
      }
      case 'changes': {
        if (!Number.isInteger(op.since) || op.since < 0) return invalid('A changes names in since the last change number it holds.')
        const rows = this.#sql.exec<ClaimRow>('select * from claims where changed > ? order by changed limit ?', op.since, MAX_KEYS).toArray()
        return { status: 200, changes: rows.map(claimedOf), last: this.#changed() }
      }
      case 'forget': {
        if (!isText(op.session)) return invalid('A forget names its session.')
        if (op.borrow !== undefined && op.borrow !== true) return invalid('A forget\'s borrow is true or left out.')
        const held = this.#holderOf(op.session)
        if (held === undefined) return { status: 200 }
        if (held.id !== device.id) return { status: 409, holder: held }
        if (op.borrow === true && !this.#isBorrowed(op.session)) return { status: 200 }
        this.#writeClaim(op.session, { device: '' })
        return { status: 200 }
      }
      case 'devices': {
        const rows = this.#sql.exec<DeviceRow>('select * from devices order by name').toArray()
        const devices = rows.map(({ id, name, os, arch, roots, seen_at, removed_at, program }) => ({
          id,
          name,
          os,
          arch,
          roots: JSON.parse(roots) as Roots,
          connected: this.#links(id).length > 0,
          seenAt: iso(seen_at),
          ...(removed_at === null ? {} : { removedAt: iso(removed_at) }),
          program,
        }))
        return { status: 200, devices }
      }
      case 'invite': {
        const code = inviteCode()
        const expiresAt = Date.now() + INVITE_MS
        this.#sql.exec('insert into invites (code_sha256, made_by, expires_at) values (?, ?, ?)', await sha256(code), device.id, expiresAt)
        return { status: 200, link: `${own.origin}/v1/join#${code}`, expiresAt: iso(expiresAt) }
      }
      case 'remove': {
        if (!isText(op.device)) return invalid('A remove names the device id.')
        const row = this.#sql.exec<{ name: string; removed_at: number | null }>('select name, removed_at from devices where id = ?', op.device).toArray()[0]
        if (row === undefined) return { status: 404, error: 'unknown_device', message: `No machine with the id ${op.device} is joined.` }
        if (row.removed_at !== null) return { status: 200 }
        this.#sql.exec('update devices set removed_at = ? where id = ?', Date.now(), op.device)
        const sockets = this.ctx.getWebSockets(op.device)
        for (const socket of sockets) socket.close(CLOSE_REMOVED, REMOVED_REASON)
        if (sockets.length > 0) this.#tellGone({ id: op.device, name: row.name })
        return { status: 200 }
      }
      default:
        return invalid(`The relay runs no op ${String((op as { op: unknown }).op)}.`)
    }
  }

  #isBorrowed(session: string): boolean {
    return this.#sql.exec<{ borrowed: number }>('select borrowed from claims where session = ?', session).toArray()[0]?.borrowed === 1
  }

  async #claim(device: DeviceRef, session: string, take: boolean, condition: TakeCondition | undefined, borrow: boolean): Promise<Result> {
    const held = this.#holderOf(session)
    if (borrow && held?.id === device.id) return { status: 409, holder: held }
    const isTaken = held !== undefined && held.id !== device.id
    const isLive = isTaken && this.#links(held.id).length > 0
    if (isTaken && (!take || (condition !== undefined && isLive))) return { status: 409, holder: held }
    if (held?.id !== device.id || take || this.#isBorrowed(session)) this.#writeClaim(session, { device: device.id, borrowed: borrow ? 1 : 0 })
    if (!take) return { status: 200, told: true }
    await Promise.all(this.#writes.get(session) ?? [])
    const isUntold = isTaken && !isLive && this.#sql.exec('select id from devices where id = ? and removed_at is null', held.id).toArray().length > 0
    return isUntold ? { status: 200, previous: held, told: false } : { status: 200, told: true }
  }

  #changed(): number {
    return Number(this.#sql.exec<{ value: string }>("select value from meta where key = 'changed'").toArray()[0]?.value ?? 0)
  }
}
