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

export const partsIn = (record: Uint8Array): string[] => {
  const { parts } = JSON.parse(new TextDecoder().decode(record.subarray(0, record.indexOf(10)))) as { readonly parts: readonly (readonly [string, number, string])[] }
  return parts.flatMap(([hash, , where]) => (where === 'record' ? [hash] : []))
}

export const isCodeKept = (db: Database, sha256: string): boolean => existsSync(codeIn(keptFolder(db), sha256))

export const keptCodeOf = (db: Database, session: string): KeptCode | undefined => {
  const row = db.query<{ json: string }, [string]>('select json from kept_code where session = ?').get(session)
  return row === null ? undefined : (JSON.parse(row.json) as KeptCode)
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
  const named = new Set(db.query<{ json: string }, []>('select json from kept_code').all().flatMap(({ json }) => {
    const { record, parts } = JSON.parse(json) as KeptCode
    return [record, ...parts]
  }))
  for (const name of readdirSync(folder)) if (!named.has(name) && statSync(join(folder, name)).mtimeMs < now - DAY_MS) rmSync(join(folder, name), { force: true })
}
