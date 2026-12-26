import { Database } from 'bun:sqlite'
import type { CmodInterfaces } from 'claude-code'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statfsSync, statSync, type Stats } from 'node:fs'
import { open, stat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { BATCHES, MAX_KEYS, MAX_MESSAGE_BYTES, MAX_OPS, type BatchFrame, type ByteRange, type Claimed, type DeviceRef, type HotFrame, type Listed } from '../../relay/protocol.ts'
import type { Backup } from './backup.ts'
import { followHolders, type Holders } from './claims.ts'
import { captureCode, partPath, restoreCode, type CodeCapture } from './code.ts'
import { devicesOf, sessionFolders, stateFolder, type DataFolder, type Device, type MachineRoots } from './device.ts'
import { isCodeKept, keepCodeFile, keptCodeOf, partsIn, readCodeFile, recordKeptCode } from './kept.ts'
import type { Call, Read, ReadsKept, Relay } from './relay.ts'
import { relocate } from './relocate.ts'
import { Replay } from './sessions.ts'
import { marksInCopy, type Marks } from './shared.ts'
import { cutsOf, filesOf, type ProjectEntries, projectEntriesOnce, filesUnder, firstUuidIn, forkedTranscript, forkIn, forkStartsIn, historyOf, isTemporary, isUnkept, linesFiles, NAMED_RANK, namedIn, namesFork, oneLine, ownerOf, parentOf, piecesFrom, RENAMED_RANK, summarize, SUMMARY_RULES, transcriptOf, transcribedIn, transcriptsOn, uuidsIn, factsOf, type Facts, type Fork, type Summary, type Tool } from './transcript.ts'

export const FRAME_BYTES = 64 * 2 ** 20
const SCAN_READ_BYTES = 2 ** 20
const HEAVY_UPLOAD_BYTES = 2 ** 20
const FORK_BYTES = 512 * 2 ** 20
export const CODE_PIECE_BYTES = 128 * 2 ** 10
export const CODE_PIECES = 4
const CODE_EVERY_MS = 60_000
export const RECENT_MS = 86_400_000
export const SEAL_EVERY_MS = 60 * 60_000
const SEAL_WAIT_PASSES = 60
const SWEEP_BATCH = 1000
const REQUESTS_AHEAD = 16
const TAIL_BYTES = 32
const COMPACT_LAG_MS = 7 * 24 * 60 * 60_000
export const PIECE_BYTES = 2 ** 30
const OLDEST_SCHEMA = 4
type Migration = readonly [table: string, column: string, type: string] | { readonly droppedTable: string } | { readonly droppedColumn: readonly [table: string, column: string] } | { readonly forgottenTool: string }
const MIGRATIONS: readonly (readonly Migration[])[] = [
  [
    ['journals', 'compacted_end', 'integer not null default 0'],
    ['journals', 'compacted_kept', 'integer not null default 0'],
    ['journals', 'compact_after', 'integer not null default 0'],
    ['journals', 'replaced', 'integer not null default 0'],
  ],
  [['sessions', 'last_said', "text not null default ''"]],
  [['sessions', 'titled', 'integer not null default 0']],
  [['sessions', 'last_prompt_at', "text not null default ''"]],
  [['sessions', 'source', "text not null default ''"]],
  [{ droppedTable: 'hook_states' }, { droppedTable: 'borrowed' }],
  [
    ['holders', 'wanted', "text not null default ''"],
    ['holders', 'spec', "text not null default ''"],
    ['holders', 'error', "text not null default ''"],
  ],
  [
    ['journals', 'sealed_at', 'integer not null default 0'],
    ['rewrites', 'rules', 'integer not null default 1'],
  ],
  [{ droppedTable: 'chunks' }],
  [{ droppedTable: 'slots' }],
  [['sessions', 'metadata', "text not null default ''"]],
  [{ droppedColumn: ['journals', 'untold'] }],
  [['sessions', 'parent', "text not null default ''"]],
  [{ droppedColumn: ['bucket', 'shared_chunks'] }, { droppedTable: 'borrowed_claims' }],
  [['sessions', 'repo_url', "text not null default ''"]],
  [['sessions', 'instance', "text not null default ''"]],
  [{ forgottenTool: 'codex' }],
  [['sessions', 'roles', "text not null default ''"]],
  [['journals', 'let_go', 'integer not null default 0']],
]
const SESSION_TABLES = ['files', 'stored_chunks', 'doomed_chunks', 'rewrites', 'holders', 'index_changes', 'kept_code', 'backed_up', 'journals', 'sessions'] as const
const SCHEMA = OLDEST_SCHEMA + MIGRATIONS.length

export type Role = { readonly name: string; readonly color: string }
export type IndexedSession = {
  readonly id: string
  readonly tool: Tool
  readonly title: string
  readonly named?: boolean
  readonly firstPrompt: string
  readonly cwd: string
  readonly repo: string
  readonly repoUrl?: string
  readonly repoFolder: string
  readonly entrypoint: string
  readonly lastSaid: string
  readonly lastActivity: string
  readonly lastPromptAt: string
  readonly source: string
  readonly instance?: string
  readonly roles?: readonly Role[]
  readonly size: number
  readonly deleted: boolean
  readonly board?: boolean
} & Facts
export type Code = { readonly captureCode: typeof captureCode; readonly restoreCode: typeof restoreCode }
export type Repository = NonNullable<ReturnType<CmodInterfaces['cmod/Sessions']['methods']['repository']>>
export type Capture = Code & {
  readonly repositoryOf: (place: { readonly session?: string; readonly folder: string }) => Promise<(Repository & { readonly instance?: string }) | null | undefined>
  readonly relay: Relay
  readonly marks: Marks
  readonly db: Database
  readonly device: Device
  readonly roots: MachineRoots
  readonly hashers: Map<string, Bun.CryptoHasher>
  readonly codeRuns: Map<string, Promise<Error | undefined>>
  readonly codeWaiting: Map<string, { readonly folder: string; readonly code: CodeCapture }>
  readonly codeStale: Set<string>
  readonly codeReadAt: Map<string, number>
  readonly codeLater: Map<string, ReturnType<typeof setTimeout>>
  readonly codeEveryMs: number
  readonly readsCode: boolean
  readonly compactLagMs: number
  readonly diskOf: (folder: string) => Disk
  readonly pieceBytes: number
  readonly backup: () => Backup
  readonly codeSkipped: Set<string>
  readonly sealWaits: Map<string, { readonly failures: number; passes: number }>
  readonly missingFolders: Set<string>
  readonly onCode: (session: string, tool: Tool, folder: string) => void
  readonly onReleased: (session: string, holder: string) => void
  readonly holders: Holders
  dataFolders: readonly DataFolder[]
  lastIndex: string
  keptIndex?: Promise<readonly IndexedSession[]> | undefined
  readonly isJournaled: Map<string, boolean>
}
export type Problems = { set(key: string, error: unknown): void; clear(key: string): void }
export type Disk = { readonly free: number; readonly size: number }
class NoRoom extends Error {}

const diskUnder = (folder: string): Disk => {
  const { bavail, blocks, bsize } = statfsSync(folder)
  return { free: bavail * bsize, size: blocks * bsize }
}
export type RecordHeader = {
  readonly device: string
  readonly checkout?: string
  readonly path: string
  readonly at: number
  readonly size: number
  readonly after: { readonly size: number; readonly sha256: string } | null
  readonly base?: string
  readonly chunks?: ChunkList
  readonly fork?: Fork
}
export type ChunkList = readonly (readonly [sha256: string, size: number])[]
export type Frame = { readonly key: string; readonly start: number; readonly end?: number; readonly size: number; readonly uploaded?: number; readonly written?: number; readonly position?: number }

const frameId = (frame: Frame): string => (frame.position === undefined ? frame.key : `${frame.key}@${frame.position}`)
export type FileState = { readonly session: string; readonly path: string; readonly journalSize: number; readonly localSize: number; readonly tail: Uint8Array; readonly sha256: string; readonly mtime: number }
export type Journal = { readonly session: string; readonly tool: Tool; readonly end: number; readonly sealed: number; readonly writtenAt: number; readonly stopped: string; readonly holder: string }

type FileRow = { session: string; path: string; journal_size: number; local_size: number; tail: Uint8Array; sha256: string; mtime: number }
type JournalRow = { session: string; tool: Tool; end: number; sealed: number; written_at: number; stopped: string; holder: string }
type SessionRow = { id: string; tool: Tool; title: string; title_rank: number; first_prompt: string; cwd: string; repo: string; repo_url: string; repo_folder: string; entrypoint: string; last_said: string; last_activity: string; last_prompt_at: string; source: string; metadata: string; parent: string; instance: string; roles: string; size: number }
type Source = { readonly size: number; readonly mtime: number; read(from: number, to: number): Promise<Uint8Array> }
type Change = { readonly header: RecordHeader; readonly bytes: Uint8Array; readonly region?: { readonly from: number; readonly to: number }; readonly state: FileState; readonly hasher: Bun.CryptoHasher; readonly isPartial: boolean }

const blocksOf = (change: Change): AsyncIterable<Uint8Array> | Iterable<Uint8Array> => (change.region === undefined ? [change.bytes] : wholeLinesIn(change.header.path, change.region.from, change.region.to))

export function openDatabase(folder = stateFolder()): Database {
  mkdirSync(folder, { recursive: true })
  const db = new Database(join(folder, 'anyhost.db'))
  db.run('pragma busy_timeout = 5000')
  db.run('pragma journal_mode = wal')
  db.run("create table if not exists bucket (name text not null, url text not null default '')")
  const version = versionOf(db)
  if (version > SCHEMA) {
    db.close()
    throw new Error(`${join(folder, 'anyhost.db')} is a database of a newer anyhost, at version ${version}, and this anyhost reads version ${SCHEMA}, so it changes nothing there. Update anyhost on this machine.`)
  }
  if (version < OLDEST_SCHEMA) startOver(db)
  makeTables(db)
  return db
}

export const readsKeptIn = (db: Database): ReadsKept => ({
  reads: () =>
    db
      .query<{ key: string; status: number; etag: string; bytes: Uint8Array }, []>('select key, status, etag, bytes from relay_reads')
      .all()
      .map(({ key, status, etag, bytes }): [string, Read] => [key, status === 404 ? { status: 404 } : { status: 200, etag, size: bytes.length, bytes }]),
  keep: (key, read) => void db.run('insert or replace into relay_reads (key, status, etag, bytes) values (?, ?, ?, ?)', [key, read.status, 'etag' in read ? read.etag : '', 'bytes' in read ? read.bytes : new Uint8Array()]),
})

export const keptAnswer = <T>(db: Database, name: string): { readonly last: T | undefined; readonly keep: (value: T) => void } => {
  const row = db.query<{ json: string }, [string]>('select json from kept_answers where name = ?').get(name)
  return { last: row === null ? undefined : (JSON.parse(row.json) as T), keep: (value) => void db.run('insert or replace into kept_answers (name, json) values (?, ?)', [name, JSON.stringify(value)]) }
}

const versionOf = (db: Database): number => db.query<{ user_version: number }, []>('pragma user_version').get()?.user_version ?? 0

function startOver(db: Database): void {
  for (const table of ['files', 'sessions', 'journals', 'line_offsets', 'holders', 'holders_changed', 'index_changed', 'index_changes', 'index_pruned', 'chunks', 'rewrites', 'relay_reads', 'kept_answers', 'key_values', 'kept_code', 'backed_up']) db.run(`drop table if exists ${table}`)
  for (const folder of ['code', 'spool', 'bases']) rmSync(join(dirname(db.filename), folder), { recursive: true, force: true })
  db.run(`pragma user_version = ${OLDEST_SCHEMA}`)
}

const IS_TRANSCRIPT_PATH = "(path like '%.jsonl' or path like '%.jsonl.zst')"

const INDEX_CHANGES = [
  ['sessions_added', 'insert on sessions', 'new.id'],
  ['sessions_changed', 'update on sessions', 'new.id'],
  ['sessions_removed', 'delete on sessions', 'old.id'],
  ['files_added', 'insert on files', 'new.session'],
  ['files_kept', "update of sha256 on files when (old.sha256 = '') != (new.sha256 = '')", 'new.session'],
  ['files_removed', 'delete on files', 'old.session'],
] as const

function makeTables(db: Database): void {
  db.run(`create table if not exists journals (
    session text primary key, tool text not null, end integer not null default 0, sealed integer not null default 0,
    written_at integer not null default 0, stopped text not null default '', holder text not null default '')`)
  db.run(`create table if not exists files (
    session text not null, path text not null, journal_size integer not null default 0, local_size integer not null default 0,
    tail blob not null default x'', sha256 text not null default '', mtime integer not null default 0, primary key (session, path))`)
  db.run('create index if not exists files_by_path on files (path)')
  db.run('create index if not exists files_by_mtime on files (mtime)')
  db.run(`create index if not exists files_transcripts on files (session, path, sha256) where ${IS_TRANSCRIPT_PATH}`)
  db.run('create table if not exists line_offsets (path text primary key, offset integer not null)')
  db.run(`create table if not exists sessions (
    id text primary key, tool text not null, title text not null default '', title_rank integer not null default 0, first_prompt text not null default '',
    cwd text not null default '', repo text not null default '', repo_folder text not null default '', entrypoint text not null default '',
    last_activity text not null default '', size integer not null default 0)`)
  db.run('create table if not exists holders (session text primary key, device text not null)')
  db.run('create table if not exists holders_changed (changed integer not null)')
  db.run('create table if not exists fork_starts (uuid text not null, path text not null, primary key (uuid, path))')
  db.run('create table if not exists stored_chunks (session text not null, name text not null, primary key (session, name))')
  db.run('create table if not exists doomed_chunks (session text not null, name text not null, at integer not null, primary key (session, name))')
  db.run("create table if not exists rewrites (session text primary key, done integer not null default 0, at integer not null default 0, ops integer not null default 0, failure text not null default '')")
  db.run('create table if not exists kept_code (session text primary key, end integer not null, json text not null)')
  db.run('create table if not exists backed_up (session text primary key, end integer not null)')
  db.run("create table if not exists relay_reads (key text primary key, status integer not null, etag text not null default '', bytes blob not null default x'')")
  db.run('create table if not exists kept_answers (name text primary key, json text not null)')
  db.run('create table if not exists key_values (store text not null, key text not null, value text not null, at integer not null, device text not null, removed integer not null default 0, pushed integer not null default 0, primary key (store, key))')
  db.run('insert into holders_changed (changed) select 0 where not exists (select 1 from holders_changed)')
  db.run('create table if not exists index_changed (changed integer not null)')
  db.run('insert into index_changed (changed) select 0 where not exists (select 1 from index_changed)')
  db.run('create table if not exists index_changes (session text primary key, changed integer not null)')
  db.run('create table if not exists index_pruned (below integer not null)')
  db.run('insert into index_pruned (below) select 0 where not exists (select 1 from index_pruned)')
  for (const [name, change, session] of INDEX_CHANGES) {
    db.run(`create trigger if not exists ${name} after ${change} begin update index_changed set changed = changed + 1; end`)
    db.run(`create trigger if not exists ${name}_by_session after ${change} begin insert into index_changes (session, changed) values (${session}, (select changed from index_changed)) on conflict (session) do update set changed = excluded.changed; end`)
  }
  db.transaction(() => {
    for (const migration of MIGRATIONS.flat()) {
      if ('droppedTable' in migration) {
        db.run(`drop table if exists ${migration.droppedTable}`)
        continue
      }
      if ('forgottenTool' in migration) {
        const forgotten = "select id from sessions where tool = ?1 union select session from journals where tool = ?1"
        for (const table of SESSION_TABLES) db.query(`delete from ${table} where ${table === 'sessions' ? 'id' : 'session'} in (${forgotten})`).run(migration.forgottenTool)
        continue
      }
      if ('droppedColumn' in migration) {
        const [table, column] = migration.droppedColumn
        if (db.query('select 1 from pragma_table_info(?) where name = ?').get(table, column) !== null) db.run(`alter table ${table} drop column ${column}`)
        continue
      }
      const [table, column, type] = migration
      if (db.query('select 1 from pragma_table_info(?) where name = ?').get(table, column) === null) db.run(`alter table ${table} add column ${column} ${type}`)
    }
    db.run(`pragma user_version = ${SCHEMA}`)
  }).immediate()
}

export type CountedRelay = { readonly url: string; readonly bucket: string }

export const countedRelay = (db: Database): CountedRelay | undefined => db.query<CountedRelay, []>('select url, name as bucket from bucket').get() ?? undefined

const isSameRelay = (counted: CountedRelay | undefined, url: string, bucket: string): boolean =>
  counted === undefined || (counted.bucket === bucket && (counted.url === '' || counted.url === url))

function useRelay(db: Database, url: string, bucket: string): boolean {
  const isOther = !isSameRelay(countedRelay(db), url, bucket)
  if (isOther) {
    startOver(db)
    makeTables(db)
  }
  db.transaction(() => {
    db.run('delete from bucket')
    db.query('insert into bucket (name, url) values (?, ?)').run(bucket, url)
  })()
  return isOther
}

export function openCapture(
  relay: Relay,
  device: Device,
  roots: MachineRoots,
  {
    db = openDatabase(),
    marks = marksInCopy(relay),
    code = { captureCode, restoreCode },
    repositoryOf = async () => null,
    onCode = () => undefined,
    onReleased = () => undefined,
    onPlaced = () => undefined,
    onOtherRelay = () => undefined,
    codeEveryMs = CODE_EVERY_MS,
    readsCode = true,
    compactLagMs = COMPACT_LAG_MS,
    diskOf = diskUnder,
    pieceBytes = PIECE_BYTES,
    backup = () => {
      throw new Error('This process opened no backup, so it reads no session from it.')
    },
  }: {
    readonly db?: Database
    readonly marks?: Marks
    readonly code?: Code
    readonly repositoryOf?: Capture['repositoryOf']
    readonly onCode?: Capture['onCode']
    readonly onReleased?: Capture['onReleased']
    readonly onPlaced?: (changes: readonly Claimed[]) => void
    readonly onOtherRelay?: (url: string, bucket: string) => void
    readonly codeEveryMs?: number
    readonly readsCode?: boolean
    readonly compactLagMs?: number
    readonly diskOf?: Capture['diskOf']
    readonly pieceBytes?: number
    readonly backup?: Capture['backup']
  } = {},
): Capture {
  relay.on('welcome', ({ bucket }) => {
    if (useRelay(db, relay.url, bucket)) onOtherRelay(relay.url, bucket)
  })
  const capture: Capture = {
    ...code, repositoryOf, relay, marks, db, device, roots, hashers: new Map(), codeRuns: new Map(), codeWaiting: new Map(), codeStale: new Set(), codeReadAt: new Map(), codeLater: new Map(), codeEveryMs, readsCode, compactLagMs, diskOf, pieceBytes, backup, codeSkipped: new Set(), sealWaits: new Map(), missingFolders: new Set(), onCode, onReleased,
    holders: followHolders(relay, db, async (changes) => {
      onPlaced(changes)
      await releaseTaken(capture, changes).catch((error: unknown) => console.error(`${new Date().toISOString()} anyhost could not stop capturing the sessions another machine took: ${String(error)}`))
    }),
    dataFolders: [], lastIndex: '', isJournaled: new Map(),
  }
  return capture
}

function releasedTo(capture: Capture, session: string, holder: DeviceRef, reason: string, tool?: Tool): void {
  holdElsewhere(capture.db, session, holder.name, reason, tool)
  capture.onReleased(session, holder.name)
}

async function releaseTaken(capture: Capture, changes: readonly Claimed[]): Promise<void> {
  const { db, device, relay } = capture
  const taken = changes.filter(({ session, device: holder }) => holder !== '' && holder !== device.id && journalOf(db, session)?.holder === '')
  if (taken.length === 0) return
  const devices = await devicesOf(relay)
  for (const { session, device: holder } of taken) {
    const name = devices.get(holder)?.name ?? holder
    if (journalOf(db, session)?.holder === '') releasedTo(capture, session, { id: holder, name }, `${new Date().toISOString()} ${name} took the session ${session} over, so ${device.name} stops capturing it.`)
  }
}


export const isCodePart = (path: string): boolean => path.startsWith('anyhost:code/')

export const isTranscript = (path: string, roots: MachineRoots): boolean => {
  const owner = ownerOf(path, roots)
  return owner !== undefined && 'isTranscript' in owner && owner.isTranscript
}

const position = (at: number): string => String(at).padStart(16, '0')
export const journalPrefix = (session: string): string => `journals/${session}/`
const BACKUP_MARK = /^backup\/(\d+)$/
const FROM_MARK = /^from\/(\d+)$/
export const backupMarkOf = (session: string, at: number): string => `${journalPrefix(session)}backup/${position(at)}`
const fromMarkOf = (session: string, at: number): string => `${journalPrefix(session)}from/${position(at)}`
const marksOf = (session: string, listed: readonly Listed[], mark: RegExp): string[] => listed.flatMap(({ key }) => (mark.test(key.slice(journalPrefix(session).length)) ? [key] : [])).sort()

function originIn(session: string, listed: readonly Listed[]): number {
  return Math.max(0, ...[...marksOf(session, listed, BACKUP_MARK), ...marksOf(session, listed, FROM_MARK)].map((key) => Number(key.split('/').at(-1))))
}

const sealedKey = (session: string, start: number, end: number): string => `${journalPrefix(session)}sealed/${position(start)}-${position(end)}.zst`
const rewrittenName = (start: number, end: number, written: number): string => `${position(start)}-${position(end)}-${position(written)}.zst`
const isCompacted = (frame: Frame): boolean => frame.key.includes('/compacted/')
const REWRITE_RULES = 6

const C = zlib.constants
const ZSTD_CHUNK_BYTES = 2 ** 20
const zstdCompress = (bytes: Uint8Array, options: zlib.ZstdOptions): Promise<Buffer> => promisify(zlib.zstdCompress)(bytes, { ...options, chunkSize: ZSTD_CHUNK_BYTES })
const zstdDecompress = (bytes: Uint8Array, options: zlib.ZstdOptions): Promise<Buffer> => promisify(zlib.zstdDecompress)(bytes, { ...options, chunkSize: ZSTD_CHUNK_BYTES })
export const compressHot = (body: Uint8Array): Promise<Uint8Array> => zstdCompress(body, { params: { [C.ZSTD_c_compressionLevel]: 3, [C.ZSTD_c_checksumFlag]: 1 } })
const compressSealed = (body: Uint8Array): Promise<Uint8Array> =>
  zstdCompress(body, { params: { [C.ZSTD_c_compressionLevel]: 9, [C.ZSTD_c_windowLog]: 27, [C.ZSTD_c_enableLongDistanceMatching]: 1, [C.ZSTD_c_checksumFlag]: 1 } })
export const decompress = (frame: Uint8Array): Promise<Uint8Array> => zstdDecompress(frame, { params: { [C.ZSTD_d_windowLogMax]: 27 } })
const DELTA_WINDOW_LOG = 24
type DeltaChunk = { readonly size: number; readonly from?: number; readonly to?: number }

async function* deltaChunksOf(delta: Uint8Array, base: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < delta.length; ) {
    const newline = delta.indexOf(10, at)
    if (newline < 0) throw new Error(`The delta ends inside a chunk's header at byte ${at}.`)
    const { size, from, to } = JSON.parse(new TextDecoder().decode(delta.subarray(at, newline))) as DeltaChunk
    const compressed = delta.subarray(newline + 1, newline + 1 + size)
    yield await zstdDecompress(compressed, { params: { [C.ZSTD_d_windowLogMax]: DELTA_WINDOW_LOG }, ...(from === undefined ? {} : { dictionary: base.subarray(from, to) }) })
    at = newline + 1 + size
  }
}

