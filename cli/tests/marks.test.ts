import { expect } from 'bun:test'
import { test } from './test.ts'
import { memoryRelay, until } from './memory.ts'
import { readFileSync } from 'node:fs'
import { anyhostOn, LAPTOP, metadataOn, runningOn, serveOn, SESSION, workerOn } from './program.ts'
import { SHARED_KEY } from '../src/shared.ts'

test('an archive, a visit, a pin, a settle, a snooze, a project name, tags, stages, the project order and the pin order one machine sets reach every machine through the shared list, which another machine reads again only when told it changed, and --undo takes each back', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const updated = metadataOn(laptop)
  const worker = await workerOn(relay)
  const wakeAt = new Date(Date.now() + 86_400_000).toISOString()
  type Listed = {
    settleAfterDays: number | null
    projectNames: Record<string, string>
    tags: Record<string, { name: string; color: string }>
    stages: { id: string; name: string }[]
    agents: { id: string; state: string; visitedAt: string; pinned: string; snoozedUntil: string; tags: string[]; stage: string }[]
  }
  const listOn = async (socket: string) => {
    const listed = (await (await fetch('http://localhost/agents', { unix: socket })).json()) as Listed
    const agent = listed.agents.find(({ id }) => id === SESSION)
    return { ...agent, name: listed.projectNames['acme/trip'], settleAfterDays: listed.settleAfterDays, catalog: listed.tags, stages: listed.stages.map(({ name }) => name) }
  }
  const orderOn = async (socket: string, order: 'projectOrder' | 'pinOrder' = 'projectOrder'): Promise<string[]> => ((await (await fetch('http://localhost/agents', { unix: socket })).json()) as Record<typeof order, string[]>)[order]
  const asked = (...args: string[]) => anyhostOn(laptop.env, args)
  const id = SESSION.slice(0, 8)

  const archived = await asked('archive', id)
  await until(async () => (await listOn(worker.socket)).state === 'archived', 'the worker reading the archive')
  const before = relay.requests.length
  await listOn(worker.socket)
  const readAgain = relay.requests.slice(before).flat().filter((op) => op.op === 'get' && op.key === SHARED_KEY)
  const visited = await asked('visit', id, '--at', '2026-11-11T16:00:00.000Z')
  const restored = await asked('archive', id, '--undo')
  await until(async () => (await listOn(worker.socket)).state === 'inbox', 'the worker reading the restore')
  const afterVisit = await listOn(worker.socket)

  const pinned = await asked('pin', id)
  await until(async () => ((await listOn(worker.socket)).pinned ?? '') !== '', 'the worker reading the pin')
  const pinOrdered = await asked('organize', JSON.stringify([{ op: 'movePins', sessions: [SESSION], before: null }]))
  await until(async () => (await orderOn(worker.socket, 'pinOrder')).length === 1, 'the worker reading the pin order')
  const pinOrderThere = await orderOn(worker.socket, 'pinOrder')
  const unpinned = await asked('pin', id, '--undo')
  await until(async () => (await listOn(worker.socket)).pinned === '', 'the worker reading the unpin')
  const pinOrderUnpinned = await orderOn(worker.socket, 'pinOrder')

  const settings = [await asked('settle', id), await asked('project-name', 'acme/trip', 'Lisbon Trip'), await asked('settle', '--after', '30')]
  await until(async () => (await listOn(worker.socket)).settleAfterDays === 30, 'the worker reading the settings')
  const set = await listOn(worker.socket)
  const snoozed = await asked('snooze', id, wakeAt)
  await until(async () => (await listOn(worker.socket)).snoozedUntil === wakeAt, 'the worker reading the snooze')
  const whileSnoozed = await listOn(worker.socket)
  const undone = [await asked('snooze', id, '--undo'), await asked('settle', id, '--undo'), await asked('project-name', 'acme/trip', '--undo')]
  const refused = await asked('settle', '--after', '91')
  await until(async () => (await listOn(worker.socket)).name === undefined, 'the worker reading the undone project name')
  const afterUndo = await listOn(worker.socket)

  const organized = await asked('organize', JSON.stringify([
    { op: 'defineTag', id: 'bug', name: 'Bug', color: 'red' },
    { op: 'defineStages', stages: [{ id: 'todo', name: 'To do' }, { id: 'review', name: 'Review' }] },
    { op: 'tagSession', session: id, tags: { bug: true } },
    { op: 'stageSession', session: id, stage: 'review' },
  ]))
  await until(async () => ((await listOn(worker.socket)).tags?.length ?? 0) > 0, 'the worker reading the tag')
  const organizedThere = await listOn(worker.socket)
  const ordered = await asked('organize', JSON.stringify([{ op: 'moveProjects', projects: ['acme/zoo', 'acme/trip'], before: null }]))
  await until(async () => (await orderOn(worker.socket)).length === 2, 'the worker reading the project order')
  const orderedThere = await orderOn(worker.socket)
  const twice = await asked('organize', JSON.stringify([{ op: 'moveProjects', projects: ['acme/trip', 'acme/trip'], before: null }]))
  const idless = await asked('organize', JSON.stringify([{ op: 'defineTag', id: ' ', name: 'Odd', color: 'red' }]))
  const dropped = await asked('organize', JSON.stringify([{ op: 'dropTag', id: 'bug' }, { op: 'defineStages', stages: [{ id: 'todo', name: 'To do' }] }]))

  expect([archived, visited, restored, pinned, pinOrdered, unpinned, ...settings, snoozed, ...undone, organized, dropped].map(({ code }) => code)).toEqual(Array(15).fill(0))
  expect([pinOrderThere, pinOrderUnpinned]).toEqual([[SESSION], []])
  expect(readAgain).toEqual([])
  expect(afterVisit).toMatchObject({ state: 'inbox', visitedAt: '2026-11-11T16:00:00.000Z' })
  expect(set).toMatchObject({ state: 'settled', snoozedUntil: '', name: 'Lisbon Trip', settleAfterDays: 30 })
  expect(whileSnoozed).toMatchObject({ snoozedUntil: wakeAt })
  expect(afterUndo).toMatchObject({ state: 'inbox', snoozedUntil: '', name: undefined, settleAfterDays: 30 })
  expect([refused.code, refused.err.trim()]).toEqual([1, 'anyhost settle --after takes a whole number of days from 1 to 90, or never, not 91.'])
  expect(organizedThere).toMatchObject({ tags: ['bug'], stage: 'review', catalog: { bug: { name: 'Bug', color: 'red' } }, stages: ['To do', 'Review'] })
  expect([ordered.code, orderedThere]).toEqual([0, ['acme/zoo', 'acme/trip']])
  expect([twice.code, twice.err]).toEqual([1, expect.stringContaining('A move names each item once.')])
  expect([idless.code, idless.err]).toEqual([1, expect.stringContaining('A tag needs an id.')])
  expect(readFileSync(updated, 'utf8').trim().split('\n')).toEqual([`sessions update ${SESSION} --metadata anyhost={"tags":["bug"]}`, `sessions update ${SESSION} --metadata anyhost=null`])
  await until(async () => ((await listOn(laptop.socket)).tags?.length ?? 0) === 0, 'the dropped tag leaving the session')
  expect(await listOn(laptop.socket)).toMatchObject({ tags: [], stage: '', catalog: {}, stages: ['To do'] })
}, 90_000)

