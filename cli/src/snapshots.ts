import type { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { DeviceRef } from '../../relay/protocol.ts'
import { openBackup, type Backup } from './backup.ts'
import { keptAnswer, type Problems } from './capture.ts'
import type { DatabaseLogs } from './databases.ts'
import { resticProgram, stateFolder, type DataFolder } from './device.ts'
import type { Relay } from './relay.ts'

const SNAPSHOT_MS = Number(process.env['ANYHOST_SNAPSHOT_MS'] ?? 15 * 60_000)
const DAY_MS = 86_400_000
const RESUMABLE_DAYS = 7
const isTranscriptOf = (session: string, path: string): boolean => path.endsWith(`/${session}.jsonl`)
const isReadByResume = (path: string): boolean => !/\/(subagents\/|summarized[/.]|$)/.test(path)
const isThere = (path: string): Promise<boolean> => access(path).then(() => true, () => false)

type Kind = 'sessions' | 'data'
const KEEP: Readonly<Record<Kind | 'databases', string>> = { sessions: `${RESUMABLE_DAYS}d`, data: '30d', databases: '30d' }

export type Snapshots = {
  changed(session: string, path: string): void
  takeDue(): Promise<void>
  restore(session: string, path: string, changedAt?: number): Promise<boolean>
  restoreDatabases(devices: readonly string[], first: string): Promise<void>
}

export function keepSnapshots({ relay, device, db, problems, holders, dataFolders, databases }: { readonly databases: DatabaseLogs; readonly relay: Relay; readonly device: DeviceRef; readonly db: Database; readonly problems: Problems; readonly holders: () => ReadonlyMap<string, string>; readonly dataFolders: () => readonly DataFolder[] }): Snapshots {
  const folder = join(stateFolder(), 'backup')
  const usedAt = new Map(
    db
      .query<{ session: string; mtime: number }, []>("select session, max(mtime) as mtime from files where path like '%/' || session || '.jsonl' and path not like '%/subagents/%' group by session")
      .all()
      .map(({ session, mtime }) => [session, mtime]),
  )
  const heardPaths = new Map<string, Set<string>>()
  const changedAt: Record<Kind, number> = {
    sessions: [...usedAt.values()].reduce((newest, at) => Math.max(newest, at), 0),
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
  let backup: Backup | undefined
  let sessionSnapshots: Promise<ReadonlyMap<string, number>> | undefined
  let taking: Promise<void> | undefined

  const open = (): Backup => {
    const program = resticProgram()
    if (!existsSync(program)) throw new Error(`${program} is missing, so anyhost backs up no session. Run cmod update anyhost, whose install step puts it there.`)
    return (backup ??= openBackup({ relay, device, folder, program }))
  }
  const takenOf = async (session: string): Promise<number> =>
    (await (sessionSnapshots ??= open().newest().catch((error: unknown) => {
      sessionSnapshots = undefined
      throw error
    }))).get(session) ?? 0
  const sessionFiles = async (): Promise<readonly string[]> => {
    const held = holders()
    const since = Date.now() - RESUMABLE_DAYS * DAY_MS
    const used = [...usedAt].filter(([session, at]) => at >= since && (held.get(session) ?? device.id) === device.id).map(([session]) => session)
    const captured = db.query<{ path: string }, [string]>("select distinct path from files where session in (select value from json_each(?1))").all(JSON.stringify(used))
    const paths = [...new Set([...captured.map(({ path }) => path), ...used.flatMap((session) => [...(heardPaths.get(session) ?? [])])])].filter(isReadByResume)
    const isKept = await Promise.all(paths.map(isThere))
    return paths.filter((_, index) => isKept[index])
  }
  const filesOf: Readonly<Record<Kind, () => Promise<readonly string[]>>> = {
    sessions: sessionFiles,
    data: async () => dataFolders().map((data) => data.folder).filter((path) => existsSync(path)),
  }
  const takeOne = async (kind: Kind): Promise<void> => {
    if (changedAt[kind] <= takenAt[kind] || Date.now() - Math.max(takenAt[kind], triedAt[kind]) < SNAPSHOT_MS) return
    const at = Date.now()
    triedAt[kind] = at
    try {
      const paths = await filesOf[kind]()
      if (paths.length > 0) await open().snapshotFiles(kind, paths)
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
    await open().forget('sessions', KEEP.sessions)
    await open().forget('data', KEEP.data)
    await open().forget('databases', KEEP.databases)
    await open().prune()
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
      if (!isReadByResume(path)) return
      heardPaths.set(session, (heardPaths.get(session) ?? new Set()).add(path))
      if (isTranscriptOf(session, path)) usedAt.set(session, Math.max(statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0, usedAt.get(session) ?? 0))
      if (usedAt.has(session)) changedAt.sessions = Date.now()
    },
    takeDue() {
      if (!Number.isFinite(SNAPSHOT_MS)) return Promise.resolve()
      return (taking ??= take().finally(() => (taking = undefined)))
    },
    async restore(session, path, since = 0) {
      return existsSync(resticProgram()) && (since === 0 || (await takenOf(session)) >= since) && (await open().restore(session, path))
    },
    async restoreDatabases(devices, first) {
      if (!existsSync(resticProgram())) return
      await restoreLogs(devices, ['--include', `**/${encodeURIComponent(first)}`])
      owe(devices)
    },
  }
}