export const decompressDelta = async (delta: Uint8Array, base: Uint8Array): Promise<Uint8Array> => Buffer.concat(await Array.fromAsync(deltaChunksOf(delta, base)))

const baseKey = (name: string): string => `bases/${name}`
export const basesOf = (db: Database): string => join(dirname(db.filename), 'bases')

export async function downloadBase(relay: Relay, folder: string, name: string): Promise<Uint8Array> {
  const kept = join(folder, name)
  const isKept = existsSync(kept)
  const got = isKept ? undefined : await relay.runOne({ op: 'get', key: baseKey(name) })
  if (got !== undefined && got.status !== 200) throw new Error(`A record of the journal names the base ${name}, and the bucket holds no ${baseKey(name)}.`)
  const bytes = got === undefined ? new Uint8Array(readFileSync(kept)) : got.bytes
  const base = await decompress(bytes)
  const found = sha256(base)
  if (found !== name) {
    rmSync(kept, { force: true })
    throw new Error(`${isKept ? kept : baseKey(name)} decompresses to bytes of sha256 ${found}, not the ${name} its name says.`)
  }
  if (!isKept) await Bun.write(kept, bytes)
  return base
}

const CHUNKS_AHEAD = 4
export const chunksPrefix = (session: string): string => `chunks/${session}/`
export const chunkKey = (session: string, name: string): string => `${chunksPrefix(session)}${name}`
const DOOM_MS = 24 * 60 * 60_000
type ChunkHead = { readonly base?: string }
export type ChunkReader = (name: string) => Promise<Uint8Array>
type ChunksRead = Set<string>

export function chunkReader(relay: Relay, session: string, read?: ChunksRead): ChunkReader {
  const bases = new Map<string, Promise<Uint8Array>>()
  const asBase = (name: string): Promise<Uint8Array> => {
    const known = bases.get(name) ?? fetched(name)
    bases.set(name, known)
    return known
  }
  const fetched = async (name: string): Promise<Uint8Array> => {
    const got = await relay.runOne({ op: 'get', key: chunkKey(session, name) })
    if (got.status !== 200) throw new Error(`A record names the chunk ${name}, and the bucket holds no ${chunkKey(session, name)}.`)
    read?.add(name)
    const newline = got.bytes.indexOf(10)
    if (newline < 0) throw new Error(`${chunkKey(session, name)} has no header line.`)
    const { base } = JSON.parse(new TextDecoder().decode(got.bytes.subarray(0, newline))) as ChunkHead
    const body = got.bytes.subarray(newline + 1)
    const bytes = base === undefined ? await decompress(body) : await zstdDecompress(body, { params: { [C.ZSTD_d_windowLogMax]: DELTA_WINDOW_LOG }, dictionary: await asBase(base) })
    const found = sha256(bytes)
    if (found !== name) throw new Error(`${chunkKey(session, name)} decompresses to bytes of sha256 ${found}, not the ${name} its name says.`)
    return bytes
  }
  return fetched
}

export async function* chunksIn(read: ChunkReader, chunks: ChunkList): AsyncGenerator<Uint8Array> {
  const ahead: Promise<Uint8Array>[] = []
  let next = 0
  const fill = (): void => {
    for (; next < chunks.length && ahead.length < CHUNKS_AHEAD; next += 1) {
      const [name, size] = chunks[next] ?? ['', 0]
      const bytes = read(name).then((found) => {
        if (found.length !== size) throw new Error(`The chunk ${name} holds ${found.length} bytes, and its record says ${size}.`)
        return found
      })
      void bytes.catch(() => undefined)
      ahead.push(bytes)
    }
  }
  fill()
  for (let first = ahead.shift(); first !== undefined; first = ahead.shift()) {
    fill()
    yield await first
  }
}

export async function bytesOfChunks(read: ChunkReader, header: Pick<RecordHeader, 'chunks' | 'fork'>): Promise<Uint8Array> {
  const bytes = Buffer.concat(await Array.fromAsync(chunksIn(read, header.chunks ?? [])))
  return header.fork === undefined ? bytes : (await forkedTranscript(bytes, header.fork)).bytes
}

export const CHUNKED_FROM = 2 ** 20
const CHUNK_PUTS_AT_ONCE = 4
const WHOLE_CHUNK = new TextEncoder().encode('{}\n')
type Piece = { readonly bytes: Uint8Array; readonly against?: Uint8Array }

const compressChunk = (bytes: Uint8Array): Promise<Uint8Array> =>
  zstdCompress(bytes, { params: { [C.ZSTD_c_compressionLevel]: 9, [C.ZSTD_c_windowLog]: DELTA_WINDOW_LOG, [C.ZSTD_c_enableLongDistanceMatching]: 1, [C.ZSTD_c_checksumFlag]: 1 } })
const compressAgainst = (bytes: Uint8Array, base: Uint8Array): Promise<Uint8Array> =>
  zstdCompress(bytes, { params: { [C.ZSTD_c_compressionLevel]: 9, [C.ZSTD_c_windowLog]: DELTA_WINDOW_LOG, [C.ZSTD_c_hashLog]: 22, [C.ZSTD_c_checksumFlag]: 1 }, dictionary: base } as zlib.ZstdOptions)

export function piecesOf(bytes: Uint8Array): Uint8Array[] {
  let at = 0
  return cutsOf(bytes).map((end) => {
    const piece = bytes.subarray(at, end)
    at = end
    return piece
  })
}

const knowsChunk = (db: Database, session: string, name: string): boolean => db.query('select 1 from stored_chunks where session = ? and name = ?').get(session, name) !== null
const chunkWork = new Map<string, Promise<unknown>>()

async function underChunkLock<T>(session: string, work: () => Promise<T>): Promise<T> {
  const done = (chunkWork.get(session) ?? Promise.resolve()).then(work)
  const settled = done.catch(() => undefined)
  chunkWork.set(session, settled)
  void settled.then(() => chunkWork.get(session) === settled && chunkWork.delete(session))
  return await done
}

async function storedChunk(piece: Piece, name: string): Promise<Uint8Array> {
  const whole = async (): Promise<Uint8Array> => Buffer.concat([WHOLE_CHUNK, await compressChunk(piece.bytes)])
  if (piece.against === undefined) return await whole()
  const base = sha256(piece.against)
  try {
    const delta = await compressAgainst(piece.bytes, piece.against)
    const back = await zstdDecompress(delta, { params: { [C.ZSTD_d_windowLogMax]: DELTA_WINDOW_LOG }, dictionary: piece.against })
    if (sameBytes(back, piece.bytes)) {
      const stored = Buffer.concat([new TextEncoder().encode(`${JSON.stringify({ base } satisfies ChunkHead)}\n`), delta])
      if (4 * delta.length < piece.bytes.length) return stored
      const plain = await whole()
      return stored.length < plain.length ? stored : plain
    }
    console.error(`${new Date().toISOString()} The chunk ${name} does not come back from its delta against ${base}, so anyhost uploads it whole.`)
  } catch (error) {
    console.error(`${new Date().toISOString()} The chunk ${name} does not come back from its delta against ${base}, so anyhost uploads it whole: ${error instanceof Error ? error.message : String(error)}`)
  }
  return await whole()
}

async function keepChunk(relay: Relay, session: string, name: string, etag: string | undefined, body: Uint8Array): Promise<void> {
  const found = await chunkReader(relay, session)(name).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
  if (found === undefined) return
  if (etag === undefined) throw new Error(`${chunkKey(session, name)} holds other bytes (${found}), and the relay named no etag to write over it with.`)
  console.error(`${new Date().toISOString()} ${chunkKey(session, name)} holds other bytes (${found}), so anyhost writes the chunk over it.`)
  const put = await relay.runOne({ op: 'put', key: chunkKey(session, name), bytes: body, if: { match: etag } })
  if (put.status !== 200) throw new Error(`The relay answered ${put.status} to the put over ${chunkKey(session, name)}, so anyhost uploads no record that names it.`)
}

async function putChunk(capture: Pick<Capture, 'relay' | 'db'>, session: string, name: string, body: Uint8Array): Promise<void> {
  const answer = await capture.relay.runOne({ op: 'put', key: chunkKey(session, name), bytes: body, if: { none: '*' } })
  if (answer.status !== 200 && answer.status !== 412) throw new Error(`The relay answered ${answer.status} to the put of ${chunkKey(session, name)}, so anyhost uploads no record that names it.`)
  if (answer.status === 412) await keepChunk(capture.relay, session, name, answer.etag, body)
  capture.db.transaction(() => {
    capture.db.query('insert or ignore into stored_chunks (session, name) values (?, ?)').run(session, name)
    capture.db.query('delete from doomed_chunks where session = ? and name = ?').run(session, name)
  })()
}

export function storeChunks(capture: Pick<Capture, 'relay' | 'db'>, session: string, pieces: AsyncIterable<Piece> | Iterable<Piece>): Promise<ChunkList> {
  return underChunkLock(session, async () => {
    const chunks: (readonly [string, number])[] = []
    const sent = new Set<string>()
    const putting: Promise<void>[] = []
    for await (const piece of pieces) {
      const name = sha256(piece.bytes)
      chunks.push([name, piece.bytes.length])
      if (sent.has(name) || knowsChunk(capture.db, session, name)) continue
      sent.add(name)
      const put = putChunk(capture, session, name, await storedChunk(piece, name))
      put.catch(() => undefined)
      putting.push(put)
      if (putting.length >= CHUNK_PUTS_AT_ONCE) await putting.shift()
    }
    await Promise.all(putting)
    return chunks
  })
}

