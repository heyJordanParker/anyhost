import { expect } from 'bun:test'
import { test } from './test.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, recordForkStarts } from '../src/capture.ts'
import { copySets, movedToKept } from '../src/copies.ts'
import { sharedIn, type Shared } from '../src/shared.ts'
import { roots, temporaryFolder } from './program.ts'

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const session = (n: number): string => `${String(n).repeat(8)}-0000-4000-8000-000000000000`
const SOURCE = session(1)
const COPY = session(2)
const PARENT = session(3)
const CHILD = session(4)
const ALONE = session(5)
const RESUMED = session(6)
const line = (uuid: string, parent: string | null, at: string): string => `${JSON.stringify({ type: 'user', uuid, parentUuid: parent, timestamp: at, message: { role: 'user', content: 'go on' } })}\n`

function copiesHome() {
  const home = temporaryFolder()
  const folder = join(home, '.claude', 'projects', '-work')
  mkdirSync(folder, { recursive: true })
  const db = openDatabase(join(home, 'state'))
  const write = (session: string, text: string, lastActivity: string, title = 'Plan the trip'): void => {
    const path = join(folder, `${session}.jsonl`)
    writeFileSync(path, text)
    recordForkStarts(db, path, new TextEncoder().encode(text))
    db.query("insert into sessions (id, tool, last_activity, title) values (?, 'claude', ?, ?)").run(session, lastActivity, title)
  }
  const daemon = (session: string): void => {
    mkdirSync(join(home, '.claude', 'jobs', session.slice(0, 8)), { recursive: true })
    writeFileSync(join(home, '.claude', 'jobs', session.slice(0, 8), 'state.json'), JSON.stringify({ backend: 'daemon', sessionId: session }))
  }
  write(SOURCE, line(id(1), null, '2026-12-01T01:00:00.000Z') + line(id(2), id(1), '2026-12-01T02:00:00.000Z') + line(id(3), null, '2026-12-01T03:00:00.000Z') + line(id(4), id(3), '2026-12-01T04:00:00.000Z'), '2026-12-01T04:00:00.000Z')
  write(COPY, line(id(3), null, '2026-12-01T03:00:00.000Z') + line(id(4), id(3), '2026-12-01T04:00:00.000Z') + line(id(5), id(4), '2026-12-01T05:00:00.000Z'), '2026-12-01T05:00:00.000Z')
  daemon(COPY)
  write(ALONE, line(id(10), null, '2026-12-01T01:00:00.000Z') + line(id(11), id(10), '2026-12-01T02:00:00.000Z'), '2026-12-01T02:00:00.000Z')
  write(RESUMED, line(id(10), null, '2026-12-01T01:00:00.000Z') + line(id(12), id(10), '2026-12-01T03:00:00.000Z'), '2026-12-01T03:00:00.000Z')
  return { db, roots: roots(home), write, daemon }
}

test('a session of a copied conversation under another title, or a branch marked ⑂, is its own agent: the cleanup lists it and leaves it unarchived', async () => {
  const { db, roots: here, write } = copiesHome()
  const renamed = session(7)
  const branch = session(8)
  write(renamed, line(id(1), null, '2026-12-01T01:00:00.000Z') + line(id(20), id(1), '2026-12-01T02:30:00.000Z'), '2026-12-01T02:30:00.000Z', 'Book the hotel')
  write(branch, line(id(1), null, '2026-12-01T01:00:00.000Z') + line(id(21), id(1), '2026-12-01T02:40:00.000Z'), '2026-12-01T02:40:00.000Z', 'Plan the trip ⑂')

  const merged = (await copySets(db, here)).find(({ kept }) => kept === COPY)

  expect(merged?.members.map(({ session }) => session).sort()).toEqual([SOURCE, COPY, renamed, branch].sort())
  expect(merged?.archived).toEqual([SOURCE])
})

test('a set of sessions that continue one conversation, one of them a copy Claude Code made in its daemon, keeps its latest session and archives the rest, while a set with no daemon copy is left alone', async () => {
  const { db, roots: here } = copiesHome()

  const sets = await copySets(db, here)

  expect(sets.map(({ members, kept, archived, rule }) => ({ sessions: members.map(({ session }) => session).sort(), kept, archived, rule })).sort((a, b) => a.kept.localeCompare(b.kept))).toEqual([
    { sessions: [SOURCE, COPY].sort(), kept: COPY, archived: [SOURCE], rule: 'merged' },
    { sessions: [ALONE, RESUMED].sort(), kept: RESUMED, archived: [], rule: 'no daemon member' },
  ])
  expect(sets.find(({ kept }) => kept === COPY)?.members.find(({ session }) => session === SOURCE)?.ownAfterCopy).toBe(0)
})

test("the cleanup moves an archived session's pin, parent and subagents to the session it keeps, and deletes nothing from the shared marks", () => {
  const shared: Shared = { ...sharedIn(undefined), pinned: { [SOURCE]: '2026-12-01T00:00:00.000Z' }, pinOrder: [SOURCE], parents: { [SOURCE]: PARENT, [CHILD]: SOURCE } }
  const set = { members: [], kept: COPY, archived: [SOURCE], rule: 'merged' as const }

  const { shared: moved, moves } = movedToKept(shared, [set], '2026-12-01T06:00:00.000Z')

  expect(moved.pinned).toEqual({ [SOURCE]: '2026-12-01T00:00:00.000Z', [COPY]: '2026-12-01T00:00:00.000Z' })
  expect(moved.pinOrder).toEqual([COPY])
  expect(moved.parents).toEqual({ [SOURCE]: PARENT, [COPY]: PARENT, [CHILD]: PARENT })
  expect(moved.archived).toEqual({ [SOURCE]: { archived: true, at: '2026-12-01T06:00:00.000Z' } })
  expect(moves.map(({ what }) => what)).toEqual(['pin', `parent ${PARENT}`, `subagent ${CHILD}`, 'archived'])
})