test("a machine's windows live in its own object: two writers patch their own fields of one window, null deletes it, and at the next start the window layouts an older anyhost kept as preferences become windows and the pane trees it saved leave them", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const listed = async (): Promise<{ windows: Record<string, unknown>; preferences: Record<string, unknown> }> => (await (await fetch('http://localhost/agents', { unix: laptop.socket })).json()) as { windows: Record<string, unknown>; preferences: Record<string, unknown> }
  const on = (changes: object[]) => anyhostOn(laptop.env, ['organize', JSON.stringify(changes)])

  const written = await Promise.all([
    on([{ op: 'window', id: 'a1', fields: { zoomed: 't2' } }]),
    on([{ op: 'window', id: 'a1', fields: { layout: { mode: 'master', side: 'left', ratio: 0.6, offset: 0 } } }]),
    on([{ op: 'window', id: 'gone', fields: { zoomed: null } }]),
  ])
  await on([{ op: 'window', id: 'gone', fields: null }])
  const windows = (await listed()).windows
  const keys = await relay.keys('windows/')

  await on([
    { op: 'window', id: 'c1', fields: { space: 'anyhost-w-3', index: 0, panes: { session: 'c1' }, layout: { mode: 'tabs' } } },
    { op: 'window', id: 'c2', fields: { space: 'anyhost-w-3', index: 1, panes: { session: 'c2' } } },
    { op: 'prefer', key: `tabOrder@${LAPTOP.id}`, value: { 'anyhost-w-2': ['b1', 'b2'] } },
    { op: 'prefer', key: `tabLayouts@${LAPTOP.id}`, value: { b1: { split: 'down', children: [{ session: 'b1' }, { session: 'b2' }] } } },
    { op: 'prefer', key: `windows@${LAPTOP.id}`, value: { b1: { mode: 'grid', side: 'left', ratio: 0.6, offset: 0, zoomed: 't4', order: [] } } },
  ])
  laptop.child.kill('SIGKILL')
  await laptop.child.exited
  await serveOn(laptop.env)
  const movedOn = async () => {
    const answer = await fetch('http://localhost/agents', { unix: laptop.socket })
    const text = await answer.text()
    if (answer.status !== 200) throw new Error(`${answer.status} ${text}`)
    return JSON.parse(text) as { windows: Record<string, unknown>; preferences: Record<string, unknown> }
  }
  await until(() => relay.isConnected(LAPTOP.id), 'the restarted program connecting')
  await until(async () => {
    const now = await movedOn()
    return now.windows['b1'] !== undefined && !Object.keys(now.preferences).some((key) => key.includes('@'))
  }, 'the window layouts moving into windows')
  const moved = await movedOn()

  expect(written.map(({ code }) => code)).toEqual([0, 0, 0])
  expect(windows).toEqual({ a1: { layout: { mode: 'master', side: 'left', ratio: 0.6, offset: 0 }, zoomed: 't2' } })
  expect(keys).toEqual([`windows/${LAPTOP.id}.json`])
  expect(moved.windows).toEqual({ a1: { layout: { mode: 'master', side: 'left', ratio: 0.6, offset: 0 }, zoomed: 't2' }, b1: { layout: { mode: 'grid', side: 'left', ratio: 0.6, offset: 0, order: [] }, zoomed: 't4' }, c1: { layout: { mode: 'tabs' } } })
  expect(Object.keys(moved.preferences).filter((key) => key.includes('@'))).toEqual([])
}, 90_000)