export async function chunkListOf(capture: Pick<Capture, 'relay' | 'db'>, session: string, bytes: Uint8Array, parent?: Uint8Array): Promise<ChunkList> {
  const pieces = piecesOf(bytes)
  if (parent === undefined) return await storeChunks(capture, session, pieces.map((piece) => ({ bytes: piece })))
  const parents = piecesOf(parent)
  const holders = new Map<string, number>()
  for (const [index, piece] of parents.entries()) for (const { uuid } of uuidsIn(piece)) if (!holders.has(uuid)) holders.set(uuid, index)
  const against = pieces.map((piece) => {
    const counts = new Map<number, number>()
    for (const { uuid } of uuidsIn(piece)) {
      const index = holders.get(uuid)
      if (index !== undefined) counts.set(index, (counts.get(index) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0]
  })
  const used = [...new Set(against.filter((index) => index !== undefined))]
  await storeChunks(capture, session, used.map((index) => ({ bytes: parents[index] ?? new Uint8Array() })))
  return await storeChunks(
    capture,
    session,
    pieces.map((piece, at) => {
      const index = against[at]
      const base = index === undefined ? undefined : parents[index]
      return base === undefined ? { bytes: piece } : { bytes: piece, against: base }
    }),
  )
}

export const encodeRecord = (header: RecordHeader, bytes: Uint8Array): Uint8Array[] => [new TextEncoder().encode(`${JSON.stringify(header)}\n`), bytes]

export function framesOf(session: string, listed: readonly Listed[], batched: readonly HotFrame[] = []): { readonly frames: Frame[]; readonly sealedEnd: number; readonly stale: string[] } {
  const sealed: (Frame & { readonly end: number })[] = []
  for (const { key, size, uploaded } of listed) {
    const rest = key.slice(journalPrefix(session).length)
    const range = /^(?:sealed\/(\d+)-(\d+)|compacted\/(\d+)-(\d+)(?:-(\d+))?)\.zst$/.exec(rest)
    const start = Number(range?.[1] ?? range?.[3])
    const end = Number(range?.[2] ?? range?.[4])
    if (range !== null) sealed.push({ key, start, end, size, written: Number(range[5] ?? 0), ...(uploaded === undefined ? {} : { uploaded }) })
  }
  const newest = new Map<number, HotFrame>()
  for (const frame of batched) if ((newest.get(frame.start)?.written ?? -1) <= frame.written) newest.set(frame.start, frame)
  const hot: Frame[] = [...newest.values()].map(({ key, start, length, position }) => ({ key, start, size: length, position }))
  const frames: Frame[] = []
  let sealedEnd = originIn(session, listed)
  for (;;) {
    const next = sealed.filter((frame) => frame.start === sealedEnd).sort((a, b) => b.end - a.end || Number(isCompacted(b)) - Number(isCompacted(a)) || (b.written ?? 0) - (a.written ?? 0))[0]
    if (next === undefined) break
    frames.push(next)
    sealedEnd = next.end
  }
  const covered = sealed.filter((frame) => !frames.includes(frame) && frame.end <= sealedEnd)
  frames.push(...hot.filter((frame) => frame.start >= sealedEnd).sort((a, b) => a.start - b.start))
  return { frames, sealedEnd, stale: covered.map(({ key }) => key) }
}

export type JournalRead = { readonly listed: readonly Listed[]; readonly frames: Frame[]; readonly sealedEnd: number; readonly stale: string[]; readonly origin: number; readonly backup: string | undefined }

export async function journalIn(relay: Relay, session: string): Promise<JournalRead> {
  const [listed, batched] = await Promise.all([relay.list(journalPrefix(session)), relay.runOne({ op: 'hot', session })])
  return { listed, ...framesOf(session, listed, batched.frames), origin: originIn(session, listed), backup: marksOf(session, listed, BACKUP_MARK).at(-1) }
}

export const spoolOf = (db: Database, session: string): string => join(dirname(db.filename), 'spool', session)

function dropSealedSpool(db: Database, session: string, sealedEnd: number): void {
  const spool = spoolOf(db, session)
  for (const name of existsSync(spool) ? readdirSync(spool) : []) if (Number(name) < sealedEnd) rmSync(join(spool, name), { force: true })
}

export async function* chainOf(relay: Relay, frames: readonly Frame[], from: number, spool?: string): AsyncGenerator<{ readonly frame: Frame; readonly bytes: Uint8Array; readonly end: number }> {
  const spooled = new Map(spool === undefined ? [] : frames.flatMap((frame) => (frame.end === undefined && existsSync(join(spool, String(frame.start))) ? [[frameId(frame), join(spool, String(frame.start))] as const] : [])))
  const requests: Frame[][] = []
  const requestOf: number[] = []
  let bytes = 0
  for (const frame of frames) {
    if (spooled.has(frameId(frame))) {
      requestOf.push(-1)
      continue
    }
    const last = requests.at(-1)
    const fits = last !== undefined && frame.size <= MAX_MESSAGE_BYTES && last.length < MAX_OPS && bytes + frame.size <= MAX_MESSAGE_BYTES
    if (fits) last.push(frame)
    else requests.push([frame])
    bytes = fits ? bytes + frame.size : frame.size
    requestOf.push(requests.length - 1)
  }
  const bodies: Promise<Map<string, Uint8Array | null>>[] = []
  const fetchRequest = (index: number): Promise<Map<string, Uint8Array | null>> =>
    (bodies[index] ??= (async () => {
      const asked = requests[index] ?? []
      const [only] = asked
      const rangeOf = ({ position, size }: Frame): { readonly range?: ByteRange } => (position === undefined ? {} : { range: { position, length: size } })
      const found = only !== undefined && only.size > MAX_MESSAGE_BYTES ? [await relay.getObject(only.key, rangeOf(only).range)] : await Promise.all(relay.run(asked.map((frame) => ({ op: 'get', key: frame.key, ...rangeOf(frame) }))))
      return new Map(
        asked.map((frame, at) => {
          const got = found[at]
          if (frame.position !== undefined && (got === undefined || got.status === 404)) return [frameId(frame), null]
          if (got === undefined || !('bytes' in got)) throw new Error(`${frame.key} disappeared while anyhost read it.`)
          return [frameId(frame), got.bytes]
        }),
      )
    })())
  const fetchedBytes = async (fetched: Map<string, Uint8Array | null>, key: string): Promise<Uint8Array | undefined> => {
    const frameBytes = fetched.get(key)
    if (frameBytes === undefined) throw new Error(`The journal's chain holds ${key} twice.`)
    fetched.delete(key)
    return frameBytes === null ? undefined : await decompress(frameBytes)
  }
  let end = from
  for (const [index, frame] of frames.entries()) {
    if (frame.start > end) break
    if (frame.start < end) continue
    const local = spooled.get(frameId(frame))
    const request = requestOf[index] ?? -1
    const nextRequest = request >= 0 ? request : (requestOf.slice(index).find((each) => each >= 0) ?? requests.length)
    for (let ahead = nextRequest; ahead < Math.min(requests.length, nextRequest + REQUESTS_AHEAD); ahead += 1) void fetchRequest(ahead).catch(() => undefined)
    const bytes = local === undefined ? await fetchedBytes(await fetchRequest(request), frameId(frame)) : new Uint8Array(readFileSync(local))
    if (bytes === undefined) break
    const compactedEnd = isCompacted(frame) ? frame.end : undefined
    if (compactedEnd === undefined && frame.end !== undefined && frame.start + bytes.length !== frame.end) throw new Error(`${frame.key} holds ${bytes.length} bytes, not the ${frame.end - frame.start} its name says.`)
    end = compactedEnd ?? frame.start + bytes.length
    yield { frame, bytes, end }
  }
}

const journalRow = (db: Database, session: string): JournalRow | null => db.query<JournalRow, [string]>('select * from journals where session = ?').get(session)
const fileRow = (db: Database, session: string, path: string): FileRow | null => db.query<FileRow, [string, string]>('select * from files where session = ? and path = ?').get(session, path)

export const uploadedSizeOf = (db: Database, session: string, path: string): number | undefined => fileRow(db, session, path)?.journal_size

export async function isHeavyUpload(capture: Capture, { session, tool, paths }: Changed, projectEntries: ProjectEntries): Promise<boolean> {
  const isFirst = journalOf(capture.db, session) === undefined || letGoOf(capture.db, session) === LET_GO
  if (isFirst && tool === 'mod') return true
  let gained = 0
  for (const path of isFirst ? new Set([...paths, ...(await filesOf(session, tool, capture.roots, projectEntries))]) : paths) {
    if (path.endsWith('/')) continue
    const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0
    gained += Math.max(0, size - (isFirst ? 0 : (fileRow(capture.db, session, path)?.local_size ?? 0)))
    if (gained > HEAVY_UPLOAD_BYTES) return true
  }
  return false
}

function rememberFiles(db: Database, session: string, paths: Iterable<string>): void {
  for (const path of paths) db.query('insert or ignore into files (session, path) values (?, ?)').run(session, path)
}

export function saveFile(db: Database, file: FileState): void {
  db.query(
    `insert into files (session, path, journal_size, local_size, tail, sha256, mtime) values (?, ?, ?, ?, ?, ?, ?)
     on conflict (session, path) do update set journal_size = excluded.journal_size, local_size = excluded.local_size,
     tail = excluded.tail, sha256 = excluded.sha256, mtime = excluded.mtime`,
  ).run(file.session, file.path, file.journalSize, file.localSize, file.tail, file.sha256, file.mtime)
}

export function stopJournal(db: Database, session: string, tool: Tool, reason: string): void {
  db.query('insert into journals (session, tool, stopped) values (?, ?, ?) on conflict (session) do update set stopped = excluded.stopped').run(session, tool, reason)
}

export function holdElsewhere(db: Database, session: string, holder: string, reason: string, tool: Tool = 'claude'): void {
  db.query(`insert into journals (session, tool, stopped, holder) values (?, ?, ?, ?)
    on conflict (session) do update set stopped = excluded.stopped, holder = excluded.holder`).run(session, tool, reason, holder)
  for (const table of ['stored_chunks', 'kept_code', 'backed_up']) db.query(`delete from ${table} where session = ?`).run(session)
}

export function holdHere(db: Database, session: string): void {
  db.query("update journals set stopped = '', holder = '' where session = ?").run(session)
}

export function continueJournal(db: Database, journal: Omit<Journal, 'writtenAt' | 'stopped' | 'holder'>, files: readonly FileState[]): void {
  rmSync(spoolOf(db, journal.session), { recursive: true, force: true })
  db.transaction(() => {
    db.query(`insert into journals (session, tool, end, sealed, written_at, sealed_at) values (?, ?, ?, ?, ?, ?)
      on conflict (session) do update set end = excluded.end, sealed = excluded.sealed, written_at = excluded.written_at, sealed_at = excluded.sealed_at, stopped = '', holder = '', let_go = 0`).run(
      journal.session, journal.tool, journal.end, journal.sealed, Date.now(), Date.now(),
    )
    db.query('delete from files where session = ?').run(journal.session)
    for (const file of files) saveFile(db, file)
  })()
}



export const HELD_WHOLE = 0
export const LET_GO = 1
export const UPLOADS_ANEW = 2
export const letGoOf = (db: Database, session: string): number => db.query<{ let_go: number }, [string]>('select let_go from journals where session = ?').get(session)?.let_go ?? HELD_WHOLE

export function captureAnew(capture: Capture, session: string): Set<string> {
  const { db, roots } = capture
  const paths = db
    .query<{ path: string }, [string]>('select path from files where session = ?')
    .all(session)
    .map(({ path }) => path)
    .filter((path) => !isCodePart(path) && !path.endsWith('/') && ownerOf(path, roots, capture.dataFolders) !== undefined)
  db.transaction(() => {
    db.query('update journals set let_go = ? where session = ?').run(UPLOADS_ANEW, session)
    db.query('delete from files where session = ?').run(session)
    rememberFiles(db, session, paths)
  })()
  rmSync(join(dirname(db.filename), 'code', session), { recursive: true, force: true })
  capture.codeWaiting.delete(session)
  return new Set(paths)
}

const hasCodeUploaded = (db: Database, session: string): boolean => db.query("select 1 from files where session = ? and path like '%/' and sha256 != ''").get(session) !== null

export function sendKeptCode(capture: Capture, session: string, tool: Tool): boolean {
  const { db } = capture
  const kept = keptCodeOf(db, session)
  if (kept === undefined || hasCodeUploaded(db, session)) return false
  capture.codeWaiting.set(session, { folder: kept.folder, code: { header: readCodeFile(db, kept.record), parts: kept.parts.map((hash) => ({ path: partPath(session, hash), bytes: readCodeFile(db, hash) })) } })
  capture.onCode(session, tool, kept.folder)
  return true
}

const isUsedAgain = (capture: Capture, session: string, paths: Iterable<string>): boolean =>
  [...paths].some((path) => {
    if (!isTranscript(path, capture.roots)) return false
    const [found, row] = [statOf(path), fileRow(capture.db, session, path)]
    return found !== undefined && (found.size !== row?.local_size || found.mtimeMs !== row.mtime)
  })

const awaitedOf = (db: Database, session: string): string[] =>
  db.query<{ path: string }, [string]>("select path from files where session = ? and sha256 = '' and mtime = 0 and path not like '%/'").all(session).map(({ path }) => path).filter((path) => existsSync(path))

export function isWhole({ db }: Pick<Capture, 'db'>, session: string): boolean {
  if (awaitedOf(db, session).length > 0) return false
  if (keptCodeOf(db, session) !== undefined && !hasCodeUploaded(db, session)) return false
  return db
    .query<{ path: string; local_size: number }, [string]>("select path, local_size from files where session = ? and sha256 != ''")
    .all(session)
    .every(({ path, local_size }) => isCodePart(path) || path.endsWith('/') || (statOf(path)?.size ?? 0) - local_size < CHUNKED_FROM)
}

function keepUploadedCode(capture: Capture, session: string, end: number, { folder, code: { header, parts } }: { readonly folder: string; readonly code: CodeCapture }): void {
  const { db } = capture
  if (letGoOf(db, session) !== HELD_WHOLE) return
  db.query('delete from kept_code where session = ?').run(session)
  if (!hasNoRoom(capture, session)) return
  for (const { path, bytes } of parts) keepCodeFile(db, basename(path), bytes)
  const named = partsIn(header)
  if (!named.every((hash) => isCodeKept(db, hash))) return
  const record = sha256(header)
  keepCodeFile(db, record, header)
  recordKeptCode(db, session, end, { ...writerOf(capture, session), folder, record, parts: named })
}

async function holdWhole(capture: Capture, session: string): Promise<void> {
  const { relay, db } = capture
  const { listed, origin } = await journalIn(relay, session)
  const from = fromMarkOf(session, origin)
  const put = await relay.runOne({ op: 'put', key: from, bytes: new Uint8Array(), holder: session })
  if (put.status !== 200) throw new Error(`The relay answered ${put.status} to the put of ${from}, so the backup stays the owner of ${session}'s history.`)
  await deleteFrames(relay, session, [...marksOf(session, listed, BACKUP_MARK), ...marksOf(session, listed, FROM_MARK).filter((key) => key !== from)])
  db.transaction(() => {
    db.query('update journals set let_go = ? where session = ?').run(HELD_WHOLE, session)
    db.query('delete from kept_code where session = ?').run(session)
  })()
}

export const journalOf = (db: Database, session: string): Journal | undefined => {
  const row = journalRow(db, session)
  return row === null ? undefined : { session: row.session, tool: row.tool, end: row.end, sealed: row.sealed, writtenAt: row.written_at, stopped: row.stopped, holder: row.holder }
}

export const workingFolderOf = (db: Database, session: string): string => db.query<{ cwd: string }, [string]>('select cwd from sessions where id = ?').get(session)?.cwd ?? ''

export async function sessionsOf(capture: Capture, path: string): Promise<{ readonly session: string; readonly tool: Tool }[]> {
  const owner = ownerOf(path, capture.roots, capture.dataFolders)
  if (owner === undefined) return []
  if ('session' in owner) return [owner]
  if ('mod' in owner) return [{ session: historyOf(owner.mod, capture.device.id), tool: 'mod' }]
  const { db } = capture
  if ('prefix' in owner) return db.query<{ session: string; tool: Tool }, [string]>('select session, tool from journals where session like ?').all(`${owner.prefix}%`)
  if ('named' in owner) return db.query<{ session: string; tool: Tool }, [string]>('select files.session, journals.tool from files join journals using (session) where path = ?').all(path)
  const offset = db.query<{ offset: number }, [string]>('select offset from line_offsets where path = ?').get(path)?.offset
  const size = await stat(path).then((found) => found.size, () => 0)
  if (offset === undefined || size < offset) {
    db.query('insert or replace into line_offsets (path, offset) values (?, ?)').run(path, size)
    return []
  }
  const bytes = new Uint8Array(await Bun.file(path).slice(offset, size).arrayBuffer())
  const whole = bytes.lastIndexOf(10) + 1
  db.query('update line_offsets set offset = ? where path = ?').run(offset + whole, path)
  const named = new TextDecoder().decode(bytes.subarray(0, whole)).matchAll(new RegExp(`"${owner.lines}":"([0-9a-f-]{36})"`, 'g'))
  return [...new Set([...named].map((match) => match[1] ?? ''))].map((session) => ({ session, tool: owner.tool }))
}

export async function startLineOffsets(capture: Capture): Promise<void> {
  for (const path of linesFiles(capture.roots).keys()) {
    const size = await stat(path).then((found) => found.size, () => 0)
    capture.db.query('insert or ignore into line_offsets (path, offset) values (?, ?)').run(path, size)
  }
}

export async function linesOf(path: string, key: string, session: string): Promise<Uint8Array> {
  const mark = Buffer.from(`"${key}":"${session}"`)
  const lines: Uint8Array[] = []
  for await (const block of wholeLinesIn(path)) {
    const view = Buffer.from(block.buffer, block.byteOffset, block.length)
    for (let at = view.indexOf(mark); at >= 0; ) {
      const end = view.indexOf(10, at) + 1
      lines.push(new Uint8Array(view.subarray(view.lastIndexOf(10, at) + 1, end)))
      at = view.indexOf(mark, end)
    }
  }
  return Buffer.concat(lines)
}

async function sourceOf(capture: Capture, session: string, path: string): Promise<Source | undefined> {
  const found = await stat(path).catch(() => undefined)
  if (found === undefined || !found.isFile()) return undefined
  const lines = linesFiles(capture.roots).get(path)
  if (lines !== undefined) {
    const view = await linesOf(path, lines.lines, session)
    return { size: view.length, mtime: found.mtimeMs, read: async (from, to) => view.subarray(from, to) }
  }
  return { size: found.size, mtime: found.mtimeMs, read: async (from, to) => new Uint8Array(await Bun.file(path).slice(from, to).arrayBuffer()) }
}

const isLog = (path: string, roots: MachineRoots): boolean => path.endsWith('.jsonl') || linesFiles(roots).has(path)
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b))
export const tailOf = (bytes: Uint8Array): Uint8Array => bytes.slice(Math.max(0, bytes.length - TAIL_BYTES))
export const sha256 = (bytes: Uint8Array): string => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

async function hasherOf(source: Source, size: number): Promise<Bun.CryptoHasher> {
  const hasher = new Bun.CryptoHasher('sha256')
  for (let at = 0; at < size; at += SCAN_READ_BYTES) hasher.update(await source.read(at, Math.min(size, at + SCAN_READ_BYTES)))
  return hasher
}

async function lineEndOf(source: Source, from: number): Promise<number> {
  for (let to = source.size; to > from; to -= SCAN_READ_BYTES) {
    const start = Math.max(from, to - SCAN_READ_BYTES)
    const newline = (await source.read(start, to)).lastIndexOf(10)
    if (newline >= 0) return start + newline + 1
  }
  return from
}

const isAppendedFile = (path: string, roots: MachineRoots): boolean => !linesFiles(roots).has(path) && (isLog(path, roots) || isTranscript(path, roots))

async function streamedChange(
  capture: Capture,
  session: string,
  path: string,
  source: Source,
  region: { readonly from: number; readonly to: number },
  journalSize: number,
  prefix: Bun.CryptoHasher,
  baseOf: () => Promise<Uint8Array | undefined> = async () => undefined,
): Promise<Change> {
  const hasher = prefix.copy()
  let tail: Uint8Array = new Uint8Array()
  const pieces = async function* (): AsyncGenerator<Piece> {
    for await (const bytes of piecesFrom(path, region.from, region.to)) {
      hasher.update(bytes)
      tail = tailOf(Buffer.concat([tail, bytes.subarray(Math.max(0, bytes.length - TAIL_BYTES))]))
      const base = await baseOf()
      yield base === undefined ? { bytes } : { bytes, against: base }
    }
  }
  const chunks = await storeChunks(capture, session, pieces())
  const sha256 = hasher.copy().digest('hex')
  return {
    header: { ...writerOf(capture, session), path, at: journalSize, size: 0, after: { size: region.to, sha256 }, chunks },
    bytes: new Uint8Array(),
    region,
    state: { session, path, journalSize: journalSize + region.to - region.from, localSize: region.to, tail, sha256, mtime: source.mtime },
    hasher,
    isPartial: false,
  }
}

export const checkoutOfEntry = (entry: Pick<IndexedSession, 'cwd' | 'repo' | 'repoFolder'>, home: string): string =>
  (entry.repo !== '' && entry.repoFolder !== '' ? entry.cwd.slice(0, -entry.repoFolder.length - 1) : entry.cwd) || home

const dataOf = (capture: Capture, session: string): DataFolder | undefined => capture.dataFolders.find(({ mod }) => historyOf(mod, capture.device.id) === session)

function writerOf(capture: Capture, session: string): Pick<RecordHeader, 'device' | 'checkout'> {
  const row = capture.db.query<Pick<SessionRow, 'cwd' | 'repo' | 'repo_folder'>, [string]>('select cwd, repo, repo_folder from sessions where id = ?').get(session)
  const checkout = dataOf(capture, session)?.folder ?? (row === null ? '' : checkoutOfEntry({ cwd: row.cwd, repo: row.repo, repoFolder: row.repo_folder }, ''))
  return { device: capture.device.id, ...(checkout === '' ? {} : { checkout }) }
}

async function deletionOf(capture: Capture, session: string, path: string, row: FileRow | null): Promise<Change | undefined> {
  if (row === null || row.sha256 === '' || linesFiles(capture.roots).has(path)) return undefined
  if ((await stat(path).catch(() => undefined)) !== undefined) return undefined
  return {
    header: { ...writerOf(capture, session), path, at: 0, size: 0, after: null },
    bytes: new Uint8Array(),
    state: { session, path, journalSize: 0, localSize: 0, tail: new Uint8Array(), sha256: '', mtime: Date.now() },
    hasher: new Bun.CryptoHasher('sha256'),
    isPartial: false,
  }
}

