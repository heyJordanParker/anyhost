import { expect } from 'bun:test'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeIndex, type Capture } from '../src/capture.ts'
import type { Device, MachineRoots } from '../src/device.ts'
import { markOldDeletesOnce, oldDeletes, purgeSession, purgesDue } from '../src/purges.ts'
import { agentsOf, listSessions } from '../src/sessions.ts'
import { askPurge, organize, sharedIn, sharedOf } from '../src/shared.ts'
import { memoryRelay, type MemoryRelay } from './memory.ts'
import { captureOn, OTHER_SESSION, SESSION, uploadFiles } from './program.ts'
import { test } from './test.ts'

const mac: Device = { id: 'device-mac', name: 'mac', os: 'darwin', arch: 'arm64' }
const PARENT = SESSION
const CHILD = OTHER_SESSION

const transcriptOf = (roots: MachineRoots, session: string, prompt: string): string => {
  const transcript = join(roots.home, '.claude', 'projects', '-work', `${session}.jsonl`)
  mkdirSync(dirname(transcript), { recursive: true })
  writeFileSync(transcript, `{"type":"user","message":{"role":"user","content":${JSON.stringify(prompt)}},"cwd":"/work","sessionId":"${session}"}\n`)
  return transcript
}

async function family(relay: MemoryRelay): Promise<{ readonly capture: Capture; readonly parent: string; readonly child: string }> {
  const { roots, capture } = captureOn(mac, relay)
  const parent = transcriptOf(roots, PARENT, 'Plan the trip')
  const child = transcriptOf(roots, CHILD, 'Book the hotel')
  await uploadFiles(capture, PARENT, parent)
  await uploadFiles(capture, CHILD, child)
  await writeIndex(capture)
  await organize(relay.connect(mac, roots), mac.id, [{ op: 'parentSession', session: CHILD, parent: PARENT }])
  return { capture, parent, child }
}

const readOf = (capture: Capture) => async () => ({ shared: await sharedOf(capture.relay), agents: (await agentsOf(capture)).agents, onScreen: new Set<string>() })

test('purging refuses an agent with no parent, even one asked to purge, and its journal and files stay', async () => {
  const relay = await memoryRelay()
  const { capture, parent } = await family(relay)
  const journal = await relay.keys(`journals/${PARENT}/`)
  await askPurge(capture.relay, PARENT)

  const refused = await purgeSession(capture, PARENT, readOf(capture)).then(() => '', (error: unknown) => (error instanceof Error ? error.message : String(error)))

  expect(journal.length).toBeGreaterThan(0)
  expect(refused).toBe(`anyhost purges no ${PARENT.slice(0, 8)}: it has no parent, and anyhost purges only a subagent.`)
  expect(await relay.keys(`journals/${PARENT}/`)).toEqual(journal)
  expect(existsSync(parent)).toBe(true)
})

test("a deleted subagent's purge removes its journal, chunks and files, keeps its row as Purged, and leaves its parent whole", async () => {
  const relay = await memoryRelay()
  const { capture, parent, child } = await family(relay)
  const parentJournal = await relay.keys(`journals/${PARENT}/`)
  const childJournal = await relay.keys(`journals/${CHILD}/`)
  await askPurge(capture.relay, CHILD)

  await purgeSession(capture, CHILD, readOf(capture))
  const listed = (await agentsOf(capture)).agents.find(({ id }) => id === CHILD)

  expect(childJournal.length).toBeGreaterThan(0)
  expect([await relay.keys(`journals/${CHILD}/`), await relay.keys(`chunks/${CHILD}/`), existsSync(child)]).toEqual([[], [], false])
  expect({ title: listed?.title, parent: listed?.parent, state: listed?.state }).toEqual({ title: 'Book the hotel', parent: PARENT, state: 'purged' })
  expect([await relay.keys(`journals/${PARENT}/`), existsSync(parent)]).toEqual([parentJournal, true])
})

test('the purge timer takes a subagent Settled or Archived purgeAfterDays after its last turn, and never one that runs, a screen shows, or an agent', async () => {
  const relay = await memoryRelay()
  const { capture } = await family(relay)
  const days = (count: number): string => new Date(Date.now() - count * 86_400_000).toISOString()
  const { agents } = await agentsOf(capture)
  const of = (id: string, change: object) => ({ ...agents.find((agent) => agent.id === id), ...change }) as (typeof agents)[number]
  const shared = { ...(await sharedOf(capture.relay)), purgeAfterDays: 30 }

  const due = (list: readonly (typeof agents)[number][], onScreen: ReadonlySet<string> = new Set()) => purgesDue(shared, list, onScreen, Date.now()).map(({ id, reason }) => ({ id, reason }))

  expect(due([of(CHILD, { state: 'settled', lastActivity: days(31) })])).toEqual([{ id: CHILD, reason: 'aged' }])
  expect(due([of(CHILD, { state: 'archived', lastActivity: days(31) })])).toEqual([{ id: CHILD, reason: 'aged' }])
  expect(due([of(CHILD, { state: 'settled', lastActivity: days(29) })])).toEqual([])
  expect(due([of(CHILD, { state: 'inbox', lastActivity: days(31) })])).toEqual([])
  expect(due([of(CHILD, { state: 'settled', lastActivity: days(31), status: 'idle' })])).toEqual([])
  expect(due([of(CHILD, { state: 'settled', lastActivity: days(31) })], new Set([CHILD]))).toEqual([])
  expect(due([of(PARENT, { state: 'settled', lastActivity: days(31) })])).toEqual([])
  expect(purgesDue({ ...shared, purgeAfterDays: null }, [of(CHILD, { state: 'settled', lastActivity: days(31) })], new Set(), Date.now())).toEqual([])
})

test('the sessions the old Delete removed become Deleted agents and subagents to purge, and a session already marked stays out', () => {
  const removed = (id: string) => ({ id, deleted: true }) as Parameters<typeof oldDeletes>[1][number]
  const shared = { ...sharedIn(undefined), parents: { b: 'a', c: 'a' }, deleted: { d: { deleted: false, at: '2026-12-02T00:00:00.000Z' } } }

  const { agents, subagents } = oldDeletes(shared, [removed('a'), removed('b'), removed('d'), { ...removed('c'), deleted: false }])

  expect([agents.map(({ id }) => id), subagents.map(({ id }) => id)]).toEqual([['a'], ['b']])
})

test("the one-time pass marks an agent the old Delete removed as Deleted and its subagent as one to purge, saves shared.json first, and runs once", async () => {
  const relay = await memoryRelay()
  const { capture, parent, child } = await family(relay)
  rmSync(parent)
  rmSync(child)
  await uploadFiles(capture, PARENT, parent)
  await uploadFiles(capture, CHILD, child)
  await writeIndex(capture)
  const before = await sharedOf(capture.relay)

  const marked = await markOldDeletesOnce(capture.relay, await listSessions(capture))
  const states = Object.fromEntries((await agentsOf(capture)).agents.map(({ id, state }) => [id, state]))
  const saved = sharedIn((await capture.relay.read(['shared.before-deletes.json']))[0])
  const markedAgain = await markOldDeletesOnce(capture.relay, await listSessions(capture))

  expect([marked.agents.map(({ id }) => id), marked.subagents.map(({ id }) => id)]).toEqual([[PARENT], [CHILD]])
  expect(states).toEqual({ [PARENT]: 'deleted', [CHILD]: 'purged' })
  expect(saved).toEqual(before)
  expect(markedAgain).toEqual({ agents: [], subagents: [] })
})
