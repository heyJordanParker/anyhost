import { expect } from 'bun:test'
import './times.ts'
import { test, whenTestEnds } from './test.ts'
import { deviceNamed, memoryDatabases, type MemoryDatabases } from './database.ts'
import { pull, startSync, type Databases } from '../src/sync.ts'

const [laptop, worker, studio] = ['laptop', 'worker', 'studio'].map(deviceNamed) as [ReturnType<typeof deviceNamed>, ReturnType<typeof deviceNamed>, ReturnType<typeof deviceNamed>]

async function devicesWith(database: string): Promise<[MemoryDatabases, MemoryDatabases, MemoryDatabases]> {
  const all = [memoryDatabases(laptop), memoryDatabases(worker), memoryDatabases(studio)] as const
  for (const each of all) await each.create({ name: database, isReplicated: true })
  return [...all]
}

const toOf = (databases: MemoryDatabases) => [laptop, worker, studio].find(({ id }) => id === databases.device.id) ?? laptop

test('documents written apart on three devices fold to one winner on each, and a delete replicates as deleted', async () => {
  const devices = await devicesWith('board')
  const [one, two, three] = devices
  const first = one.put('board', { id: 'thread', body: { text: 'first' }, base: null })
  for (const other of [two, three]) await pull(one, other, 'board', toOf(other))
  two.put('board', { id: 'thread', body: { text: 'from worker' }, base: first.revision })
  three.put('board', { id: 'thread', body: { text: 'from studio' }, base: first.revision })
  const gone = one.put('board', { id: 'gone', body: { text: 'soon deleted' }, base: null })
  one.put('board', { id: 'gone', body: null, base: gone.revision, isDeleted: true })
  for (let round = 0; round < 2; round += 1) for (const target of devices) for (const source of devices) if (source !== target) await pull(source, target, 'board', toOf(target))

  const winners = devices.map((each) => each.get('board', 'thread'))
  expect(new Set(winners.map((winner) => JSON.stringify(winner))).size).toBe(1)
  expect(winners[0]?.revision.edits).toBe(2)
  expect(devices.map((each) => each.get('board', 'gone')?.isDeleted)).toEqual([true, true, true])
})

test('a revision that lost on one device reaches a third device through the second, so both name the same losing revision', async () => {
  const [one, two, three] = await devicesWith('mod:anyhost')
  one.put('mod:anyhost', { id: 'session/a', body: { pinned: 'on laptop' }, base: null })
  two.put('mod:anyhost', { id: 'session/a', body: { archived: 'on worker' }, base: null })
  await pull(one, two, 'mod:anyhost', worker)
  await pull(two, three, 'mod:anyhost', studio)

  const bodiesOn = (device: MemoryDatabases): unknown[] => [device.get('mod:anyhost', 'session/a'), ...device.conflicts('mod:anyhost', 'session/a')].map((document) => document?.body)
  expect(bodiesOn(three)).toHaveLength(2)
  expect(bodiesOn(three)).toEqual(bodiesOn(two))
})

test('a pull copies past one batch, keeps its checkpoint on the target, and the next pull asks only for changes after it', async () => {
  const [one, two] = await devicesWith('board')
  for (let index = 0; index < 250; index += 1) one.put('board', { id: `post-${index}`, body: { index }, base: null })
  expect(await pull(one, two, 'board', worker)).toBe(250)
  expect(two.get('board', 'post-249')?.body).toEqual({ index: 249 })
  expect(await two.getLocal('board', `anyhost/sync/${one.device.id}`)).toEqual({ since: 250 })

  one.calls.length = 0
  expect(await pull(one, two, 'board', worker)).toBe(0)
  expect(one.calls).toEqual(['changes'])
})

test("a pull sends only the documents the source database's filter sends to the target device", async () => {
  const [one, two, three] = await devicesWith('mail')
  one.setFilter('mail', (document, to) => (document.body as { readonly to: string }).to === to.name)
  one.put('mail', { id: 'to-worker', body: { to: 'worker' }, base: null })
  one.put('mail', { id: 'to-studio', body: { to: 'studio' }, base: null })
  await pull(one, two, 'mail', worker)
  await pull(one, three, 'mail', studio)
  expect([two.get('mail', 'to-worker') !== null, two.get('mail', 'to-studio') !== null]).toEqual([true, false])
  expect([three.get('mail', 'to-worker') !== null, three.get('mail', 'to-studio') !== null]).toEqual([false, true])
})

