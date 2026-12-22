import type { Database } from 'bun:sqlite'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DeviceRef } from '../../relay/protocol.ts'
import { openBackup, type Backup } from './backup.ts'
import type { Problems } from './capture.ts'
import { cmodPath, resticProgram, stateFolder } from './device.ts'
import type { Relay } from './relay.ts'

const SNAPSHOT_MS = Number(process.env['ANYHOST_SNAPSHOT_MS'] ?? 15 * 60_000)
const EXPORT_TO_STDOUT = 'rm -f "$3"; mkfifo "$3"; { "$1" sessions export "$2" --output "$3" >&2 || { : 1<>"$3"; exit 1; }; } & cat "$3"; wait $!'
const isOfSubagent = (path: string): boolean => path.includes('/subagents/')

export type Snapshots = {
  changed(session: string, path: string): void
  takeDue(): Promise<void>
}

export function keepSnapshots({ relay, device, db, problems, holders }: { readonly relay: Relay; readonly device: DeviceRef; readonly db: Database; readonly problems: Problems; readonly holders: () => ReadonlyMap<string, string> }): Snapshots {
  const folder = join(stateFolder(), 'backup')
  const pipe = join(folder, 'export')
  const changedAt = new Map(
    db
      .query<{ session: string; mtime: number }, []>("select session, max(mtime) as mtime from files join sessions on sessions.id = files.session where tool = 'claude' and path not like '%/subagents/%' group by session")
      .all()
      .map(({ session, mtime }) => [session, mtime]),
  )
  const triedAt = new Map<string, number>()
  let opened: { readonly backup: Backup; readonly takenAt: Map<string, number> } | undefined
  let taking: Promise<void> | undefined

  const open = async (): Promise<NonNullable<typeof opened>> => {
    if (opened !== undefined) return opened
    const program = resticProgram()
    if (!existsSync(program)) throw new Error(`${program} is missing, so anyhost backs up no session. Run cmod update anyhost, whose install step puts it there.`)
    const backup = openBackup({ relay, device, folder, program })
    try {
      return (opened = { backup, takenAt: await backup.newest() })
    } catch (error) {
      backup.close()
      throw error
    }
  }
  const nextDue = (takenAt: ReadonlyMap<string, number>): string | undefined => {
    const now = Date.now()
    const held = holders()
    let next: { readonly session: string; readonly at: number } | undefined
    for (const [session, at] of changedAt) {
      const taken = takenAt.get(session) ?? 0
      if (at <= taken || now - Math.max(taken, triedAt.get(session) ?? 0) < SNAPSHOT_MS) continue
      if ((next === undefined || at > next.at) && (held.get(session) ?? device.id) === device.id) next = { session, at }
    }
    return next?.session
  }
  const take = async (): Promise<void> => {
    const { backup, takenAt } = await open()
    for (let session = nextDue(takenAt); session !== undefined && relay.state.is === 'connected'; session = nextDue(takenAt)) {
      const at = Date.now()
      triedAt.set(session, at)
      try {
        await backup.snapshot(session, ['sh', '-c', EXPORT_TO_STDOUT, 'sh', await cmodPath(), session, pipe], at)
        takenAt.set(session, at)
        problems.clear(`snapshot ${session}`)
      } catch (error) {
        problems.set(`snapshot ${session}`, error)
      }
    }
  }

  return {
    changed(session, path) {
      const mtime = isOfSubagent(path) ? undefined : statSync(path, { throwIfNoEntry: false })?.mtimeMs
      if (mtime !== undefined && mtime > (changedAt.get(session) ?? 0)) changedAt.set(session, mtime)
    },
    takeDue() {
      if (!Number.isFinite(SNAPSHOT_MS)) return Promise.resolve()
      return (taking ??= take().finally(() => (taking = undefined)))
    },
  }
}