async function changeOf(capture: Capture, session: string, path: string, budget: number): Promise<Change | undefined> {
  const source = await sourceOf(capture, session, path)
  const row = fileRow(capture.db, session, path)
  if (source === undefined) return await deletionOf(capture, session, path, row)
  const known = { journalSize: row?.journal_size ?? 0, localSize: row?.local_size ?? 0, tail: row?.tail ?? new Uint8Array(), sha256: row?.sha256 ?? '' }
  const key = `${session}\0${path}`
  const record = (at: number, bytes: Uint8Array, localSize: number, journalSize: number, hasher: Bun.CryptoHasher, tail: Uint8Array, isPartial: boolean): Change => {
    const sha256 = hasher.copy().digest('hex')
    return {
      header: { ...writerOf(capture, session), path, at, size: bytes.length, after: { size: localSize, sha256 } },
      bytes,
      state: { session, path, journalSize, localSize, tail, sha256, mtime: source.mtime },
      hasher,
      isPartial,
    }
  }
  const touched = (): undefined => void capture.db.query('update files set mtime = ? where session = ? and path = ?').run(source.mtime, session, path)
  if (source.size === 0 && !linesFiles(capture.roots).has(path)) {
    const empty = new Bun.CryptoHasher('sha256')
    return row !== null && known.sha256 === empty.copy().digest('hex') ? touched() : record(0, new Uint8Array(), 0, 0, empty, new Uint8Array(), false)
  }
  const owner = ownerOf(path, capture.roots)
  if (known.localSize === 0 && owner !== undefined && 'isTranscript' in owner && owner.isTranscript && owner.tool === 'claude') {
    const fork = await forkChange(capture, session, path, source)
    if (fork !== undefined) return fork
  }
  const isChunkable = (): boolean => isAppendedFile(path, capture.roots)
  if (isLog(path, capture.roots) && source.size >= known.localSize) {
    if (source.size === known.localSize) return touched()
    const from = Math.max(0, known.localSize - known.tail.length)
    if (sameBytes(await source.read(from, known.localSize), known.tail)) {
      const lineEnd = await lineEndOf(source, known.localSize)
      if (lineEnd === known.localSize) return undefined
      let hasher = known.localSize === 0 ? new Bun.CryptoHasher('sha256') : capture.hashers.get(key)
      if (hasher !== undefined && known.localSize > 0 && hasher.copy().digest('hex') !== known.sha256) hasher = undefined
      if (hasher === undefined && known.localSize > 0) {
        hasher = await hasherOf(source, known.localSize)
        if (hasher.copy().digest('hex') !== known.sha256) hasher = undefined
      }
      if (hasher !== undefined && lineEnd - known.localSize >= CHUNKED_FROM && isChunkable()) return await streamedChange(capture, session, path, source, { from: known.localSize, to: lineEnd }, known.journalSize, hasher)
      if (hasher !== undefined) {
        let end = Math.min(source.size, known.localSize + budget)
        let read = await source.read(from, end)
        while (read.lastIndexOf(10) < known.localSize - from && end < source.size) {
          end = Math.min(source.size, end + FRAME_BYTES)
          read = await source.read(from, end)
        }
        const gained = read.subarray(known.localSize - from, read.lastIndexOf(10) + 1)
        const grown = hasher.copy().update(gained)
        const localSize = known.localSize + gained.length
        return record(known.journalSize, gained, localSize, known.journalSize + gained.length, grown, tailOf(read.subarray(0, localSize - from)), end < source.size)
      }
    }
  }
  const wholeEnd = isLog(path, capture.roots) ? await lineEndOf(source, 0) : source.size
  if (wholeEnd >= CHUNKED_FROM && isChunkable()) {
    if (row !== null && source.size === known.localSize && (await hasherOf(source, source.size)).digest('hex') === known.sha256) return touched()
    return await streamedChange(capture, session, path, source, { from: 0, to: wholeEnd }, 0, new Bun.CryptoHasher('sha256'))
  }
  if (source.size > FRAME_BYTES) throw new Error(`anyhost keeps no copy of this file: it is ${(source.size / 2 ** 30).toFixed(1)} GiB, and a file rewritten in place goes up whole, which anyhost does up to ${FRAME_BYTES / 2 ** 20} MiB, while a log or transcript of any size goes up in chunks.`)
  const bytes = await source.read(0, source.size)
  const hasher = new Bun.CryptoHasher('sha256').update(bytes)
  if (row !== null && bytes.length === known.localSize && hasher.copy().digest('hex') === known.sha256) return touched()
  const end = isLog(path, capture.roots) ? bytes.lastIndexOf(10) + 1 : bytes.length
  if (end === 0 && isLog(path, capture.roots)) return undefined
  const whole = bytes.subarray(0, end)
  return record(0, whole, end, end, end === bytes.length ? hasher : new Bun.CryptoHasher('sha256').update(whole), tailOf(whole), false)
}

export function recordForkStarts(db: Database, path: string, bytes: Uint8Array): void {
  const starts = forkStartsIn(bytes)
  if (starts.length === 0) return
  db.transaction(() => {
    for (const uuid of starts) db.query('insert or ignore into fork_starts (uuid, path) values (?, ?)').run(uuid, path)
  })()
}

export async function indexForkStarts(capture: Pick<Capture, 'db' | 'roots'>): Promise<number> {
  const { db, roots } = capture
  if (db.query('select 1 from fork_starts limit 1').get() !== null) return 0
  let indexed = 0
  for (const [, { tool, paths }] of await transcriptsOn(roots)) {
    if (tool !== 'claude') continue
    for (const path of paths.filter((each) => each.endsWith('.jsonl'))) {
      for await (const lines of wholeLinesIn(path)) recordForkStarts(db, path, lines)
      indexed += 1
    }
  }
  return indexed
}

export async function* wholeLinesIn(path: string, from = 0, to = Infinity): AsyncGenerator<Uint8Array> {
  const handle = await open(path, 'r')
  try {
    let buffer = Buffer.allocUnsafe(SCAN_READ_BYTES)
    let filled = 0
    for (let at = from; at < to; ) {
      const { bytesRead } = await handle.read(buffer, filled, Math.min(buffer.length - filled, to - at), at)
      if (bytesRead === 0) break
      at += bytesRead
      filled += bytesRead
      const end = buffer.lastIndexOf(10, filled - 1) + 1
      if (end === 0) {
        if (filled === buffer.length) buffer = Buffer.concat([buffer, Buffer.allocUnsafe(buffer.length)])
        continue
      }
      yield buffer.subarray(0, end)
      buffer.copyWithin(0, end, filled)
      filled -= end
    }
  } finally {
    await handle.close()
  }
}

function chunkedChange(capture: Capture, session: string, path: string, written: Uint8Array, mtime: number, kind: Pick<RecordHeader, 'chunks' | 'fork'>, isPartial: boolean): Change {
  const hasher = new Bun.CryptoHasher('sha256').update(written)
  const sha256 = hasher.copy().digest('hex')
  return {
    header: { ...writerOf(capture, session), path, at: 0, size: 0, after: { size: written.length, sha256 }, ...kind },
    bytes: new Uint8Array(),
    region: { from: 0, to: written.length },
    state: { session, path, journalSize: written.length, localSize: written.length, tail: tailOf(written), sha256, mtime },
    hasher,
    isPartial,
  }
}

async function forkedChange(capture: Capture, session: string, path: string, whole: Uint8Array, mtime: number): Promise<Change | undefined> {
  const fork = forkIn(whole, session)
  const sourcePath = fork === undefined ? undefined : transcriptOf(capture.roots.claudeHome, fork.source)
  if (fork === undefined || sourcePath === undefined || Bun.file(sourcePath).size > FORK_BYTES) return undefined
  const read = await Bun.file(sourcePath).bytes()
  const source = read.subarray(0, read.lastIndexOf(10) + 1)
  const derived = await forkedTranscript(source, fork).catch(() => undefined)
  if (derived === undefined || derived.bytes.length > whole.length || !sameBytes(whole.subarray(0, derived.bytes.length), derived.bytes)) return undefined
  const pieces: Uint8Array[] = []
  let covered = 0
  for (const piece of piecesOf(source)) {
    if (covered >= derived.read) break
    pieces.push(piece)
    covered += piece.length
  }
  if (!sameBytes((await forkedTranscript(source.subarray(0, covered), fork)).bytes, derived.bytes)) return undefined
  const chunks = await storeChunks(capture, session, pieces.map((bytes) => ({ bytes })))
  return chunkedChange(capture, session, path, derived.bytes, mtime, { chunks, fork }, derived.bytes.length < whole.length)
}

async function forkSignsOf(path: string): Promise<{ readonly isNamed: boolean; readonly first: string | undefined }> {
  let first: string | undefined
  for await (const lines of wholeLinesIn(path)) {
    if (namesFork(lines)) return { isNamed: true, first: first ?? firstUuidIn(lines) }
    first ??= firstUuidIn(lines)
  }
  return { isNamed: false, first }
}

const fileSource = (path: string): Source => {
  const file = Bun.file(path)
  return { size: file.size, mtime: file.lastModified, read: async (from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer()) }
}

