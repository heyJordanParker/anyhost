import type { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DeviceRef } from '../../relay/protocol.ts'
import type { Backup } from './backup.ts'
import { keptAnswer, LET_GO, type Problems } from './capture.ts'
import type { DatabaseLogs } from './databases.ts'
import { resticProgram, stateFolder, type DataFolder } from './device.ts'
import { codeIn, dropUnnamedCode, keptCodeOf, keptFolder, writeManifests, type Manifest } from './kept.ts'
import { CODE_IS_KEPT } from './letgo.ts'
import type { Relay } from './relay.ts'
import type { Tool } from './transcript.ts'

const SNAPSHOT_MS = Number(process.env['ANYHOST_SNAPSHOT_MS'] ?? 15 * 60_000)
const DAY_MS = 86_400_000
const isTranscriptOf = (session: string, path: string): boolean => path.endsWith(`/${session}.jsonl`)
const isOwn = (path: string): boolean => !path.startsWith('anyhost:code/') && !/\/(subagents\/|$)/.test(path)

type Kind = 'sessions' | 'data'
const KEEP: Readonly<Record<Kind | 'databases', string>> = { sessions: '7d', data: '30d', databases: '30d' }

export type Snapshots = {
  changed(session: string, path: string): void
  takeDue(): Promise<void>
  restoreDatabases(devices: readonly string[], first: string): Promise<void>
}

type Row = { readonly session: string; readonly tool: Tool; readonly end: number; readonly let_go: number; readonly is_current: number; readonly backed_up: number | null }

const heldHere = (db: Database, device: DeviceRef, held: ReadonlyMap<string, string>): Row[] =>
  db
    .query<Row, []>(`select journals.session, tool, journals.end, let_go, ${CODE_IS_KEPT} as is_current, backed_up.end as backed_up from journals left join backed_up using (session) where tool = 'claude' and holder = ''`)
    .all()
    .filter(({ session }) => (held.get(session) ?? device.id) === device.id)

const isBackupDue = (db: Database, device: DeviceRef, held: ReadonlyMap<string, string>): boolean =>
  heldHere(db, device, held).some(({ end, let_go, is_current, backed_up }) => end > 0 && let_go !== LET_GO && is_current === 1 && backed_up !== end)

const LISTED_AT_ONCE = 250

export async function sessionsToBackUp(db: Database, device: DeviceRef, held: ReadonlyMap<string, string>, heard: ReadonlyMap<string, ReadonlySet<string>> = new Map()): Promise<{ readonly paths: string[]; readonly reached: ReadonlyMap<string, number>; readonly lost: ReadonlySet<string> }> {
  const rows = heldHere(db, device, held)
  const filesOf = db.query<{ path: string }, [string, number]>("select path from files join journals using (session) where session = ? and (sha256 != '' or let_go = ?)")
  const lost = new Set<string>()
  const manifestFor = ({ session, tool, let_go }: Row): Manifest[] => {
    const paths = [...new Set([...filesOf.all(session, LET_GO).map(({ path }) => path), ...(heard.get(session) ?? [])])].filter(isOwn).sort()
    const isThere = paths.some((path) => isTranscriptOf(session, path) && existsSync(path))
    if (!isThere && let_go !== LET_GO) return []
    if (!isThere) lost.add(session)
    const code = keptCodeOf(db, session)
    return [{ session, tool, files: paths, ...(code === undefined ? {} : { code }) }]
  }
  const manifests: Manifest[] = []
  for (const [index, row] of rows.entries()) {
    if (index % LISTED_AT_ONCE === LISTED_AT_ONCE - 1) await new Promise((resolve) => setImmediate(resolve))
    manifests.push(...manifestFor(row))
  }
  const named = new Set(manifests.map(({ session }) => session))
  const code = manifests.flatMap((manifest) => (manifest.code === undefined ? [] : [manifest.code.record, ...manifest.code.parts]))
  return {
    paths: [...new Set([...(await writeManifests(db, manifests)), ...manifests.flatMap((manifest) => manifest.files), ...code.map((sha256) => codeIn(keptFolder(db), sha256))])],
    reached: new Map(rows.flatMap(({ session, end, is_current }) => (named.has(session) && is_current === 1 ? [[session, end]] : []))),
    lost,
  }
}

export const recordBackedUp = (db: Database, reached: ReadonlyMap<string, number>): void =>
  void db.transaction(() => {
    for (const [session, end] of reached) db.query('insert into backed_up (session, end) values (?, ?) on conflict (session) do update set end = excluded.end where end != excluded.end').run(session, end)
  })()