test('a worktree order and a preference one machine sets reach every machine through the shared list, and a null preference drops it', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  type Listed = { readonly worktreeOrder: Record<string, { machine: string; folder: string }[]>; readonly preferences: Record<string, unknown> }
  const listedOn = async (): Promise<Listed> => (await (await fetch('http://localhost/agents', { unix: worker.socket })).json()) as Listed
  const worktrees = [{ machine: 'worker', folder: '/home/a/trip-b' }, { machine: 'laptop', folder: '/Users/a/trip' }]
  const asked = (changes: object[]) => anyhostOn(laptop.env, ['organize', JSON.stringify(changes)])

  const ordered = await asked([{ op: 'moveWorktrees', project: 'acme/trip', worktrees, before: null }, { op: 'prefer', key: 'shelves', entry: 'working', value: true }])
  await until(async () => (await listedOn()).preferences['shelves'] !== undefined, 'the worker reading the preference')
  const there = await listedOn()
  const twice = await asked([{ op: 'moveWorktrees', project: 'acme/trip', worktrees: [worktrees[0], worktrees[0]], before: null }])
  const dropped = await asked([{ op: 'prefer', key: 'shelves', value: null }])
  await until(async () => (await listedOn()).preferences['shelves'] === undefined, 'the worker reading the dropped preference')

  expect([ordered.code, dropped.code]).toEqual([0, 0])
  expect(there).toMatchObject({ worktreeOrder: { 'acme/trip': worktrees }, preferences: { shelves: { working: true } } })
  expect([twice.code, twice.err]).toEqual([1, expect.stringContaining('A move names each item once.')])
}, 90_000)
