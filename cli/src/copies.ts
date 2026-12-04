import type { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { wholeLinesIn } from './capture.ts'
import { jsonOf, recordedSessions } from './claude.ts'
import type { Device, MachineRoots } from './device.ts'
import type { Relay } from './relay.ts'
import { titleOfPrompt } from './sessions.ts'
import { parented, sharedIn, SHARED_KEY, updateShared, type Shared } from './shared.ts'
import { firstUuidIn, namesFork, ownerOf } from './transcript.ts'

export type CopyMember = { readonly session: string; readonly title: string; readonly isDaemon: boolean; readonly isRunning: boolean; readonly lastTurn: string; readonly ownAfterCopy: number }
export type CopySet = { readonly members: readonly CopyMember[]; readonly kept: string; readonly archived: readonly string[]; readonly rule: 'merged' | 'no daemon member' | 'two run' }
export type Move = { readonly from: string; readonly to: string; readonly what: string }

const BRANCH = '⑂'
const backupKeyOf =(device: Device): string => `shared.before-copies-${device.id}.json`

const ROW = /"uuid":"([0-9a-f-]{36})".*?"timestamp":"([^"]+)"|"timestamp":"([^"]+)".*?"uuid":"([0-9a-f-]{36})"/

type Read = { readonly session: string; readonly first: string; readonly isFork: boolean; readonly rows: ReadonlyMap<string, string> }

async function readOf(session: string, path: string): Promise<Read | undefined> {
  const rows = new Map<string, string>()
  let first: string | undefined
  let isFork = false
  if (!existsSync(path)) return undefined
  for await (const lines of wholeLinesIn(path)) {
    first ??= firstUuidIn(lines)
    isFork ||= namesFork(lines)
    for (const line of new TextDecoder().decode(lines).split('\n')) {
      const found = ROW.exec(line)
      if (found !== null) rows.set(found[1] ?? found[4] ?? '', found[2] ?? found[3] ?? '')
    }
  }
  return first === undefined ? undefined : { session, first, isFork, rows }
}

async function daemonSessions(claudeHome: string): Promise<Set<string>> {
  const folder = join(claudeHome, 'jobs')
  const jobs = await readdir(folder).catch(() => [])
  const daemon = new Set<string>()
  for (const job of jobs) {
    const record = jsonOf(join(folder, job, 'state.json')) as { readonly backend?: unknown; readonly sessionId?: unknown } | undefined
    if (record?.backend === 'daemon' && typeof record.sessionId === 'string') daemon.add(record.sessionId)
  }
  return daemon
}

const ownAfter = (member: Read, kept: Read): number => {
  const from = [...kept.rows.values()].sort()[0] ?? ''
  let own = 0
  for (const [uuid, at] of member.rows) if (at >= from && !kept.rows.has(uuid)) own += 1
  return own
}

export async function copySets(db: Database, roots: MachineRoots): Promise<CopySet[]> {
  const sessionOf = (path: string): string | undefined => {
    const owner = ownerOf(path, roots)
    return owner !== undefined && 'isTranscript' in owner && owner.isTranscript && owner.tool === 'claude' && basename(path) === `${owner.session}.jsonl` ? owner.session : undefined
  }
  const paths = db.query<{ path: string }, []>('select distinct a.path as path from fork_starts a join fork_starts b on a.uuid = b.uuid and a.path != b.path').all().map(({ path }) => path)
  const sessions = new Map(paths.flatMap((path) => (sessionOf(path) === undefined ? [] : [[sessionOf(path) ?? '', path] as const])))
  const reads = (await Promise.all([...sessions].map(([session, path]) => readOf(session, path)))).filter((read): read is Read => read !== undefined && !read.isFork)
  const startsOf = new Map<string, string[]>()
  for (const { uuid, path } of db.query<{ uuid: string; path: string }, []>('select uuid, path from fork_starts').all()) {
    const session = sessionOf(path)
    if (session !== undefined) startsOf.set(uuid, [...(startsOf.get(uuid) ?? []), session])
  }
  const up = new Map<string, string>()
  const rootOf = (session: string): string => {
    const above = up.get(session)
    return above === undefined ? session : rootOf(above)
  }
  const bySession = new Map(reads.map((read) => [read.session, read]))
  for (const read of reads) for (const other of startsOf.get(read.first) ?? []) if (bySession.has(other) && rootOf(other) !== rootOf(read.session)) up.set(rootOf(read.session), rootOf(other))
  const groups = new Map<string, Read[]>()
  for (const read of reads) groups.set(rootOf(read.session), [...(groups.get(rootOf(read.session)) ?? []), read])
  const [running, daemon] = await Promise.all([recordedSessions(roots.claudeHome).then((records) => new Set(records.map(({ sessionId }) => sessionId))), daemonSessions(roots.claudeHome)])
  const rowOf = (session: string) => db.query<{ last_activity: string; title: string; first_prompt: string }, [string]>('select last_activity, title, first_prompt from sessions where id = ?').get(session)
  const lastTurnOf = (session: string): string => rowOf(session)?.last_activity ?? ''
  const titleOf = (session: string): string => {
    const row = rowOf(session)
    return row === null ? '' : row.title || titleOfPrompt(row.first_prompt)
  }
  const sets: CopySet[] = []
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const runs = group.filter(({ session }) => running.has(session))
    const keptRead = runs[0] ?? [...group].sort((first, second) => lastTurnOf(second.session).localeCompare(lastTurnOf(first.session)))[0]
    if (keptRead === undefined) continue
    const members = group.map((read) => ({ session: read.session, title: titleOf(read.session), isDaemon: daemon.has(read.session), isRunning: running.has(read.session), lastTurn: lastTurnOf(read.session), ownAfterCopy: read === keptRead ? 0 : ownAfter(read, keptRead) }))
    const isSameAgent = ({ title }: CopyMember): boolean => title === titleOf(keptRead.session) && !title.includes(BRANCH)
    const rule = !members.some(({ isDaemon }) => isDaemon) ? 'no daemon member' : runs.length > 1 ? 'two run' : 'merged'
    sets.push({ members, kept: keptRead.session, archived: rule === 'merged' ? members.filter((member) => member.session !== keptRead.session && !member.isRunning && isSameAgent(member)).map(({ session }) => session) : [], rule })
  }
  return sets
}

const newer = <T extends { readonly at: string }>(first: T | undefined, second: T | undefined): T | undefined => (first === undefined ? second : second === undefined || first.at >= second.at ? first : second)

export function movedToKept(shared: Shared, sets: readonly CopySet[], now: string): { readonly shared: Shared; readonly moves: readonly Move[] } {
  const moves: Move[] = []
  let next: Shared = shared
  for (const { kept, archived } of sets) {
    for (const copy of archived) {
      const moved = (what: string): void => void moves.push({ from: copy, to: kept, what })
      const pinned = next.pinned[copy] !== undefined && next.pinned[kept] === undefined
      const marks = (['settled', 'snoozed'] as const).filter((mark) => next[mark][copy] !== undefined && newer(next[mark][copy], next[mark][kept]) === next[mark][copy])
      const visited = (next.visited[copy] ?? '') > (next.visited[kept] ?? '')
      const tags = (next.tagged[copy] ?? []).filter((tag) => !(next.tagged[kept] ?? []).includes(tag))
      const staged = next.staged[copy] !== undefined && next.staged[kept] === undefined
      const parent = (next.parents[copy] ?? '') !== '' && next.parents[kept] === undefined
      const children = Object.keys(next.parents).filter((child) => next.parents[child] === copy)
      if (pinned) moved('pin')
      for (const mark of marks) moved(mark)
      if (visited) moved('visited')
      if (tags.length > 0) moved(`tags ${tags.join(', ')}`)
      if (staged) moved('stage')
      if (parent) moved(`parent ${next.parents[copy] ?? ''}`)
      for (const child of children) moved(`subagent ${child}`)
      moved('archived')
      next = {
        ...next,
        pinned: pinned ? { ...next.pinned, [kept]: next.pinned[copy] ?? now } : next.pinned,
        pinOrder: pinned ? [...new Set(next.pinOrder.map((each) => (each === copy ? kept : each)))] : next.pinOrder,
        settled: marks.includes('settled') ? { ...next.settled, [kept]: next.settled[copy] ?? { settled: false, at: now } } : next.settled,
        snoozed: marks.includes('snoozed') ? { ...next.snoozed, [kept]: next.snoozed[copy] ?? { until: now, at: now } } : next.snoozed,
        visited: visited ? { ...next.visited, [kept]: next.visited[copy] ?? '' } : next.visited,
        tagged: tags.length > 0 ? { ...next.tagged, [kept]: [...(next.tagged[kept] ?? []), ...tags] } : next.tagged,
        staged: staged ? { ...next.staged, [kept]: next.staged[copy] ?? '' } : next.staged,
        parents: children.reduce((each, child) => parented(each, { session: child, parent: kept }), parent ? parented(next.parents, { session: kept, parent: next.parents[copy] ?? '' }) : next.parents),
        archived: { ...next.archived, [copy]: { archived: true, at: now } },
      }
    }
  }
  return { shared: next, moves }
}

export async function cleanUpCopiesOnce(relay: Relay, db: Database, roots: MachineRoots, device: Device): Promise<readonly Move[]> {
  const [backup, current] = await relay.read([backupKeyOf(device), SHARED_KEY])
  if (backup !== undefined && backup.status !== 404) return []
  const sets = await copySets(db, roots)
  const saved = await relay.runOne({ op: 'put', key: backupKeyOf(device), bytes: current !== undefined && 'bytes' in current ? current.bytes : new TextEncoder().encode(JSON.stringify(sharedIn(current))), if: { none: '*' } })
  if (saved.status !== 200) return []
  let moves: readonly Move[] = []
  await updateShared(relay, (shared) => {
    const moved = movedToKept(shared, sets, new Date().toISOString())
    moves = moved.moves
    return moved.shared
  })
  return moves
}
