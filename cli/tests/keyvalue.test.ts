import { expect } from 'bun:test'
import { test } from './test.ts'
import { memoryRelay, until, type MemoryRelay } from './memory.ts'
import { cmodServeOf, databasesOn, LAPTOP, machineFor, serveOn, withCmod, WORKER } from './program.ts'

type Change = { readonly store: string; readonly keys: readonly string[] }

async function storeOn(relay: MemoryRelay, device: typeof LAPTOP) {
  const machine = await machineFor(relay, device)
  const cmod = cmodServeOf(machine)
  await serveOn(withCmod(machine.env))
  await until(() => relay.isConnected(device.id), 'the machine connecting')
  await cmod.provides('anyhost/KeyValue')
  await cmod.listen('anyhost/KeyValue', 'Change')
  const changes = (): Change[] => cmod.heard.filter(({ event }) => event === 'Change').map(({ payload }) => payload as Change)
  const call = (method: string, ...params: readonly unknown[]): Promise<unknown> => cmod.call('anyhost/KeyValue', method, ...params)
  return {
    machine,
    call,
    all: (store: string) => call('all', store) as Promise<Record<string, unknown>>,
    changed: (store: string, key: string): Promise<void> => {
      const heardOf = (): number => changes().filter((change) => change.store === store && change.keys.includes(key)).length
      const before = heardOf()
      return cmod.once(() => heardOf() > before)
    },
  }
}

test('a value one machine sets reaches the other, which tells Change with its key, and a removal reaches it too', async () => {
  const relay = await memoryRelay()
  const laptop = await storeOn(relay, LAPTOP)
  const worker = await storeOn(relay, WORKER)
  await Promise.all([laptop.all('views'), worker.all('views')])

  const heard = worker.changed('views', 'inbox')
  await laptop.call('set', 'views', 'inbox', { filter: 'task.blocked=jordan' })
  await heard

  expect(await worker.call('get', 'views', 'inbox')).toEqual({ filter: 'task.blocked=jordan' })
  const gone = worker.changed('views', 'inbox')
  const removed = laptop.changed('views', 'inbox')
  await laptop.call('remove', 'views', 'inbox')
  await Promise.all([gone, removed])
  expect(await worker.all('views')).toEqual({})
  expect(await laptop.all('views')).toEqual({})
}, 60_000)

test('two machines setting two keys of one store at once both keep both', async () => {
  const relay = await memoryRelay()
  const laptop = await storeOn(relay, LAPTOP)
  const worker = await storeOn(relay, WORKER)
  await Promise.all([laptop.all('order'), worker.all('order')])

  const laptopHears = laptop.changed('order', 'channels')
  const workerHears = worker.changed('order', 'views')
  await Promise.all([laptop.call('set', 'order', 'views', ['inbox', 'mine']), worker.call('set', 'order', 'channels', ['anyhost', 'cmod'])])
  await Promise.all([laptopHears, workerHears])

  const both = { views: ['inbox', 'mine'], channels: ['anyhost', 'cmod'] }
  expect(await laptop.all('order')).toEqual(both)
  expect(await worker.all('order')).toEqual(both)
}, 60_000)

test('a machine that cmod reaches while the program starts is copied from too', async () => {
  const relay = await memoryRelay()
  const { env } = await machineFor(relay, LAPTOP)
  const cmod = cmodServeOf({ env })
  const reached = cmod.once(() => cmod.listed.filter((name) => name === 'cmod/Database').length === 2).then(async () => {
    const worker = databasesOn(relay, WORKER)
    const created = worker.create({ name: 'mod:anyhost', isReplicated: true })
    worker.put('mod:anyhost', { id: 'state/order/views', body: { value: { value: ['inbox'], at: '2026-12-23T00:00:00.000Z' } }, base: null })
    await Promise.all([created, cmod.tell('cmod/Providers', 'Change', { interface: 'cmod/Database', device: { id: WORKER.id, name: WORKER.name } })])
  })
  const { logs } = await serveOn(withCmod(env))
  await reached
  await logs('copied 1 documents of mod:anyhost from anyhost-a')

  expect(await cmod.call('anyhost/KeyValue', 'get', 'order', 'views')).toEqual(['inbox'])
}, 60_000)

test('a machine whose relay is down sets and reads at once, and the value reaches the other machine once the relay is back', async () => {
  const relay = await memoryRelay()
  const laptop = await storeOn(relay, LAPTOP)
  const worker = await storeOn(relay, WORKER)
  await Promise.all([laptop.all('groups'), worker.all('groups')])

  const reconnect = relay.disconnect(LAPTOP.id)
  await laptop.call('set', 'groups', 'work', ['anyhost', 'cmod'])
  expect(await laptop.call('get', 'groups', 'work')).toEqual(['anyhost', 'cmod'])
  const heard = worker.changed('groups', 'work')
  reconnect()
  await heard

  expect(await worker.call('get', 'groups', 'work')).toEqual(['anyhost', 'cmod'])
}, 60_000)
