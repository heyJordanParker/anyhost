import type { Database } from 'bun:sqlite'
import { existsSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DeviceRef } from '../../relay/protocol.ts'
import { openBackup, type Backup } from './backup.ts'
import { keptAnswer, type Problems } from './capture.ts'
import { cmodPath, resticProgram, stateFolder, type DataFolder } from './device.ts'
import type { Relay } from './relay.ts'
import { historyOf } from './transcript.ts'

const SNAPSHOT_MS = Number(process.env['ANYHOST_SNAPSHOT_MS'] ?? 15 * 60_000)
const FORGET_MS = 86_400_000
const KEEP = '30d'
const NEVER_RAN = 'names no working folder'
const isKeep = (keep: unknown): keep is string => typeof keep === 'string' && /^(\d+[ymdh])+$/.test(keep)
export const EXPORT_TO_STDOUT = 'rm -f "$3"; mkfifo "$3"; exec 3<>"$3" 4<"$3" 5>"$3" 3>&-; cat <&4 5>&- & exec 4<&-; "$1" sessions export "$2" --output "$3" >/dev/null 5>&-; code=$?; exec 5>&-; wait $!; exit $code'
const keepIn = (facts: string): string => {
  const { metadata } = JSON.parse(facts || '{}') as { readonly metadata?: { readonly anyhost?: { readonly backup?: { readonly keep?: unknown } } } }
  const keep = metadata?.anyhost?.backup?.keep
  return isKeep(keep) ? keep : KEEP
}
const isTranscriptOf = (session: string, path: string): boolean => path.endsWith(`/${session}.jsonl`)
const isOfSubagent = (path: string): boolean => path.includes('/subagents/')

export type DatabaseBackup = {
  readonly historyOf: (device: string) => string
  readonly write: (path: string) => Promise<(() => Promise<void>) | undefined>
}

type Source = 'here' | 'journal' | 'gone'

export type Snapshots = {
  changed(session: string, path: string): void
  takeDue(): Promise<void>
  restore(session: string, path: string): Promise<boolean>
}