function holderOf(piece: Uint8Array, holders: ReadonlyMap<string, number>): number | undefined {
  const counts = new Map<number, number>()
  for (const { uuid } of uuidsIn(piece)) {
    const index = holders.get(uuid)
    if (index !== undefined) counts.set(index, (counts.get(index) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0]
}

async function deltaChange(capture: Capture, session: string, path: string, source: Source, parentPath: string): Promise<Change | undefined> {
  const parent = fileSource(parentPath)
  const read = (from: number, to: number): Promise<Uint8Array> => parent.read(from, to)
  const places: { readonly from: number; readonly to: number }[] = []
  const holders = new Map<string, number>()
  for await (const piece of piecesFrom(parentPath, 0, await lineEndOf(parent, 0))) {
    for (const { uuid } of uuidsIn(piece)) if (!holders.has(uuid)) holders.set(uuid, places.length)
    const from = places.at(-1)?.to ?? 0
    places.push({ from, to: from + piece.length })
  }
  const end = await lineEndOf(source, 0)
  if (end === 0) return undefined
  const against: (number | undefined)[] = []
  for await (const piece of piecesFrom(path, 0, end)) against.push(holderOf(piece, holders))
  const pieceOf = async (index: number | undefined): Promise<Uint8Array | undefined> => {
    const place = index === undefined ? undefined : places[index]
    return place === undefined ? undefined : await read(place.from, place.to)
  }
  const used = async function* (): AsyncGenerator<Piece> {
    for (const index of new Set(against)) {
      const bytes = await pieceOf(index)
      if (bytes !== undefined) yield { bytes }
    }
  }
  await storeChunks(capture, session, used())
  let next = 0
  return await streamedChange(capture, session, path, source, { from: 0, to: end }, 0, new Bun.CryptoHasher('sha256'), () => pieceOf(against[next++]))
}

async function forkChange(capture: Capture, session: string, path: string, source: Source): Promise<Change | undefined> {
  if (source.size > FORK_BYTES) return undefined
  const { isNamed, first } = await forkSignsOf(path)
  if (isNamed) {
    const read = await source.read(0, source.size)
    const forked = await forkedChange(capture, session, path, read.subarray(0, read.lastIndexOf(10) + 1), source.mtime)
    if (forked !== undefined) return forked
  }
  if (first === undefined) return undefined
  const candidates = capture.db.query<{ path: string }, [string, string]>('select path from fork_starts where uuid = ? and path != ?').all(first, path).map((start) => start.path)
  const parent = await parentOf(path, candidates, FORK_BYTES)
  if (parent === undefined) return undefined
  return await deltaChange(capture, session, path, source, parent)
}

type Upload = {
  readonly session: string
  readonly tool: Tool
  readonly end: number
  readonly changes: readonly Change[]
  readonly frames: readonly (readonly Change[])[]
  readonly code: { readonly isDone: boolean }
  readonly waiting: { readonly folder: string; readonly code: CodeCapture } | undefined
  readonly left: Set<string>
}

export type Changed = { readonly session: string; readonly tool: Tool; readonly paths: ReadonlySet<string> }
type Committed = { readonly status: 200 } | { readonly status: 409; readonly holder: DeviceRef }
type Put = { readonly start: number; readonly body: Uint8Array; readonly records: readonly Change[]; readonly put: Promise<Committed> }

export function uploadSessions(capture: Capture, sessions: readonly Changed[], problems: Problems, isEveryWrite = false, projectEntries = projectEntriesOnce(capture.roots)): (readonly [Changed, Promise<Set<string>>])[] {
  const drains = sessions.map((changed) => ({
    changed,
    upload: readUpload(capture, changed.session, changed.tool, changed.paths, problems, isEveryWrite, projectEntries),
    answered: Promise.withResolvers<readonly Put[]>(),
  }))
  void Promise.allSettled(drains.map(async ({ upload, answered }) => ({ upload: await upload, answered }))).then(async (all) => {
    const sending = all.flatMap((done) => (done.status === 'rejected' || done.value.upload instanceof Set ? [] : [{ upload: done.value.upload, answered: done.value.answered }]))
    try {
      const asked = sending.map(({ upload: { session, end, frames }, answered }) => {
        let start = end
        const framed = frames.map((records) => {
          const body = Buffer.concat(records.flatMap((record) => encodeRecord(record.header, record.bytes)))
          const frame = { session, start, body, records }
          start += body.length
          return frame
        })
        return { answered, frames: framed }
      })
      const written = await writeBatches(capture, asked.flatMap(({ frames }) => frames))
      for (const { answered, frames } of asked) answered.resolve(frames.map(({ session, ...frame }): Put => ({ ...frame, put: written.get(`${session}@${frame.start}`) ?? Promise.reject(new Error(`No batch carried byte ${frame.start} of ${session}.`)) })))
    } catch (error) {
      for (const { answered } of sending) answered.reject(error)
    }
  })
  return drains.map(({ changed, upload, answered }) => [changed, upload.then(async (read) => (read instanceof Set ? read : await finishUpload(capture, read, await answered.promise, problems)))])
}

type Framed = { readonly session: string; readonly start: number; readonly body: Uint8Array }

async function writeBatches(capture: Capture, frames: readonly Framed[]): Promise<Map<string, Promise<Committed>>> {
  const { relay, device } = capture
  const packed = await Promise.all(frames.map(async (frame) => ({ ...frame, bytes: await compressHot(frame.body) })))
  const batches: (typeof packed)[] = []
  let bytes = 0
  for (const frame of packed) {
    const last = batches.at(-1)
    const fits = last !== undefined && last.length < MAX_KEYS && bytes + frame.bytes.length <= FRAME_BYTES
    if (fits) last.push(frame)
    else batches.push([frame])
    bytes = fits ? bytes + frame.bytes.length : frame.bytes.length
  }
  const written = new Map<string, Promise<Committed>>()
  for (const batch of batches) {
    const key = `${BATCHES}${device.id}/${String(Date.now()).padStart(15, '0')}-${crypto.randomUUID().slice(0, 8)}.zst`
    let position = 0
    const placed: BatchFrame[] = batch.map(({ session, start, body, bytes: packedBytes }) => {
      const frame = { session, start, end: start + body.length, position, length: packedBytes.length }
      position += packedBytes.length
      return frame
    })
    const committed = relay.runOne({ op: 'put', key, bytes: Buffer.concat(batch.map((frame) => frame.bytes)), if: { none: '*' } }).then(async (put) => {
      if (put.status !== 200) throw new Error(`The relay answered ${put.status} to the put of ${key}.`)
      return await relay.runOne({ op: 'commit', key, frames: placed })
    })
    for (const { session, start } of placed) {
      written.set(
        `${session}@${start}`,
        committed.then((commit): Committed => {
          const holder = commit.refused[session]
          return holder === undefined ? { status: 200 } : { status: 409, holder }
        }),
      )
    }
  }
  return written
}

async function readUpload(capture: Capture, session: string, tool: Tool, paths: ReadonlySet<string>, problems: Problems, isEveryWrite: boolean, projectEntries: ProjectEntries): Promise<Upload | Set<string>> {
  const { db, roots } = capture
  let journal = journalOf(db, session)
  let isFirst = false
  const work = new Set(paths)
  const data = dataOf(capture, session)
  if (tool === 'mod' && data === undefined) return new Set()
  if (journal === undefined) {
    const files = data === undefined ? await filesOf(session, tool, roots, projectEntries) : (await filesUnder(data.folder)).map(({ path }) => path)
    const isWritten = [...work].some((path) => existsSync(path)) && [...work, ...files].some((path) => isTranscript(path, roots) && existsSync(path))
    if (data === undefined && !isWritten) return new Set()
    db.transaction(() => {
      db.query('insert or ignore into journals (session, tool, written_at, sealed_at) values (?, ?, ?, ?)').run(session, tool, Date.now(), Date.now())
      rememberFiles(db, session, files)
    })()
    for (const path of files) work.add(path)
    journal = { session, tool, end: 0, sealed: 0, writtenAt: 0, stopped: '', holder: '' }
    isFirst = true
  }
  if (journal.stopped !== '') return new Set()
  if (letGoOf(db, session) === LET_GO) {
    if (!isUsedAgain(capture, session, work)) {
      rememberFiles(db, session, [...work].filter((path) => !path.endsWith('/')))
      capture.codeWaiting.delete(session)
      return new Set()
    }
    captureAnew(capture, session)
    sendKeptCode(capture, session, tool)
  }
  const isAnew = letGoOf(db, session) === UPLOADS_ANEW
  if (isAnew) for (const path of awaitedOf(db, session)) work.add(path)
  const changes: Change[] = []
  const left = new Set<string>()
  let budget = FRAME_BYTES
  for (const path of work) {
    if (path.endsWith('/')) continue
    if (budget <= 0) {
      left.add(path)
      continue
    }
    const change = await changeOf(capture, session, path, budget).then(
      (found) => (problems.clear(path), found),
      (error: unknown) => void problems.set(path, error),
    )
    if (change === undefined) {
      if (isAnew) db.query('update files set mtime = 1 where session = ? and path = ? and mtime = 0').run(session, path)
      continue
    }
    changes.push(change)
    budget -= change.region === undefined ? change.bytes.length : change.region.to - change.region.from
    if (change.isPartial) left.add(path)
    if (data === undefined && path.endsWith('.jsonl')) {
      const found = new Set<string>()
      for await (const block of blocksOf(change)) for (const file of namedIn(block, roots)) found.add(file)
      const named = [...found].filter((file) => !work.has(file))
      rememberFiles(db, session, named)
      for (const file of named) work.add(file)
    }
  }
  const waiting = capture.codeWaiting.get(session)
  const isFilesAlone = isEveryWrite && changes.length > 0 && !capture.codeSkipped.has(session)
  if (isFilesAlone && waiting !== undefined) capture.codeSkipped.add(session)
  else capture.codeSkipped.delete(session)
  const code = waiting === undefined || isFilesAlone ? { frames: [], isDone: false } : await codeFrames(capture, session, waiting, isEveryWrite)
  const frames = (isFilesAlone ? [changes] : isEveryWrite ? [changes, ...code.frames] : [[...changes, ...code.frames.flat()]]).filter((records) => records.length > 0)
  const unplaced = (): void => void db.query('delete from journals where session = ? and end = 0').run(session)
  if (frames.length === 0) {
    if (isFirst) unplaced()
    return left
  }
  const end = isFirst
    ? await chainEndAtFirstCapture(capture, session).catch((error: unknown) => {
        unplaced()
        throw error
      })
    : journal.end
  return { session, tool, end, changes, frames, code, waiting, left }
}

async function finishUpload(capture: Capture, upload: Upload, puts: readonly Put[], problems: Problems): Promise<Set<string>> {
  const { db, roots } = capture
  const { session, tool, changes, code, waiting, left } = upload
  type Outcome = { readonly frame: Put; readonly landed: Landed } | { readonly frame: Put; readonly error: unknown }
  const outcomes = await Promise.all(
    puts.map((frame) =>
      frame.put.then((committed) => frameWritten(capture, session, tool, frame.start, frame.body, committed)).then(
        (landed): Outcome => ({ frame, landed }),
        (error: unknown): Outcome => ({ frame, error }),
      ),
    ),
  )
  const landed = new Set(outcomes.flatMap((outcome) => ('landed' in outcome ? [outcome.landed] : [])))
  if (landed.has('refused')) return new Set()
  const failure = outcomes.find((outcome) => 'error' in outcome)
  const counted = failure === undefined ? outcomes : outcomes.slice(0, outcomes.indexOf(failure))
  const records = counted.flatMap(({ frame }) => frame.records)
  const last = counted.at(-1)?.frame
  const end = last === undefined ? upload.end : last.start + last.body.length
  const transcripts = changes.filter(({ header }) => isTranscript(header.path, roots) && (header.size > 0 || header.chunks !== undefined))
  if (counted.length > 0) {
    db.transaction(() => {
      db.query(`insert into journals (session, tool, end, written_at, sealed_at) values (?, ?, ?, ?, ?)
        on conflict (session) do update set end = excluded.end, written_at = excluded.written_at`).run(session, tool, end, Date.now(), Date.now())
      for (const record of records) saveFile(db, record.state)
    })()
    for (const record of records) capture.hashers.set(`${session}\0${record.header.path}`, record.hasher)
    for (const record of records) {
      if (tool !== 'claude' || !record.header.path.endsWith('.jsonl') || !isTranscript(record.header.path, roots)) continue
      for await (const block of blocksOf(record)) recordForkStarts(db, record.header.path, block)
    }
  }
  if (failure !== undefined && 'error' in failure) throw failure.error
  const own = changes.filter(({ header }) => !linesFiles(roots).has(header.path))
  const lastActivity = new Date(own.length === 0 ? Date.now() : Math.max(...own.map((change) => change.state.mtime))).toISOString()
  const isIndexed = tool !== 'mod' && (await recordSummary(capture, session, tool, [], end, lastActivity))
  const followed = await Promise.all([...new Set(transcripts.map(({ header }) => header.path))].map((path) => followSummary(capture, session, tool, path)))
  if (isIndexed || followed.includes('indexed')) {
    await writeIndex(capture).then(() => problems.clear('index'), (error: unknown) => problems.set('index', error))
  }
  if (waiting !== undefined && !code.isDone) left.add(`${waiting.folder}/`)
  if (code.isDone) capture.codeWaiting.delete(session)
  if (code.isDone && waiting !== undefined) keepUploadedCode(capture, session, end, waiting)
  const isWorking = Date.now() - Date.parse(lastActivity) < RECENT_MS
  if (capture.readsCode && isWorking && (changes.length > 0 || capture.codeStale.has(session))) startCode(capture, session, tool, problems)
  return left
}

type Landed = 'written' | 'refused'

async function frameWritten(capture: Capture, session: string, tool: Tool, start: number, body: Uint8Array, committed: Committed): Promise<Landed> {
  const { db, device } = capture
  if (committed.status === 409) {
    releasedTo(capture, session, committed.holder, `${new Date().toISOString()} ${committed.holder.name} took the session ${session} over, so ${device.name} stops capturing it.`, tool)
    return 'refused'
  }
  await Bun.write(join(spoolOf(db, session), String(start)), body)
  return 'written'
}

async function codeFrames(capture: Capture, session: string, waiting: { readonly folder: string; readonly code: CodeCapture }, isEveryWrite: boolean): Promise<{ frames: Change[][]; isDone: boolean }> {
  const frameBytes = isEveryWrite ? CODE_PIECE_BYTES : FRAME_BYTES
  let room = isEveryWrite ? CODE_PIECE_BYTES * CODE_PIECES : FRAME_BYTES
  const frames: Change[][] = []
  let size = 0
  for (const { path, bytes } of waiting.code.parts) {
    let previous: Change | undefined
    let sent = fileRow(capture.db, session, path)?.journal_size ?? 0
    if (sent < bytes.length && bytes.length >= CHUNKED_FROM) {
      if (room <= 0) return { frames, isDone: false }
      if (frames.length === 0) frames.push([])
      frames.at(-1)?.push(chunkedChange(capture, session, path, bytes, 0, { chunks: await chunkListOf(capture, session, bytes) }, false))
      room -= bytes.length - sent
      continue
    }
    while (sent < bytes.length) {
      if (room <= 0) return { frames, isDone: false }
      const to = Math.min(bytes.length, sent + frameBytes, sent + room)
      previous = codeRecord(capture, session, path, bytes, sent, to, previous)
      if (frames.length === 0 || size + previous.bytes.length > frameBytes) {
        frames.push([])
        size = 0
      }
      frames.at(-1)?.push(previous)
      size += previous.bytes.length
      room -= to - sent
      sent = to
    }
  }
  const { header } = waiting.code
  const last = frames.at(-1)
  const record = codeRecord(capture, session, `${waiting.folder}/`, header, 0, header.length)
  if (last === undefined) frames.push([record])
  else last.push(record)
  return { frames, isDone: true }
}

function codeRecord(capture: Capture, session: string, path: string, bytes: Uint8Array, from: number, to: number, previous?: Change): Change {
  const kept = capture.hashers.get(`${session}\0${path}`)
  const known = from === 0 ? undefined : (previous?.hasher ?? (kept?.copy().digest('hex') === fileRow(capture.db, session, path)?.sha256 ? kept : undefined))
  const before = known === undefined ? new Bun.CryptoHasher('sha256').update(bytes.subarray(0, from)) : known.copy()
  const hasher = before.update(bytes.subarray(from, to))
  const sha256 = hasher.copy().digest('hex')
  return {
    header: { ...writerOf(capture, session), path, at: from, size: to - from, after: { size: to, sha256 } },
    bytes: bytes.subarray(from, to),
    state: { session, path, journalSize: to, localSize: to, tail: tailOf(bytes.subarray(0, to)), sha256, mtime: 0 },
    hasher,
    isPartial: false,
  }
}

export function startCode(capture: Capture, session: string, tool: Tool, problems: Problems, isNow = false): void {
  const folder = workingFolderOf(capture.db, session)
  if (folder === '' || isTemporary(folder, capture.roots)) return
  if (capture.codeRuns.has(session) || capture.codeWaiting.has(session)) {
    capture.codeStale.add(session)
    return
  }
  const wait = (capture.codeReadAt.get(session) ?? -Infinity) + capture.codeEveryMs - Date.now()
  if (!isNow && wait > 0) {
    capture.codeStale.add(session)
    if (!capture.codeLater.has(session)) {
      const later = setTimeout(() => {
        capture.codeLater.delete(session)
        if (capture.codeStale.has(session)) startCode(capture, session, tool, problems)
      }, wait)
      later.unref()
      capture.codeLater.set(session, later)
    }
    return
  }
  clearTimeout(capture.codeLater.get(session))
  capture.codeLater.delete(session)
  capture.codeReadAt.set(session, Date.now())
  capture.codeStale.delete(session)
  const run = capture
    .repositoryOf({ folder })
    .then(async (found) => {
      if (found === undefined || found?.isGuarded === true) return undefined
      if ((await stat(folder).catch(() => undefined))?.isDirectory() === true) return await capture.captureCode(folder, session)
      if (!capture.missingFolders.has(folder)) console.error(`${new Date().toISOString()} ${folder} is no folder on ${capture.device.name}, so anyhost keeps no code of the sessions that work in it.`)
      capture.missingFolders.add(folder)
      return undefined
    })
    .then(
      (code): undefined => {
        problems.clear(`code ${folder}`)
        if (code === undefined) return
        capture.codeWaiting.set(session, { folder, code })
        capture.onCode(session, tool, folder)
      },
      (error: unknown): Error => {
        problems.set(`code ${folder}`, error)
        return error instanceof Error ? error : new Error(String(error))
      },
    )
    .finally(() => {
      capture.codeRuns.delete(session)
      if (!capture.codeWaiting.has(session) && capture.codeStale.has(session)) startCode(capture, session, tool, problems)
    })
  capture.codeRuns.set(session, run)
}

function statOf(path: string): Stats | undefined {
  try {
    return statSync(path, { throwIfNoEntry: false })
  } catch {
    return undefined
  }
}

export const CHANGED_FILES = "select files.session, path, local_size, mtime, sha256 from files join journals using (session) where stopped = '' and mtime >= ?1 and (?2 is null or session = ?2)"

export async function changedFiles(capture: Capture, changedSince = 0, session?: string): Promise<Map<string, Set<string>>> {
  const { db, roots } = capture
  const rows = db.query<{ session: string; path: string; local_size: number; mtime: number; sha256: string }, [number, string | null]>(CHANGED_FILES).all(changedSince, session ?? null)
  const lines = linesFiles(roots)
  const changed = new Map<string, Set<string>>()
  for (const [index, { session, path, local_size, mtime, sha256 }] of rows.entries()) {
    if (index % SWEEP_BATCH === SWEEP_BATCH - 1) await new Promise((resolve) => setImmediate(resolve))
    if (lines.has(path) || isCodePart(path) || path.endsWith('/')) continue
    const found = statOf(path)
    const isGone = found === undefined && sha256 !== ''
    if (!isGone && (found === undefined || !found.isFile() || (found.size === local_size && found.mtimeMs === mtime))) continue
    if (ownerOf(path, roots, capture.dataFolders) === undefined) continue
    changed.set(session, (changed.get(session) ?? new Set()).add(path))
  }
  return changed
}

export async function seal(capture: Capture, session: string): Promise<number> {
  const { relay, db } = capture
  const end = journalOf(db, session)?.end ?? 0
  const { listed, frames, sealedEnd, stale } = await journalIn(relay, session)
  const leftover = listed.flatMap(({ key }) => (key.startsWith(nextPrefix(session)) ? [key] : []))
  const hot = frames.filter((frame) => frame.end === undefined && frame.start < end)
  let at = sealedEnd
  let run: Uint8Array[] = []
  let runBytes = 0
  const flush = async (): Promise<void> => {
    if (runBytes === 0) return
    const key = sealedKey(session, at, at + runBytes)
    const put = await relay.runOne({ op: 'put', key, bytes: await compressSealed(Buffer.concat(run)), if: { none: '*' } })
    if (put.status !== 200) throw new Error(`The relay answered ${put.status} to the put of ${key}, so anyhost deletes no hot frame of ${session}.`)
    ;[at, run, runBytes] = [at + runBytes, [], 0]
  }
  const spool = spoolOf(db, session)
  for await (const { bytes } of chainOf(relay, hot, sealedEnd, spool)) {
    if (runBytes > 0 && runBytes + bytes.length > FRAME_BYTES) await flush()
    run.push(bytes)
    runBytes += bytes.length
  }
  await flush()
  await deleteFrames(relay, session, [...stale, ...leftover])
  const told = await relay.runOne({ op: 'sealed', session, end: at })
  if (told.status !== 200) throw new Error(`${told.holder.name} holds ${session}, so ${capture.device.name} tells the relay of no seal of it.`)
  dropSealedSpool(db, session, at)
  return at
}

export async function deleteFrames(relay: Relay, session: string, keys: readonly string[]): Promise<void> {
  const deletes: Call[] = []
  for (let from = 0; from < keys.length; from += MAX_KEYS) deletes.push({ op: 'delete', keys: keys.slice(from, from + MAX_KEYS), holder: session })
  await Promise.all(relay.run(deletes))
}

async function deleteReplaced(relay: Relay, session: string): Promise<void> {
  const listed = await relay.list(journalPrefix(session))
  const leftover = listed.flatMap(({ key }) => (key.startsWith(nextPrefix(session)) ? [key] : []))
  await deleteFrames(relay, session, [...framesOf(session, listed).stale, ...leftover])
}

export async function chainEndIn(relay: Relay, session: string, read = journalIn(relay, session)): Promise<{ readonly end: number; readonly sealedEnd: number }> {
  const { frames, sealedEnd } = await read
  let end = sealedEnd
  for await (const { end: reached } of chainOf(relay, frames.filter((frame) => frame.start >= sealedEnd), sealedEnd)) end = reached
  return { end, sealedEnd }
}

export function bornCurrent(db: Database, session: string): number {
  db.query("insert or replace into rewrites (session, done, at, ops, failure, rules) values (?, 1, ?, 0, '', ?)").run(session, Date.now(), REWRITE_RULES)
  return 0
}

async function chainEndAtFirstCapture(capture: Capture, session: string): Promise<number> {
  const { relay, db, device } = capture
  const { end, sealedEnd } = await chainEndIn(relay, session)
  if (end === 0) return bornCurrent(db, session)
  db.query('update journals set end = ?, sealed = ? where session = ? and end = 0').run(end, sealedEnd, session)
  console.error(`${new Date().toISOString()} The journal of ${session} in R2 reaches byte ${end}, and ${device.name} held no row of it, so it uploads the files of ${session} whole from byte ${end}.`)
  return end
}

export function captureAgainFrom(capture: Capture, session: string, tool: Tool, at: number, end: number, problems: Problems): Set<string> {
  const { db, device, roots } = capture
  const paths = db
    .query<{ path: string }, [string]>('select path from files where session = ?')
    .all(session)
    .map(({ path }) => path)
    .filter((path) => !isCodePart(path) && !path.endsWith('/') && ownerOf(path, roots, capture.dataFolders) !== undefined)
  const isAnew = letGoOf(db, session) !== HELD_WHOLE
  continueJournal(db, { session, tool, end: at, sealed: at }, paths.map((path) => ({ session, path, journalSize: 0, localSize: 0, tail: new Uint8Array(), sha256: '', mtime: 0 })))
  if (isAnew) db.query('update journals set let_go = ? where session = ?').run(UPLOADS_ANEW, session)
  rmSync(join(dirname(db.filename), 'code', session), { recursive: true, force: true })
  capture.codeWaiting.delete(session)
  const reached = `The journal of ${session} in R2 reaches byte ${at}, and ${device.name} counted ${end}`
  const hasFiles = tool === 'mod' || paths.some((path) => {
    const owner = ownerOf(path, roots)
    return owner !== undefined && 'isTranscript' in owner && owner.isTranscript && existsSync(path)
  })
  if (hasFiles) console.error(`${new Date().toISOString()} ${reached}, so it uploads the files of ${session} whole again from byte ${at}.`)
  else problems.set(`journal ${session}`, `${reached}, and holds no transcript of the session to upload again, so a restore of the session lacks what the journal held from byte ${at}.`)
  return new Set(paths)
}

export async function sealJournal(capture: Capture, session: string, tool: Tool, problems: Problems): Promise<Set<string>> {
  const end = journalOf(capture.db, session)?.end ?? 0
  const at = await seal(capture, session)
  if (at !== end) return captureAgainFrom(capture, session, tool, at, end, problems)
  capture.db.query('update journals set sealed = ?, sealed_at = ?, replaced = 0 where session = ?').run(at, Date.now(), session)
  if (letGoOf(capture.db, session) === UPLOADS_ANEW && isWhole(capture, session)) await holdWhole(capture, session)
  return new Set()
}

const QUIET = "stopped = '' and end > sealed and sealed_at < ?1"
const COMPACTABLE = "stopped = '' and end > 0 and end = sealed and (replaced = 1 or (compact_after <= ? and sealed - compacted_end > compacted_kept))"

type Sealing = { readonly session: string; readonly tool: Tool }
const anewWhole = (capture: Pick<Capture, 'db'>): Sealing[] =>
  capture.db.query<Sealing, [number]>("select session, tool from journals where stopped = '' and let_go = ?").all(UPLOADS_ANEW).filter(({ session }) => isWhole(capture, session))

export const isUpkeepDue = (capture: Pick<Capture, 'db'>, now = Date.now()): boolean =>
  capture.db.query(`select 1 from journals where (${QUIET}) or (${COMPACTABLE}) limit 1`).get(now - SEAL_EVERY_MS, now) !== null || anewWhole(capture).length > 0

export async function sealQuiet(capture: Capture, problems: Problems, now = Date.now()): Promise<Map<string, Set<string>>> {
  const { db, relay, device, sealWaits } = capture
  const due = [...anewWhole(capture), ...db.query<Sealing, [number]>(`select session, tool from journals where ${QUIET}`).all(now - SEAL_EVERY_MS)]
  const quiet = [...new Map(due.map((sealing) => [sealing.session, sealing])).values()]
  const compactable = db.query<Sealing, [number]>(`select session, tool from journals where ${COMPACTABLE} order by replaced desc, written_at`).all(now)
  const isTried = ({ session }: Sealing): boolean => {
    const wait = sealWaits.get(session)
    if (wait === undefined || wait.passes <= 1) return true
    wait.passes -= 1
    return false
  }
  const again = new Map<string, Set<string>>()
  const compacting = compactable.find(isTried)
  for (const { session, tool } of [...quiet.filter(isTried), ...(compacting === undefined ? [] : [compacting])]) {
    try {
      const claim = await relay.runOne({ op: 'claim', session, take: false })
      if (claim.status === 409) releasedTo(capture, session, claim.holder, `${new Date().toISOString()} ${claim.holder.name} holds the session ${session}, so ${device.name} stops capturing it.`, tool)
      else {
        const files = await sealJournal(capture, session, tool, problems)
        if (files.size > 0) again.set(session, files)
        else await rewriteJournal(capture, session, tool, now, { lagMs: capture.compactLagMs, isForced: false })
      }
      sealWaits.delete(session)
      problems.clear(`seal ${session}`)
    } catch (error) {
      const failures = (sealWaits.get(session)?.failures ?? 0) + 1
      sealWaits.set(session, { failures, passes: Math.min(2 ** (failures - 1), SEAL_WAIT_PASSES) })
      if (error instanceof NoRoom) console.error(`${new Date().toISOString()} ${error.message}`)
      else problems.set(`seal ${session}`, error)
    }
  }
  return again
}

type Span = { readonly start: number; readonly end: number; readonly from: number; readonly to: number; readonly written: number }
type Staged = { readonly header: RecordHeader; readonly from: number; readonly body: number; readonly to: number }

type Group = { readonly spans: Span[]; readonly records: number[]; kept: number }

function groupsOf(spans: readonly Span[], records: readonly Staged[], dropped: ReadonlySet<number>, ends: ReadonlySet<number>): Group[] {
  const groups: Group[] = []
  let next = 0
  for (const span of spans) {
    const inSpan: number[] = []
    let kept = 0
    for (let record = records[next]; record !== undefined && record.from < span.to; record = records[next]) {
      inSpan.push(next)
      if (!dropped.has(next)) kept += record.to - record.from
      next += 1
    }
    const group = groups.at(-1)
    const last = group?.spans.at(-1)
    if (group === undefined || last === undefined || (ends.has(last.to) && group.kept + kept > FRAME_BYTES)) groups.push({ spans: [span], records: inSpan, kept })
    else {
      group.spans.push(span)
      for (const index of inSpan) group.records.push(index)
      group.kept += kept
    }
  }
  return groups
}

async function readAt(handle: FileHandle, at: number, length: number): Promise<Uint8Array> {
  const { bytesRead, buffer } = await handle.read(new Uint8Array(length), 0, length, at)
  if (bytesRead !== length) throw new Error(`anyhost read ${bytesRead} of ${length} bytes at byte ${at} of the journal it compacts.`)
  return buffer
}

async function lineWithin(handle: FileHandle, at: number, end: number): Promise<Uint8Array | undefined> {
  if (at >= end) return undefined
  for (let length = Math.min(4096, end - at); ; length = Math.min(2 * length, end - at)) {
    const read = await readAt(handle, at, length)
    const newline = read.indexOf(10)
    if (newline >= 0) return read.subarray(0, newline)
    if (at + length === end) return undefined
  }
}

async function lineAt(handle: FileHandle, at: number, end: number): Promise<Uint8Array> {
  const line = await lineWithin(handle, at, end)
  if (line === undefined) throw new Error(`The record at byte ${at} of the journal anyhost compacts has no header line.`)
  return line
}

async function lastRecordEnd(handle: FileHandle, from: number, size: number): Promise<number> {
  let at = from
  for (let line = await lineWithin(handle, at, size); line !== undefined; line = await lineWithin(handle, at, size)) {
    const { size: body } = JSON.parse(new TextDecoder().decode(line)) as RecordHeader
    const to = at + line.length + 1 + body
    if (to > size) break
    at = to
  }
  return at
}

async function stagedRecordsOf(handle: FileHandle, size: number, session: string): Promise<Staged[]> {
  const records: Staged[] = []
  let at = 0
  while (at < size) {
    const line = await lineAt(handle, at, size)
    const header = JSON.parse(new TextDecoder().decode(line)) as RecordHeader
    const body = at + line.length + 1
    records.push({ header, from: at, body, to: body + header.size })
    at = body + header.size
  }
  if (at !== size) throw new Error(`The journal of ${session} ends inside a record of ${records.at(-1)?.header.path ?? 'a header'}, so anyhost compacts none of it.`)
  return records
}

async function stagedBytes(handle: FileHandle, records: readonly Staged[]): Promise<Uint8Array> {
  const runs: { from: number; to: number }[] = []
  for (const { from, to } of records) {
    const last = runs.at(-1)
    if (last?.to === from) last.to = to
    else runs.push({ from, to })
  }
  const parts: Uint8Array[] = []
  for (const { from, to } of runs) parts.push(await readAt(handle, from, to - from))
  return Buffer.concat(parts)
}

async function droppedOf(handle: FileHandle, records: readonly Staged[], writers: Writers, count: number, isPartial: boolean): Promise<Set<number>> {
  const dropped = new Set(records.flatMap(({ header }, index) => (isUnkept(fileKeyOf(writers, header), EVERY_WRITER) ? [index] : [])))
  let isCodeLater = false
  const laterWhole = new Map<string, Set<string>>()
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const header = records[index]?.header
    if (header === undefined) continue
    const writer = `${header.device}\0${header.checkout ?? ''}\0${header.path}`
    if (header.path.endsWith('/')) {
      if (isCodeLater) dropped.add(index)
      isCodeLater = true
    } else if (header.after !== null && index < count) {
      const whole = laterWhole.get(basename(header.path)) ?? new Set<string>()
      if (whole.has(writer)) dropped.add(index)
      if (header.at === 0) whole.add(writer)
      else for (const other of whole) if (other !== writer) whole.delete(other)
      laterWhole.set(basename(header.path), whole)
    }
  }
  if (isPartial) return dropped
  const named = new Set<string>()
  for (const [index, { header, body, to }] of records.entries()) {
    if (!header.path.endsWith('/') || dropped.has(index) || body === to) continue
    const code = JSON.parse(new TextDecoder().decode(await lineAt(handle, body, to))) as { readonly parts: readonly (readonly [string, number, string])[] }
    for (const [hash, , where] of code.parts) if (where === 'record') named.add(hash)
  }
  for (const [index, { header }] of records.entries()) if (isCodePart(header.path) && !named.has(basename(header.path))) dropped.add(index)
  return dropped
}

type Replacement = { readonly header: RecordHeader; readonly body: Uint8Array }
export type Rewritten = { readonly isCurrent: boolean; readonly isPartial: boolean; readonly ops: number }

const representedOf = (header: RecordHeader): number => header.chunks?.reduce((total, [, size]) => total + size, 0) ?? 0

async function contentOf(capture: Capture, handle: FileHandle, record: Staged, read: ChunkReader): Promise<Uint8Array> {
  const { header } = record
  if (header.chunks !== undefined) return await bytesOfChunks(read, header)
  const body = await readAt(handle, record.body, record.to - record.body)
  return header.base === undefined ? body : await decompressDelta(body, await downloadBase(capture.relay, basesOf(capture.db), header.base))
}

async function foldOf(capture: Capture, session: string, handle: FileHandle, records: readonly Staged[], run: readonly number[], read: ChunkReader, checkout: string | undefined): Promise<Replacement | undefined> {
  const anchor = records[run[0] ?? -1]?.header
  const last = records[run.at(-1) ?? -1]?.header
  if (anchor === undefined || last === undefined || last.after === null || anchor.at !== 0 || anchor.fork !== undefined) return undefined
  const isOld = anchor.base !== undefined
  if (!isOld && (last.after.size > FORK_BYTES || (run.length < 2 && (anchor.chunks !== undefined || anchor.size < CHUNKED_FROM)))) return undefined
  const parts: Uint8Array[] = []
  let length = 0
  for (const index of run) {
    const record = records[index]
    if (record === undefined || record.header.at > length) return undefined
    while (length > record.header.at) {
      const tail = parts.pop() ?? new Uint8Array()
      const keep = Math.max(0, tail.length - (length - record.header.at))
      if (keep > 0) parts.push(tail.subarray(0, keep))
      length -= tail.length - keep
    }
    const content = await contentOf(capture, handle, record, read)
    parts.push(content)
    length += content.length
  }
  const bytes = Buffer.concat(parts)
  if (bytes.length !== last.after.size || sha256(bytes) !== last.after.sha256) {
    console.error(`${new Date().toISOString()} ${anchor.path} replays to ${bytes.length} bytes from its records, not the ${last.after.size} with the sha256 its last record says, so anyhost leaves its records as they are.`)
    return undefined
  }
  const header = { device: anchor.device, ...(checkout === undefined ? {} : { checkout }), path: anchor.path, at: 0, after: last.after }
  if (bytes.length < CHUNKED_FROM) return { header: { ...header, size: bytes.length }, body: bytes }
  const base = anchor.base === undefined ? undefined : await downloadBase(capture.relay, basesOf(capture.db), anchor.base)
  return { header: { ...header, size: 0, chunks: await chunkListOf(capture, session, bytes, base) }, body: new Uint8Array() }
}

async function foldsOf(capture: Capture, session: string, handle: FileHandle, records: readonly Staged[], dropped: ReadonlySet<number>, count: number, read: ChunkReader): Promise<{ readonly replaced: Map<number, Replacement>; readonly folded: Set<number> }> {
  const runs = new Map<string, { readonly name: string; checkout?: string; readonly indices: number[] }>()
  const replaced = new Map<number, Replacement>()
  const folded = new Set<number>()
  const close = async (key: string): Promise<void> => {
    const run = runs.get(key)
    runs.delete(key)
    const last = run?.indices.at(-1)
    if (run === undefined || last === undefined) return
    const replacement = await foldOf(capture, session, handle, records, run.indices, read, run.checkout)
    if (replacement === undefined) return
    for (const index of run.indices.slice(0, -1)) folded.add(index)
    replaced.set(last, replacement)
  }
  for (let index = 0; index < count; index += 1) {
    const header = records[index]?.header
    if (header === undefined || dropped.has(index) || header.path.endsWith('/') || isCodePart(header.path)) continue
    const key = `${header.device}\0${header.path}`
    const name = basename(header.path)
    for (const [other, run] of [...runs]) if (other !== key && run.name === name) await close(other)
    const run = runs.get(key)
    if (header.after === null || header.at === 0 || (run?.checkout !== undefined && header.checkout !== run.checkout)) await close(key)
    if (header.after !== null && header.at === 0) runs.set(key, { name, ...(header.checkout === undefined ? {} : { checkout: header.checkout }), indices: [index] })
    else if (header.after !== null && run !== undefined && runs.has(key)) {
      run.indices.push(index)
      if (header.checkout !== undefined) run.checkout = header.checkout
    }
  }
  for (const key of [...runs.keys()]) await close(key)
  return { replaced, folded }
}

const nextPrefix = (session: string): string => `${journalPrefix(session)}next/`
const RECHECK_BYTES = 8 * 2 ** 20

type Writers = ReadonlyMap<string, { readonly roots: MachineRoots }>
const EVERY_WRITER = { home: '/home', claudeHome: '/home/.claude', claudeTmp: '/tmp/claude', codexHome: '/home/.codex', checkout: '/home' }

const fileKeyOf = (writers: Writers, { device, path }: Pick<RecordHeader, 'device' | 'path'>): string => {
  const roots = writers.get(device)?.roots
  if (roots === undefined) throw new Error(`The journal holds records of the device ${device}, and the relay knows no machine of that id, so anyhost cannot tell which of its files are one file.`)
  return relocate(new Uint8Array(), path, { ...roots, checkout: roots.home }, EVERY_WRITER).path
}

async function fileStatesOf(capture: Capture, writers: Writers, folder: string, parts: AsyncIterable<Uint8Array>, read: ChunkReader): Promise<{ readonly states: Map<string, string>; readonly torn: readonly RecordHeader[] }> {
  mkdirSync(folder, { recursive: true })
  const replay = new Replay(folder, (header) => fileKeyOf(writers, header), (base) => downloadBase(capture.relay, basesOf(capture.db), base), read)
  for await (const bytes of parts) await replay.push(bytes)
  replay.close()
  await replay.fillAll()
  const states = new Map<string, string>()
  const stateOf = async (staged: string): Promise<string> => {
    const hasher = new Bun.CryptoHasher('sha256')
    for await (const piece of Bun.file(staged).stream()) hasher.update(piece)
    return `${Bun.file(staged).size} ${hasher.digest('hex')}`
  }
  const isKept = (path: string): boolean => !isUnkept(path, EVERY_WRITER)
  for (const [path, { staged, last }] of replay.files) if (!isCodePart(last.path) && isKept(path) && !replay.torn.has(path)) states.set(path, await stateOf(staged))
  for (const [path, { staged }] of replay.removed) if (isKept(path)) states.set(`removed ${path}`, await stateOf(staged))
  for (const path of replay.deleted) if (isKept(path)) states.set(`deleted ${path}`, '')
  for (const path of replay.torn.keys()) if (isKept(path)) states.set(`torn ${path}`, '')
  return { states, torn: [...replay.torn.values()] }
}

async function* stagedRange(handle: FileHandle, from: number, to: number): AsyncGenerator<Uint8Array> {
  for (let at = from; at < to; at += RECHECK_BYTES) yield await readAt(handle, at, Math.min(RECHECK_BYTES, to - at))
}

type Compaction = { readonly sealed: number; readonly compacted_end: number; readonly compacted_kept: number }

function footprintOf({ db, pieceBytes }: Capture, session: string, { sealed, compacted_end, compacted_kept }: Compaction): number {
  const liveBytes = db.query<{ bytes: number }, [string]>('select coalesce(sum(local_size), 0) as bytes from files where session = ?').get(session)?.bytes ?? 0
  return compacted_kept + Math.min(sealed - compacted_end, Math.max(pieceBytes, compacted_kept) + FRAME_BYTES) + 2 * liveBytes
}

export function hasNoRoom(capture: Capture, session: string): boolean {
  const { db } = capture
  const row = db.query<Compaction, [string]>('select sealed, compacted_end, compacted_kept from journals where session = ?').get(session)
  if (row === null) return false
  const fileBytes = db.query<{ path: string; local_size: number }, [string]>("select path, local_size from files where session = ? and path not like '%/'").all(session).reduce((total, { path, local_size }) => total + (isCodePart(path) ? 0 : local_size), 0)
  const codeBytes = keptCodeOf(db, session)?.parts.reduce((total, hash) => total + readCodeFile(db, hash).length, 0) ?? 0
  const half = capture.diskOf(dirname(db.filename)).free / 2
  return footprintOf(capture, session, row) > half && 3 * (fileBytes + codeBytes) <= half
}

export async function rewriteJournal(capture: Capture, session: string, tool: Tool | undefined, now: number, { lagMs, isForced }: { readonly lagMs: number; readonly isForced: boolean }): Promise<Rewritten | undefined> {
  const { db, relay, device } = capture
  const row = db
    .query<{ sealed: number; compacted_end: number; compacted_kept: number; compact_after: number }, [string]>('select sealed, compacted_end, compacted_kept, compact_after from journals where session = ?')
    .get(session)
  if (!isForced && (row === null || row.compact_after > now || row.sealed - row.compacted_end <= row.compacted_kept)) return undefined
  const journal = row ?? { sealed: 0, compacted_end: 0, compacted_kept: 0, compact_after: 0 }
  dropSealedSpool(db, session, journal.sealed)
  if (capture.codeRuns.has(session) || capture.codeWaiting.has(session)) return undefined
  const pieceBytes = Math.max(capture.pieceBytes, journal.compacted_kept)
  const footprint = footprintOf(capture, session, journal)
  const disk = capture.diskOf(dirname(db.filename))
  if (footprint > disk.free / 2) {
    const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`
    throw new NoRoom(`Rewriting ${session}'s journal needs ${gb(footprint)} on a disk with ${gb(disk.free)} free, more than half of it, so anyhost does not start it.`)
  }
  const listed = await relay.list(journalPrefix(session))
  const leftover = listed.flatMap(({ key }) => (key.startsWith(nextPrefix(session)) ? [key] : []))
  if (leftover.length > 0) await Promise.all(relay.run([{ op: 'delete', keys: leftover, holder: session }]))
  const { frames, stale } = framesOf(session, listed)
  const chain = frames.filter((frame) => frame.end !== undefined)
  if (lagMs > 0 && chain.some((frame) => frame.uploaded === undefined)) return undefined
  const young = lagMs === 0 ? undefined : chain.find((frame) => !isCompacted(frame) && (frame.uploaded ?? now) > now - lagMs)
  const old = young === undefined ? chain : chain.slice(0, chain.indexOf(young))
  const oldEnd = old.at(-1)?.end ?? 0
  const pieceEnd = journal.compacted_end + pieceBytes
  const isPieced = old.some(({ end = 0 }) => end >= pieceEnd && end < oldEnd)
  const compactAfter = young === undefined ? 0 : (young.uploaded ?? now) + lagMs
  if (!isForced && !isPieced) db.query('update journals set compact_after = ? where session = ?').run(compactAfter, session)
  if (!isForced && oldEnd - journal.compacted_end <= journal.compacted_kept) return undefined
  const staging = join(dirname(db.filename), 'compact', session)
  mkdirSync(dirname(staging), { recursive: true })
  const handle = await open(staging, 'w+')
  const chunksBefore = db.query<{ count: number }, []>('select count(*) as count from stored_chunks').get()?.count ?? 0
  let reads = 0
  const reader = chunkReader(relay, session)
  const live: ChunksRead = new Set()
  const read: ChunkReader = (name) => ((reads += 1), reader(name))
  const checking = `${staging}.check`
  try {
    const spans: Span[] = []
    let recordEnd = 0
    let isPartial = false
    for await (const { frame, bytes, end } of chainOf(relay, chain, originIn(session, listed))) {
      const from = spans.at(-1)?.to ?? 0
      for (let at = 0; at < bytes.length; ) at += (await handle.write(bytes, at, bytes.length - at, from + at)).bytesWritten
      spans.push({ start: frame.start, end, from, to: from + bytes.length, written: frame.written ?? 0 })
      if (!isPieced || end < pieceEnd || end >= oldEnd) continue
      recordEnd = await lastRecordEnd(handle, recordEnd, from + bytes.length)
      if (recordEnd !== from + bytes.length) continue
      isPartial = true
      break
    }
    const pieceOldEnd = isPartial ? (spans.at(-1)?.end ?? oldEnd) : oldEnd
    const records = await stagedRecordsOf(handle, spans.at(-1)?.to ?? 0, session)
    const writers = await devicesOf(relay)
    const ends = new Set([0, ...records.map(({ to }) => to)])
    const oldSpans = spans.slice(0, old.length)
    let reach = oldSpans.length
    while (reach > 0 && !ends.has(oldSpans[reach - 1]?.to ?? 0)) reach -= 1
    const prefixEnd = oldSpans[reach - 1]?.to ?? 0
    const inPrefix = records.findIndex(({ to }) => to > prefixEnd)
    const count = inPrefix < 0 ? records.length : inPrefix
    const dropped = await droppedOf(handle, records, writers, count, isPartial)
    const { replaced, folded } = await foldsOf(capture, session, handle, records, dropped, count, read)
    const gone = new Set([...[...dropped].filter((index) => index < count), ...folded])
    const keptOf = (index: number): number => {
      const record = records[index]
      const replacement = replaced.get(index)
      if (record === undefined || gone.has(index)) return 0
      return replacement === undefined ? record.to - record.from + representedOf(record.header) : replacement.body.length + representedOf(replacement.header)
    }
    const written: { readonly name: string; readonly body: Uint8Array; readonly changed: readonly Replacement[] }[] = []
    let kept = 0
    const groups = groupsOf(oldSpans.slice(0, reach), records, gone, ends)
    async function* newPrefix(): AsyncGenerator<Uint8Array> {
      for (const group of groups) {
        const [first] = group.spans
        const last = group.spans.at(-1)
        kept += group.records.reduce((total, index) => total + keptOf(index), 0)
        if (first === undefined || last === undefined) continue
        if (!group.records.some((index) => gone.has(index) || replaced.has(index))) {
          yield* stagedRange(handle, first.from, last.to)
          continue
        }
        const parts: Uint8Array[] = []
        for (const index of group.records) {
          const record = records[index]
          const replacement = replaced.get(index)
          if (record === undefined || gone.has(index)) continue
          parts.push(...(replacement === undefined ? [await stagedBytes(handle, [record])] : encodeRecord(replacement.header, replacement.body)))
        }
        const body = Buffer.concat(parts)
        yield body
        written.push({ name: rewrittenName(first.start, last.end, 1 + Math.max(...group.spans.map(({ written: was }) => was))), body: await compressSealed(body), changed: group.records.flatMap((index) => replaced.get(index) ?? []) })
      }
    }
    const before = await fileStatesOf(capture, writers, join(checking, 'before'), stagedRange(handle, 0, prefixEnd), chunkReader(relay, session))
    const { states: after } = await fileStatesOf(capture, writers, join(checking, 'after'), newPrefix(), chunkReader(relay, session, live))
    for (const path of new Set([...before.states.keys(), ...after.keys()])) {
      if (before.states.get(path) !== after.get(path)) throw new Error(`The rewrite of ${session}'s journal replays ${path} as ${after.get(path) ?? 'nothing'}, not the ${before.states.get(path) ?? 'nothing'} its frames give, so anyhost keeps every frame as it was.`)
    }
    for (const { device: writer, path } of before.torn) if (writer === device.id) db.query("update files set journal_size = 0, local_size = 0, tail = x'', sha256 = '', mtime = 0 where session = ? and path = ?").run(session, path)
    const put = async (key: string, bytes: Uint8Array): Promise<'written' | 'held' | 'other'> => {
      const answer = await relay.runOne({ op: 'put', key, bytes, if: { none: '*' }, holder: session })
      if (answer.status === 200) return 'written'
      if (answer.status === 409) {
        releasedTo(capture, session, answer.holder, `${new Date().toISOString()} ${answer.holder.name} took the session ${session} over, so ${device.name} stops capturing it.`, tool)
        return 'held'
      }
      const there = await relay.runOne({ op: 'get', key })
      return there.status === 200 && sameBytes(there.bytes, bytes) ? 'written' : 'other'
    }
    for (const { name, body } of written) if ((await put(`${nextPrefix(session)}${name}`, body)) !== 'written') return undefined
    const check = chunkReader(relay, session, live)
    for (const { name, body, changed } of written) {
      const key = `${nextPrefix(session)}${name}`
      const got = await relay.runOne({ op: 'get', key })
      if (got.status !== 200 || !sameBytes(got.bytes, body)) throw new Error(`${key} does not read back as the frame anyhost wrote, so anyhost keeps every frame of ${session} as it was.`)
      for (const { header } of changed) {
        if (header.chunks === undefined || header.after === null) continue
        const bytes = await bytesOfChunks(check, header)
        if (bytes.length !== header.after.size || sha256(bytes) !== header.after.sha256) throw new Error(`The chunks of ${header.path} in ${key} read back as ${bytes.length} bytes, not the ${header.after.size} its record says, so anyhost keeps every frame of ${session} as it was.`)
      }
    }
    const published: string[] = []
    for (const { name, body } of [...written].reverse()) {
      const outcome = await put(`${journalPrefix(session)}compacted/${name}`, body)
      if (outcome !== 'written') break
      if (outcome === 'written') published.push(`${journalPrefix(session)}compacted/${name}`)
    }
    if (written.length > 0) await Promise.all(relay.run([{ op: 'delete', keys: written.map(({ name }) => `${nextPrefix(session)}${name}`), holder: session }]))
    const isWhole = published.length === written.length
    const left = new Set(records.flatMap(({ header }, index) => (gone.has(index) ? [] : [header.path])))
    const goneParts = new Set([...gone].flatMap((index) => records[index]?.header.path ?? []).filter((path) => (isCodePart(path) || isUnkept(path, capture.roots)) && !left.has(path)))
    if (isWhole && goneParts.size > 0) rmSync(join(dirname(db.filename), 'code', session), { recursive: true, force: true })
    db.transaction(() => {
      if (isWhole) for (const path of goneParts) db.query('delete from files where session = ? and path = ?').run(session, path)
      if (isWhole) db.query('update journals set compacted_end = ?, compacted_kept = ? where session = ?').run(pieceOldEnd, kept, session)
      if (isWhole && !isForced && !isPartial) db.query('update journals set compact_after = ? where session = ?').run(compactAfter, session)
      db.query('update journals set replaced = max(replaced, ?) where session = ?').run(Number(published.length > 0 || stale.length > 0), session)
    })()
    const picked = new Set(framesOf(session, await relay.list(journalPrefix(session))).frames.map(({ key }) => key))
    const stored = (db.query<{ count: number }, []>('select count(*) as count from stored_chunks').get()?.count ?? 0) - chunksBefore
    const isCurrent =
      isWhole &&
      !isPartial &&
      published.every((key) => picked.has(key)) &&
      count === records.length &&
      !records.some((record, index) => record.header.base !== undefined && !gone.has(index) && !replaced.has(index))
    const swept = isCurrent ? await sweepChunks(capture, session, live, now) : 0
    return { isCurrent, isPartial: isWhole && isPartial, ops: swept + 2 + chain.length + reads + stored + 3 * written.length + written.reduce((total, { changed }) => total + changed.reduce((sum, { header }) => sum + (header.chunks?.length ?? 0), 0), 0) }
  } finally {
    await handle.close()
    rmSync(staging, { force: true })
    rmSync(checking, { recursive: true, force: true })
  }
}

export const REWRITE_OPS_PER_DAY = 20_000
const DAY_MS = 86_400_000
const HELD = "stopped = '' and holder = '' and end > 0"

async function sweepChunks(capture: Capture, session: string, live: ChunksRead, now: number): Promise<number> {
  const { db, relay } = capture
  return await underChunkLock(session, async () => {
    const stored = new Set((await relay.list(chunksPrefix(session))).map(({ key }) => key.slice(chunksPrefix(session).length)))
    let ops = 1
    const unnamed = [...stored].filter((name) => !live.has(name))
    const due = new Set(db.query<{ name: string }, [string, number]>('select name from doomed_chunks where session = ? and at <= ?').all(session, now - DOOM_MS).map(({ name }) => name))
    const gone = unnamed.filter((name) => due.has(name))
    for (let from = 0; from < gone.length; from += MAX_KEYS) {
      await relay.runOne({ op: 'delete', keys: gone.slice(from, from + MAX_KEYS).map((name) => chunkKey(session, name)), holder: session })
      ops += 1
    }
    db.transaction(() => {
      for (const name of [...live, ...gone]) db.query('delete from doomed_chunks where session = ? and name = ?').run(session, name)
      for (const name of unnamed.filter((name) => !due.has(name))) {
        db.query('insert or ignore into doomed_chunks (session, name, at) values (?, ?, ?)').run(session, name, now)
        db.query('delete from stored_chunks where session = ? and name = ?').run(session, name)
      }
    })()
    return ops
  })
}

export async function rewriteNext(capture: Capture, problems: Problems, now = Date.now()): Promise<string | undefined> {
  const { db, relay } = capture
  const spent = db.query<{ ops: number }, [number]>('select coalesce(sum(ops), 0) as ops from rewrites where at > ?').get(now - DAY_MS)?.ops ?? 0
  if (spent >= REWRITE_OPS_PER_DAY) return undefined
  const sweep = db
    .query<{ session: string; tool: Tool }, [number, number]>(`select session, tool from journals where ${HELD} and end = sealed and session in (select session from doomed_chunks where at <= ?1) and session not in (select session from rewrites where done = 0 and at > ?2) limit 1`)
    .get(now - DOOM_MS, now - DAY_MS)
  const held = db
    .query<{ session: string; tool: Tool }, [number, number]>(`select session, tool from journals where ${HELD} and end = sealed and session not in (select session from rewrites where (done = 1 and rules = ?1) or (at > ?2 and failure != '')) order by written_at limit 1`)
    .get(REWRITE_RULES, now - DAY_MS)
  const next = sweep ?? held
  if (next === null) return undefined
  const { session, tool } = next
  const record = (done: boolean, ops: number, failure: string): void =>
    void db.query('insert or replace into rewrites (session, done, at, ops, failure, rules) values (?, ?, ?, ?, ?, ?)').run(session, Number(done), now, ops, failure, REWRITE_RULES)
  record(false, 1, `The rewrite of ${session}'s journal that started at ${new Date(now).toISOString()} never finished, as the program stopped during it.`)
  try {
    const rewritten = await rewriteJournal(capture, session, tool, now, { lagMs: 0, isForced: true })
    if (rewritten === undefined) {
      db.query('delete from rewrites where session = ?').run(session)
      return undefined
    }
    await deleteReplaced(relay, session)
    const failure = rewritten.isCurrent || rewritten.isPartial ? '' : `A record of ${session}'s journal still names a base whose file does not replay to its record's sha256, so anyhost keeps it as it is.`
    record(rewritten.isCurrent, rewritten.ops + 1, failure)
    if (failure === '') problems.clear(`rewrite ${session}`)
    else problems.set(`rewrite ${session}`, failure)
  } catch (error) {
    record(false, 1, error instanceof Error ? error.message : String(error))
    if (error instanceof NoRoom) console.error(`${new Date().toISOString()} ${error.message}`)
    else problems.set(`rewrite ${session}`, error)
  }
  return session
}

const folderIn = (root: string | undefined, cwd: string): string => {
  const folder = root === undefined ? '' : relative(root, cwd)
  return folder.startsWith('..') ? '' : folder
}

export const placeOf = (found: Repository, cwd: string): Pick<IndexedSession, 'repo' | 'repoFolder'> & { readonly repoUrl: string } => ({
  repo: found.repository ?? '',
  repoUrl: found.repositoryUrl ?? '',
  repoFolder: found.repository === undefined ? '' : folderIn(found.root, cwd),
})

type Placed = Pick<SessionRow, 'repo' | 'repo_url' | 'repo_folder' | 'instance'>

async function placedIn(capture: Pick<Capture, 'repositoryOf'>, session: string, row: (Placed & Pick<SessionRow, 'cwd'>) | null, cwd: string): Promise<Placed> {
  const found = cwd === '' ? undefined : await capture.repositoryOf({ session, folder: cwd })
  const kept = row?.instance ?? ''
  if (found === undefined || found === null) return { repo: row?.repo ?? '', repo_url: row?.repo_url ?? '', repo_folder: row?.cwd === cwd ? row.repo_folder : '', instance: kept }
  const { repo, repoUrl, repoFolder } = placeOf(found, cwd)
  return { repo, repo_url: repoUrl, repo_folder: repoFolder, instance: found.instance === undefined || found.instance === session ? kept : found.instance }
}

function sessionRow(db: Database, id: string, tool: Tool): SessionRow {
  return (
    db.query<SessionRow, [string]>('select * from sessions where id = ?').get(id) ?? {
      id, tool, title: '', title_rank: 0, first_prompt: '', cwd: '', repo: '', repo_url: '', repo_folder: '', entrypoint: '', last_said: '', last_activity: '', last_prompt_at: '', source: '', metadata: '', parent: '', instance: '', roles: '', size: 0,
    }
  )
}

const summaryTurns = new WeakMap<Database, Map<string, Promise<unknown>>>()
const queuedFollows = new WeakMap<Database, Map<string, Promise<Summarized>>>()
const followed = new WeakMap<Database, Map<string, { readonly path: string; readonly offset: number; readonly tail: string; readonly mtime: number }>>()
const mapIn = <T>(maps: WeakMap<Database, Map<string, T>>, db: Database): Map<string, T> => maps.get(db) ?? maps.set(db, new Map()).get(db) ?? new Map()

function inTurn<T>(db: Database, session: string, work: () => Promise<T>): Promise<T> {
  const turns = mapIn(summaryTurns, db)
  const next = (turns.get(session) ?? Promise.resolve()).then(work, work)
  turns.set(session, next)
  return next
}

export const recordSummary = (capture: Pick<Capture, 'db' | 'roots' | 'repositoryOf'>, id: string, tool: Tool, texts: AsyncIterable<Uint8Array | string> | Iterable<Uint8Array | string>, size: number, writtenAt: string): Promise<boolean> =>
  inTurn(capture.db, id, () => summarizeRow(capture, id, tool, texts, size, writtenAt))

async function summarizeRow(capture: Pick<Capture, 'db' | 'roots' | 'repositoryOf'>, id: string, tool: Tool, texts: AsyncIterable<Uint8Array | string> | Iterable<Uint8Array | string>, size: number, writtenAt: string): Promise<boolean> {
  const { db } = capture
  const row = sessionRow(db, id, tool)
  let after: Summary = { title: row.title, titleRank: row.title_rank, firstPrompt: row.first_prompt, cwd: row.cwd, entrypoint: row.entrypoint, lastSaid: row.last_said, lastActivity: row.last_activity, lastPromptAt: row.last_prompt_at, source: row.source, metadata: row.metadata }
  for await (const text of texts) after = summarize(after, text, tool)
  const lastActivity = after.lastActivity || writtenAt
  const placed = await placedIn(capture, id, row, after.cwd)
  const title = after.title
  db.query(
    `insert into sessions (id, tool, title, title_rank, first_prompt, cwd, repo, repo_url, repo_folder, entrypoint, last_said, last_activity, last_prompt_at, source, metadata, instance, size) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict (id) do update set title = excluded.title, title_rank = excluded.title_rank, first_prompt = excluded.first_prompt, cwd = excluded.cwd,
     repo = excluded.repo, repo_url = excluded.repo_url, repo_folder = excluded.repo_folder, entrypoint = excluded.entrypoint, last_said = excluded.last_said, last_activity = excluded.last_activity,
     last_prompt_at = excluded.last_prompt_at, source = excluded.source, metadata = excluded.metadata, instance = excluded.instance, size = excluded.size`,
  ).run(id, tool, title, after.titleRank, after.firstPrompt, after.cwd, placed.repo, placed.repo_url, placed.repo_folder, after.entrypoint, after.lastSaid, lastActivity, after.lastPromptAt, after.source, after.metadata, placed.instance, size)
  return row.last_activity === '' || after.cwd !== row.cwd || placed.repo !== row.repo || placed.repo_url !== row.repo_url || placed.repo_folder !== row.repo_folder || placed.instance !== row.instance || after.metadata !== row.metadata
}

export type Summarized = 'same' | 'listed' | 'indexed'

export function followSummary(capture: Pick<Capture, 'db' | 'roots' | 'repositoryOf'>, session: string, tool: Tool, path: string): Promise<Summarized> {
  const queued = mapIn(queuedFollows, capture.db)
  const waiting = queued.get(session)
  if (waiting !== undefined) return waiting
  const next = inTurn(capture.db, session, () => {
    queued.delete(session)
    return foldSummary(capture, session, tool, path)
  })
  queued.set(session, next)
  return next
}

const LISTED_COLUMNS = 'title, first_prompt, cwd, repo, last_said, metadata'

async function foldSummary(capture: Pick<Capture, 'db' | 'roots' | 'repositoryOf'>, session: string, tool: Tool, path: string): Promise<Summarized> {
  const { db, roots } = capture
  const info = await stat(path).catch(() => undefined)
  if (tool === 'mod' || info === undefined || !isTranscript(path, roots)) return 'same'
  const listed = (): string => JSON.stringify(db.query(`select ${LISTED_COLUMNS} from sessions where id = ?`).get(session))
  const before = listed()
  const size = db.query<Pick<SessionRow, 'size'>, [string]>('select size from sessions where id = ?').get(session)?.size
  if (size === undefined) return 'same'
  const writtenAt = new Date(info.mtimeMs).toISOString()
  const follows = mapIn(followed, db)
  if (path.endsWith('.zst')) {
    follows.delete(session)
    return summarizedOf(await summarizeRow(capture, session, tool, [await summaryTextOf(path)], size, writtenAt), before !== listed())
  }
  const file = Bun.file(path)
  const tailAt = async (end: number): Promise<string> => Bun.hash(await file.slice(Math.max(0, end - TAIL_BYTES), end).bytes()).toString(16)
  const kept = follows.get(session)
  const isAppended = kept !== undefined && kept.path === path && (info.size > kept.offset || info.mtimeMs === kept.mtime) && (await tailAt(kept.offset)) === kept.tail
  if (isAppended) {
    const bytes = await file.slice(kept.offset, info.size).bytes()
    const end = kept.offset + bytes.lastIndexOf(10) + 1
    if (end === kept.offset) return 'same'
    const isIndexed = await summarizeRow(capture, session, tool, [bytes.subarray(0, end - kept.offset)], size, writtenAt)
    follows.set(session, { path, offset: end, tail: await tailAt(end), mtime: info.mtimeMs })
    return summarizedOf(isIndexed, before !== listed())
  }
  if (kept !== undefined) db.query("update sessions set last_said = '' where id = ?").run(session)
  const tail = await file.slice(Math.max(0, info.size - SUMMARY_END_BYTES), info.size).bytes()
  const end = Math.max(0, info.size - tail.length) + tail.lastIndexOf(10) + 1
  const isIndexed = await summarizeRow(capture, session, tool, [await summaryTextOf(path)], size, writtenAt)
  follows.set(session, { path, offset: end, tail: await tailAt(end), mtime: info.mtimeMs })
  return summarizedOf(isIndexed, before !== listed())
}

const summarizedOf = (isIndexed: boolean, isListed: boolean): Summarized => (isIndexed ? 'indexed' : isListed ? 'listed' : 'same')

export async function recordSummaryFrom(capture: Pick<Capture, 'db' | 'roots' | 'repositoryOf'>, id: string, tool: Tool, paths: readonly string[]): Promise<boolean> {
  const files = paths.map((path) => ({ path, info: statSync(path) })).sort((a, b) => a.info.mtimeMs - b.info.mtimeMs)
  const text = (await Promise.all(files.map(({ path }) => summaryTextOf(path)))).join('')
  const size = files.reduce((total, { info }) => total + info.size, 0)
  return await recordSummary(capture, id, tool, [text], size, new Date(Math.max(...files.map(({ info }) => info.mtimeMs))).toISOString())
}

export function recordParent(db: Database, id: string, parent: string): boolean {
  if (parent === id) return false
  return db.query('update sessions set parent = ? where id = ? and parent != ?').run(parent, id, parent).changes > 0
}

export function recordInstance(db: Database, id: string, instance: string): boolean {
  if (instance === '' || instance === id) return false
  return db.query('update sessions set instance = ? where id = ? and instance != ?').run(instance, id, instance).changes > 0
}

export function recordRoles(db: Database, id: string, roles: readonly Role[] | undefined): boolean {
  if (roles === undefined) return false
  const kept = roles.length === 0 ? '' : JSON.stringify(roles.map(({ name, color }) => ({ name, color })))
  return db.query('update sessions set roles = ? where id = ? and roles != ?').run(kept, id, kept).changes > 0
}

export function recordSource(db: Database, id: string, source: string): boolean {
  if (source === '' || source === id) return false
  return db.query("update sessions set source = ? where id = ? and source = ''").run(source, id).changes > 0
}

export async function recordFolder(capture: Pick<Capture, 'db' | 'roots' | 'repositoryOf'>, id: string, cwd: string, at: string): Promise<boolean> {
  const { db } = capture
  if (cwd === '') return false
  const row = db.query<Pick<SessionRow, 'cwd' | 'repo' | 'repo_url' | 'repo_folder' | 'instance'>, [string]>('select cwd, repo, repo_url, repo_folder, instance from sessions where id = ?').get(id)
  const placed = await placedIn(capture, id, row, cwd)
  if (row !== null && row.cwd === cwd && row.repo === placed.repo && row.repo_url === placed.repo_url && row.repo_folder === placed.repo_folder && row.instance === placed.instance) return false
  if (row === null) db.query("insert into sessions (id, tool, cwd, repo, repo_url, repo_folder, instance, last_activity) values (?, 'claude', ?, ?, ?, ?, ?, ?)").run(id, cwd, placed.repo, placed.repo_url, placed.repo_folder, placed.instance, at)
  else db.query('update sessions set cwd = ?, repo = ?, repo_url = ?, repo_folder = ?, instance = ? where id = ?').run(cwd, placed.repo, placed.repo_url, placed.repo_folder, placed.instance, id)
  return true
}

export async function recordPlace(capture: Pick<Capture, 'db' | 'roots' | 'repositoryOf'>, id: string): Promise<boolean> {
  const cwd = capture.db.query<Pick<SessionRow, 'cwd'>, [string]>('select cwd from sessions where id = ?').get(id)?.cwd ?? ''
  return cwd !== '' && (await recordFolder(capture, id, cwd, ''))
}

export const unkeyedSessions = (db: Database): readonly Pick<SessionRow, 'id' | 'repo'>[] =>
  db.query<Pick<SessionRow, 'id' | 'repo'>, []>("select id, repo from sessions where repo != '' and repo_url = ''").all()

export const unnamedForks = (db: Database): readonly string[] =>
  db.query<Pick<SessionRow, 'id'>, []>("select id from sessions where source != '' and instance = ''").all().map(({ id }) => id)

export const isListedHere = (db: Database, id: string): boolean => db.query('select 1 from sessions where id = ?').get(id) !== null

export const recordName = (db: Database, id: string, name: string): boolean =>
  oneLine(name) !== '' && db.query('update sessions set title = ?, title_rank = ? where id = ? and (title != ? or title_rank < ?)').run(oneLine(name), RENAMED_RANK, id, oneLine(name), RENAMED_RANK).changes > 0

export const forgetUnstarted =(db: Database, id: string): void => void db.query("delete from sessions where id = ? and first_prompt = '' and title_rank < ?").run(id, NAMED_RANK)

type TranscriptRow = { readonly session: string; readonly path: string; readonly kept: number }

const unkeptPathsOf = (session: string, rows: readonly TranscriptRow[]): string[] | undefined => {
  const own = rows.filter(({ path }) => path.endsWith(`${session}.jsonl`) || path.endsWith(`${session}.jsonl.zst`))
  return own.length > 0 && own.every(({ kept }) => kept === 0) ? own.map(({ path }) => path) : undefined
}

export function parentHere(db: Database, session: string): string {
  const row = db.query<Pick<SessionRow, 'metadata' | 'entrypoint' | 'parent'>, [string]>('select metadata, entrypoint, parent from sessions where id = ?').get(session)
  return row === null ? '' : factsOf(row.metadata, row.entrypoint, row.parent).parent
}

export const RESYNC_MS = Number(process.env['ANYHOST_RESYNC_MS'] ?? 5 * 60_000)

type BuiltIndex = { readonly cursor: number; readonly readAllAt: number; readonly entries: ReadonlyMap<string, IndexedSession>; readonly sessions: readonly IndexedSession[] }

const builtIndexes = new WeakMap<Database, BuiltIndex>()

const boardPrefix = (): string => `${sessionFolders()}/`

const entryOf = (row: SessionRow, isOnBoard: boolean, unkept: readonly string[] | undefined): IndexedSession => ({
  id: row.id, tool: row.tool, title: row.title, named: row.title_rank >= NAMED_RANK, firstPrompt: row.first_prompt, cwd: row.cwd, repo: row.repo, ...(row.repo_url === '' ? {} : { repoUrl: row.repo_url }), repoFolder: row.repo_folder,
  entrypoint: row.entrypoint, lastSaid: row.last_said, lastActivity: row.last_activity, lastPromptAt: row.last_prompt_at, source: row.source, ...(row.instance === '' ? {} : { instance: row.instance }), ...(row.roles === '' ? {} : { roles: JSON.parse(row.roles) as Role[] }), size: row.size,
  deleted: unkept !== undefined && !unkept.some((path) => existsSync(path)),
  ...factsOf(row.metadata, row.entrypoint, row.parent),
  ...(isOnBoard ? { board: true } : {}),
})

const byActivity = (a: IndexedSession, b: IndexedSession): number => (a.lastActivity < b.lastActivity ? 1 : a.lastActivity > b.lastActivity ? -1 : 0)

const changeCount = (db: Database): number => db.query<{ changed: number }, []>('select changed from index_changed').get()?.changed ?? 0

function readWholeIndex(db: Database): BuiltIndex {
  return db.transaction((): BuiltIndex => {
    const cursor = changeCount(db)
    const onBoard = new Set(db.query<{ session: string }, [string]>('select distinct session from files where path >= ?1 and path < ?1 || char(0x10FFFF)').all(boardPrefix()).map(({ session }) => session))
    const transcripts = new Map<string, TranscriptRow[]>()
    for (const row of db.query<TranscriptRow, []>(`select session, path, sha256 != '' as kept from files where ${IS_TRANSCRIPT_PATH}`).all()) transcripts.set(row.session, [...(transcripts.get(row.session) ?? []), row])
    const entries = new Map(db.query<SessionRow, []>('select * from sessions').all().map((row) => [row.id, entryOf(row, onBoard.has(row.id), unkeptPathsOf(row.id, transcripts.get(row.id) ?? []))]))
    db.query('delete from index_changes where changed < ?1 and session not in (select id from sessions) and session not in (select session from files)').run(cursor)
    db.query('update index_pruned set below = ?').run(cursor)
    return { cursor, readAllAt: Date.now(), entries, sessions: [...entries.values()].sort(byActivity) }
  }).immediate()
}

function readChangedIndex(db: Database, built: BuiltIndex, cursor: number): BuiltIndex {
  const changed = db.query<{ session: string }, [number]>('select session from index_changes where changed >= ?').all(built.cursor)
  const entries = new Map(built.entries)
  for (const { session } of changed) {
    const row = db.query<SessionRow, [string]>('select * from sessions where id = ?').get(session)
    if (row === null) {
      entries.delete(session)
      continue
    }
    const isOnBoard = db.query<{ found: number }, [string, string]>('select 1 as found from files where session = ?1 and path >= ?2 and path < ?2 || char(0x10FFFF) limit 1').get(session, boardPrefix()) !== null
    const transcripts = db.query<TranscriptRow, [string]>(`select session, path, sha256 != '' as kept from files where session = ? and ${IS_TRANSCRIPT_PATH}`).all(session)
    entries.set(session, entryOf(row, isOnBoard, unkeptPathsOf(session, transcripts)))
  }
  return { cursor, readAllAt: built.readAllAt, entries, sessions: changed.length === 0 ? built.sessions : [...entries.values()].sort(byActivity) }
}

function indexOf(db: Database): readonly IndexedSession[] {
  const cursor = changeCount(db)
  const built = builtIndexes.get(db)
  if (built?.cursor === cursor && Date.now() - built.readAllAt < RESYNC_MS) return built.sessions
  const pruned = db.query<{ below: number }, []>('select below from index_pruned').get()?.below ?? 0
  const rebuilt = built === undefined || built.cursor < pruned || Date.now() - built.readAllAt >= RESYNC_MS ? readWholeIndex(db) : readChangedIndex(db, built, cursor)
  builtIndexes.set(db, rebuilt)
  return rebuilt.sessions
}

const indexKey = (device: Device): string => `sessions/${device.id}/index.json`

type IndexEntry = Omit<IndexedSession, keyof Facts | 'entrypoint'> & Partial<Facts> & { readonly entrypoint?: string }

const decodedEntries = new Map<string, WeakRef<IndexedSession>>()
const forgetEntry = new FinalizationRegistry<string>((text) => {
  if (decodedEntries.get(text)?.deref() === undefined) decodedEntries.delete(text)
})

const decodedEntryOf = (entry: IndexEntry): IndexedSession => {
  const text = JSON.stringify(entry)
  const known = decodedEntries.get(text)?.deref()
  if (known !== undefined) return known
  const decoded = { ...factsOf('', entry.entrypoint ?? ''), ...entry, entrypoint: entry.entrypoint ?? '' }
  decodedEntries.set(text, new WeakRef(decoded))
  forgetEntry.register(decoded, text)
  return decoded
}

export const indexEntriesOf = (text: string): IndexedSession[] => (JSON.parse(text) as (IndexEntry | { readonly tool: 'codex' })[]).flatMap((entry) => (entry.tool === 'codex' ? [] : [decodedEntryOf(entry)]))

const decodedOnce = new WeakMap<Read, IndexedSession[]>()

export const indexedIn = (answer: Read | undefined): IndexedSession[] => {
  if (answer === undefined || !('bytes' in answer)) return []
  const sessions = decodedOnce.get(answer) ?? indexEntriesOf(new TextDecoder().decode(answer.bytes))
  decodedOnce.set(answer, sessions)
  return sessions
}

function keptIndexOf(capture: Capture): Promise<readonly IndexedSession[]> {
  const key = indexKey(capture.device)
  const [kept] = capture.relay.cached([key])
  const isReading = capture.keptIndex !== undefined
  capture.keptIndex ??= capture.relay.read([key]).then(
    ([answer]) => indexedIn(answer),
    (error: unknown) => {
      capture.keptIndex = undefined
      throw error
    },
  )
  if (kept === undefined) return capture.keptIndex
  if (!isReading) capture.keptIndex.catch((error: unknown) => console.error(`${new Date().toISOString()} anyhost could not read this machine's index in R2: ${error instanceof Error ? error.message : String(error)}`))
  return Promise.resolve(indexedIn(kept))
}

export async function relistSessions(capture: Capture): Promise<number> {
  const { db } = capture
  const journaled = new Set(db.query<{ session: string }, []>('select session from journals').all().map(({ session }) => session))
  const rows = new Map(db.query<Pick<SessionRow, 'id' | 'cwd' | 'last_said'> & { readonly titled: number }, []>('select id, cwd, last_said, titled from sessions').all().map((row) => [row.id, row]))
  const kept = new Map((await keptIndexOf(capture)).map((entry) => [entry.id, entry]))
  let relisted = 0
  for (const [id, { tool, paths }] of await transcriptsOn(capture.roots)) {
    const row = rows.get(id)
    const entry = kept.get(id)
    if (!journaled.has(id) || (row !== undefined && row.last_said !== '' && row.titled >= SUMMARY_RULES) || (row ?? entry)?.cwd === '') continue
    if (row === undefined && entry !== undefined) {
      db.query('insert into sessions (id, tool, title, title_rank, first_prompt, cwd, repo, repo_url, repo_folder, entrypoint, last_said, last_activity, last_prompt_at, source, size) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, tool, entry.title, entry.named === true ? NAMED_RANK : 0, entry.firstPrompt, entry.cwd, entry.repo, entry.repoUrl ?? '', entry.repoFolder, entry.entrypoint ?? '', entry.lastSaid ?? '', entry.lastActivity, entry.lastPromptAt ?? '', entry.source ?? '', entry.size,
      )
    }
    db.query("update sessions set last_said = '' where id = ?").run(id)
    await recordSummaryFrom(capture, id, tool, paths)
    db.query('update sessions set titled = ? where id = ?').run(SUMMARY_RULES, id)
    if (row === undefined || db.query<Pick<SessionRow, 'last_said'>, [string]>('select last_said from sessions where id = ?').get(id)?.last_said !== '') relisted += 1
  }
  return relisted
}

const SUMMARY_END_BYTES = 1 << 20

const wholeLinesOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes.subarray(0, bytes.lastIndexOf(10) + 1))