function copiedOn(): { readonly next: (count: number) => Promise<void>; readonly copied: (database: string, from: Databases['device'], documents: number) => void } {
  let total = 0
  const waiting = new Set<() => void>()
  return {
    copied: (_database, _from, documents) => {
      total += documents
      for (const wake of waiting) wake()
    },
    next: (count) =>
      new Promise((resolve) => {
        const wake = (): void => {
          if (total < count) return
          waiting.delete(wake)
          resolve()
        }
        waiting.add(wake)
        wake()
      }),
  }
}

test('a running sync creates a database another device replicates, copies what it holds, and copies each later change that device tells', async () => {
  const one = memoryDatabases(laptop)
  const two = memoryDatabases(worker)
  await two.create({ name: 'mod:anyhost', isReplicated: true })
  await two.create({ name: 'telemetry', isReplicated: false })
  two.put('mod:anyhost', { id: 'pins', body: ['a'], base: null })
  two.put('telemetry', { id: 'span', body: {}, base: null })
  const heard = copiedOn()
  const failures: unknown[] = []
  const sync = startSync({ here: one, to: laptop, listDatabases: async () => [one, two], copied: heard.copied, failed: (_database, _from, error) => void failures.push(error) })
  whenTestEnds(() => sync.stop())
  await sync.refresh()
  await heard.next(1)
  expect(one.get('mod:anyhost', 'pins')?.body).toEqual(['a'])
  expect((await one.databases()).map(({ name }) => name)).toEqual(['mod:anyhost'])

  const pins = two.get('mod:anyhost', 'pins')
  two.put('mod:anyhost', { id: 'pins', body: ['a', 'b'], base: pins?.revision ?? null })
  await heard.next(2)
  expect(one.get('mod:anyhost', 'pins')?.body).toEqual(['a', 'b'])
  expect(failures).toEqual([])
})

test('a sync whose source fails tries again and catches up once the source answers', async () => {
  const one = memoryDatabases(laptop)
  const two = memoryDatabases(worker)
  await two.create({ name: 'board', isReplicated: true })
  two.put('board', { id: 'post', body: { text: 'kept' }, base: null })
  const heard = copiedOn()
  const failures: string[] = []
  two.fail(new Error('worker is out of reach'))
  const sync = startSync({
    here: one,
    to: laptop,
    listDatabases: async () => [one, two],
    copied: heard.copied,
    failed: (_database, from, error) => {
      failures.push(`${from.name}: ${(error as Error).message}`)
      two.fail(undefined)
    },
  })
  whenTestEnds(() => sync.stop())
  await sync.refresh()
  await heard.next(1)
  expect(failures).toEqual(['worker: worker is out of reach'])
  expect(one.get('board', 'post')?.body).toEqual({ text: 'kept' })
})

test('a sync drops a device the list no longer holds, and copies nothing it tells after', async () => {
  const one = memoryDatabases(laptop)
  const two = memoryDatabases(worker)
  await two.create({ name: 'board', isReplicated: true })
  two.put('board', { id: 'post', body: 1, base: null })
  let listed: readonly Databases[] = [one, two]
  const heard = copiedOn()
  const sync = startSync({ here: one, to: laptop, listDatabases: async () => listed, copied: heard.copied, failed: () => undefined })
  whenTestEnds(() => sync.stop())
  await sync.refresh()
  await heard.next(1)
  listed = [one]
  await sync.refresh()
  two.calls.length = 0
  two.put('board', { id: 'later', body: 2, base: null })
  expect(two.calls).toEqual([])
  expect(one.get('board', 'later')).toBeNull()
})

test('a pull from every device named copies what each has, and answers false when one is off or its pull fails', async () => {
  const [one, two, three] = await devicesWith('mod:anyhost')
  two.put('mod:anyhost', { id: 'session/a', body: { pinned: 'on worker' }, base: null })
  three.put('mod:anyhost', { id: 'session/b', body: { pinned: 'on studio' }, base: null })
  let on = [one, two, three]
  const sync = startSync({ here: one, to: laptop, listDatabases: async () => on, copied: () => undefined, failed: () => undefined })
  whenTestEnds(sync.stop)
  const pulled = () => sync.pullFrom([two.device.id, three.device.id], 'mod:anyhost')

  const all = await pulled()
  const copied = ['session/a', 'session/b'].map((id) => one.get('mod:anyhost', id)?.body)
  three.fail(new Error('asleep'))
  const failing = await pulled()
  on = [one, two]
  const off = await pulled()

  expect([all, failing, off]).toEqual([true, false, false])
  expect(copied).toEqual([{ pinned: 'on worker' }, { pinned: 'on studio' }])
})
