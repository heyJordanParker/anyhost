import { expect } from 'bun:test'
import { test, whenTestEnds } from './test.ts'
import { memoryRelay } from './memory.ts'
import { anyhostOn, runningOn, SESSION, watchList } from './program.ts'
import type { Agent } from '../src/sessions.ts'
import { familyOf, olderSettledOf, searchOf, shellOf } from '../src/shell.ts'

const agent = (id: string, fields: Partial<Agent> = {}): Agent =>
  ({
    id,
    tool: 'claude',
    title: `Session ${id}`,
    firstPrompt: 'Plan the trip',
    cwd: '/home/ada/work',
    repo: 'git@github.com:ada/work.git',
    repoFolder: '',
    entrypoint: '',
    lastSaid: '',
    lastActivity: '2026-12-13T10:00:00.000Z',
    lastPromptAt: '',
    source: '',
    size: 100,
    deleted: false,
    parent: '',
    isHeadless: false,
    metadata: {},
    machine: 'laptop',
    device: 'laptop-id',
    holder: '',
    terminal: '',
    runner: '',
    status: '',
    activity: '',
    statusSince: '',
    background: false,
    state: 'inbox',
    stateSince: '2026-12-13T10:00:00.000Z',
    isAsking: false,
    snoozedUntil: '',
    visitedAt: '',
    pinned: '',
    tags: [],
    stage: '',
    rule: { name: '', match: {}, list: 'inbox', open: 'tab' },
    ...fields,
  }) as Agent

const settledAt = (minute: number): string => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString()
const settled = (count: number, repo = 'git@github.com:ada/work.git'): Agent[] => Array.from({ length: count }, (_, at) => agent(`settled-${repo.length}-${at}`, { state: 'settled', stateSince: settledAt(at), repo }))
const idsOf = (agents: readonly { readonly id: string }[]): string[] => agents.map(({ id }) => id).sort()

test('the shell keeps every open session and the 25 newest settled ones, and counts the older settled ones per repo', () => {
  const work = settled(30)
  const other = settled(2, 'git@github.com:ada/other.git').map((each, at) => ({ ...each, stateSince: settledAt(-10 - at) }))
  const open = [agent('inbox'), agent('working', { state: 'working' }), agent('snoozed', { state: 'snoozed' })]

  const { rows, olderSettled } = shellOf([...open, ...work, ...other], new Set())

  expect(idsOf(rows)).toEqual(idsOf([...open, ...work.slice(5)]))
  expect(olderSettled.before).toBe(settledAt(5))
  expect(olderSettled.counts).toEqual([
    { repo: 'git@github.com:ada/work.git', count: 5 },
    { repo: 'git@github.com:ada/other.git', count: 2 },
  ])
})

test('an older settled session stays in the shell while pinned, and a held one stays whatever its state', () => {
  const work = settled(30)
  const pinned = { ...work[0], pinned: '2026-12-01T00:00:00.000Z' } as Agent
  const archived = agent('archived', { state: 'archived' })

  const { rows, olderSettled } = shellOf([pinned, ...work.slice(1), archived], new Set([work[1]?.id ?? '', 'archived']))

  expect(rows.map(({ id }) => id)).toEqual(expect.arrayContaining([pinned.id, work[1]?.id ?? '', 'archived']))
  expect(olderSettled.counts).toEqual([{ repo: 'git@github.com:ada/work.git', count: 3 }])
})

test('archived and purged sessions leave the shell and deleted ones stay, so the Deleted shelf still lists them', () => {
  const { rows } = shellOf([agent('archived', { state: 'archived' }), agent('purged', { state: 'purged' }), agent('deleted', { state: 'deleted', deleted: true })], new Set())

  expect(idsOf(rows)).toEqual(['deleted'])
})

test('a resting subagent leaves the shell and counts on its parent, and a working one stays with every session above it', () => {
  const parent = agent('parent', { state: 'archived' })
  const middle = agent('middle', { parent: 'parent', state: 'settled' })
  const working = agent('working', { parent: 'middle', state: 'working', status: 'working' })
  const resting = [agent('resting-1', { parent: 'parent', state: 'settled' }), agent('resting-2', { parent: 'parent', state: 'archived' }), agent('gone', { parent: 'parent', state: 'purged' })]

  const { rows } = shellOf([parent, middle, working, ...resting], new Set())

  expect(idsOf(rows)).toEqual(['middle', 'parent', 'working'])
  expect(rows.find(({ id }) => id === 'parent')?.restingChildren).toBe(2)
  expect(rows.find(({ id }) => id === 'middle')?.restingChildren).toBe(0)
})

test("a mail branch folds under the agent it joined as a subagent does, and its row names that agent as its instance and no parent", () => {
  const source = agent('source', { state: 'working', status: 'working' })
  const running = agent('running', { instance: 'source', state: 'working', status: 'working' })
  const ended = agent('ended', { instance: 'source', state: 'settled' })

  const { rows } = shellOf([source, running, ended], new Set())

  expect(idsOf(rows)).toEqual(['running', 'source'])
  expect(rows.find(({ id }) => id === 'running')).toMatchObject({ instance: 'source', parent: '' })
  expect(rows.find(({ id }) => id === 'source')?.restingChildren).toBe(0)
  expect(idsOf(familyOf([source, running, ended], 'source'))).toEqual(['ended', 'running'])
})

