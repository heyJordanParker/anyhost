import { expect } from 'bun:test'
import { test } from './test.ts'
import { shownOf, type Shown } from '../src/activity.ts'
import type { Running } from '../src/device.ts'
import { memoryRelay } from './memory.ts'
import { LAPTOP, runningOn, SESSION, watchList, workerOn } from './program.ts'
import { WAIT_HOLD_MS } from './times.ts'

type Status = Running['process']['status']
const runningAs = (status: Status, since: number, hasBackgroundWork = false): Running => ({
  id: SESSION,
  process: { id: 'process-1', pid: 1, startedAt: new Date(0).toISOString(), status, statusSince: new Date(since).toISOString(), hasBackgroundWork, runner: { kind: 'detached' }, isOwned: true },
})
const shownAs = (shown: Shown) => [shown.statuses[SESSION], shown.since[SESSION], shown.background.includes(SESSION)]

type Agent = { readonly id: string; readonly status: string; readonly statusSince: string; readonly state: string; readonly isAsking: boolean; readonly background: boolean }
type Listed = { readonly version: string; readonly agents: readonly Agent[] }
const listOn = async (socket: string, after?: string): Promise<Listed> => (await (await fetch(`http://localhost/agents${after === undefined ? '' : `?after=${encodeURIComponent(after)}`}`, { unix: socket })).json()) as Listed
const agentIn = (list: Listed): Agent | undefined => list.agents.find(({ id }) => id === SESSION)
const HOLD_MS = 6000

test("cmod's process status decides each session's status: a turn works, a dialog asks once it holds past the hold, and ready with background work lists its tasks running", () => {
  const now = 100_000
  const statuses: readonly (readonly [Running, ReturnType<typeof shownAs>])[] = [
    [runningAs('starting', 1000), ['working', 1000, false]],
    [runningAs('running', 1000), ['working', 1000, false]],
    [runningAs('waiting', now - WAIT_HOLD_MS + 1), ['working', now - WAIT_HOLD_MS + 1, false]],
    [runningAs('waiting', now - WAIT_HOLD_MS), ['waiting', now - WAIT_HOLD_MS, false]],
    [runningAs('ready', 1000), ['idle', 1000, false]],
    [runningAs('ready', 1000, true), ['idle', 1000, true]],
    [runningAs('stopped', 1000), ['idle', 1000, false]],
    [runningAs('error', 1000), ['idle', 1000, false]],
  ]

  expect(statuses.map(([running]) => shownAs(shownOf([running], undefined, now)))).toEqual(statuses.map(([, shown]) => shown))
})

test('a dialog answered within the hold keeps its session Working since its turn started, and a dialog that holds counts from when it asked', () => {
  const turn = shownOf([runningAs('running', 1000)], undefined, 2000)
  const asked = shownOf([runningAs('waiting', 5000)], turn, 6000)
  const answered = shownOf([runningAs('running', 7000)], asked, 7000)
  const holds = shownOf([runningAs('waiting', 8000)], answered, 8000 + WAIT_HOLD_MS)

  expect([turn, asked, answered, holds].map(shownAs)).toEqual([
    ['working', 1000, false],
    ['working', 1000, false],
    ['working', 1000, false],
    ['waiting', 8000, false],
  ])
})

test('a turn turns its session Working in a list read that waits for the change, and a dialog within the hold keeps it Working', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, undefined, { ANYHOST_WAIT_HOLD_MS: String(HOLD_MS) })
  const before = await listOn(laptop.socket)
  let answered = await listOn(laptop.socket)

  const started = Date.now()
  await laptop.status('busy')
  while (agentIn(answered)?.status !== 'working' && Date.now() - started < 10_000) answered = await listOn(laptop.socket, answered.version)
  await laptop.status('waiting')
  const asked = agentIn(await listOn(laptop.socket))?.status
  await laptop.status('idle')
  const ended = agentIn(await listOn(laptop.socket))?.status

  expect(agentIn(before)?.status).toBe('idle')
  expect(agentIn(answered)?.status).toBe('working')
  expect([asked, ended]).toEqual(['working', 'idle'])
}, 60_000)

test("a turn on one machine turns its session Working in another machine's waiting list read within a second", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  await watchList(worker.socket, (agents) => agents.some(({ id, status }) => id === SESSION && status === 'idle'))
  let listed = await listOn(worker.socket)

  await laptop.status('busy')
  const started = Date.now()
  while (agentIn(listed)?.status !== 'working' && Date.now() - started < 10_000) listed = await listOn(worker.socket, listed.version)

  expect(agentIn(listed)?.status).toBe('working')
  expect(Date.now() - started).toBeLessThan(1000)
}, 60_000)

test('a dialog answered within the hold keeps its agent Working since its turn started, and a dialog that holds moves it to the Inbox as asking', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay, LAPTOP, {}, undefined, { ANYHOST_WAIT_HOLD_MS: String(HOLD_MS) })
  const shown = (list: Listed) => {
    const agent = agentIn(list)
    return [agent?.status, agent?.statusSince, agent?.state, agent?.isAsking]
  }
  const startedAt = Math.floor((Date.now() - 60_000) / 1000) * 1000

  await laptop.status('busy', startedAt)
  const working = shown(await listOn(laptop.socket))
  await laptop.status('waiting')
  const asked = shown(await listOn(laptop.socket))
  await laptop.status('busy')
  const answered = shown(await listOn(laptop.socket))
  await laptop.status('waiting')
  const waitingAt = Date.now()
  let held = await listOn(laptop.socket)
  while (shown(held)[0] !== 'waiting') held = await listOn(laptop.socket, held.version)

  expect([working, asked, answered]).toEqual([
    ['working', new Date(startedAt).toISOString(), 'working', false],
    ['working', new Date(startedAt).toISOString(), 'working', false],
    ['working', new Date(startedAt).toISOString(), 'working', false],
  ])
  expect([shown(held)[0], shown(held)[2], shown(held)[3]]).toEqual(['waiting', 'inbox', true])
  expect(Date.now() - waitingAt).toBeGreaterThanOrEqual(HOLD_MS - 1000)
}, 60_000)

test('a session cmod reports ready with background work lists its tasks running until they finish', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  await laptop.status('busy')
  const working = agentIn(await listOn(laptop.socket))
  await laptop.status('shell')
  const background = agentIn(await listOn(laptop.socket))
  await laptop.status('idle')
  const done = agentIn(await listOn(laptop.socket))

  expect([working, background, done].map((agent) => [agent?.status, agent?.background])).toEqual([
    ['working', false],
    ['idle', true],
    ['idle', false],
  ])
}, 60_000)
