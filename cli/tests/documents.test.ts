import { expect } from 'bun:test'
import './times.ts'
import { test } from './test.ts'
import { deviceNamed, memoryDatabases, providerOf, type MemoryDatabases } from './database.ts'
import { openDocuments, type Documents } from '../src/documents.ts'
import { pull } from '../src/sync.ts'

const NAME = 'mod:anyhost'
const [laptop, worker] = ['laptop', 'worker'].map(deviceNamed) as [ReturnType<typeof deviceNamed>, ReturnType<typeof deviceNamed>]

async function machine(device: ReturnType<typeof deviceNamed>): Promise<{ readonly databases: MemoryDatabases; readonly documents: Documents; readonly heard: string[] }> {
  const databases = memoryDatabases(device)
  await databases.create({ name: NAME, isReplicated: true })
  const heard: string[] = []
  const documents = await openDocuments({ databases: providerOf(databases), name: NAME, changed: (ids) => void heard.push(...ids), failed: (error) => { throw error } })
  return { databases, documents, heard }
}

const valuesOf = (documents: Documents, id: string): Record<string, unknown> => Object.fromEntries(Object.entries(documents.get(id)).map(([name, { value }]) => [name, value]))

async function link(one: MemoryDatabases, two: MemoryDatabases): Promise<void> {
  await pull(one, two, NAME, worker)
  await pull(two, one, NAME, laptop)
}

test('a pin and an archive of one session made apart both show on both machines once they link, and the next write leaves one revision', async () => {
  const [one, two] = [await machine(laptop), await machine(worker)]
  await one.documents.write('session/a', () => ({ pinned: { value: true } }))
  await two.documents.write('session/a', () => ({ archived: { value: true } }))
  await link(one.databases, two.databases)
  await Promise.all([one.documents.read(), two.documents.read()])
  const linked = [one, two].map(({ documents }) => valuesOf(documents, 'session/a'))

  await one.documents.write('session/a', () => ({ stage: { value: 'review' } }))
  await link(one.databases, two.databases)
  await two.documents.read()

  expect(linked).toEqual([{ pinned: true, archived: true }, { pinned: true, archived: true }])
  expect([one, two].map(({ databases }) => databases.conflicts(NAME, 'session/a'))).toEqual([[], []])
  expect(valuesOf(two.documents, 'session/a')).toEqual({ pinned: true, archived: true, stage: 'review' })
})

test('of one value set apart on two machines the later one shows on both, a cleared value included', async () => {
  const [one, two] = [await machine(laptop), await machine(worker)]
  await one.documents.write('project/trip', () => ({ name: { value: 'Lisbon' } }), '2026-12-22T10:00:00.000Z')
  await two.documents.write('project/trip', () => ({ name: { value: null } }), '2026-12-22T11:00:00.000Z')
  await link(one.databases, two.databases)
  await Promise.all([one.documents.read(), two.documents.read()])

  expect([one, two].map(({ documents }) => documents.get('project/trip')['name'])).toEqual([{ value: null, at: '2026-12-22T11:00:00.000Z' }, { value: null, at: '2026-12-22T11:00:00.000Z' }])
})

test('a value set on a machine whose clock is behind replaces the one it read', async () => {
  const { documents } = await machine(laptop)
  await documents.write('settings', () => ({ settleAfterDays: { value: 7 } }), '2026-12-22T11:00:00.000Z')
  await documents.write('settings', () => ({ settleAfterDays: { value: 30 } }), '2026-12-22T10:00:00.000Z')

  expect(documents.get('settings')['settleAfterDays']).toEqual({ value: 30, at: '2026-12-22T11:00:00.001Z' })
})

test('two writes of one document at once both stay', async () => {
  const { documents } = await machine(laptop)
  const count = () => documents.write('order', (values) => ({ pins: { value: [...((values['pins']?.value as string[] | undefined) ?? []), 'a'] } }))
  await Promise.all([count(), count(), count()])

  expect(documents.get('order')['pins']?.value).toEqual(['a', 'a', 'a'])
})

test('a change made while the connection to cmod was down shows after the reconnect, and so does one told while the documents are read', async () => {
  const { databases, documents, heard } = await machine(laptop)
  databases.isTelling = false
  databases.put(NAME, { id: 'session/a', body: { pinned: { value: true, at: '2026-12-22T10:00:00.000Z' } }, base: null })
  databases.isTelling = true
  const reconnected = documents.readAgain()
  databases.put(NAME, { id: 'session/b', body: { pinned: { value: true, at: '2026-12-22T10:00:00.000Z' } }, base: null })
  await reconnected
  await documents.read()

  expect(documents.ids('session/')).toEqual(['session/a', 'session/b'])
  expect([...new Set(heard)].sort()).toEqual(['session/a', 'session/b'])
})