test("the inbox holds only sessions you started: an agent's finished subagents and branches fold into it, and it counts only the subagents cmod lists, never a branch", () => {
  const agent_ = agent('agent', { pinned: '2026-12-01T00:00:00.000Z' })
  const finished = agent('finished', { parent: 'agent' })
  const asking = agent('asking', { parent: 'agent', status: 'waiting', isAsking: true })
  const branches = [
    agent('branch-replied', { instance: 'agent' }),
    agent('branch-ended', { instance: 'agent', state: 'settled' }),
    agent('branch-older-cmod', { instance: 'agent', parent: 'agent', state: 'settled' }),
    agent('branch-working', { instance: 'agent', state: 'working', status: 'working' }),
  ]

  const { rows } = shellOf([agent_, finished, asking, ...branches], new Set())

  expect(idsOf(rows)).toEqual(['agent', 'asking', 'branch-working'])
  expect(rows.find(({ id }) => id === 'agent')?.restingChildren).toBe(1)
})

test('older settled sessions come 25 at a time, newest first, before a time and in the asked repos', () => {
  const work = settled(60)
  const other = settled(3, 'git@github.com:ada/other.git')

  const page = olderSettledOf([...work, ...other], ['git@github.com:ada/work.git'], settledAt(50))

  expect(page.map(({ id }) => id)).toEqual(work.slice(25, 50).reverse().map(({ id }) => id))
  expect(olderSettledOf([...work, ...other], null, settledAt(2)).map(({ id }) => id).sort()).toEqual(idsOf([...work.slice(0, 2), ...other.slice(0, 2)]))
})

test("a session's family is its children, and a search finds sessions by title, folder and last reply", () => {
  const sessions = [agent('parent'), agent('child', { parent: 'parent' }), agent('folder', { cwd: '/home/ada/trip-planner' }), agent('reply', { lastSaid: 'Booked the TRIP to Rome' })]

  expect(idsOf(familyOf(sessions, 'parent'))).toEqual(['child'])
  expect(idsOf(searchOf(sessions, ' Trip '))).toEqual(['folder', 'reply'])
  expect(searchOf(sessions, '  ')).toEqual([])
})

const opened = async (env: Record<string, string>) => {
  const { url, token } = JSON.parse((await anyhostOn(env, ['shell'])).out) as { readonly url: string; readonly token: string }
  const socket = new WebSocket(`${url}?token=${token}`)
  const heard: Record<string, unknown>[] = []
  const waiting: ((message: Record<string, unknown>) => void)[] = []
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(String(data)) as Record<string, unknown>
    const wake = waiting.shift()
    if (wake === undefined) heard.push(message)
    else wake(message)
  })
  whenTestEnds(() => socket.close())
  const next = (): Promise<Record<string, unknown>> => {
    const message = heard.shift()
    return message === undefined ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve(message)
  }
  return { socket, heard, next, send: (message: object) => socket.send(JSON.stringify(message)) }
}
type Row = { readonly id: string; readonly status: string; readonly title: string }

test("the sidebar's stream opens on the sessions, then sends a status change as that one session, and the next change only once the sidebar is ready", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const shell = await opened(laptop.env)

  const snapshot = await shell.next()
  await laptop.status('busy')
  await watchList(laptop.socket, (agents) => agents.some(({ id, status }) => id === SESSION && status === 'working'))
  const isHeldBack = shell.heard.length === 0
  shell.send({ t: 'ready' })
  const patch = await shell.next()

  expect(snapshot['t']).toBe('snapshot')
  expect((snapshot['rows'] as Row[]).map(({ id }) => id)).toEqual([SESSION])
  expect(isHeldBack).toBe(true)
  expect(patch['t']).toBe('patch')
  expect((patch['rows'] as Row[]).map(({ id, status }) => ({ id, status }))).toEqual([{ id: SESSION, status: 'working' }])
}, 60_000)

test('a search the sidebar asks over its stream answers the matching sessions', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const shell = await opened(laptop.env)
  await shell.next()

  shell.send({ t: 'search', id: 7, query: 'plan the TRIP' })
  const answer = await shell.next()

  expect(answer['t']).toBe('answer')
  expect(answer['id']).toBe(7)
  expect((answer['rows'] as Row[]).map(({ id, title }) => ({ id, title }))).toEqual([{ id: SESSION, title: 'Plan the trip' }])
}, 60_000)

test("a working agent's row carries its activity, so Herdr draws its current step", () => {
  const { rows } = shellOf([agent('working', { status: 'working', activity: 'Printing a word' }), agent('idle')], new Set())

  expect(rows.map(({ id, activity }) => ({ id, activity })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
    { id: 'idle', activity: '' },
    { id: 'working', activity: 'Printing a word' },
  ])
})