export function keepSnapshots({ relay, device, db, problems, holders, dataFolders, exportJournal, database }: { readonly database: DatabaseBackup; readonly relay: Relay; readonly device: DeviceRef; readonly db: Database; readonly problems: Problems; readonly holders: () => ReadonlyMap<string, string>; readonly dataFolders: () => readonly DataFolder[]; readonly exportJournal: (session: string, path: string) => Promise<void> }): Snapshots {
  const folder = join(stateFolder(), 'backup')
  const pipe = join(folder, 'export')
  const journalExport = join(folder, 'journal-export')
  const databaseExport = join(folder, 'database-export')
  const changedAt = new Map(
    db
      .query<{ session: string; mtime: number }, [string]>("select session, max(mtime) as mtime from files left join sessions on sessions.id = files.session where (tool = 'claude' or session like '%@' || ?1) and path not like '%/subagents/%' group by session having session like '%@' || ?1 or max(path like '%/' || session || '.jsonl')")
      .all(device.id)
      .map(({ session, mtime }) => [session, mtime]),
  )
  const transcripts = new Map<string, string>()
  const forgotten = keptAnswer<number>(db, 'snapshots forgotten')
  let forgottenAt = forgotten.last ?? 0
  const triedAt = new Map<string, number>()
  type Opened = { readonly backup: Backup; readonly takenAt: Map<string, number> }
  let opening: Promise<Opened> | undefined
  let taking: Promise<void> | undefined

  const openNow = async (): Promise<Opened> => {
    const program = resticProgram()
    if (!existsSync(program)) throw new Error(`${program} is missing, so anyhost backs up no session. Run cmod update anyhost, whose install step puts it there.`)
    const backup = openBackup({ relay, device, folder, program })
    try {
      return { backup, takenAt: await backup.newest() }
    } catch (error) {
      backup.close()
      throw error
    }
  }
  const open = (): Promise<Opened> =>
    (opening ??= openNow().catch((error: unknown) => {
      opening = undefined
      throw error
    }))
  const hasTranscriptHere = (session: string): boolean =>
    [transcripts.get(session) ?? '', ...db.query<{ path: string }, [string]>('select path from files where session = ?1').all(session).map(({ path }) => path)].some((path) => isTranscriptOf(session, path) && existsSync(path))
  const isJournaled = (session: string): boolean => db.query<{ end: number }, [string]>('select "end" from journals where session = ?1 and "end" > 0').get(session) !== null
  const dataOf = (session: string): DataFolder | undefined => dataFolders().find(({ mod }) => historyOf(mod, device.id) === session)
  const sourceOf = (session: string): Source => (dataOf(session) !== undefined || hasTranscriptHere(session) ? 'here' : isJournaled(session) ? 'journal' : 'gone')
  const snapshotJournal = async (backup: Backup, session: string, at: number): Promise<void> => {
    try {
      await exportJournal(session, journalExport)
      await backup.snapshot(session, ['cat', journalExport], at)
    } finally {
      rmSync(journalExport, { force: true })
    }
  }
  const snapshotDatabase = async (backup: Backup): Promise<void> => {
    const history = database.historyOf(device.id)
    if (Date.now() - (triedAt.get(history) ?? 0) < SNAPSHOT_MS) return
    const at = Date.now()
    try {
      const stored = await database.write(databaseExport)
      if (stored === undefined) return
      triedAt.set(history, at)
      await backup.snapshot(history, ['cat', databaseExport], at)
      await stored()
      problems.clear(`snapshot ${history}`)
    } catch (error) {
      triedAt.set(history, at)
      problems.set(`snapshot ${history}`, error)
    } finally {
      rmSync(databaseExport, { force: true })
    }
  }
  const isHere = (session: string, held: ReadonlyMap<string, string>): boolean => (held.get(session) ?? device.id) === device.id
  const nextDue = (takenAt: ReadonlyMap<string, number>, from: Source): string | undefined => {
    const now = Date.now()
    const held = holders()
    const due = [...changedAt].filter(([session, at]) => {
      const taken = takenAt.get(session) ?? 0
      return at > taken && now - Math.max(taken, triedAt.get(session) ?? 0) >= SNAPSHOT_MS && isHere(session, held)
    })
    return due.sort(([, one], [, other]) => other - one).find(([session]) => sourceOf(session) === from)?.[0]
  }
  const forgetOld = async (backup: Backup, takenAt: ReadonlyMap<string, number>): Promise<void> => {
    const held = holders()
    const sessions = db.query<{ id: string; metadata: string }, []>('select id, metadata from sessions').all().filter(({ id }) => takenAt.has(id) && isHere(id, held))
    const kept = [...sessions.map(({ id, metadata }): [string, string] => [id, keepIn(metadata)]), ...dataFolders().map(({ mod }): [string, string] => [historyOf(mod, device.id), KEEP]), [database.historyOf(device.id), KEEP] as [string, string]]
    for (const keep of new Set(kept.map(([, each]) => each))) await backup.forget(kept.flatMap(([session, each]) => (each === keep ? [session] : [])), keep)
    await backup.prune()
    forgottenAt = Date.now()
    forgotten.keep(forgottenAt)
  }
  const takeOne = async (backup: Backup, session: string, from: Source, at: number): Promise<void> => {
    const data = dataOf(session)
    if (data !== undefined) await backup.snapshotFolder(session, data.folder, at)
    else if (from === 'journal') await snapshotJournal(backup, session, at)
    else await backup.snapshot(session, ['sh', '-c', EXPORT_TO_STDOUT, 'sh', await cmodPath(), session, pipe], at)
  }
  const takeFrom = async ({ backup, takenAt }: Opened, from: Source): Promise<void> => {
    for (let session = nextDue(takenAt, from); session !== undefined && relay.state.is === 'connected'; session = nextDue(takenAt, from)) {
      const at = Date.now()
      triedAt.set(session, at)
      try {
        await takeOne(backup, session, from, at)
        takenAt.set(session, at)
        problems.clear(`snapshot ${session}`)
      } catch (error) {
        if (error instanceof Error && error.message.includes(NEVER_RAN)) takenAt.set(session, at)
        else problems.set(`snapshot ${session}`, error)
      }
    }
  }
  const take = async (): Promise<void> => {
    const opened = await open()
    await snapshotDatabase(opened.backup)
    await Promise.all([takeFrom(opened, 'here'), takeFrom(opened, 'journal')])
    if (Date.now() - forgottenAt >= FORGET_MS && relay.state.is === 'connected') await forgetOld(opened.backup, opened.takenAt)
  }

  return {
    changed(session, path) {
      if (isTranscriptOf(session, path)) transcripts.set(session, path)
      else if (!session.includes('@') && !transcripts.has(session) && !changedAt.has(session)) return
      const mtime = isOfSubagent(path) ? undefined : statSync(path, { throwIfNoEntry: false })?.mtimeMs
      if (mtime !== undefined && mtime > (changedAt.get(session) ?? 0)) changedAt.set(session, mtime)
    },
    takeDue() {
      if (!Number.isFinite(SNAPSHOT_MS)) return Promise.resolve()
      return (taking ??= take().finally(() => (taking = undefined)))
    },
    async restore(session, path) {
      return existsSync(resticProgram()) && (await (await open()).backup.restore(session, path))
    },
  }
}
