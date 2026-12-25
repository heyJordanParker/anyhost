import { appendFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { test } from './test.ts'
import { memoryRelay, until } from './memory.ts'
import { cmodServeOf, hookOn, OTHER_SESSION, postTo, runningOn, SESSION, workerOn } from './program.ts'

type Cmod = ReturnType<typeof cmodServeOf>
const archivedOn = (cmod: Cmod) => cmod.call('cmod/Archive', 'archived') as Promise<string[]>
const toldOn = (cmod: Cmod): unknown[] => cmod.heard.map(({ payload }) => payload).filter((payload) => (payload as { readonly session?: string }).session === SESSION && 'isArchived' in (payload as object))

test('a session archived through cmod/Archive on one machine is archived on every machine, each is told, and archived leaves it out once it is unarchived', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const worker = await workerOn(relay)
  const [here, there] = [cmodServeOf(laptop), cmodServeOf(worker)]
  for (const cmod of [here, there]) {
    await cmod.provides('cmod/Archive')
    await cmod.listen('cmod/Archive', 'Change')
  }
  await until(async () => (await archivedOn(there)).length === 0, 'the worker answering')

  await here.call('cmod/Archive', 'archive', SESSION)
  await there.once(() => toldOn(there).length === 1)
  const archived = [await archivedOn(here), await archivedOn(there)]
  await there.call('cmod/Archive', 'unarchive', SESSION)
  await here.once(() => toldOn(here).length === 2)

  expect(archived).toEqual([[SESSION], [SESSION]])
  expect(toldOn(here)).toEqual([{ session: SESSION, isArchived: true }, { session: SESSION, isArchived: false }])
  expect([await archivedOn(here), await archivedOn(there)]).toEqual([[], []])
}, 60_000)

test('archived leaves out a session prompted since its archive', async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const cmod = cmodServeOf(laptop)
  await cmod.provides('cmod/Archive')
  await cmod.call('cmod/Archive', 'archive', OTHER_SESSION)
  await cmod.call('cmod/Archive', 'archive', SESSION)
  const before = await cmod.call('cmod/Archive', 'archived')
  appendFileSync(laptop.transcript, `${JSON.stringify({ type: 'user', timestamp: new Date(Date.now() + 1000).toISOString(), cwd: laptop.cwd, sessionId: SESSION, message: { role: 'user', content: 'Book the hotel' } })}\n`)
  await hookOn(laptop.socket, 'turnStart', laptop.cwd)

  await until(async () => ((await cmod.call('cmod/Archive', 'archived')) as string[]).length === 0, 'the prompt ending the archive')
  expect(before).toEqual([SESSION])
}, 60_000)

test("deleting a session closes the panes that show it and never archives it, so an open restores it to where it was", async () => {
  const relay = await memoryRelay()
  const laptop = await runningOn(relay)
  const cmod = cmodServeOf(laptop)
  cmod.tabs.push({ id: 'tab-a', root: { id: 'pane-a', session: SESSION } }, { id: 'tab-b', root: { id: 'pane-b', session: OTHER_SESSION } })
  await cmod.provides('cmod/Archive')
  await cmod.listen('cmod/Archive', 'Change')

  await postTo(laptop.socket, '/agents/delete', { session: SESSION })
  const whileDeleted = { closed: [...cmod.closed], archived: await archivedOn(cmod) }
  await postTo(laptop.socket, '/agents/open', { session: SESSION })

  expect(whileDeleted).toEqual({ closed: ['pane-a'], archived: [] })
  expect({ archived: await archivedOn(cmod), told: toldOn(cmod) }).toEqual({ archived: [], told: [] })
}, 60_000)