const endsTextOf = (head: Uint8Array, tail: Uint8Array): string => `${wholeLinesOf(head)}${wholeLinesOf(tail.subarray(tail.indexOf(10) + 1))}`

export async function summaryTextOf(path: string): Promise<string> {
  if (path.endsWith('.zst')) return await zstdSummaryTextOf(createReadStream(path), path)
  const file = Bun.file(path)
  if (file.size <= SUMMARY_END_BYTES) return wholeLinesOf(await file.bytes())
  return endsTextOf(await file.slice(0, SUMMARY_END_BYTES).bytes(), await file.slice(file.size - SUMMARY_END_BYTES).bytes())
}

async function zstdSummaryTextOf(compressed: Readable, path: string): Promise<string> {
  let head = new Uint8Array()
  const tail: Uint8Array[] = []
  let [tailBytes, size] = [0, 0]
  try {
    for await (const chunk of compressed.pipe(zlib.createZstdDecompress({ params: { [C.ZSTD_d_windowLogMax]: 27 } })) as AsyncIterable<Uint8Array>) {
      if (head.length < SUMMARY_END_BYTES) head = Buffer.concat([head, chunk.subarray(0, SUMMARY_END_BYTES - head.length)])
      tail.push(chunk)
      ;[tailBytes, size] = [tailBytes + chunk.length, size + chunk.length]
      for (let first = tail[0]; first !== undefined && tailBytes - first.length >= SUMMARY_END_BYTES; first = tail[0]) tailBytes -= tail.shift()?.length ?? 0
    }
  } catch (error) {
    console.error(`${new Date().toISOString()} anyhost summarizes nothing of ${path}, as its zstd frame does not decompress: ${error instanceof Error ? error.message : String(error)}`)
    return ''
  } finally {
    compressed.destroy()
  }
  if (size <= SUMMARY_END_BYTES) return wholeLinesOf(head)
  const last = Buffer.concat(tail)
  return endsTextOf(head, last.subarray(last.length - SUMMARY_END_BYTES))
}

