import { expect } from 'bun:test'
import { appendFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { keepDatabaseLogs } from '../src/databases.ts'
import { deviceNamed, memoryDatabases, type MemoryDatabases } from './database.ts'
import { temporaryFolder } from './program.ts'
import { test } from './test.ts'

const boardOn = async (name: string): Promise<MemoryDatabases> => {
  const databases = memoryDatabases(deviceNamed(name))
  await databases.create({ name: 'board', isReplicated: true })
  return databases
}
const logsOf = (databases: MemoryDatabases, folder = temporaryFolder()): ReturnType<typeof keepDatabaseLogs> => {
  const logs = keepDatabaseLogs(folder)
  logs.open(databases)
  return logs
}
const bytesIn = (folder: string): number => readdirSync(join(folder, 'board')).reduce((sum, name) => sum + statSync(join(folder, 'board', name)).size, 0)

test('a program that starts again adds only what changed, and a line cut off by a crash loses nothing else', async () => {
  const host = await boardOn('host')
  for (let post = 0; post < 40; post += 1) host.put('board', { id: `e/${post}`, body: { text: `Post ${post}` }, base: null })
  const logs = logsOf(host)
  await logs.write()
  const whole = bytesIn(logs.folder)
  appendFileSync(join(logs.folder, 'board', '1.jsonl'), '{"since":99,"docu')
  host.put('board', { id: 'e/40', body: { text: 'Post 40' }, base: null })
  const isWritten = await logsOf(host, logs.folder).write()
  const isWrittenAgain = await logsOf(host, logs.folder).write()
  const laptop = await boardOn('laptop')
  await logsOf(laptop).restore(logs.folder)

  expect([isWritten, isWrittenAgain]).toEqual([true, false])
  expect(bytesIn(logs.folder)).toBeLessThan(whole * 1.1)
  expect(laptop.ids('board')).toHaveLength(41)
})

test('two versions of one document made apart both come back', async () => {
  const [host, other, laptop] = await Promise.all(['host', 'other', 'laptop'].map(boardOn)) as [MemoryDatabases, MemoryDatabases, MemoryDatabases]
  host.put('board', { id: 'e/1', body: { text: 'Lisbon' }, base: null })
  other.put('board', { id: 'e/1', body: { text: 'Porto' }, base: null })
  await host.bulkDocs('board', [other.get('board', 'e/1') as never])
  const logs = logsOf(host)
  await logs.write()
  await logsOf(laptop).restore(logs.folder)

  expect(laptop.get('board', 'e/1')).toEqual(host.get('board', 'e/1'))
  expect(laptop.conflicts('board', 'e/1')).toEqual(host.conflicts('board', 'e/1'))
  expect(laptop.conflicts('board', 'e/1')).toHaveLength(1)
})

test('one document changed all day keeps its log small', async () => {
  const host = await boardOn('host')
  const logs = logsOf(host)
  let sizeAfterTen = 0
  for (let turn = 1; turn <= 200; turn += 1) {
    const was = host.get('board', 'status')
    host.put('board', { id: 'status', body: { turn }, base: was?.revision ?? null })
    await logs.write()
    if (turn === 11) sizeAfterTen = bytesIn(logs.folder)
  }

  expect(bytesIn(logs.folder)).toBeLessThan(sizeAfterTen * 5)
})
