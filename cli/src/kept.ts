import type { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Tool } from './transcript.ts'

const DAY_MS = 86_400_000

export type KeptCode = { readonly folder: string; readonly device: string; readonly checkout?: string; readonly record: string; readonly parts: readonly string[] }
export type Manifest = { readonly session: string; readonly tool: Tool; readonly checkout?: string; readonly files: readonly string[]; readonly code?: KeptCode }

export const keptFolder = (db: Database): string => join(dirname(db.filename), 'backup')
export const manifestsIn = (kept: string): string => join(kept, 'sessions')
export const codeIn = (kept: string, sha256: string): string => join(kept, 'code', sha256)
export const manifestOf = (db: Database, session: string): string => join(manifestsIn(keptFolder(db)), `${session}.json`)
export const keptOfManifest = (manifest: string): string => dirname(dirname(manifest))

export const codePathsOf = (manifest: string, { code }: Pick<Manifest, 'code'>): string[] => (code === undefined ? [] : [code.record, ...code.parts].map((sha256) => codeIn(keptOfManifest(manifest), sha256)))

const writeWhole = (path: string, bytes: Uint8Array | string): void => {
  mkdirSync(dirname(path), { recursive: true })
  const staged = `${path}.${process.pid}`
  writeFileSync(staged, bytes)
  renameSync(staged, path)
}

export function keepCodeFile(db: Database, sha256: string, bytes: Uint8Array): void {
  const path = codeIn(keptFolder(db), sha256)
  if (!existsSync(path)) writeWhole(path, bytes)
}

export const readCodeFile = (db: Database, sha256: string): Uint8Array => new Uint8Array(readFileSync(codeIn(keptFolder(db), sha256)))

export const codeSizeOf = (db: Database, sha256: string): number => statSync(codeIn(keptFolder(db), sha256)).size

export const partsIn = (record: Uint8Array): string[] => {
  const { parts } = JSON.parse(new TextDecoder().decode(record.subarray(0, record.indexOf(10)))) as { readonly parts: readonly (readonly [string, number, string])[] }
  return parts.flatMap(([hash, , where]) => (where === 'record' ? [hash] : []))
}

export const isCodeKept = (db: Database, sha256: string): boolean => existsSync(codeIn(keptFolder(db), sha256))

export const keptCodeOf = (db: Database, session: string): KeptCode | undefined => {
  const row = db.query<{ json: string }, [string]>('select json from kept_code where session = ?').get(session)
  return row === null ? undefined : (JSON.parse(row.json) as KeptCode)
}

export type WaitingCode = { readonly folder: string; readonly record: string; readonly parts: readonly (readonly [sha256: string, size: number])[] }
type NewCode = { readonly folder: string; readonly record: string; readonly header: Uint8Array; readonly parts: readonly { readonly sha256: string; readonly bytes: Uint8Array }[] }

const waitingOf = ({ folder, record, parts }: { readonly folder: string; readonly record: string; readonly parts: string }): WaitingCode => ({ folder, record, parts: JSON.parse(parts) as WaitingCode['parts'] })

export const waitingCodeOf = (db: Database, session: string): WaitingCode | undefined => {
  const row = db.query<{ folder: string; record: string; parts: string }, [string]>('select folder, record, parts from code_waiting where session = ?').get(session)
  return row === null ? undefined : waitingOf(row)
}

export const sessionsWithWaitingCode = (db: Database): { readonly session: string; readonly folder: string }[] => db.query<{ session: string; folder: string }, []>('select session, folder from code_waiting').all()

export const isCodeWaiting = (db: Database, session: string): boolean => db.query('select 1 from code_waiting where session = ?').get(session) !== null

export const waitingBytesOf = (code: WaitingCode | undefined): number => (code?.parts ?? []).reduce((total, [, size]) => total + size, 0)

export function recordWaitingCode(db: Database, session: string, { folder, record, parts }: WaitingCode): void {
  db.query('insert or replace into code_waiting (session, folder, record, parts) values (?, ?, ?, ?)').run(session, folder, record, JSON.stringify(parts))
}

export function keepWaitingCode(db: Database, session: string, { folder, record, header, parts }: NewCode): void {
  db.transaction(() => {
    keepCodeFile(db, record, header)
    for (const { sha256, bytes } of parts) keepCodeFile(db, sha256, bytes)
    recordWaitingCode(db, session, { folder, record, parts: parts.map(({ sha256, bytes }) => [sha256, bytes.length]) })
  }).immediate()
}

export function dropWaitingCode(db: Database, session: string): void {
  const waiting = waitingCodeOf(db, session)
  if (waiting === undefined) return
  db.transaction(() => {
    db.query('delete from code_waiting where session = ?').run(session)
    const named = namedCode(db)
    for (const sha256 of [waiting.record, ...waiting.parts.map(([hash]) => hash)]) if (!named.has(sha256)) rmSync(codeIn(keptFolder(db), sha256), { force: true })
  }).immediate()
}

const namedCode = (db: Database): Set<string> => {
  const kept = db.query<{ json: string }, []>('select json from kept_code').all().map(({ json }) => JSON.parse(json) as KeptCode)
  const waiting = db.query<{ folder: string; record: string; parts: string }, []>('select folder, record, parts from code_waiting').all().map(waitingOf)
  return new Set([...kept.flatMap(({ record, parts }) => [record, ...parts]), ...waiting.flatMap(({ record, parts }) => [record, ...parts.map(([sha256]) => sha256)])])
}

export const recordKeptCode = (db: Database, session: string, end: number, code: KeptCode): void =>
  void db.query('insert or replace into kept_code (session, end, json) values (?, ?, ?)').run(session, end, JSON.stringify(code))

const written = new WeakMap<Database, Map<string, string>>()

const WRITTEN_AT_ONCE = 250

export async function writeManifests(db: Database, manifests: readonly Manifest[]): Promise<string[]> {
  const folder = manifestsIn(keptFolder(db))
  mkdirSync(folder, { recursive: true })
  const known = written.get(db) ?? new Map(readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => [name, readFileSync(join(folder, name), 'utf8')]))
  written.set(db, known)
  const named = new Set<string>()
  for (const [index, manifest] of manifests.entries()) {
    if (index % WRITTEN_AT_ONCE === WRITTEN_AT_ONCE - 1) await new Promise((resolve) => setImmediate(resolve))
    const name = `${manifest.session}.json`
    const text = JSON.stringify(manifest)
    named.add(name)
    if (known.get(name) === text) continue
    writeWhole(join(folder, name), text)
    known.set(name, text)
  }
  for (const name of [...known.keys()]) {
    if (named.has(name)) continue
    rmSync(join(folder, name), { force: true })
    known.delete(name)
  }
  return [...named].map((name) => join(folder, name))
}

export function dropUnnamedCode(db: Database, now = Date.now()): void {
  const folder = dirname(codeIn(keptFolder(db), 'any'))
  if (!existsSync(folder)) return
  const named = namedCode(db)
  for (const name of readdirSync(folder)) if (!named.has(name) && statSync(join(folder, name)).mtimeMs < now - DAY_MS) rmSync(join(folder, name), { force: true })
}