const ownIndexes = new WeakMap<Capture, { readonly here: readonly IndexedSession[]; readonly kept: readonly IndexedSession[]; readonly merged: readonly IndexedSession[] }>()

export async function ownIndex(capture: Capture): Promise<readonly IndexedSession[]> {
  const here = indexOf(capture.db)
  const kept = await keptIndexOf(capture)
  const known = ownIndexes.get(capture)
  if (known?.here === here && known.kept === kept) return known.merged
  const ids = new Set(here.map(({ id }) => id))
  const merged = [...here, ...kept.filter(({ id }) => !ids.has(id) && capture.isJournaled.get(id) !== false)].sort(byActivity)
  ownIndexes.set(capture, { here, kept, merged })
  return merged
}

const JOURNAL_READS = 20

export async function dropUnheld(capture: Capture, isKept: (session: string) => boolean, only?: string): Promise<number> {
  const { db, relay, device, roots, isJournaled } = capture
  await capture.holders.current()
  const placed = db
    .query<{ session: string }, [string]>(`select session from journals where end > 0 or stopped != '' union select session from files where sha256 != '' and ${IS_TRANSCRIPT_PATH} union select session from holders where (device != '' and device != ?) or wanted != ''`)
    .all(device.id)
  const held = new Set(placed.map(({ session }) => session))
  const listed = only === undefined ? (await ownIndex(capture)).map(({ id }) => id) : [only]
  const unplaced = listed.filter((id) => !held.has(id) && isJournaled.get(id) !== true && !isKept(id))
  if (unplaced.length === 0) return 0
  const onDisk = await transcribedIn(roots.claudeHome)
  const asked = unplaced.filter((id) => !onDisk.has(id))
  let dropped = 0
  for (let at = 0; at < asked.length; at += JOURNAL_READS) {
    const read = await Promise.all(asked.slice(at, at + JOURNAL_READS).map(async (id) => ({ id, journal: await journalIn(relay, id) })))
    for (const { id, journal } of read) {
      if (journal.listed.length > 0 || journal.frames.length > 0) isJournaled.set(id, true)
      if (isJournaled.get(id) === true || (journalOf(db, id)?.end ?? 0) > 0 || isKept(id)) continue
      db.transaction(() => {
        for (const table of ['files', 'journals'] as const) db.query(`delete from ${table} where session = ?`).run(id)
        db.query('delete from sessions where id = ?').run(id)
      })()
      isJournaled.set(id, false)
      dropped += 1
    }
  }
  if (dropped > 0) ownIndexes.delete(capture)
  return dropped
}

export async function writeIndex(capture: Capture): Promise<void> {
  const index = JSON.stringify(await ownIndex(capture))
  if (index === capture.lastIndex) return
  await capture.relay.runOne({ op: 'put', key: indexKey(capture.device), bytes: new TextEncoder().encode(index) })
  capture.lastIndex = index
}
