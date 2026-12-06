import { expect } from 'bun:test'
import { test } from './test.ts'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { memoryRelay } from './memory.ts'
import { cmodServeOf, machineFor, serveOn, temporaryFolder, withCmod, WORKER } from './program.ts'

type Listed = { readonly name: string; readonly size: number; readonly etag: string }

test("cmod/Repository keeps cmod's files under repositories/ in R2: it lists them under a prefix, reads a range of one into a path, refuses a write asked only if absent over an existing file, and deletes them", async () => {
  const relay = await memoryRelay()
  const worker = await machineFor(relay, WORKER)
  const { provides, call } = cmodServeOf(worker)
  await serveOn(withCmod(worker.env))
  await provides('cmod/Repository')
  const folder = temporaryFolder()
  const [week, other, part] = [join(folder, 'week.sqlite'), join(folder, 'other.sqlite'), join(folder, 'part.bin')]
  writeFileSync(week, 'the week of conversations')
  writeFileSync(other, 'another week')

  await call('cmod/Repository', 'write', 'cmod/history/mac/2026-W49.sqlite', { path: week, ifAbsent: true })
  const refused = await call('cmod/Repository', 'write', 'cmod/history/mac/2026-W49.sqlite', { path: other, ifAbsent: true }).then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
  await call('cmod/Repository', 'read', 'cmod/history/mac/2026-W49.sqlite', { path: part, range: { position: 4, length: 4 } })
  const listed = (await call('cmod/Repository', 'list', 'cmod/history/')) as Listed[]
  await call('cmod/Repository', 'delete', ['cmod/history/mac/2026-W49.sqlite'])

  expect(listed).toEqual([{ name: 'cmod/history/mac/2026-W49.sqlite', size: 25, etag: expect.any(String) }])
  expect(refused).toContain('cmod/history/mac/2026-W49.sqlite')
  expect(readFileSync(part, 'utf8')).toBe('week')
  expect(await relay.keys('repositories/')).toEqual([])
  expect(await call('cmod/Repository', 'list', '')).toEqual([])
}, 120_000)