export function keepSnapshots({ relay, device, db, problems, holders, dataFolders, databases, backup }: { readonly backup: () => Backup; readonly databases: DatabaseLogs; readonly relay: Relay; readonly device: DeviceRef; readonly db: Database; readonly problems: Problems; readonly holders: () => ReadonlyMap<string, string>; readonly dataFolders: () => readonly DataFolder[] }): Snapshots {
  const folder = join(stateFolder(), 'backup')
  const heardPaths = new Map<string, Set<string>>()
  const changedAt: Record<Kind, number> = {
    sessions: 0,
    data: db.query<{ mtime: number | null }, [string]>("select max(mtime) as mtime from files where session like '%@' || ?1").get(device.id)?.mtime ?? 0,
  }
  const taken = { sessions: keptAnswer<number>(db, 'snapshot of sessions taken'), data: keptAnswer<number>(db, 'snapshot of data taken') }
  const takenAt: Record<Kind, number> = { sessions: taken.sessions.last ?? 0, data: taken.data.last ?? 0 }
  const triedAt: Record<Kind | 'databases', number> = { sessions: 0, data: 0, databases: 0 }
  let isLogTaken = false
  const kept = keptAnswer<readonly string[]>(db, 'databases to restore')
  let owed = kept.last ?? []
  const owe = (devices: readonly string[]): void => {
    owed = devices
    kept.keep(devices)
  }
  const forgotten = keptAnswer<number>(db, 'snapshots forgotten')
  let forgottenAt = forgotten.last ?? 0
  let taking: Promise<void> | undefined

  const open = (): Backup => {
    const program = resticProgram()
    if (!existsSync(program)) throw new Error(`${program} is missing, so anyhost backs up no session. Run cmod update anyhost, whose install step puts it there.`)
    return backup()
  }
  let reaching: ReadonlyMap<string, number> = new Map()
  let lostBefore: ReadonlySet<string> = new Set()
  const sessionFiles = async (): Promise<readonly string[]> => {
    const { paths, reached, lost } = await sessionsToBackUp(db, device, holders(), heardPaths)
    for (const session of lostBefore) if (!lost.has(session)) problems.clear(`backup ${session}`)
    for (const session of lost) problems.set(`backup ${session}`, `The transcript of ${session} is gone from this disk, and only the backup still holds it, so anyhost deletes no old snapshot of a session until the transcript is back or the session is deleted.`)
    lostBefore = lost
    reaching = reached
    return paths
  }
  const filesOf: Readonly<Record<Kind, () => Promise<readonly string[]>>> = {
    sessions: sessionFiles,
    data: async () => dataFolders().map((data) => data.folder).filter((path) => existsSync(path)),
  }
  const takeOne = async (kind: Kind): Promise<void> => {
    if (Date.now() - Math.max(takenAt[kind], triedAt[kind]) < SNAPSHOT_MS || (changedAt[kind] <= takenAt[kind] && !(kind === 'sessions' && isBackupDue(db, device, holders())))) return
    const at = Date.now()
    triedAt[kind] = at
    try {
      const paths = await filesOf[kind]()
      if (paths.length > 0) await open().snapshotFiles(kind, paths)
      if (kind === 'sessions') recordBackedUp(db, reaching)
      takenAt[kind] = at
      taken[kind].keep(at)
      problems.clear(`snapshot of ${kind}`)
    } catch (error) {
      problems.set(`snapshot of ${kind}`, error)
    }
  }
  const takeDatabases = async (): Promise<void> => {
    if (Date.now() - triedAt.databases < SNAPSHOT_MS) return
    triedAt.databases = Date.now()
    try {
      const wasTaken = isLogTaken
      isLogTaken = false
      const isWritten = await databases.write()
      if ((isWritten || !wasTaken) && existsSync(databases.folder)) await open().snapshotFiles('databases', [databases.folder])
      isLogTaken = true
      problems.clear('snapshot of databases')
    } catch (error) {
      problems.set('snapshot of databases', error)
    }
  }
  const restoreLogs = async (devices: readonly string[], choice: readonly string[] = []): Promise<void> => {
    for (const id of devices) {
      const target = join(folder, 'restored')
      rmSync(target, { recursive: true, force: true })
      mkdirSync(target, { recursive: true })
      try {
        for (const logs of await open().restoreFiles('databases', id, target, choice)) await databases.restore(logs)
      } finally {
        rmSync(target, { recursive: true, force: true })
      }
    }
  }
  const restoreOwed = async (): Promise<void> => {
    if (owed.length === 0) return
    try {
      await restoreLogs(owed)
      owe([])
      problems.clear('restore of databases')
    } catch (error) {
      problems.set('restore of databases', error)
    }
  }
  const forgetOld = async (): Promise<void> => {
    if (lostBefore.size === 0) await open().forget('sessions', KEEP.sessions)
    await open().forget('data', KEEP.data)
    await open().forget('databases', KEEP.databases)
    await open().prune()
    dropUnnamedCode(db)
    forgottenAt = Date.now()
    forgotten.keep(forgottenAt)
  }
  const take = async (): Promise<void> => {
    for (const step of [restoreOwed, takeDatabases, () => takeOne('data'), () => takeOne('sessions')]) if (relay.state.is === 'connected') await step()
    if (Date.now() - forgottenAt >= DAY_MS && relay.state.is === 'connected') await forgetOld()
  }

  return {
    changed(session, path) {
      if (session.includes('@')) return void (changedAt.data = Date.now())
      if (!isOwn(path)) return
      heardPaths.set(session, (heardPaths.get(session) ?? new Set()).add(path))
      changedAt.sessions = Date.now()
    },
    takeDue() {
      if (!Number.isFinite(SNAPSHOT_MS)) return Promise.resolve()
      return (taking ??= take().finally(() => (taking = undefined)))
    },
    async restoreDatabases(devices, first) {
      if (!existsSync(resticProgram())) return
      await restoreLogs(devices, ['--include', `**/${encodeURIComponent(first)}`])
      owe(devices)
    },
  }
}
